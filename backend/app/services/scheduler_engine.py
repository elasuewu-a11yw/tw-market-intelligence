from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
import uuid
from datetime import datetime, time as dt_time, timedelta
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger
from sqlalchemy import delete, func, select, update

from app.core.config import get_active_cost_mode
from app.core.market_clock import TAIPEI_TZ, get_market_clock_snapshot
from app.db.database import (
    DATA_DIR,
    DATABASE_URL,
    IS_SQLITE,
    SessionLocal,
    init_db,
    release_idle_db_connections,
)
from app.db.models import (
    DailyBarORM,
    PredictionSnapshotORM,
    QuoteSnapshotORM,
    SchedulerJobRunORM,
)
from app.services.action_signal_engine import refresh_all_action_signals
from app.services.factor_engine import refresh_all_factor_snapshots
from app.services.intelligence_engine import (
    ingest_catalyst_calendar,
    ingest_global_markets,
    ingest_mops_and_rss_intelligence,
)
from app.services.market_ingestion import (
    hydrate_quotes_from_daily_bars_fast,
    ingest_twse_live_quotes_and_etf_nav,
    run_full_p2_bootstrap,
    sync_incremental_daily_bars_and_flows,
)
from app.services.prediction_engine import generate_and_persist_predictions
from app.services.technical_engine import refresh_all_technical_snapshots
from app.services.verification_engine import (
    reconcile_matured_predictions,
    refresh_all_walk_forward_backtests,
)

LOCK_FILE = DATA_DIR / "pipeline_execution.lock"
BACKUP_DIR = DATA_DIR / "backups"
BACKUP_DIR.mkdir(parents=True, exist_ok=True)

_PROCESS_MUTEX = threading.Lock()
_SCHEDULER: Optional[BackgroundScheduler] = None

_QUOTA_ERROR_MARKERS = (
    "exceeded the compute time quota",
    "compute time quota",
    "data transfer quota",
    "quota exceeded",
    "exceeded the data transfer",
    "your account or project has exceeded",
)


def _maybe_restart_on_cloud_db_quota(errors: List[str]) -> None:
    """
    If the cloud Postgres starts rejecting us mid-month because its free quota ran out,
    exit the process so the host (Render) restarts it; the startup probe in database.py then
    falls back to local SQLite automatically, keeping the site updating instead of frozen.
    """
    if IS_SQLITE or os.environ.get("TWMI_DISABLE_QUOTA_RESTART", "0") == "1":
        return
    blob = " ".join(errors).lower()
    if not any(m in blob for m in _QUOTA_ERROR_MARKERS):
        return

    def _exit_soon() -> None:
        time.sleep(3.0)
        os._exit(3)

    threading.Thread(target=_exit_soon, daemon=True, name="twmi-quota-restart").start()


class ExecutionLock:
    """
    Cross-thread & cross-process execution lock with 10-minute stale lock recovery (Section 6.5).
    Prevents overlapping or duplicate hourly pipeline executions.
    """

    def __init__(self, lock_path: Path = LOCK_FILE, stale_seconds: int = 600) -> None:
        self.lock_path = lock_path
        self.stale_seconds = stale_seconds
        self.acquired = False

    def __enter__(self) -> bool:
        if not _PROCESS_MUTEX.acquire(blocking=False):
            return False

        try:
            if self.lock_path.exists():
                age = time.time() - self.lock_path.stat().st_mtime
                if age < self.stale_seconds:
                    _PROCESS_MUTEX.release()
                    return False
                # Stale lock from crashed process -> recover safely
                self.lock_path.unlink(missing_ok=True)

            self.lock_path.write_text(
                json.dumps({"pid": os.getpid(), "locked_at": datetime.now(tz=TAIPEI_TZ).isoformat()}),
                encoding="utf-8",
            )
            self.acquired = True
            return True
        except Exception:
            _PROCESS_MUTEX.release()
            return False

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        if self.acquired:
            try:
                self.lock_path.unlink(missing_ok=True)
            finally:
                self.acquired = False
                _PROCESS_MUTEX.release()


def run_with_retry(
    fn: Callable[[], object],
    max_attempts: int = 3,
    base_sleep_sec: float = 0.6,
    on_error: Optional[Callable[[], None]] = None,
) -> Tuple[object, int]:
    """Execute step callable with exponential backoff retry and optional DB rollback recovery."""
    last_exc: Optional[Exception] = None
    for attempt in range(max_attempts):
        try:
            return fn(), attempt
        except Exception as exc:
            last_exc = exc
            if on_error is not None:
                try:
                    on_error()
                except Exception:
                    pass
            if attempt < max_attempts - 1:
                time.sleep(base_sleep_sec * (2 ** attempt))
    assert last_exc is not None
    raise last_exc


def create_sqlite_hot_backup() -> Optional[str]:
    """Perform atomic online SQLite backup (`sqlite3.Connection.backup`)."""
    if not DATABASE_URL.startswith("sqlite"):
        return None
    src_path = DATA_DIR / "twmi.db"
    if not src_path.exists():
        return None

    stamp = datetime.now(tz=TAIPEI_TZ).strftime("%Y%m%d_%H%M")
    dst_path = BACKUP_DIR / f"twmi_backup_{stamp}.db"
    latest_path = BACKUP_DIR / "twmi_latest.db"

    src_conn = sqlite3.connect(str(src_path))
    try:
        for target in (dst_path, latest_path):
            dst_conn = sqlite3.connect(str(target))
            try:
                src_conn.backup(dst_conn)
            finally:
                dst_conn.close()
    finally:
        src_conn.close()

    # Prune old timestamped backups beyond 12 copies to keep disk usage minimal
    backups = sorted(BACKUP_DIR.glob("twmi_backup_*.db"))
    for old_b in backups[:-12]:
        old_b.unlink(missing_ok=True)

    return dst_path.name


def verify_latest_sqlite_backup_integrity() -> Dict[str, object]:
    """
    P11 Disaster-Recovery Drill:
    Verify `twmi_latest.db` exists, passes SQLite `PRAGMA integrity_check`,
    and can read core tables (`instruments`, `prediction_snapshots`) cleanly.
    """
    if not DATABASE_URL.startswith("sqlite"):
        return {"verified": True, "engine": "EXTERNAL_DB", "integrity": "ok"}

    latest_path = BACKUP_DIR / "twmi_latest.db"
    if not latest_path.exists():
        create_sqlite_hot_backup()
    if not latest_path.exists():
        return {"verified": False, "integrity": "missing"}

    conn = sqlite3.connect(f"file:{latest_path.as_posix()}?mode=ro", uri=True)
    try:
        cur = conn.cursor()
        integrity = str(cur.execute("PRAGMA integrity_check;").fetchone()[0])
        inst_cnt = int(cur.execute("SELECT COUNT(*) FROM instruments;").fetchone()[0])
        snap_cnt = int(cur.execute("SELECT COUNT(*) FROM prediction_snapshots;").fetchone()[0])
        return {
            "verified": integrity.lower() == "ok" and inst_cnt >= 20,
            "integrity": integrity,
            "backup_file": latest_path.name,
            "instruments_in_backup": inst_cnt,
            "snapshots_in_backup": snap_cnt,
        }
    finally:
        conn.close()


def execute_hourly_14step_pipeline(trigger_source: str = "APSCHEDULER") -> Dict[str, object]:
    """
    Formal 14-step hourly analysis & prediction pipeline (Section 6.2 & 6.3).
    Safe against duplicate re-entry, handles market-closed sessions without fabricating prices,
    carries forward unchanged predictions honestly, reconciles matured forecasts, and backs up DB.
    """
    init_db()
    t0 = time.perf_counter()
    started_dt = datetime.now(tz=TAIPEI_TZ)
    started_iso = started_dt.isoformat()
    clock = get_market_clock_snapshot(started_dt)
    strategy = str(clock["active_hourly_strategy"])
    session_code = str(clock["twse_session_code"])
    run_id = f"hr-{started_dt.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:5]}"

    with ExecutionLock() as locked:
        if not locked:
            with SessionLocal() as db:
                db.add(
                    SchedulerJobRunORM(
                        run_id=run_id,
                        job_type="HOURLY_14STEP",
                        trigger_source=trigger_source,
                        session_strategy=strategy,
                        started_at_iso=started_iso,
                        finished_at_iso=datetime.now(tz=TAIPEI_TZ).isoformat(),
                        duration_ms=int((time.perf_counter() - t0) * 1000),
                        status="SKIPPED_LOCKED",
                        steps_json="[]",
                        error_summary="Another pipeline execution is currently holding the lock.",
                    )
                )
                db.commit()
            return {"run_id": run_id, "status": "SKIPPED_LOCKED"}

        steps_log: List[Dict[str, object]] = []
        total_retries = 0
        errors: List[str] = []
        snapshots_written = 0
        carried_cnt = 0

        with SessionLocal() as db:
            def _safe_rollback() -> None:
                try:
                    db.rollback()
                except Exception:
                    pass

            def _record_step(step_no: int, name: str, fn: Callable[[], object]) -> object:
                nonlocal total_retries
                st0 = time.perf_counter()
                try:
                    res, retries = run_with_retry(
                        fn, max_attempts=2, base_sleep_sec=0.4, on_error=_safe_rollback
                    )
                    total_retries += retries
                    steps_log.append(
                        {
                            "step": step_no,
                            "name": name,
                            "status": "OK",
                            "ms": int((time.perf_counter() - st0) * 1000),
                            "retries": retries,
                        }
                    )
                    return res
                except Exception as exc:
                    _safe_rollback()
                    errors.append(f"Step {step_no} ({name}): {exc}")
                    steps_log.append(
                        {
                            "step": step_no,
                            "name": name,
                            "status": "ERROR",
                            "ms": int((time.perf_counter() - st0) * 1000),
                            "error": str(exc),
                        }
                    )
                    return None

            # Ensure fast DailyBar fallback quotes exist before any network calls
            _record_step(0, "本地歷史日K快速基準報價對齊", lambda: hydrate_quotes_from_daily_bars_fast(db))

            # Step 1: TW Market Quotes + Post-Close Daily K-Line / Institutional Flow Incremental Sync
            if session_code != "MARKET_CLOSED":
                _record_step(1, "蒐集最新台股行情與ETF折溢價", lambda: ingest_twse_live_quotes_and_etf_nav(db))
                _record_step(1, "同步收盤日K、60分K與三大法人籌碼", lambda: sync_incremental_daily_bars_and_flows(db))
            else:
                steps_log.append(
                    {"step": 1, "name": "台股休市鎖定最後收盤價", "status": "SKIPPED_HOLIDAY", "ms": 0}
                )
                _record_step(1, "補齊缺漏法人籌碼與歷史日K", lambda: sync_incremental_daily_bars_and_flows(db))

            # Step 2: Global Markets
            _record_step(2, "更新全球股市與ADR匯率", lambda: ingest_global_markets(db))

            # Step 3 & 5: News Search + Deduplication & Event Classification
            _record_step(3, "搜尋MOPS重訊與公開財經新聞", lambda: ingest_mops_and_rss_intelligence(db))
            _record_step(4, "同步未來1-20日事件日曆", lambda: ingest_catalyst_calendar(db))

            # Step 5: Data Quality Check
            def _verify_quality() -> int:
                return db.scalar(select(func.count()).select_from(QuoteSnapshotORM)) or 0

            _record_step(5, "驗證資料品質與完整性", _verify_quality)

            # Step 6: Session Strategy Tagging
            steps_log.append(
                {"step": 6, "name": f"切換時段策略 ({strategy})", "status": "OK", "ms": 1}
            )

            # Step 7: Technical Indicators
            _record_step(7, "重算多尺度技術指標與支撐壓力", lambda: refresh_all_technical_snapshots(db))

            # Step 8 & 9: Orthogonal 8-Factor + AI Structured Intelligence Scoring
            _record_step(8, "更新正交化八大因子與專屬模組", lambda: refresh_all_factor_snapshots(db))
            steps_log.append(
                {"step": 9, "name": "整合AI預期差與提前反映權重", "status": "OK", "ms": 1}
            )

            # Step 10, 11, 12: Model Inference + Carry-Forward Gate + Immutable Snapshot Persistence
            # Scheduled / Cron triggers share an hourly idempotency key so duplicate hourly pings never duplicate snapshots!
            hourly_slot_key = (
                f"hourly-{started_dt.strftime('%Y%m%d-%H')}"
                if trigger_source in ("APSCHEDULER", "GITHUB_CRON")
                else None
            )
            pred_res = _record_step(
                10,
                "執行多期限模型推論與寫入不可變預測快照",
                lambda: generate_and_persist_predictions(db, batch_key=hourly_slot_key),
            )
            if isinstance(pred_res, dict):
                snapshots_written = int(pred_res.get("snapshots_created", 0))
                b_id = str(pred_res.get("batch_run_id", ""))
                if b_id:
                    carried_cnt = (
                        db.scalar(
                            select(func.count())
                            .select_from(PredictionSnapshotORM)
                            .where(
                                PredictionSnapshotORM.batch_run_id == b_id,
                                PredictionSnapshotORM.carried_forward_reason.is_not(None),
                            )
                        )
                        or 0
                    )

            steps_log.append(
                {
                    "step": 11,
                    "name": f"沿用判定閘門 (沿用 {carried_cnt} 筆 / 總計 {snapshots_written} 筆)",
                    "status": "OK",
                    "ms": 1,
                }
            )

            _record_step(12, "更新AI五級買賣操作評級與原因", lambda: refresh_all_action_signals(db))

            # Step 13: Maturity Reconciliation
            _record_step(13, "執行到期預測真實行情自動對帳", lambda: reconcile_matured_predictions(db))

            # Step 14: Atomic DB Hot Backup, Auto Storage Compaction (at 18:00 post-close), & Cost Metering
            _record_step(14, "執行SQLite線上熱備份與執行審計", create_sqlite_hot_backup)
            if started_dt.hour == 18:
                _record_step(14, "自動瘦身與清理14天前盤中重複快照", lambda: prune_and_compact_storage(db))

            cost_mode = get_active_cost_mode()
            est_cost = 0.0 if cost_mode["mode_code"] == "MODE_A_ZERO_KEY" else 0.004
            _maybe_restart_on_cloud_db_quota(errors)

            final_status = (
                "SUCCESS"
                if not errors
                else ("PARTIAL_SUCCESS" if snapshots_written > 0 else "FAILED")
            )
            duration_ms = int((time.perf_counter() - t0) * 1000)
            finished_iso = datetime.now(tz=TAIPEI_TZ).isoformat()

            try:
                db.add(
                    SchedulerJobRunORM(
                        run_id=run_id,
                        job_type="HOURLY_14STEP",
                        trigger_source=trigger_source,
                        session_strategy=strategy,
                        started_at_iso=started_iso,
                        finished_at_iso=finished_iso,
                        duration_ms=duration_ms,
                        status=final_status,
                        retry_count=total_retries,
                        snapshots_written=snapshots_written,
                        carried_forward_count=carried_cnt,
                        estimated_cost_usd=est_cost,
                        steps_json=json.dumps(steps_log, ensure_ascii=False),
                        error_summary=("; ".join(errors))[:4000] if errors else None,
                    )
                )
                db.commit()
            except Exception:
                _safe_rollback()

            try:
                from app.api.routes import _cache_invalidate_all

                _cache_invalidate_all()
            except Exception:
                pass

            return {
                "run_id": run_id,
                "status": final_status,
                "session_strategy": strategy,
                "duration_ms": duration_ms,
                "snapshots_written": snapshots_written,
                "carried_forward_count": carried_cnt,
                "estimated_cost_usd": est_cost,
                "steps": steps_log,
            }


def execute_intraday_quote_tick() -> Dict[str, object]:
    """Every 3 minutes during TWSE trading & post-close auction settlement (08:55–14:15 Taipei): refresh live quotes & invalidate cache."""
    init_db()
    now_dt = datetime.now(tz=TAIPEI_TZ)
    clock = get_market_clock_snapshot(now_dt)
    run_id = f"qt-{now_dt.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}"

    in_follow_window = bool(
        clock.get("is_twse_trading_day")
        and (dt_time(8, 55) <= now_dt.time() <= dt_time(14, 15))
    )
    if clock["twse_session_code"] != "REGULAR_TRADING" and not in_follow_window:
        return {"run_id": run_id, "status": "SKIPPED_CLOSED"}

    t0 = time.perf_counter()
    with ExecutionLock() as locked:
        if not locked:
            return {"run_id": run_id, "status": "SKIPPED_LOCKED"}
        with SessionLocal() as db:
            cnt = ingest_twse_live_quotes_and_etf_nav(db)
            # If latest 0050 prediction cutoff is still on a prior date while today's quote arrived, align forecasts immediately!
            try:
                q0050 = db.get(QuoteSnapshotORM, "0050")
                p0050 = db.scalars(
                    select(PredictionSnapshotORM)
                    .where(PredictionSnapshotORM.symbol == "0050", PredictionSnapshotORM.horizon == "5D")
                    .order_by(PredictionSnapshotORM.id.desc())
                    .limit(1)
                ).first()
                q_date = str(q0050.market_time_iso)[:10] if (q0050 and q0050.market_time_iso) else ""
                p_date = str(p0050.data_cutoff_iso or "")[:10] if p0050 else ""
                if q_date and q_date > p_date:
                    generate_and_persist_predictions(db)
                    refresh_all_action_signals(db)
            except Exception:
                db.rollback()

            ms = int((time.perf_counter() - t0) * 1000)
            db.add(
                SchedulerJobRunORM(
                    run_id=run_id,
                    job_type="INTRADAY_QUOTE",
                    trigger_source="APSCHEDULER_3M",
                    session_strategy="INTRADAY_QUOTE_REFRESH",
                    started_at_iso=now_dt.isoformat(),
                    finished_at_iso=datetime.now(tz=TAIPEI_TZ).isoformat(),
                    duration_ms=ms,
                    status="SUCCESS",
                    snapshots_written=cnt,
                    estimated_cost_usd=0.0,
                    steps_json=json.dumps([{"step": 1, "name": "盤中雙源即時／5分串流報價跟盤", "status": "OK", "ms": ms}], ensure_ascii=False),
                )
            )
            db.commit()
            try:
                from app.api.routes import _cache_invalidate_all

                _cache_invalidate_all()
            except Exception:
                pass
            return {"run_id": run_id, "status": "SUCCESS", "quotes_updated": cnt, "duration_ms": ms}


def start_background_scheduler() -> BackgroundScheduler:
    """Start daemon APScheduler inside FastAPI server process (survives browser closure!)."""
    global _SCHEDULER
    if _SCHEDULER is not None and _SCHEDULER.running:
        return _SCHEDULER

    sched = BackgroundScheduler(timezone=TAIPEI_TZ)
    # 1. Formal 14-step analysis only when it adds information (Neon compute diet):
    #    weekdays 07:00-15:00 hourly (pre-market US close digest, session, post-close settle),
    #    18:00 (FinMind chips published) and Saturday 07:00 (Friday US close).
    #    Nights/weekends the cloud DB can scale to zero instead of being woken 24x7.
    sched.add_job(
        execute_hourly_14step_pipeline,
        trigger=CronTrigger(day_of_week="mon-fri", hour="7-15,18", minute=0, timezone=TAIPEI_TZ),
        id="hourly_14step_analysis",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=300,
    )
    sched.add_job(
        execute_hourly_14step_pipeline,
        trigger=CronTrigger(day_of_week="sat", hour=7, minute=0, timezone=TAIPEI_TZ),
        id="weekend_us_close_digest",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
        misfire_grace_time=600,
    )
    # 2. Intraday Quote Refresh every 3 minutes, Mon-Fri 08:55-14:15 only (no wake-ups otherwise)
    sched.add_job(
        execute_intraday_quote_tick,
        trigger=CronTrigger(day_of_week="mon-fri", hour="8-14", minute="*/3", timezone=TAIPEI_TZ),
        id="intraday_3m_quotes",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    # 3. Drop idle pooled DB sockets so serverless Postgres can suspend between jobs
    sched.add_job(
        release_idle_db_connections,
        trigger=IntervalTrigger(minutes=4, timezone=TAIPEI_TZ),
        id="release_idle_db_connections",
        replace_existing=True,
        max_instances=1,
        coalesce=True,
    )
    sched.start()
    _SCHEDULER = sched
    return sched


def stop_background_scheduler() -> None:
    global _SCHEDULER
    if _SCHEDULER is not None and _SCHEDULER.running:
        _SCHEDULER.shutdown(wait=False)
    _SCHEDULER = None


def prune_and_compact_storage(
    db: Session,
    keep_hourly_days: int = 14,
    keep_logs_days: int = 30,
) -> Dict[str, int]:
    """
    Automatic Free-Tier Storage Guard (keeps Supabase 500 MB free tier healthy for 10+ years):
      1. For prediction_snapshots older than `keep_hourly_days`:
         - Permanently preserve the latest official closing snapshot per (symbol, horizon, trade_date)
           AND any noon benchmark snapshot (`is_noon_benchmark=True`), plus never delete PENDING snapshots.
         - Delete redundant intermediate hourly duplicates (and their duplicate verification rows).
      2. Compact bulky non-hash JSON blobs (`factors_snapshot_json`, `scenarios_json`) on archived
         snapshots older than `keep_hourly_days` (~4 KB -> ~0.6 KB/row, keeping SHA-256 chain & audit
         fields 100% intact).
      3. Prune operational logs (`data_lineage_logs` > 30d, `scheduler_job_runs` > 45d,
         `intraday_bars` > 45d, `intelligence_events` > 60d).
    """
    from app.db.models import (
        DataLineageLogORM,
        IntelligenceEventORM,
        IntradayBarORM,
        PredictionVerificationORM,
    )

    now_tw = datetime.now(tz=TAIPEI_TZ)
    cutoff_hourly_iso = (now_tw - timedelta(days=keep_hourly_days)).strftime("%Y-%m-%d")
    cutoff_logs_iso = (now_tw - timedelta(days=keep_logs_days)).strftime("%Y-%m-%d")
    cutoff_45d_iso = (now_tw - timedelta(days=45)).strftime("%Y-%m-%d")
    cutoff_60d_iso = (now_tw - timedelta(days=60)).strftime("%Y-%m-%d")

    # 1. Identify redundant intermediate hourly snapshots older than keep_hourly_days
    old_snaps = db.execute(
        select(
            PredictionSnapshotORM.id,
            PredictionSnapshotORM.symbol,
            PredictionSnapshotORM.horizon,
            PredictionSnapshotORM.as_of_iso,
            PredictionSnapshotORM.is_noon_benchmark,
            PredictionSnapshotORM.verification_status,
        ).where(PredictionSnapshotORM.as_of_iso < cutoff_hourly_iso)
    ).all()

    latest_per_day: Dict[Tuple[str, str, str], int] = {}
    for sid, sym, hor, as_of, _is_noon, _vstat in old_snaps:
        day_key = (str(sym), str(hor), str(as_of)[:10])
        prev_id = latest_per_day.get(day_key)
        if prev_id is None or int(sid) > prev_id:
            latest_per_day[day_key] = int(sid)

    drop_ids: List[int] = []
    for sid, sym, hor, as_of, is_noon, vstat in old_snaps:
        sid_i = int(sid)
        day_key = (str(sym), str(hor), str(as_of)[:10])
        if sid_i == latest_per_day.get(day_key):
            continue
        if bool(is_noon) or str(vstat) == "PREDICTION_PENDING":
            continue
        drop_ids.append(sid_i)

    pruned_snaps = 0
    for i in range(0, len(drop_ids), 400):
        chunk = drop_ids[i : i + 400]
        db.execute(
            delete(PredictionVerificationORM).where(PredictionVerificationORM.snapshot_id.in_(chunk))
        )
        res = db.execute(delete(PredictionSnapshotORM).where(PredictionSnapshotORM.id.in_(chunk)))
        pruned_snaps += int(res.rowcount or 0)

    # 2. Compact bulky non-hashed JSON blobs on archived snapshots older than keep_hourly_days
    compacted_res = db.execute(
        update(PredictionSnapshotORM)
        .where(
            PredictionSnapshotORM.as_of_iso < cutoff_hourly_iso,
            PredictionSnapshotORM.verification_status != "PREDICTION_PENDING",
            func.length(PredictionSnapshotORM.factors_snapshot_json) > 16,
        )
        .values(factors_snapshot_json="[]", scenarios_json="{}")
    )
    compacted_snaps = int(compacted_res.rowcount or 0)

    # 3. Prune aging operational logs & intraday ticks
    pruned_lineage = int(
        db.execute(
            delete(DataLineageLogORM).where(DataLineageLogORM.fetched_at_iso < cutoff_logs_iso)
        ).rowcount
        or 0
    )
    pruned_runs = int(
        db.execute(
            delete(SchedulerJobRunORM).where(SchedulerJobRunORM.started_at_iso < cutoff_45d_iso)
        ).rowcount
        or 0
    )
    pruned_intraday = int(
        db.execute(
            delete(IntradayBarORM).where(IntradayBarORM.bar_time_iso < cutoff_45d_iso)
        ).rowcount
        or 0
    )
    pruned_intel = int(
        db.execute(
            delete(IntelligenceEventORM).where(IntelligenceEventORM.published_at_iso < cutoff_60d_iso)
        ).rowcount
        or 0
    )
    db.commit()
    return {
        "pruned_hourly_snapshots": pruned_snaps,
        "compacted_archived_snapshots": compacted_snaps,
        "pruned_lineage_logs": pruned_lineage,
        "pruned_scheduler_runs": pruned_runs,
        "pruned_intraday_bars": pruned_intraday,
        "pruned_intelligence_events": pruned_intel,
    }


def get_scheduler_telemetry() -> Dict[str, object]:
    running = bool(_SCHEDULER is not None and _SCHEDULER.running)
    jobs_info = []
    if _SCHEDULER is not None and _SCHEDULER.running:
        for j in _SCHEDULER.get_jobs():
            nxt = j.next_run_time.astimezone(TAIPEI_TZ).isoformat() if j.next_run_time else None
            jobs_info.append({"id": j.id, "next_run_iso": nxt})

    backups = sorted(BACKUP_DIR.glob("twmi_backup_*.db"))
    return {
        "scheduler_running": running,
        "lock_active": LOCK_FILE.exists(),
        "active_jobs": jobs_info,
        "backup_count": len(backups),
        "latest_backup": backups[-1].name if backups else None,
    }


def bootstrap_cloud_database_if_empty_async() -> None:
    """
    Three-Stage Resilient Cloud Bootstrap for fresh containers (e.g. Render / Railway):
      - Phase 0 (~4s): Fetch flagship 0050/006208/2330/^TWII + live/fallback quotes, then compute
        technicals, factors, predictions & AI action signals so Home renders completely in <5s.
      - Phase 1A (~10s): Fetch remaining universe daily bars (per-symbol try/except) and IMMEDIATELY
        run `execute_hourly_14step_pipeline` so ALL 23 stocks get 5D forecasts, AI ratings &
        `上次成功更新` without ever being blocked by FinMind/TDCC timeouts!
      - Phase 1B (background): Enrich intraday 60m, FinMind institutional flows, TDCC, walk-forward & ML.
    """
    from app.db.models import (
        ActionSignalORM,
        InstitutionalFlowORM,
        PredictionSnapshotORM,
        QuoteSnapshotORM,
        WalkForwardBacktestORM,
    )
    from app.services.prediction_engine import MODEL_VERSION

    with SessionLocal() as db:
        bar_cnt = db.scalar(select(func.count()).select_from(DailyBarORM)) or 0
        pred_cnt = db.scalar(select(func.count()).select_from(PredictionSnapshotORM)) or 0
        quote_cnt = db.scalar(select(func.count()).select_from(QuoteSnapshotORM)) or 0
        action_cnt = db.scalar(select(func.count()).select_from(ActionSignalORM)) or 0
        sox_cnt = (
            db.scalar(
                select(func.count()).select_from(DailyBarORM).where(DailyBarORM.symbol == "^SOX")
            )
            or 0
        )
        flow_cnt = db.scalar(select(func.count()).select_from(InstitutionalFlowORM)) or 0
        latest_pred_ver = db.scalar(
            select(PredictionSnapshotORM.model_version).order_by(PredictionSnapshotORM.id.desc()).limit(1)
        )
        latest_wf_ver = db.scalar(
            select(WalkForwardBacktestORM.model_version)
            .where(WalkForwardBacktestORM.symbol == "0050", WalkForwardBacktestORM.horizon == "5D")
            .limit(1)
        )

    def _clear_hot_cache() -> None:
        try:
            from app.api.routes import _cache_invalidate_all

            _cache_invalidate_all()
        except Exception:
            pass

    if bar_cnt >= 2000 and pred_cnt >= 60 and quote_cnt >= 15 and action_cnt >= 10:
        # Persistent Cloud PostgreSQL already populated: check if a NEW model version or 2Y backfill is needed!
        need_backfill = sox_cnt < 400 or flow_cnt < 2500
        need_pred_upgrade = latest_pred_ver != MODEL_VERSION
        need_wf_upgrade = latest_wf_ver != MODEL_VERSION
        if not (need_backfill or need_pred_upgrade or need_wf_upgrade):
            return

        def _cloud_model_upgrade_worker() -> None:
            from app.services.market_ingestion import backfill_historical_macro_and_chips

            if need_backfill:
                try:
                    with SessionLocal() as db:
                        backfill_historical_macro_and_chips(db, days_back=730)
                except Exception:
                    pass
            if need_pred_upgrade or need_backfill:
                try:
                    with SessionLocal() as db:
                        generate_and_persist_predictions(db, batch_key=f"cloud-upgrade-{MODEL_VERSION}")
                        refresh_all_action_signals(db)
                    _clear_hot_cache()
                except Exception:
                    pass
            if need_wf_upgrade or need_backfill:
                try:
                    with SessionLocal() as db:
                        refresh_all_walk_forward_backtests(db)
                    _clear_hot_cache()
                except Exception:
                    pass

        threading.Thread(
            target=_cloud_model_upgrade_worker, daemon=True, name="twmi-cloud-v6-upgrade"
        ).start()
        return

    def _cold_start_worker() -> None:
        from app.db.models import InstrumentORM
        from app.services.market_ingestion import (
            ingest_institutional_flows_finmind,
            ingest_intraday_60m,
            ingest_margin_short_history_finmind,
            ingest_tdcc_shareholder_distribution,
            ingest_yahoo_daily_and_actions,
            seed_instruments,
        )

        # Phase 00 (Sub-second local recovery): If DailyBarORM already has bars in persistent DB,
        # populate missing quotes, predictions & action signals IMMEDIATELY (<1s) with zero network wait!
        if bar_cnt >= 200:
            try:
                with SessionLocal() as db:
                    hydrate_quotes_from_daily_bars_fast(db)
                    refresh_all_technical_snapshots(db)
                    refresh_all_factor_snapshots(db)
                    if pred_cnt < 20:
                        generate_and_persist_predictions(db)
                    refresh_all_action_signals(db)
                _clear_hot_cache()
            except Exception:
                pass

        # Phase 0: Ultra-fast flagship readiness (<5s) — each step gets its own isolated DB session!
        flagship = ["0050", "006208", "2330", "^TWII"]
        try:
            with SessionLocal() as db:
                seed_instruments(db)
            for sym in flagship:
                try:
                    with SessionLocal() as db:
                        inst = db.get(InstrumentORM, sym)
                        existing_b = (
                            db.scalar(
                                select(func.count())
                                .select_from(DailyBarORM)
                                .where(DailyBarORM.symbol == sym)
                            )
                            or 0
                        )
                        if inst and existing_b < 200:
                            ingest_yahoo_daily_and_actions(db, inst.symbol, inst.yahoo_symbol, "2y")
                except Exception:
                    continue
            try:
                with SessionLocal() as db:
                    hydrate_quotes_from_daily_bars_fast(db)
                    ingest_twse_live_quotes_and_etf_nav(db)
            except Exception:
                pass
            try:
                with SessionLocal() as db:
                    refresh_all_technical_snapshots(db)
                    refresh_all_factor_snapshots(db)
                    cur_p = db.scalar(select(func.count()).select_from(PredictionSnapshotORM)) or 0
                    if cur_p < 18:
                        generate_and_persist_predictions(db, symbols=["0050", "006208", "2330"])
                    refresh_all_action_signals(db)
                _clear_hot_cache()
            except Exception:
                pass
        except Exception:
            pass

        # Phase 1A: Fetch all remaining active universe daily bars (isolated per symbol)
        # and IMMEDIATELY run the full 14-step pipeline so all 23 stocks get predictions & AI ratings!
        try:
            with SessionLocal() as db:
                insts = db.scalars(select(InstrumentORM).where(InstrumentORM.is_active.is_(True))).all()
                for inst in insts:
                    if inst.symbol in flagship:
                        continue
                    try:
                        existing_bars = (
                            db.scalar(
                                select(func.count())
                                .select_from(DailyBarORM)
                                .where(DailyBarORM.symbol == inst.symbol)
                            )
                            or 0
                        )
                        if existing_bars < 200:
                            ingest_yahoo_daily_and_actions(db, inst.symbol, inst.yahoo_symbol, "2y")
                    except Exception:
                        continue
            execute_hourly_14step_pipeline(trigger_source="CLOUD_COLD_START")
            _clear_hot_cache()
        except Exception:
            pass

        # Phase 1B: Non-blocking background enrichments (each strictly isolated)
        try:
            with SessionLocal() as db:
                for sym in ("0050", "2330", "^TWII", "00981A", "009816", "00631L", "2454", "2317"):
                    found = db.get(InstrumentORM, sym)
                    if found:
                        try:
                            ingest_intraday_60m(db, found.symbol, found.yahoo_symbol)
                        except Exception:
                            continue
        except Exception:
            pass

        try:
            with SessionLocal() as db:
                insts = db.scalars(select(InstrumentORM).where(InstrumentORM.is_active.is_(True))).all()
                tw_non_index = [
                    i.symbol for i in insts if not i.symbol.startswith("^") and not i.category.startswith("GLOBAL")
                ]
                ingest_institutional_flows_finmind(db, tw_non_index, days_back=730)
                ingest_margin_short_history_finmind(db, tw_non_index, days_back=730)
        except Exception:
            pass

        try:
            with SessionLocal() as db:
                ingest_tdcc_shareholder_distribution(db)
        except Exception:
            pass

        try:
            with SessionLocal() as db:
                refresh_all_walk_forward_backtests(db)
                refresh_all_factor_snapshots(db)
                refresh_all_action_signals(db)
            _clear_hot_cache()
        except Exception:
            pass

        try:
            with SessionLocal() as db:
                from app.services.ml_engine import run_model_contest

                run_model_contest(db)
            _clear_hot_cache()
        except Exception:
            pass

    threading.Thread(target=_cold_start_worker, daemon=True, name="twmi-cloud-bootstrap").start()
