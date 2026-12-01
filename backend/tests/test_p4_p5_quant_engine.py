from __future__ import annotations

import pandas as pd
from fastapi.testclient import TestClient

from app.db.database import SessionLocal, init_db
from app.main import app
from app.services.factor_engine import ARCHETYPE_WEIGHTS, refresh_all_factor_snapshots
from app.services.prediction_engine import generate_and_persist_predictions
from app.services.technical_engine import (
    compute_technical_indicators_from_df,
    refresh_all_technical_snapshots,
)

client = TestClient(app)


def test_all_archetype_weight_profiles_sum_strictly_to_100() -> None:
    for arch, weights in ARCHETYPE_WEIGHTS.items():
        assert len(weights) == 8, f"{arch} must have 8 weights"
        assert abs(sum(weights) - 100.0) < 1e-6, f"{arch} weights sum={sum(weights)} != 100"


def test_technical_indicators_formula_and_insufficiency() -> None:
    rows = [
        {
            "trade_date": f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}",
            "split_adj_open": 100.0 + i * 0.2,
            "split_adj_high": 101.0 + i * 0.2,
            "split_adj_low": 99.0 + i * 0.2,
            "split_adj_close": 100.5 + i * 0.2,
            "tr_adj_close": 100.5 + i * 0.2,
            "volume": 50000 + i * 100,
        }
        for i in range(80)
    ]
    res = compute_technical_indicators_from_df(pd.DataFrame(rows), twii_ret_20d=1.0, sector_ret_20d=1.5)
    assert res["rsi14"] is not None and 50.0 < float(res["rsi14"]) <= 100.0
    assert "MA120" in res["insufficient"]
    assert "MA240" in res["insufficient"]
    assert res["mas"]["MA60"] is not None
    assert res["support_1"] < res["latest_price"] < res["resistance_1"]


def test_end_to_end_p4_p5_bootstrap_and_immutable_ledger() -> None:
    init_db()
    with SessionLocal() as db:
        t_cnt = refresh_all_technical_snapshots(db)
        f_cnt = refresh_all_factor_snapshots(db)
        p_res1 = generate_and_persist_predictions(db, symbols=["0050", "00631L", "009816"])
        # Run a second time to verify append-only immutability (total count increases, never overwrites!)
        ledger_before = client.get("/api/v1/predictions/ledger?symbol=0050").json()["total_snapshots"]
        p_res2 = generate_and_persist_predictions(db)
        ledger_after = client.get("/api/v1/predictions/ledger?symbol=0050").json()["total_snapshots"]

    assert t_cnt >= 20
    assert f_cnt >= 20
    assert p_res1["snapshots_created"] == 3 * 8
    assert p_res2["snapshots_created"] >= 20 * 8
    assert ledger_after > ledger_before

    # Verify 0050 chart API now returns live technicals, 8 factors, and 8 horizons with probabilities == 100%
    c0050 = client.get("/api/v1/market/chart/0050?timeframe=6M").json()
    assert c0050["technical"] is not None
    assert c0050["factors"] is not None
    assert len(c0050["factors"]["items"]) == 8
    assert len(c0050["forecasts"]) == 8

    for fc in c0050["forecasts"]:
        prob_sum = fc["prob_up_pct"] + fc["prob_flat_pct"] + fc["prob_down_pct"]
        assert abs(prob_sum - 100.0) < 0.05
        assert fc["interval_low"] <= fc["center_price"] <= fc["interval_high"]

    # Verify 009816 (<240 bars) uses MODEL_UNCALIBRATED tier honestly
    c9816 = client.get("/api/v1/market/chart/009816?timeframe=6M").json()
    assert c9816["forecasts"][0]["probability_tier"] == "MODEL_UNCALIBRATED"

    # Verify /factors/matrix returns >= 20 tickers + 8x8 correlation matrix
    fmat = client.get("/api/v1/factors/matrix").json()
    assert fmat["count"] >= 20
    assert len(fmat["correlation_matrix"]) == 8
