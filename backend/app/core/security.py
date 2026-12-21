from __future__ import annotations

import hashlib
import hmac
import os
import subprocess
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Any, Deque, Dict, Optional

from fastapi import Header, HTTPException, Request
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse, Response

_RATE_LOCK = threading.Lock()
_MUTATION_BUCKETS: Dict[str, Deque[float]] = defaultdict(deque)
_SYNC_BUCKETS: Dict[str, Deque[float]] = defaultdict(deque)
_SYNC_FAILURE_BUCKETS: Dict[str, Deque[float]] = defaultdict(deque)

_BOOT_TIME_ISO = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _detect_git_build_id() -> str:
    for env_key in ("TWMI_BUILD_ID", "RENDER_GIT_COMMIT", "VERCEL_GIT_COMMIT_SHA", "GITHUB_SHA"):
        val = os.environ.get(env_key, "").strip()
        if val:
            return val[:12]
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--short=10", "HEAD"],
            stderr=subprocess.DEVNULL,
            timeout=1.5,
        )
        sha = out.decode("utf-8", errors="ignore").strip()
        if sha:
            return sha
    except Exception:
        pass
    return hashlib.sha256(_BOOT_TIME_ISO.encode("utf-8")).hexdigest()[:10]


_BUILD_ID = _detect_git_build_id()
RELEASE_VERSION = "3.5.0"
SW_CACHE_VERSION = "twmi-pwa-v3.5"
SWR_SCHEMA_VERSION = "twmi_swr_v10"


def get_build_version_info() -> Dict[str, Any]:
    return {
        "release_version": RELEASE_VERSION,
        "contract_version": "1.0.0",
        "build_id": _BUILD_ID,
        "deployed_at_iso": os.environ.get("TWMI_DEPLOYED_AT_ISO", _BOOT_TIME_ISO),
        "sw_cache_version": SW_CACHE_VERSION,
        "swr_schema_version": SWR_SCHEMA_VERSION,
    }


def reset_rate_limiter() -> None:
    with _RATE_LOCK:
        _MUTATION_BUCKETS.clear()
        _SYNC_BUCKETS.clear()
        _SYNC_FAILURE_BUCKETS.clear()


class SecurityHeadersAndRateLimitMiddleware(BaseHTTPMiddleware):
    """
    Production Security Hardening (P0 3.5 & P11):
      1. Strict HTTP security headers (nosniff, DENY framing, CSP frame-ancestors, COOP, Referrer & Permissions policy).
      2. Sliding-window rate limiting on all state-mutating POST/PUT/DELETE endpoints.
      3. Dedicated brute-force & enumeration protection on `/api/v1/sync/*` (including GET /sync/pull/*):
         locks out an IP after repeated 401/403/404 failed sync guesses.
    """

    async def dispatch(self, request: Request, call_next) -> Response:
        path = request.url.path
        client_ip = request.client.host if request.client else "local"
        now = time.monotonic()
        is_sync_endpoint = path.startswith("/api/v1/sync/")

        if is_sync_endpoint:
            sync_limit = int(os.environ.get("TWMI_SYNC_RATE_LIMIT_PER_MIN", "20"))
            max_failures = int(os.environ.get("TWMI_SYNC_LOCKOUT_FAILURES", "6"))
            with _RATE_LOCK:
                fq = _SYNC_FAILURE_BUCKETS[client_ip]
                while fq and (now - fq[0]) > 300.0:
                    fq.popleft()
                if len(fq) >= max_failures:
                    return JSONResponse(
                        status_code=429,
                        content={
                            "code": "SYNC_BRUTE_FORCE_LOCKED",
                            "message": "同步代碼嘗試失敗次數過多，已啟動 5 分鐘暴力猜測防護鎖定。",
                        },
                        headers={"Retry-After": "300"},
                    )

                sq = _SYNC_BUCKETS[client_ip]
                while sq and (now - sq[0]) > 60.0:
                    sq.popleft()
                if len(sq) >= sync_limit:
                    return JSONResponse(
                        status_code=429,
                        content={
                            "code": "RATE_LIMITED",
                            "message": "跨裝置同步請求過於頻繁，請稍候 1 分鐘再試。",
                        },
                        headers={"Retry-After": "60"},
                    )
                sq.append(now)

        if request.method in ("POST", "PUT", "DELETE"):
            max_per_min = int(os.environ.get("TWMI_MUTATION_RATE_LIMIT_PER_MIN", "30"))
            bucket_key = f"{client_ip}:{path}"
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

        if is_sync_endpoint and response.status_code in (401, 403, 404):
            with _RATE_LOCK:
                _SYNC_FAILURE_BUCKETS[client_ip].append(time.monotonic())

        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Content-Security-Policy"] = "frame-ancestors 'none'; base-uri 'self'"
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        response.headers["X-TWMI-Build-Id"] = _BUILD_ID
        response.headers["X-TWMI-Release"] = RELEASE_VERSION
        return response


def require_optional_admin_token(
    x_admin_token: Optional[str] = Header(default=None),
) -> None:
    """
    Protects administrative/system-mutating endpoints with constant-time verified `X-Admin-Token`
    whenever `TWMI_ADMIN_TOKEN` is configured in environment variables.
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
                "message": "此管理操作受 TWMI_ADMIN_TOKEN 保護，一般訪客無法修改正式模型、帳本或系統設定。",
            },
        )


def require_admin_for_cloud_ledger(
    x_admin_token: Optional[str] = Header(default=None),
) -> None:
    """
    Strict protection for formal prediction ledger writes, model promotion/rollback, and system restore:
      - If `TWMI_ADMIN_TOKEN` is set, requires constant-time verified `X-Admin-Token`.
      - If `TWMI_ADMIN_TOKEN` is unset on a persistent public cloud database (`TWMI_DATABASE_URL` set),
        blocks anonymous public visitors from mutating formal models or the public prediction ledger!
    """
    expected = os.environ.get("TWMI_ADMIN_TOKEN", "").strip()
    is_cloud_db = bool(os.environ.get("TWMI_DATABASE_URL", "").strip())
    if not expected:
        if is_cloud_db:
            raise HTTPException(
                status_code=403,
                detail={
                    "code": "CLOUD_ADMIN_LOCK_ACTIVE",
                    "message": "雲端正式站已鎖定公開預測帳本與模型治理，一般使用者請使用「即時試算預覽（不寫入公開帳本）」。",
                },
            )
        return
    provided = (x_admin_token or "").strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=401,
            detail={
                "code": "ADMIN_TOKEN_REQUIRED",
                "message": "此操作需有效管理員金鑰 (X-Admin-Token)，一般使用者無法修改正式模型或公開帳本。",
            },
        )

