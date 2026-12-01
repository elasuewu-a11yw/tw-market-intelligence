from __future__ import annotations

import pandas as pd
from fastapi.testclient import TestClient

from app.main import app
from app.services.corporate_actions import (
    adjust_raw_series_for_splits_and_dividends,
    compute_chart_series_and_indicators,
)

client = TestClient(app)


def test_split_and_dividend_adjustment_eliminates_cliff() -> None:
    # Simulate 0050 4:1 split on 2025-06-11 + 1.0 TWD dividend
    df_raw = pd.DataFrame(
        [
            {"trade_date": "2025-06-09", "raw_open": 188.0, "raw_high": 190.0, "raw_low": 187.0, "raw_close": 188.0, "volume": 10000},
            {"trade_date": "2025-06-10", "raw_open": 192.0, "raw_high": 193.0, "raw_low": 190.0, "raw_close": 192.0, "volume": 12000},
            {"trade_date": "2025-06-11", "raw_open": 48.2, "raw_high": 49.0, "raw_low": 48.0, "raw_close": 48.5, "volume": 50000},
            {"trade_date": "2025-07-21", "raw_open": 49.0, "raw_high": 49.5, "raw_low": 48.5, "raw_close": 49.0, "volume": 40000},
        ]
    )
    splits = [{"action_date": "2025-06-11", "numerator": 4.0, "denominator": 1.0}]
    divs = [{"action_date": "2025-07-21", "cash_dividend": 0.36}]

    adj = adjust_raw_series_for_splits_and_dividends(df_raw, splits, divs)
    # 192.0 / 4.0 = 48.0 -> continuous transition into 48.5 (+1.04%, no -75% cliff!)
    assert abs(float(adj.loc[1, "split_adj_close"]) - 48.0) < 1e-4
    assert abs(float(adj.loc[2, "split_adj_close"]) - 48.5) < 1e-4
    # Total return adjusted prior to dividend should be slightly lower than split_adj_close
    assert float(adj.loc[2, "tr_adj_close"]) < float(adj.loc[2, "split_adj_close"])


def test_short_history_marks_ma240_insufficient() -> None:
    # 206 bars like 009816 -> MA5/20/60/120 present, MA240 must be None + flagged
    rows = [
        {
            "trade_date": f"2026-{(i // 28) + 2:02d}-{(i % 28) + 1:02d}",
            "raw_open": 14.0,
            "raw_high": 14.5,
            "raw_low": 13.8,
            "raw_close": 14.2,
            "split_adj_open": 14.0,
            "split_adj_high": 14.5,
            "split_adj_low": 13.8,
            "split_adj_close": 14.2,
            "tr_adj_close": 14.2,
            "volume": 1000,
        }
        for i in range(206)
    ]
    res = compute_chart_series_and_indicators(pd.DataFrame(rows))
    assert res["bar_count"] == 206
    assert "MA240" in res["insufficient_indicators"]
    assert res["latest_mas"]["MA240"] is None
    assert res["latest_mas"]["MA120"] == 14.2


def test_real_ingested_db_integrity_on_0050_00631l_and_009816() -> None:
    ov = client.get("/api/v1/market/overview")
    assert ov.status_code == 200
    ov_data = ov.json()
    assert len(ov_data["quotes"]) == 23
    # Verify real bars were ingested
    if ov_data["metrics"]["total_daily_bars"] > 0:
        c_0050 = client.get("/api/v1/market/chart/0050?timeframe=2Y").json()
        closes_0050 = [b["close"] for b in c_0050["series"]]
        # Check max daily pct jump in split_adj_close has NO 4:1 (-75%) cliff
        max_drop = min(
            (closes_0050[i] / closes_0050[i - 1]) - 1.0
            for i in range(1, len(closes_0050))
        )
        assert max_drop > -0.25, f"Split cliff detected in 0050: {max_drop}"

        c_631l = client.get("/api/v1/market/chart/00631L?timeframe=2Y").json()
        closes_631l = [b["close"] for b in c_631l["series"]]
        max_drop_631l = min(
            (closes_631l[i] / closes_631l[i - 1]) - 1.0
            for i in range(1, len(closes_631l))
        )
        assert max_drop_631l > -0.35, f"22:1 Split cliff detected in 00631L: {max_drop_631l}"

        c_9816 = client.get("/api/v1/market/chart/009816?timeframe=1Y").json()
        if c_9816["total_history_bars"] < 240:
            assert "MA240" in c_9816["insufficient_indicators"]
            assert c_9816["latest_mas"]["MA240"] is None
