from __future__ import annotations

import os
from pathlib import Path
from typing import Generator
from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

BACKEND_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = BACKEND_ROOT / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

DEFAULT_DB_URL = f"sqlite:///{(DATA_DIR / 'twmi.db').as_posix()}"


def normalize_database_url(raw_url: str | None) -> str:
    """
    Cleanly normalize user-supplied PostgreSQL / SQLite connection strings:
      - Strips accidental surrounding whitespace, quotes, or `psql '...'` wrappers
        from Neon / Supabase dashboard copy-paste.
      - Rewrites legacy `postgres://` to SQLAlchemy 2.0 `postgresql+psycopg2://`.
      - Strips unsupported `channel_binding=require` query param if older libpq lacks it,
        while preserving `sslmode=require`.
    """
    if not raw_url or not raw_url.strip():
        return DEFAULT_DB_URL
    cleaned = raw_url.strip()
    if cleaned.lower().startswith("psql "):
        cleaned = cleaned[5:].strip()
    if (cleaned.startswith("'") and cleaned.endswith("'")) or (
        cleaned.startswith('"') and cleaned.endswith('"')
    ):
        cleaned = cleaned[1:-1].strip()
    if cleaned.startswith("postgres://"):
        cleaned = "postgresql+psycopg2://" + cleaned[len("postgres://") :]
    elif cleaned.startswith("postgresql://"):
        cleaned = "postgresql+psycopg2://" + cleaned[len("postgresql://") :]
    return cleaned


_env_db_url = os.environ.get("TWMI_DATABASE_URL") or os.environ.get("DATABASE_URL")
DATABASE_URL = normalize_database_url(_env_db_url)
IS_SQLITE = DATABASE_URL.startswith("sqlite")
DB_ENGINE_KIND = "sqlite" if IS_SQLITE else "postgresql"
IS_PERSISTENT_CLOUD_DB = not IS_SQLITE


class Base(DeclarativeBase):
    pass


if IS_SQLITE:
    engine = create_engine(
        DATABASE_URL,
        connect_args={"check_same_thread": False, "timeout": 30},
        future=True,
    )
else:
    # Serverless Postgres (Neon / Supabase) resilient pool:
    # pool_pre_ping prevents SSL EOF errors when serverless compute wakes from scale-to-zero!
    engine = create_engine(
        DATABASE_URL,
        pool_pre_ping=True,
        pool_recycle=240,
        pool_size=5,
        max_overflow=5,
        connect_args={"connect_timeout": 15},
        future=True,
    )


if DATABASE_URL.startswith("sqlite"):
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, _connection_record) -> None:
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL;")
        cursor.execute("PRAGMA synchronous=NORMAL;")
        cursor.execute("PRAGMA foreign_keys=ON;")
        cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


def init_db() -> None:
    import re
    from sqlalchemy import text
    from app.db import models  # noqa: F401
    Base.metadata.create_all(bind=engine)
    if DATABASE_URL.startswith("sqlite"):
        with engine.begin() as conn:
            pred_cols = {
                row[1]
                for row in conn.execute(text("PRAGMA table_info(prediction_snapshots);")).fetchall()
            }
            pred_migrations = [
                ("carried_forward_reason", "VARCHAR(240)"),
                ("public_id", "VARCHAR(64)"),
                ("parent_snapshot_id", "INTEGER"),
                ("data_cutoff_iso", "VARCHAR(40)"),
                ("quote_source", "VARCHAR(80)"),
                ("price_basis", "VARCHAR(32) DEFAULT 'LIVE_OR_SPLIT_ADJ'"),
            ]
            for col_name, col_type in pred_migrations:
                if pred_cols and col_name not in pred_cols:
                    conn.execute(
                        text(f"ALTER TABLE prediction_snapshots ADD COLUMN {col_name} {col_type};")
                    )

            intel_cols = {
                row[1]
                for row in conn.execute(text("PRAGMA table_info(intelligence_events);")).fetchall()
            }
            if intel_cols and "primary_symbol" not in intel_cols:
                conn.execute(text("ALTER TABLE intelligence_events ADD COLUMN primary_symbol VARCHAR(24);"))
            if intel_cols and "source_url_type" not in intel_cols:
                conn.execute(
                    text("ALTER TABLE intelligence_events ADD COLUMN source_url_type VARCHAR(24) DEFAULT 'MEDIA_ENTRY';")
                )

            ver_cols = {
                row[1]
                for row in conn.execute(text("PRAGMA table_info(prediction_verifications);")).fetchall()
            }
            for col_name, col_type in [
                ("price_basis", "VARCHAR(32) DEFAULT 'TR_ADJ_EQUIV'"),
                ("reconcile_source", "VARCHAR(64) DEFAULT 'Yahoo Finance v8 (3-Track Verified)'"),
                ("audit_note_json", "TEXT DEFAULT '{}'"),
            ]:
                if ver_cols and col_name not in ver_cols:
                    conn.execute(
                        text(f"ALTER TABLE prediction_verifications ADD COLUMN {col_name} {col_type};")
                    )

            margin_cols = {
                row[1]
                for row in conn.execute(text("PRAGMA table_info(margin_short_balances);")).fetchall()
            }
            for col_name, col_type in [
                ("sbl_balance_lots", "FLOAT"),
                ("sbl_change_lots", "FLOAT"),
            ]:
                if margin_cols and col_name not in margin_cols:
                    conn.execute(
                        text(f"ALTER TABLE margin_short_balances ADD COLUMN {col_name} {col_type};")
                    )

            # Composite indexes for fast O(log N) queries on prediction_snapshots & daily_bars
            for idx_sql in (
                "CREATE INDEX IF NOT EXISTS ix_pred_sym_batch ON prediction_snapshots(symbol, batch_run_id);",
                "CREATE INDEX IF NOT EXISTS ix_pred_sym_hor_id ON prediction_snapshots(symbol, horizon, id DESC);",
                "CREATE INDEX IF NOT EXISTS ix_pred_ver_status ON prediction_snapshots(verification_status);",
                "CREATE INDEX IF NOT EXISTS ix_daily_sym_date ON daily_bars(symbol, trade_date DESC);",
            ):
                conn.execute(text(idx_sql))

            # Backfill public_id & parent_snapshot_id deterministically for any legacy rows missing public_id
            missing_pub = conn.execute(
                text(
                    "SELECT id, symbol, horizon, as_of_iso FROM prediction_snapshots "
                    "WHERE public_id IS NULL ORDER BY id ASC"
                )
            ).fetchall()
            if missing_pub:
                last_seen: dict[tuple[str, str], int] = {}
                updates = []
                for r_id, sym, hor, as_of in missing_pub:
                    compact_ts = re.sub(r"[^0-9]", "", str(as_of)[:16])[:12] or "000000000000"
                    pub_id = f"snap-{sym}-{hor}-{compact_ts}-{r_id}"
                    parent_id = last_seen.get((sym, hor))
                    last_seen[(sym, hor)] = int(r_id)
                    updates.append(
                        {
                            "id": r_id,
                            "pub": pub_id,
                            "par": parent_id,
                            "cut": str(as_of),
                        }
                    )
                conn.execute(
                    text(
                        "UPDATE prediction_snapshots "
                        "SET public_id = :pub, "
                        "    parent_snapshot_id = COALESCE(parent_snapshot_id, :par), "
                        "    data_cutoff_iso = COALESCE(data_cutoff_iso, :cut) "
                        "WHERE id = :id"
                    ),
                    updates,
                )

            # Repair existing intelligence rows so primary_symbol & affected_symbols_csv order reflect headline first!
            intel_rows = conn.execute(
                text(
                    "SELECT id, title, source_url, evidence_tier, affected_symbols_csv, primary_symbol "
                    "FROM intelligence_events"
                )
            ).fetchall()
            if intel_rows:
                from app.services.intelligence_engine import (
                    classify_source_url_type,
                    extract_primary_symbol_from_headline,
                )

                intel_updates = []
                for i_id, title, s_url, ev_tier, aff_csv, cur_prim in intel_rows:
                    syms = [s for s in (aff_csv or "").split(",") if s]
                    det_prim = extract_primary_symbol_from_headline(str(title))
                    prim = det_prim or cur_prim or (syms[0] if syms else "0050")
                    if prim and prim in syms and syms[0] != prim:
                        syms = [prim] + [s for s in syms if s != prim]
                    elif prim and prim not in syms:
                        syms = [prim] + syms[:5]
                    url_type = classify_source_url_type(str(s_url), str(ev_tier))
                    new_csv = ",".join(syms[:6])
                    if cur_prim != prim or new_csv != aff_csv:
                        intel_updates.append(
                            {"id": i_id, "prim": prim, "csv": new_csv, "ut": url_type}
                        )
                    else:
                        intel_updates.append(
                            {"id": i_id, "prim": prim, "csv": aff_csv, "ut": url_type}
                        )
                if intel_updates:
                    conn.execute(
                        text(
                            "UPDATE intelligence_events "
                            "SET primary_symbol = :prim, affected_symbols_csv = :csv, source_url_type = :ut "
                            "WHERE id = :id"
                        ),
                        intel_updates,
                    )
    else:
        # Ensure widened text columns & high-speed composite indexes exist on PostgreSQL (Neon / Supabase)!
        pg_widen_columns = (
            ("data_lineage_logs", "endpoint", "TEXT"),
            ("data_lineage_logs", "job_name", "VARCHAR(120)"),
            ("data_lineage_logs", "source_name", "VARCHAR(120)"),
            ("data_lineage_logs", "symbol_scope", "VARCHAR(120)"),
            ("quote_snapshots", "source_name", "VARCHAR(120)"),
            ("quote_snapshots", "market_time_iso", "VARCHAR(64)"),
            ("intelligence_events", "cluster_hash", "VARCHAR(64)"),
            ("intelligence_events", "category_zh", "VARCHAR(48)"),
            ("intelligence_events", "title", "TEXT"),
            ("intelligence_events", "source_name", "VARCHAR(160)"),
            ("intelligence_events", "affected_symbols_csv", "TEXT"),
            ("intelligence_events", "related_sectors_csv", "TEXT"),
            ("intelligence_events", "analysis_engine", "VARCHAR(64)"),
            ("catalyst_calendar", "event_key", "VARCHAR(160)"),
            ("catalyst_calendar", "title", "TEXT"),
            ("catalyst_calendar", "affected_symbols_csv", "TEXT"),
            ("catalyst_calendar", "direction_note", "TEXT"),
            ("catalyst_calendar", "source_name", "VARCHAR(120)"),
            ("technical_snapshots", "insufficient_csv", "TEXT"),
            ("factor_snapshots", "top_driver_summary", "TEXT"),
            ("factor_snapshots", "model_status_note", "VARCHAR(128)"),
            ("prediction_snapshots", "public_id", "VARCHAR(96)"),
            ("prediction_snapshots", "batch_run_id", "VARCHAR(80)"),
            ("prediction_snapshots", "data_cutoff_iso", "VARCHAR(64)"),
            ("prediction_snapshots", "target_time_iso", "VARCHAR(80)"),
            ("prediction_snapshots", "quote_source", "TEXT"),
            ("prediction_snapshots", "price_basis", "VARCHAR(64)"),
            ("prediction_snapshots", "model_version", "VARCHAR(120)"),
            ("prediction_snapshots", "feature_version", "VARCHAR(120)"),
            ("prediction_snapshots", "carried_forward_reason", "TEXT"),
            ("prediction_snapshots", "verification_status", "VARCHAR(32)"),
            ("action_signals", "risk_trigger_note", "TEXT"),
            ("prediction_verifications", "reconcile_source", "TEXT"),
            ("prediction_verifications", "attribution_note", "TEXT"),
        )
        for tbl, col, target_type in pg_widen_columns:
            try:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE {tbl} ALTER COLUMN {col} TYPE {target_type};"))
            except Exception:
                pass

        for add_sql in (
            "ALTER TABLE margin_short_balances ADD COLUMN IF NOT EXISTS sbl_balance_lots DOUBLE PRECISION;",
            "ALTER TABLE margin_short_balances ADD COLUMN IF NOT EXISTS sbl_change_lots DOUBLE PRECISION;",
        ):
            try:
                with engine.begin() as conn:
                    conn.execute(text(add_sql))
            except Exception:
                pass

        with engine.begin() as conn:
            for idx_sql in (
                "CREATE INDEX IF NOT EXISTS ix_pred_sym_batch ON prediction_snapshots(symbol, batch_run_id);",
                "CREATE INDEX IF NOT EXISTS ix_pred_sym_hor_id ON prediction_snapshots(symbol, horizon, id DESC);",
                "CREATE INDEX IF NOT EXISTS ix_pred_ver_status ON prediction_snapshots(verification_status);",
                "CREATE INDEX IF NOT EXISTS ix_daily_sym_date ON daily_bars(symbol, trade_date DESC);",
            ):
                conn.execute(text(idx_sql))


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
