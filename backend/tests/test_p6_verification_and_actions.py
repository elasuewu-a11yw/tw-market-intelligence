from __future__ import annotations

import pandas as pd
from fastapi.testclient import TestClient

from app.db.database import SessionLocal, init_db
from app.main import app
from app.services.action_signal_engine import refresh_all_action_signals
from app.services.verification_engine import (
    refresh_all_walk_forward_backtests,
    run_purged_walk_forward_for_symbol,
)

client = TestClient(app)


def test_purged_walk_forward_strict_zero_lookahead_invariance() -> None:
    """
    Mathematical zero-leakage proof:
    Perturbing future prices strictly AFTER index `t` (e.g., index >= 90)
    MUST NOT change ANY prediction (`pred_ret_pct`, `prob_up`, `low_ret_pct`) generated at index `t < 90`!
    """
    base_rows = []
    for i in range(120):
        p = 100.0 + (i * 0.15) + ((i % 7) - 3) * 0.4
        base_rows.append(
            {
                "trade_date": f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d}",
                "split_adj_close": p,
                "tr_adj_close": p,
            }
        )
    df_clean = pd.DataFrame(base_rows)
    df_future_shock = df_clean.copy()
    # Crash future prices by -80% starting from index 95 onward
    df_future_shock.loc[95:, "split_adj_close"] *= 0.2
    df_future_shock.loc[95:, "tr_adj_close"] *= 0.2

    sox = {r["trade_date"]: 5000.0 + idx * 5.0 for idx, r in enumerate(base_rows)}
    twii = {r["trade_date"]: 22000.0 + idx * 15.0 for idx, r in enumerate(base_rows)}

    recs_clean = run_purged_walk_forward_for_symbol(
        df_clean, sox, twii, {}, "ETF_MARKET_CAP", horizon_days=5
    )
    recs_shock = run_purged_walk_forward_for_symbol(
        df_future_shock, sox, twii, {}, "ETF_MARKET_CAP", horizon_days=5
    )

    # Every prediction made before index 95 (e.g. first 15 OOS records) MUST be 100% identical!
    for idx in range(15):
        assert recs_clean[idx]["as_of_date"] == recs_shock[idx]["as_of_date"]
        assert recs_clean[idx]["pred_ret_pct"] == recs_shock[idx]["pred_ret_pct"]
        assert recs_clean[idx]["prob_up"] == recs_shock[idx]["prob_up"]
        assert recs_clean[idx]["low_ret_pct"] == recs_shock[idx]["low_ret_pct"]


def test_p6_walk_forward_bootstrap_and_action_signals() -> None:
    init_db()
    with SessionLocal() as db:
        wf_res = refresh_all_walk_forward_backtests(db)
        act_cnt = refresh_all_action_signals(db)

    assert wf_res["symbol_horizon_pairs"] == 20 * 5  # 20 initial tickers * 5 horizons
    assert wf_res["total_oos_points_evaluated"] > 20000
    assert act_cnt >= 20

    # Check /verification/summary API
    v_res = client.get("/api/v1/verification/summary?symbol=0050&horizon=5D&window=90D")
    assert v_res.status_code == 200
    v_json = v_res.json()
    m = v_json["oos_metrics"]
    assert m["sample_count"] > 0
    assert 0.0 <= m["dir_hit_rate_pct"] <= 100.0
    assert 0.0 <= m["interval_coverage_pct"] <= 100.0
    assert len(m["confusion_matrix"]) == 3
    assert len(m["calibration_curve"]) == 5
    assert len(v_json["universe_leaderboard"]) == 20

    # Check /market/overview and /market/chart/0050 include action_signal with reasons
    ov = client.get("/api/v1/market/overview").json()
    q_0050 = next(q for q in ov["quotes"] if q["symbol"] == "0050")
    assert q_0050["action_signal"] is not None
    assert q_0050["action_signal"]["code"] in {"BUY", "ACCUMULATE", "HOLD", "REDUCE", "SELL"}
    assert len(q_0050["action_signal"]["reasons"]) >= 2
