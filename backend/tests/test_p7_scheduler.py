from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import scheduler_engine
from app.services.scheduler_engine import (
    BACKUP_DIR,
    ExecutionLock,
    create_sqlite_hot_backup,
    execute_hourly_14step_pipeline,
    get_scheduler_telemetry,
    run_with_retry,
    start_background_scheduler,
    stop_background_scheduler,
)

client = TestClient(app)


def test_execution_lock_prevents_concurrent_pipeline_runs() -> None:
    """Verify overlapping runs are safely rejected with SKIPPED_LOCKED instead of corrupting state."""
    with ExecutionLock() as acquired:
        assert acquired is True
        concurrent_res = execute_hourly_14step_pipeline(trigger_source="PYTEST_CONCURRENT")
        assert concurrent_res["status"] == "SKIPPED_LOCKED"


def test_run_with_retry_exponential_recovery() -> None:
    """Verify transient network/step failure recovers cleanly on subsequent attempt."""
    state = {"calls": 0}

    def flaky_step() -> str:
        state["calls"] += 1
        if state["calls"] == 1:
            raise RuntimeError("Transient upstream timeout")
        return "RECOVERED_OK"

    res, retries = run_with_retry(flaky_step, max_attempts=3, base_sleep_sec=0.01)
    assert res == "RECOVERED_OK"
    assert retries == 1
    assert state["calls"] == 2


def test_background_scheduler_lifecycle_and_hot_backup() -> None:
    """Verify headless APScheduler registers both top-of-hour and 3-min jobs, plus online SQLite backup."""
    backup_name = create_sqlite_hot_backup()
    assert backup_name is not None
    assert (BACKUP_DIR / backup_name).exists()
    assert (BACKUP_DIR / "twmi_latest.db").exists()

    sched = start_background_scheduler()
    try:
        tel = get_scheduler_telemetry()
        assert tel["scheduler_running"] is True
        assert tel["backup_count"] >= 1
        job_ids = {j["id"] for j in tel["active_jobs"]}
        assert "hourly_14step_analysis" in job_ids
        assert "intraday_3m_quotes" in job_ids
    finally:
        stop_background_scheduler()


def test_hourly_14step_pipeline_and_carry_forward_gate(monkeypatch: pytest.MonkeyPatch) -> None:
    """
    Verify full 14-step hourly execution, carry-forward gate on unchanged market state,
    and /scheduler/runs API contract.
    """
    monkeypatch.setattr(scheduler_engine, "ingest_twse_live_quotes_and_etf_nav", lambda db: 23)
    monkeypatch.setattr(scheduler_engine, "ingest_global_markets", lambda db: {"quotes": 16})
    monkeypatch.setattr(scheduler_engine, "ingest_mops_and_rss_intelligence", lambda db: {"stored": 51})
    monkeypatch.setattr(scheduler_engine, "ingest_catalyst_calendar", lambda db: 13)

    # First run establishes baseline snapshot
    r1 = execute_hourly_14step_pipeline(trigger_source="PYTEST_RUN_1")
    assert r1["status"] == "SUCCESS"
    assert r1["snapshots_written"] >= 140  # 20 symbols * applicable horizons

    # Immediate second run with identical prices & factors MUST trigger carry-forward gate
    r2 = execute_hourly_14step_pipeline(trigger_source="PYTEST_RUN_2")
    assert r2["status"] == "SUCCESS"
    assert r2["carried_forward_count"] > 0

    # Scheduled APSCHEDULER trigger must build hourly_slot_key without NameError and be idempotent
    r3 = execute_hourly_14step_pipeline(trigger_source="APSCHEDULER")
    assert r3["status"] == "SUCCESS"

    # Verify /api/v1/scheduler/runs endpoint exposes job history & telemetry
    api_res = client.get("/api/v1/scheduler/runs?limit=5")
    assert api_res.status_code == 200
    payload = api_res.json()
    assert payload["count"] >= 2
    latest_run = payload["runs"][0]
    assert latest_run["run_id"] == r3["run_id"]
    assert latest_run["carried_forward_count"] > 0
    assert len(latest_run["steps"]) >= 10
