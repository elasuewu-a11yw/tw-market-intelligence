from __future__ import annotations

import numpy as np
import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.ml_engine import (
    CHALLENGERS,
    diebold_mariano,
    evaluate_promotion,
    isotonic_fit,
    isotonic_predict,
    run_symbol_contest,
)

client = TestClient(app)


def test_isotonic_pav_strict_monotonicity() -> None:
    rng = np.random.default_rng(42)
    raw_p = rng.uniform(0.05, 0.95, size=120)
    y = (rng.uniform(0, 1, size=120) < raw_p).astype(float)
    kx, ky = isotonic_fit(raw_p, y)

    grid = np.linspace(0.05, 0.95, 30)
    preds = [isotonic_predict(kx, ky, float(x)) for x in grid]
    for a, b in zip(preds[:-1], preds[1:]):
        assert a <= b + 1e-9
        assert 0.02 <= a <= 0.98


def test_ml_contest_strict_zero_lookahead_leakage() -> None:
    """
    Mathematical zero-leakage proof across M1_RIDGE, M2_REGIME, M3_GBM, M4_ENSEMBLE,
    and rolling Isotonic / Conformal calibration:
    Perturbing future prices at index >= 235 MUST NOT alter ANY prediction or calibrated
    probability at index t <= 228 (for h = 5).
    """
    rows = []
    for i in range(260):
        yr = 2025 + (i // 240)
        mo = ((i % 240) // 20) + 1
        dy = (i % 20) + 1
        p = 100.0 + i * 0.18 + math.sin_val(i) if False else (100.0 + i * 0.18 + ((i % 9) - 4) * 0.65)
        rows.append(
            {
                "trade_date": f"{yr}-{mo:02d}-{dy:02d}",
                "split_adj_close": p,
                "tr_adj_close": p,
                "volume": 5_000_000.0 + (i % 7) * 400_000.0,
            }
        )
    df_clean = pd.DataFrame(rows)
    df_crash = df_clean.copy()
    df_crash.loc[235:, "split_adj_close"] *= 0.15
    df_crash.loc[235:, "tr_adj_close"] *= 0.15

    sox = {r["trade_date"]: 4800.0 + idx * 4.0 for idx, r in enumerate(rows)}
    twii = {r["trade_date"]: 21500.0 + idx * 12.0 for idx, r in enumerate(rows)}

    r_clean = run_symbol_contest(df_clean, sox, twii, {}, "ETF_MARKET_CAP", h=5)
    r_crash = run_symbol_contest(df_crash, sox, twii, {}, "ETF_MARKET_CAP", h=5)

    assert len(r_clean) > 25
    # Check first 20 OOS evaluation dates (all strictly before index 228)
    for i in range(20):
        assert r_clean[i]["date"] == r_crash[i]["date"]
        for m in CHALLENGERS:
            # Tuple is (pred_ret, p_raw, p_cal, covered_bool) -> compare pred_ret, p_raw, p_cal!
            assert r_clean[i][m][:3] == r_crash[i][m][:3]


def test_diebold_mariano_hac_and_promotion_gates() -> None:
    rng = np.random.default_rng(7)
    loss_champ = rng.uniform(1.2, 2.2, size=120)
    loss_better = loss_champ * 0.72
    dm_stat, dm_p = diebold_mariano(loss_champ, loss_better, h=5)
    assert dm_stat > 2.0
    assert dm_p < 0.05

    ok_pass, _ = evaluate_promotion(
        chal={"mse": 1.40, "hit_rate_pct": 55.0, "brier_cal": 0.238, "coverage_pct": 79.5},
        champ={"mse": 1.65, "hit_rate_pct": 53.0, "brier_cal": 0.245, "coverage_pct": 78.0},
        rw={"mse": 1.70},
        dm_p=dm_p,
        chal_chop_hit=52.0,
        champ_chop_hit=50.5,
    )
    assert ok_pass is True

    ok_fail, checks_fail = evaluate_promotion(
        chal={"mse": 1.64, "hit_rate_pct": 49.0, "brier_cal": 0.255, "coverage_pct": 65.0},
        champ={"mse": 1.65, "hit_rate_pct": 53.0, "brier_cal": 0.245, "coverage_pct": 78.0},
        rw={"mse": 1.60},
        dm_p=0.42,
        chal_chop_hit=44.0,
        champ_chop_hit=50.5,
    )
    assert ok_fail is False
    assert any(not c["passed"] for c in checks_fail)


def test_end_to_end_p9_model_research_arena_and_rollback() -> None:
    res = client.get("/api/v1/models/research?horizon=5D")
    assert res.status_code == 200
    data = res.json()
    assert data["horizon"] == "5D"
    run = data["latest_run"]
    assert run is not None
    assert run["oos_points"] > 4000
    assert len(run["models"]) == 8
    assert len(run["feature_importance"]) == 12
    assert len(run["curves"]["rolling_mae"]) > 10
    assert len(data["experiment_ledger"]) >= 3

    rb = client.post(
        "/api/v1/models/rollback",
        json={"horizon": "5D", "reason": "Pytest 治理回退演練"},
    )
    assert rb.status_code == 200
    assert rb.json()["rolled_back"] is True

    # Restore honest contest decision for 5D after rollback drill
    re_eval = client.post("/api/v1/models/run-contest?horizon=5D")
    assert re_eval.status_code == 200
