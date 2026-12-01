from __future__ import annotations

import hmac
import os
import threading
import time
from collections import defaultdict, deque
from typing import Deque, Dict, Optional

from fastapi import Header, HTTPException, Request
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse, Response

_RATE_LOCK = threading.Lock()
_MUTATION_BUCKETS: Dict[str, Deque[float]] = defaultdict(deque)


def reset_rate_limiter() -> None:
    with _RATE_LOCK:
        _MUTATION_BUCKETS.clear()


class SecurityHeadersAndRateLimitMiddleware(BaseHTTPMiddleware):
    """
    P11 Production Security Hardening:
      1. Attaches strict HTTP security headers (nosniff, DENY framing, XSS & Permissions policy).
      2. Enforces sliding-window rate limiting on state-mutating POST/DELETE endpoints
         to prevent accidental or malicious upstream/compute abuse.
    """

    async def dispatch(self, request: Request, call_next) -> Response:
        if request.method in ("POST", "DELETE"):
            max_per_min = int(os.environ.get("TWMI_MUTATION_RATE_LIMIT_PER_MIN", "30"))
            client_ip = request.client.host if request.client else "local"
            bucket_key = f"{client_ip}:{request.url.path}"
            now = time.monotonic()

            with _RATE_LOCK:
                q = _MUTATION_BUCKETS[bucket_key]
                while q and (now - q[0]) > 60.0:
                    q.popleft()
                if len(q) >= max_per_min:
                    return JSONResponse(
                        status_code=429,
                        content={
                            "code": "RATE_LIMITED",
                            "message": "操作頻率過高，請稍候 1 分鐘再試。",
                        },
                        headers={"Retry-After": "60"},
                    )
                q.append(now)

        response: Response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        return response


def require_optional_admin_token(
    x_admin_token: Optional[str] = Header(default=None),
) -> None:
    """
    If `TWMI_ADMIN_TOKEN` is set in environment variables (recommended for public multi-user cloud),
    sensitive administrative endpoints require a constant-time verified `X-Admin-Token` header.
    If unset (default personal deployment), requests proceed seamlessly.
    """
    expected = os.environ.get("TWMI_ADMIN_TOKEN", "").strip()
    if not expected:
        return
    provided = (x_admin_token or "").strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=401,
            detail={
                "code": "ADMIN_TOKEN_REQUIRED",
                "message": "此管理操作受 TWMI_ADMIN_TOKEN 保護，請提供有效管理金鑰。",
            },
        )
