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
_raw_db_url = os.environ.get("TWMI_DATABASE_URL", DEFAULT_DB_URL)
if _raw_db_url.startswith("postgres://"):
    _raw_db_url = _raw_db_url.replace("postgres://", "postgresql://", 1)
DATABASE_URL = _raw_db_url


class Base(DeclarativeBase):
    pass


connect_args = {"check_same_thread": False, "timeout": 30} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args, future=True)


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


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
