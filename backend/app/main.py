from __future__ import annotations

import os
import threading
import time
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from app.api.routes import prewarm_hot_caches, router
from app.core.config import settings
from app.core.registry import sync_custom_instruments_from_db
from app.core.security import SecurityHeadersAndRateLimitMiddleware
from app.db.database import SessionLocal, init_db
from app.services.audit_telemetry_engine import record_http_telemetry
from app.services.market_ingestion import seed_instruments
from app.services.scheduler_engine import (
    bootstrap_cloud_database_if_empty_async,
    create_sqlite_hot_backup,
    start_background_scheduler,
    stop_background_scheduler,
)


init_db()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    with SessionLocal() as db:
        seed_instruments(db)
        sync_custom_instruments_from_db(db)
    if os.environ.get("TWMI_DISABLE_SCHEDULER", "0") != "1":
        bootstrap_cloud_database_if_empty_async()
        create_sqlite_hot_backup()
        start_background_scheduler()

        def _delayed_prewarm() -> None:
            # Delay prewarm slightly so Render Free Tier 0.1-vCPU startup prioritizes
            # incoming HTTP requests and Phase 0 bootstrap without SQLite contention
            time.sleep(6.0)
            prewarm_hot_caches()

        threading.Thread(target=_delayed_prewarm, daemon=True, name="twmi-cache-prewarm").start()
    try:
        yield
    finally:
        stop_background_scheduler()


app = FastAPI(
    title=settings.app_name,
    description=settings.app_subtitle,
    version=settings.app_version,
    lifespan=lifespan,
)


@app.middleware("http")
async def add_edge_cache_headers(request: Request, call_next):
    t0 = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception as exc:
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        record_http_telemetry(request.method, request.url.path, 500, elapsed_ms, str(exc))
        raise
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    record_http_telemetry(request.method, request.url.path, response.status_code, elapsed_ms)
    if request.method == "GET" and response.status_code == 200:
        if response.headers.get("X-TWMI-No-Cache") == "1" or "refresh=1" in str(request.url.query):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            return response
        p = request.url.path
        if any(
            p.startswith(prefix)
            for prefix in (
                "/api/v1/market/overview",
                "/api/v1/market/chart/",
                "/api/v1/market/compare",
                "/api/v1/predictions/featured-replays",
                "/api/v1/intelligence/feed",
                "/api/v1/verification/summary",
                "/api/v1/etf/",
                "/api/v1/events/",
            )
        ):
            response.headers.setdefault(
                "Cache-Control",
                "public, max-age=15, s-maxage=60, stale-while-revalidate=86400",
            )
    return response

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_origin_regex=r"https://.*\.(trycloudflare\.com|vercel\.app|pages\.dev|hf\.space|onrender\.com|up\.railway\.app)",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.add_middleware(GZipMiddleware, minimum_size=800)
app.add_middleware(SecurityHeadersAndRateLimitMiddleware)
app.include_router(router)


@app.api_route("/", methods=["GET", "HEAD"])
def root_probe() -> dict:
    return {"status": "ok", "service": settings.app_name, "docs": "/docs", "health": "/api/v1/health"}

