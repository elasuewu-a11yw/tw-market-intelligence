import numpy as np
from fastapi.testclient import TestClient

from app.db.database import SessionLocal, init_db
from app.db.models import FactorSnapshotORM, MarginShortORM, MonthlyRevenueORM
from app.main import app
from app.services.factor_engine import refresh_all_factor_snapshots
from app.services.prediction_engine import _compute_conformal_quantiles_and_pav_probs
from app.services.verification_engine import refresh_all_walk_forward_backtests
from app.services.vnext_p4_p5_engine import load_etf_profiles_from_db

client = TestClient(app)


def test_split_conformal_captures_asymmetric_fat_tails_and_pav_sums_to_100():
    rng = np.random.default_rng(42)
    # Simulate 220 daily log returns with realistic Taiwan stock downside gap skew
    base = rng.normal(0.0004, 0.011, size=220)
    downside_gaps = np.where(rng.random(220) < 0.08, -0.036, 0.0)
    skewed_log_r = base + downside_gaps

    q10_z, q90_z, p_up, p_flat, p_down, is_conf = _compute_conformal_quantiles_and_pav_probs(
        log_returns=skewed_log_r,
        horizon_days=5,
        eff_days=5.0,
        expected_ret_pct=0.35,
        sigma_h_pct=2.5,
        flat_tau_pct=0.88,
    )
    assert is_conf is True
    assert round(p_up + p_flat + p_down, 1) == 100.0
    assert q10_z < 0 < q90_z
    # Downside tail multiplier must be wider in magnitude than upside under negative gap skew!
    assert abs(q10_z) > abs(q90_z)


def test_dynamic_etf_profiles_and_tw_revenue_margin_factors():
    init_db()
    with SessionLocal() as db:
        profs = load_etf_profiles_from_db(db)
        assert "0050" in profs
        assert "006208" in profs
        assert len(profs["0050"]["top10_holdings"]) >= 8

        # Seed deterministic monthly revenue & margin balance for 2330 (using sentinel date so live newer dates don't shadow it)
        from sqlalchemy import delete

        try:
            db.merge(
                MonthlyRevenueORM(
                    symbol="2330",
                    revenue_ym="2099-11",
                    revenue_ntd_k=276058000.0,
                    mom_pct=4.5,
                    yoy_pct=34.0,
                    cum_yoy_pct=31.8,
                    source_name="TWSE OpenAPI t187ap05_L",
                    fetched_at_iso="2099-12-07T18:00:00+08:00",
                )
            )
            db.merge(
                MarginShortORM(
                    symbol="2330",
                    trade_date="2099-12-31",
                    margin_balance_lots=24500.0,
                    margin_change_lots=-320.0,
                    short_balance_lots=860.0,
                    short_change_lots=45.0,
                    short_margin_ratio_pct=3.51,
                    source_name="TWSE OpenAPI MI_MARGN",
                    fetched_at_iso="2099-12-31T18:00:00+08:00",
                )
            )
            db.commit()

            refresh_all_factor_snapshots(db)
            f2330 = db.get(FactorSnapshotORM, "2330")
            assert f2330 is not None
            assert "OLS正交殘差" in f2330.factors_json
            assert "2099-11營收年增 +34.0%" in f2330.factors_json
            assert "融資增減 -320張" in f2330.factors_json
        finally:
            db.execute(
                delete(MonthlyRevenueORM).where(
                    MonthlyRevenueORM.symbol == "2330",
                    MonthlyRevenueORM.revenue_ym == "2099-11",
                )
            )
            db.execute(
                delete(MarginShortORM).where(
                    MarginShortORM.symbol == "2330",
                    MarginShortORM.trade_date == "2099-12-31",
                )
            )
            db.commit()
            refresh_all_factor_snapshots(db)


def test_verification_rolling_brier_health_and_cost_friction_audit():
    init_db()
    with SessionLocal() as db:
        refresh_all_walk_forward_backtests(db)

    resp = client.get("/api/v1/verification/summary", params={"symbol": "0050", "horizon": "5D", "window": "90D"})
    assert resp.status_code == 200
    m = resp.json()["oos_metrics"]
    assert "rolling_brier_health" in m
    assert m["rolling_brier_health"]["trend_code"] in ("IMPROVING", "STABLE", "DEGRADING")
    assert "cost_friction_audit" in m
    assert m["cost_friction_audit"]["round_trip_cost_pct"] > 0
