from __future__ import annotations

import math
from typing import Dict, List, Optional, Sequence
import numpy as np
import pandas as pd


def reconstruct_raw_from_split_adjusted(
    df_split_adj: pd.DataFrame,
    splits: Sequence[Dict[str, object]],
) -> pd.DataFrame:
    """
    Given a chronological DataFrame where `split_adj_*` columns are already backward split-adjusted
    (such as Yahoo Finance v8 quote OHLC), and a list of split events
    [{"action_date": "YYYY-MM-DD", "numerator": 4.0, "denominator": 1.0}],
    reconstruct exact pre-split historical `raw_*` transaction prices:
      For any trade_date < split_date, raw_price = split_adj_price * (numerator / denominator).
    """
    out = df_split_adj.sort_values("trade_date").copy()
    multiplier = np.ones(len(out), dtype=float)
    dates = out["trade_date"].to_numpy()

    for sp in splits:
        sp_date = str(sp["action_date"])
        num = float(sp.get("numerator") or 1.0)
        den = float(sp.get("denominator") or 1.0)
        if den > 0 and num > 0:
            ratio = num / den
            multiplier = np.where(dates < sp_date, multiplier * ratio, multiplier)

    out["raw_open"] = np.round(out["split_adj_open"].to_numpy() * multiplier, 4)
    out["raw_high"] = np.round(out["split_adj_high"].to_numpy() * multiplier, 4)
    out["raw_low"] = np.round(out["split_adj_low"].to_numpy() * multiplier, 4)
    out["raw_close"] = np.round(out["split_adj_close"].to_numpy() * multiplier, 4)
    return out


def adjust_raw_series_for_splits_and_dividends(
    df_raw: pd.DataFrame,
    splits: Sequence[Dict[str, object]],
    dividends: Sequence[Dict[str, object]],
) -> pd.DataFrame:
    """
    Deterministic three-track builder from unadjusted historical `raw_*` prices:
      1. `raw_*`: original unadjusted exchange prices.
      2. `split_adj_*`: backward adjusted for stock splits (eliminates split cliffs while aligning to live price).
      3. `tr_adj_close`: backward adjusted for BOTH splits and cash dividends (true total-return series).
    """
    out = df_raw.sort_values("trade_date").copy().reset_index(drop=True)
    n = len(out)
    if n == 0:
        return out

    dates = out["trade_date"].to_numpy()
    split_factor = np.ones(n, dtype=float)
    for sp in splits:
        sp_date = str(sp["action_date"])
        num = float(sp.get("numerator") or 1.0)
        den = float(sp.get("denominator") or 1.0)
        if num > 0 and den > 0:
            ratio = den / num  # e.g., 4:1 split -> historical prices multiplied by 1/4 = 0.25
            split_factor = np.where(dates < sp_date, split_factor * ratio, split_factor)

    out["split_adj_open"] = np.round(out["raw_open"].to_numpy() * split_factor, 4)
    out["split_adj_high"] = np.round(out["raw_high"].to_numpy() * split_factor, 4)
    out["split_adj_low"] = np.round(out["raw_low"].to_numpy() * split_factor, 4)
    out["split_adj_close"] = np.round(out["raw_close"].to_numpy() * split_factor, 4)

    # Total-return backward adjustment on split-adjusted close
    tr_factor = np.ones(n, dtype=float)
    split_closes = out["split_adj_close"].to_numpy()
    date_to_idx = {d: idx for idx, d in enumerate(dates)}

    for div in sorted(dividends, key=lambda x: str(x["action_date"]), reverse=True):
        ex_date = str(div["action_date"])
        cash_div = float(div.get("cash_dividend") or 0.0)
        if cash_div <= 0:
            continue
        # Find prior trading bar before ex_date
        prior_indices = np.where(dates < ex_date)[0]
        if len(prior_indices) == 0:
            continue
        prev_idx = int(prior_indices[-1])
        prev_close = split_closes[prev_idx]
        if prev_close > cash_div > 0:
            adj_mult = (prev_close - cash_div) / prev_close
            tr_factor[: prev_idx + 1] *= adj_mult

    out["tr_adj_close"] = np.round(split_closes * tr_factor, 4)
    return out


MA_WINDOWS = (5, 10, 20, 60, 120, 240)


def compute_chart_series_and_indicators(df: pd.DataFrame) -> Dict[str, object]:
    """
    Compute moving averages and realized volatility strictly from `split_adj_close` / `tr_adj_close`.
    Never extrapolate or fabricate missing windows (e.g., <240 bars for 009816 -> MA240 is None + INSUFFICIENT_DATA).
    """
    if df.empty:
        return {
            "bar_count": 0,
            "insufficient_indicators": [f"MA{w}" for w in MA_WINDOWS],
            "latest_mas": {},
            "hv20_annualized_pct": None,
            "series": [],
        }

    ordered = df.sort_values("trade_date").copy().reset_index(drop=True)
    closes = ordered["split_adj_close"]
    tr_closes = ordered["tr_adj_close"]

    insufficient: List[str] = []
    latest_mas: Dict[str, Optional[float]] = {}

    for w in MA_WINDOWS:
        col = f"ma{w}"
        if len(ordered) < w:
            ordered[col] = np.nan
            insufficient.append(f"MA{w}")
            latest_mas[f"MA{w}"] = None
        else:
            s = closes.rolling(window=w, min_periods=w).mean()
            ordered[col] = s
            val = s.iloc[-1]
            latest_mas[f"MA{w}"] = round(float(val), 2) if pd.notna(val) else None

    # 20-day annualized historical volatility from log total returns
    log_ret = np.log(tr_closes / tr_closes.shift(1))
    hv20_series = log_ret.rolling(window=20, min_periods=20).std() * math.sqrt(252) * 100.0
    ordered["hv20"] = hv20_series
    latest_hv20 = (
        round(float(hv20_series.iloc[-1]), 2)
        if len(ordered) >= 21 and pd.notna(hv20_series.iloc[-1])
        else None
    )

    records: List[Dict[str, object]] = []
    for row in ordered.itertuples(index=False):
        records.append(
            {
                "date": row.trade_date,
                "open": round(float(row.split_adj_open), 2),
                "high": round(float(row.split_adj_high), 2),
                "low": round(float(row.split_adj_low), 2),
                "close": round(float(row.split_adj_close), 2),
                "raw_close": round(float(row.raw_close), 2),
                "tr_close": round(float(row.tr_adj_close), 2),
                "volume": int(row.volume or 0),
                "ma5": round(float(row.ma5), 2) if pd.notna(row.ma5) else None,
                "ma20": round(float(row.ma20), 2) if pd.notna(row.ma20) else None,
                "ma60": round(float(row.ma60), 2) if pd.notna(row.ma60) else None,
                "ma120": round(float(row.ma120), 2) if pd.notna(row.ma120) else None,
                "ma240": round(float(row.ma240), 2) if pd.notna(row.ma240) else None,
                "hv20": round(float(row.hv20), 2) if pd.notna(row.hv20) else None,
            }
        )

    return {
        "bar_count": len(ordered),
        "insufficient_indicators": insufficient,
        "latest_mas": latest_mas,
        "hv20_annualized_pct": latest_hv20,
        "series": records,
    }
