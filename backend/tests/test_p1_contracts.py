from __future__ import annotations

from datetime import datetime
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.core.market_clock import TAIPEI_TZ, get_market_clock_snapshot
from app.main import app
from app.schemas.contracts import (
    EightFactorBundleContract,
    FactorScoreContract,
    HorizonCode,
    HorizonForecastContract,
    ProbabilityTier,
    ScenarioEstimate,
)

client = TestClient(app)


def test_health_and_system_status_no_secret_leakage(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "SUPER_SECRET_DO_NOT_LEAK_12345")
    res = client.get("/api/v1/system/status")
    assert res.status_code == 200
    body_text = res.text
    assert "SUPER_SECRET_DO_NOT_LEAK_12345" not in body_text
    data = res.json()
    assert data["universe_counts"]["initial_candidates"] == 20
    assert data["universe_counts"]["etf_count"] == 8
    assert data["universe_counts"]["equity_count"] == 12
    assert data["universe_counts"]["macro_anchors"] == 3
    assert data["cost_mode"]["mode_code"] == "MODE_B_SMART_RESEARCH"


def test_instruments_registry_completeness() -> None:
    res = client.get("/api/v1/instruments?initial_only=true")
    assert res.status_code == 200
    data = res.json()
    assert data["count"] == 20
    symbols = {item["symbol"] for item in data["items"]}
    expected = {
        "0050", "006208", "0056", "00878", "00919", "00981A", "009816", "00631L",
        "2330", "2317", "2454", "2303", "2308", "2382", "3231", "2344", "2002", "2603", "2881", "2891",
    }
    assert symbols == expected

    # Verify macro anchors ^TWOII and 00679B are registered
    macro_res = client.get("/api/v1/instruments?category=MACRO")
    assert macro_res.status_code == 200
    macro_syms = {item["symbol"] for item in macro_res.json()["items"]}
    assert {"^TWII", "^TWOII", "00679B"}.issubset(macro_syms)


def test_market_clock_sessions() -> None:
    # Tuesday 12:15 Asia/Taipei -> REGULAR_TRADING
    intraday = datetime(2026, 12, 1, 12, 15, 0, tzinfo=TAIPEI_TZ)
    snap = get_market_clock_snapshot(intraday)
    assert snap["twse_session_code"] == "REGULAR_TRADING"
    assert snap["seconds_until_next_hourly"] == 45 * 60

    # Tuesday 11:30 Asia/Taipei -> next run at 12:00 is noon benchmark
    pre_noon = datetime(2026, 12, 1, 11, 30, 0, tzinfo=TAIPEI_TZ)
    snap_noon = get_market_clock_snapshot(pre_noon)
    assert snap_noon["next_run_is_noon_benchmark"] is True

    # Sunday -> MARKET_CLOSED
    weekend = datetime(2026, 12, 6, 10, 0, 0, tzinfo=TAIPEI_TZ)
    snap_wknd = get_market_clock_snapshot(weekend)
    assert snap_wknd["twse_session_code"] == "MARKET_CLOSED"


def test_eight_factor_weights_must_sum_to_100() -> None:
    base_factors = [
        FactorScoreContract(
            factor_key=f"F{i}",
            factor_name_zh=f"因子{i}",
            score=10.0,
            weight_pct=12.5,
            completeness_pct=100.0,
            confidence_pct=80.0,
            freshness_minutes=5,
            impact_horizon="1D-5D",
            contribution=1.25,
            rationale="測試",
        )
        for i in range(1, 9)
    ]
    valid = EightFactorBundleContract(
        symbol="0050",
        as_of_iso="2026-12-01T12:00:00+08:00",
        model_status_note="RULE_HYPOTHESIS",
        factors=base_factors,
    )
    assert len(valid.factors) == 8

    # Corrupt weight sum -> must raise ValidationError
    bad_factors = list(base_factors)
    bad_factors[0] = bad_factors[0].model_copy(update={"weight_pct": 20.0})
    with pytest.raises(ValidationError):
        EightFactorBundleContract(
            symbol="0050",
            as_of_iso="2026-12-01T12:00:00+08:00",
            model_status_note="RULE_HYPOTHESIS",
            factors=bad_factors,
        )


def test_horizon_forecast_probabilities_must_sum_to_100() -> None:
    scen = ScenarioEstimate(
        label_zh="基準", expected_return_pct=0.5, target_price=99.0, condition_summary="維持區間"
    )
    valid = HorizonForecastContract(
        symbol="0050",
        horizon=HorizonCode.D5,
        as_of_iso="2026-12-01T12:00:00+08:00",
        executed_at_iso="2026-12-01T12:00:02+08:00",
        published_at_iso="2026-12-01T12:00:03+08:00",
        target_time_iso="2026-12-08T13:30:00+08:00",
        base_price=98.5,
        direction="UP",
        expected_return_pct=0.5,
        center_price=99.0,
        interval_low=96.5,
        interval_high=101.5,
        flat_threshold_pct=1.1,
        prob_up_pct=45.0,
        prob_flat_pct=30.0,
        prob_down_pct=25.0,
        probability_tier=ProbabilityTier.OOS_CALIBRATED,
        confidence_pct=68.0,
        bull_scenario=scen,
        base_scenario=scen,
        bear_scenario=scen,
        primary_drivers=["SOX 強勢"],
        key_risks=["FOMC 會議"],
        invalidation_triggers=["跌破月線"],
        model_version="baseline-v1",
        feature_version="feat-v1",
        is_noon_benchmark=True,
    )
    assert valid.is_noon_benchmark is True

    with pytest.raises(ValidationError):
        valid.model_copy(update={"prob_up_pct": 60.0})  # bypasses validator unless revalidated
        HorizonForecastContract(**{**valid.model_dump(), "prob_up_pct": 60.0})


def test_ui_states_catalog_has_all_12_states() -> None:
    res = client.get("/api/v1/contracts/states")
    assert res.status_code == 200
    data = res.json()
    assert data["count"] == 12
    assert sum(f["default_weight_pct"] for f in data["eight_factors"]) == 100
