from __future__ import annotations

import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from app.api.routes import router
from app.core.config import settings
from app.core.registry import sync_custom_instruments_from_db
from app.core.security import SecurityHeadersAndRateLimitMiddleware
from app.db.database import SessionLocal, init_db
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
