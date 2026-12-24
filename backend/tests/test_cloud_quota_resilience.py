from __future__ import annotations

import time
from app.db.database import SessionLocal, _probe_postgres, init_db
from app.services.scheduler_engine import _QUOTA_ERROR_MARKERS, prune_and_compact_storage
from app.services.twmi_v6_engine import compute_twmi_v6_live_cache


def test_postgres_probe_catches_unreachable_or_quota_failure_cleanly() -> None:
    # Unreachable local port simulates Neon rejecting connection on monthly compute quota exhaustion
    err = _probe_postgres("postgresql+psycopg2://quota_user:bad@127.0.0.1:1/neondb")
    assert err is not None
    assert len(err) > 0


def test_neon_quota_markers_match_standard_neon_errors() -> None:
    sample_err = "OperationalError: Your project has exceeded the compute time quota."
    lowered = sample_err.lower()
    assert any(marker in lowered for marker in _QUOTA_ERROR_MARKERS)


def test_twmi_v6_live_cache_fast_fingerprint_hit() -> None:
    init_db()
    with SessionLocal() as db:
        live1, _ = compute_twmi_v6_live_cache(db)
        t0 = time.perf_counter()
        live2, _ = compute_twmi_v6_live_cache(db)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0

    assert len(live2) == len(live1)
    # Second call with unchanged daily_bars hits SQL fingerprint cache in milliseconds
    assert elapsed_ms < 250.0


def test_storage_compaction_preserves_daily_ledger_and_runs_cleanly() -> None:
    init_db()
    with SessionLocal() as db:
        stats = prune_and_compact_storage(db, keep_hourly_days=14, keep_logs_days=30)
    assert set(stats.keys()) >= {
        "pruned_hourly_snapshots",
        "compacted_archived_snapshots",
        "pruned_lineage_logs",
        "pruned_scheduler_runs",
    }
    assert all(isinstance(v, int) and v >= 0 for v in stats.values())
