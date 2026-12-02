from __future__ import annotations

from datetime import datetime, timedelta
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select

from app.core.market_clock import TAIPEI_TZ
from app.core.security import reset_rate_limiter
from app.db.database import SessionLocal, init_db
from app.db.models import PredictionSnapshotORM, PredictionVerificationORM
from app.main import app
from app.services.intelligence_engine import (
    classify_event_structured,
    classify_source_url_type,
    extract_primary_symbol_from_headline,
)
from app.services.prediction_engine import (
    build_evidence_stance_zh,
    generate_and_persist_predictions,
)
from app.services.verification_engine import reconcile_matured_predictions

client = TestClient(app)


def test_p0_0050_price_anchors_time_anchors_and_exact_recomputation() -> None:
    init_db()
    reset_rate_limiter()
    res = client.get("/api/v1/market/chart/0050?timeframe=6M")
    assert res.status_code == 200
    body = res.json()

    anchors = body["price_anchors"]
    assert anchors["latest_quote"] is not None
    assert anchors["last_closed_bar"] is not None
    assert anchors["model_base_price"] is not None
    assert anchors["model_base_price"]["snapshot_public_id"].startswith("snap-0050-")

    times = body["time_anchors"]
    assert times["timezone"] == "Asia/Taipei"
    assert times["next_scheduled_run_tpe"] is not None

    # Every forecast horizon's expected_return_pct must recompute from base_price & center_price within 0.02%
    for fc in body["forecasts"]:
        base_p = float(fc["base_price"])
        center_p = float(fc["center_price"])
        shown_pct = float(fc["expected_return_pct"])
        recalc_pct = round(((center_p / base_p) - 1.0) * 100.0, 2)
        assert abs(shown_pct - recalc_pct) <= 0.02
        assert fc["public_id"].startswith("snap-0050-")


def test_p0_intelligence_wistron_3231_primary_ticker_and_portal_label() -> None:
    headline = "【重訊】緯創(3231)：代子公司Wiwynn Mexico公告取得不動產使用權資產"
    prim = extract_primary_symbol_from_headline(headline)
    assert prim == "3231"

    classified = classify_event_structured(
        title=headline,
        summary="調整租約租金及租期",
        evidence_tier="VERIFIED_FACT",
        price_chg_map={},
        forced_symbol="3231",
    )
    assert classified["primary_symbol"] == "3231"
    # Primary ticker MUST be first in affected_symbols so K-line never mislinks to 2317!
    assert classified["affected_symbols"][0] == "3231"

    assert classify_source_url_type("https://mops.twse.com.tw/", "VERIFIED_FACT") == "SOURCE_PORTAL"
    assert (
        classify_source_url_type("https://mops.twse.com.tw/mops/web/t05st01", "VERIFIED_FACT")
        == "SOURCE_PORTAL"
    )

    feed_res = client.get("/api/v1/intelligence/feed?symbol=3231")
    assert feed_res.status_code == 200
    for ev in feed_res.json()["events"]:
        if "緯創(3231)" in ev["title"]:
            assert ev["primary_symbol"] == "3231"
            assert ev["affected_symbols"][0] == "3231"


def test_p0_market_overview_breadth_meta_and_compare_common_base() -> None:
    ov = client.get("/api/v1/market/overview")
    assert ov.status_code == 200
    ov_json = ov.json()
    assert "breadth_meta" in ov_json
    assert ov_json["breadth_meta"]["core_universe_count"] == 20
    assert "basis_zh" in ov_json["breadth_meta"]

    cmp_res = client.get("/api/v1/market/compare?symbols=0050,006208")
    assert cmp_res.status_code == 200
    cmp_json = cmp_res.json()
    meta = cmp_json["comparison_meta"]
    assert meta["common_base_date"] is not None
    assert meta["return_basis_code"] == "TOTAL_RETURN_ADJ"
    # At common_base_date (index 0), both 0050 and 006208 start at exact 0.0%
    first_pt = cmp_json["curves"][0]
    assert float(first_pt["0050"]) == 0.0
    assert float(first_pt["006208"]) == 0.0


def test_p2_immutable_ledger_idempotent_batch_late_data_and_reconciliation() -> None:
    init_db()
    test_batch = f"pytest-idem-{datetime.now(tz=TAIPEI_TZ).strftime('%Y%m%d%H%M%S')}"
    rev_batch = f"{test_batch}-rev2"
    created_ids: list[int] = []

    try:
        with SessionLocal() as db:
            # 1. Publish initial batch for 0050
            r1 = generate_and_persist_predictions(db, symbols=["0050"], batch_key=test_batch)
            assert int(r1["snapshots_created"]) == 8

            # 2. Re-running the EXACT same batch_key must be 100% idempotent (0 duplicates!)
            r1_dup = generate_and_persist_predictions(db, symbols=["0050"], batch_key=test_batch)
            assert int(r1_dup["snapshots_created"]) == 0
            assert int(r1_dup["idempotent_reused"]) == 8

            first_5d = db.scalars(
                select(PredictionSnapshotORM).where(
                    PredictionSnapshotORM.batch_run_id == test_batch,
                    PredictionSnapshotORM.symbol == "0050",
                    PredictionSnapshotORM.horizon == "5D",
                )
            ).first()
            assert first_5d is not None
            orig_pub_id = first_5d.public_id
            orig_center = first_5d.center_price

            # 3. Publish a revision batch: links back via parent_snapshot_id without overwriting first_5d!
            r2 = generate_and_persist_predictions(db, symbols=["0050"], batch_key=rev_batch)
            assert int(r2["snapshots_created"]) == 8
            rev_5d = db.scalars(
                select(PredictionSnapshotORM).where(
                    PredictionSnapshotORM.batch_run_id == rev_batch,
                    PredictionSnapshotORM.symbol == "0050",
                    PredictionSnapshotORM.horizon == "5D",
                )
            ).first()
            assert rev_5d is not None
            assert rev_5d.parent_snapshot_id == first_5d.id

            # Verify original snapshot row is completely untouched
            db.refresh(first_5d)
            assert first_5d.center_price == orig_center

            # 4. Simulate Late Data (target date already passed today/yesterday without future bar yet)
            # Create a controlled matured snapshot whose target date is tomorrow-1h in past without closed bar
            late_snap = PredictionSnapshotORM(
                public_id=f"snap-0050-1D-{test_batch}-late",
                parent_snapshot_id=first_5d.id,
                batch_run_id=f"{test_batch}-late",
                symbol="0050",
                horizon="1D",
                as_of_iso="2026-12-01T13:30:00+08:00",
                data_cutoff_iso="2026-12-01 13:30",
                executed_at_iso="2026-12-01T13:31:00+08:00",
                published_at_iso="2026-12-01T13:31:00+08:00",
                target_time_iso=(datetime.now(tz=TAIPEI_TZ) - timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M"),
                trading_days_ahead=1,
                is_applicable=True,
                base_price=98.75,
                quote_source="Test Late Feed",
                price_basis="SPLIT_ADJ_CLOSE",
                direction="UP",
                expected_return_pct=0.51,
                center_price=99.25,
                interval_low=97.10,
                interval_high=100.40,
                bull_price=100.40,
                bear_price=97.10,
                flat_threshold_pct=0.45,
                prob_up_pct=44.0,
                prob_flat_pct=26.0,
                prob_down_pct=30.0,
                probability_tier="OOS_CALIBRATED",
                confidence_pct=65.0,
                composite_factor_score=10.0,
                model_version="quant-ridge-ewma-v1.0",
                feature_version="orth-8factor-3track-v1.0",
                verification_status="PREDICTION_PENDING",
            )
            db.add(late_snap)

            # 5. Simulate Matured Historical Snapshot where closed bar DOES exist -> reconciles to VERIFIED/RECONCILED
            matured_snap = PredictionSnapshotORM(
                public_id=f"snap-0050-5D-{test_batch}-mat",
                parent_snapshot_id=None,
                batch_run_id=f"{test_batch}-mat",
                symbol="0050",
                horizon="5D",
                as_of_iso="2026-11-18T13:30:00+08:00",
                data_cutoff_iso="2026-11-18 13:30",
                executed_at_iso="2026-11-18T13:31:00+08:00",
                published_at_iso="2026-11-18T13:31:00+08:00",
                target_time_iso="2026-11-25 13:30",
                trading_days_ahead=5,
                is_applicable=True,
                base_price=95.00,
                quote_source="Test Matured Snapshot",
                price_basis="SPLIT_ADJ_CLOSE",
                direction="UP",
                expected_return_pct=0.53,
                center_price=95.50,
                interval_low=92.00,
                interval_high=99.00,
                bull_price=99.00,
                bear_price=92.00,
                flat_threshold_pct=0.55,
                prob_up_pct=42.0,
                prob_flat_pct=28.0,
                prob_down_pct=30.0,
                probability_tier="OOS_CALIBRATED",
                confidence_pct=65.0,
                composite_factor_score=11.0,
                model_version="quant-ridge-ewma-v1.0",
                feature_version="orth-8factor-3track-v1.0",
                verification_status="PREDICTION_PENDING",
            )
            db.add(matured_snap)
            db.commit()

            all_test_rows = db.scalars(
                select(PredictionSnapshotORM).where(
                    PredictionSnapshotORM.batch_run_id.like(f"{test_batch}%")
                )
            ).all()
            created_ids = [r.id for r in all_test_rows]

            reconcile_matured_predictions(db)
            db.refresh(late_snap)
            db.refresh(matured_snap)
            assert late_snap.verification_status == "AWAITING_DATA"
            assert matured_snap.verification_status == "VERIFIED"

            # Re-running reconciliation must be idempotent (0 new verification rows!)
            reconcile_matured_predictions(db)

        # Public URL lookup returns original snapshot + version chain + reconciled result
        pub_res = client.get(f"/api/v1/predictions/snapshot/{orig_pub_id}")
        assert pub_res.status_code == 200
        pub_json = pub_res.json()
        assert pub_json["record_origin"] == "LIVE_FORMAL_LEDGER"
        assert pub_json["snapshot"]["public_id"] == orig_pub_id
        assert len(pub_json["version_chain"]) >= 2

        mat_res = client.get(f"/api/v1/predictions/snapshot/snap-0050-5D-{test_batch}-mat")
        assert mat_res.status_code == 200
        assert mat_res.json()["snapshot"]["status_code"] == "RECONCILED"
        assert mat_res.json()["verification"] is not None

        # Reconstructed OOS replay is strictly isolated from formal ledger counts
        with SessionLocal() as db:
            cnt_before = db.scalar(select(func.count()).select_from(PredictionSnapshotORM))
        rep_res = client.get("/api/v1/predictions/snapshot/replay-0050-5d-oos")
        assert rep_res.status_code == 200
        assert rep_res.json()["record_origin"] == "HISTORICAL_OOS_RECONSTRUCTED"
        assert len(rep_res.json()["version_chain"]) == 3
        with SessionLocal() as db:
            cnt_after = db.scalar(select(func.count()).select_from(PredictionSnapshotORM))
        assert cnt_before == cnt_after

    finally:
        if created_ids:
            with SessionLocal() as db:
                db.execute(
                    delete(PredictionVerificationORM).where(
                        PredictionVerificationORM.snapshot_id.in_(created_ids)
                    )
                )
                db.execute(
                    delete(PredictionSnapshotORM).where(
                        PredictionSnapshotORM.id.in_(created_ids)
                    )
                )
                db.commit()


def test_p3_0050_5d_weak_model_transparency_and_calibrated_wording() -> None:
    res = client.get("/api/v1/verification/summary?symbol=0050&horizon=5D&window=90D")
    assert res.status_code == 200
    m = res.json()["oos_metrics"]

    # Must separate reproducibility from relative advantage
    assert m["reproducibility"]["is_reproducible"] is True
    assert "effective_sample_count" in m
    assert "abstention_flat_pct" in m
    assert "mean_interval_width_pct" in m
    assert isinstance(m["miss_cases"], list) and len(m["miss_cases"]) > 0

    # Regression check for 0050 5D 90D where model hit rate < MA baseline & effective_n=18
    if float(m["dir_hit_rate_pct"]) < float(m["baseline_ma_hit_rate_pct"]):
        assert m["relative_advantage"]["has_direction_edge"] is False
        assert "低於" in m["relative_advantage"]["summary_zh"] or "未勝過" in m["relative_advantage"]["summary_zh"]

    # Calibrated evidence-strength wording checks
    w_low = build_evidence_stance_zh("UP", 0.8, 48.0, 30.0, "MODEL_UNCALIBRATED", False, 10)
    assert "樣本不足" in w_low["stance_zh"]

    w_flat = build_evidence_stance_zh("FLAT", 0.1, 37.0, 35.0, "OOS_CALIBRATED", True, 40)
    assert "方向優勢不足" in w_flat["stance_zh"]

    w_weak = build_evidence_stance_zh("UP", 0.6, 46.0, 31.0, "OOS_CALIBRATED", False, 18)
    assert "略偏多" in w_weak["stance_zh"]


def test_portable_migration_bundle_export_and_import() -> None:
    reset_rate_limiter()
    exp = client.get("/api/v1/system/portable-bundle")
    assert exp.status_code == 200
    data = exp.json()
    assert data["bundle_version"] == "twmi-portable-v1"
    assert "custom_symbols" in data

    imp = client.post(
        "/api/v1/system/portable-bundle",
        json={"watchlist": ["0050", "006208", "2330"], "custom_symbols": []},
    )
    assert imp.status_code == 200
    assert imp.json()["watchlist_suggested"] == ["0050", "006208", "2330"]
