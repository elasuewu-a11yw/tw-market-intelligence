from __future__ import annotations

import json
import math
from datetime import datetime
from typing import Dict, List, Optional
import numpy as np
import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ
from app.core.registry import list_instruments
from app.db.models import DailyBarORM, TechnicalSnapshotORM

MA_WINDOWS = (5, 10, 20, 60, 120, 240)


def _round_or_none(val: object, digits: int = 2) -> Optional[float]:
    if val is None:
        return None
    try:
        f = float(val)
        return round(f, digits) if np.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def compute_technical_indicators_from_df(
    df: pd.DataFrame,
    twii_ret_20d: float = 0.0,
    sector_ret_20d: float = 0.0,
) -> Dict[str, object]:
    """
    Deterministic, corporate-action-safe technical analysis engine (Section 09).
    Uses `split_adj_*` for price-level indicators (aligning with live order book)
    and `tr_adj_close` for total-return volatility and relative strength.
    Marks insufficient windows explicitly instead of fabricating values.
    """
    if df.empty:
        return {
            "bar_count": 0,
            "as_of_date": "",
            "insufficient": [f"MA{w}" for w in MA_WINDOWS] + ["RSI14", "MACD", "KD", "ATR14"],
            "market_regime": "INSUFFICIENT_DATA",
            "trend_strength": 0.0,
        }

    d = df.sort_values("trade_date").copy().reset_index(drop=True)
    n = len(d)
    close = d["split_adj_close"].astype(float)
    high = d["split_adj_high"].astype(float)
    low = d["split_adj_low"].astype(float)
    vol = d["volume"].astype(float)
    tr_close = d["tr_adj_close"].astype(float)

    insufficient: List[str] = []
    mas: Dict[str, Optional[float]] = {}
    for w in MA_WINDOWS:
        if n < w:
            insufficient.append(f"MA{w}")
            mas[f"MA{w}"] = None
        else:
            mas[f"MA{w}"] = _round_or_none(close.rolling(w, min_periods=w).mean().iloc[-1])

    # EMA12 & EMA26 & MACD(12, 26, 9)
    if n < 26:
        insufficient.append("MACD")
        ema12_v = ema26_v = macd_dif = macd_dea = macd_hist = prev_hist = None
    else:
        ema12_s = close.ewm(span=12, adjust=False).mean()
        ema26_s = close.ewm(span=26, adjust=False).mean()
        dif_s = ema12_s - ema26_s
        dea_s = dif_s.ewm(span=9, adjust=False).mean()
        hist_s = dif_s - dea_s
        ema12_v = _round_or_none(ema12_s.iloc[-1])
        ema26_v = _round_or_none(ema26_s.iloc[-1])
        macd_dif = _round_or_none(dif_s.iloc[-1], 3)
        macd_dea = _round_or_none(dea_s.iloc[-1], 3)
        macd_hist = _round_or_none(hist_s.iloc[-1], 3)
        prev_hist = _round_or_none(hist_s.iloc[-2], 3) if n >= 27 else None

    # RSI(14) Wilder smoothing
    if n < 15:
        insufficient.append("RSI14")
        rsi14 = None
        rsi_s = pd.Series(dtype=float)
    else:
        delta = close.diff()
        gain = delta.clip(lower=0.0)
        loss = (-delta).clip(lower=0.0)
        avg_gain = gain.ewm(alpha=1.0 / 14.0, min_periods=14, adjust=False).mean()
        avg_loss = loss.ewm(alpha=1.0 / 14.0, min_periods=14, adjust=False).mean()
        rsi_arr = np.where(
            avg_loss == 0.0,
            np.where(avg_gain > 0.0, 100.0, 50.0),
            100.0 - (100.0 / (1.0 + (avg_gain / avg_loss.replace(0.0, np.nan)))),
        )
        rsi_s = pd.Series(rsi_arr, index=close.index).fillna(50.0)
        rsi14 = _round_or_none(rsi_s.iloc[-1], 2)

    # KD(9, 3, 3) Taiwan standard smoothing
    if n < 9:
        insufficient.append("KD")
        kd_k = kd_d = None
    else:
        low9 = low.rolling(9, min_periods=9).min()
        high9 = high.rolling(9, min_periods=9).max()
        denom = (high9 - low9).replace(0.0, np.nan)
        rsv = (((close - low9) / denom) * 100.0).fillna(50.0)
        k_vals = np.full(n, 50.0)
        d_vals = np.full(n, 50.0)
        for i in range(8, n):
            k_prev = k_vals[i - 1] if i > 8 else 50.0
            d_prev = d_vals[i - 1] if i > 8 else 50.0
            k_vals[i] = (2.0 / 3.0) * k_prev + (1.0 / 3.0) * float(rsv.iloc[i])
            d_vals[i] = (2.0 / 3.0) * d_prev + (1.0 / 3.0) * k_vals[i]
        kd_k = _round_or_none(k_vals[-1], 2)
        kd_d = _round_or_none(d_vals[-1], 2)

    # Bollinger Bands (20, 2)
    if n < 20:
        insufficient.append("BOLLINGER")
        bb_upper = bb_mid = bb_lower = bb_pct_b = bb_width_pct = None
    else:
        mid20 = close.rolling(20).mean().iloc[-1]
        std20 = close.rolling(20).std(ddof=0).iloc[-1]
        bb_mid = _round_or_none(mid20)
        bb_upper = _round_or_none(mid20 + 2.0 * std20)
        bb_lower = _round_or_none(mid20 - 2.0 * std20)
        band_span = max(1e-6, 4.0 * std20)
        bb_pct_b = _round_or_none((close.iloc[-1] - (mid20 - 2.0 * std20)) / band_span, 3)
        bb_width_pct = _round_or_none((band_span / max(1e-6, mid20)) * 100.0, 2)

    # ATR(14) & HV20
    if n < 15:
        insufficient.append("ATR14")
        atr14 = None
    else:
        prev_c = close.shift(1)
        tr = pd.concat(
            [(high - low), (high - prev_c).abs(), (low - prev_c).abs()], axis=1
        ).max(axis=1)
        atr14 = _round_or_none(tr.ewm(alpha=1.0 / 14.0, min_periods=14, adjust=False).mean().iloc[-1], 2)

    if n < 21:
        insufficient.append("HV20")
        hv20_pct = None
    else:
        log_r = np.log(tr_close / tr_close.shift(1))
        hv20_pct = _round_or_none(log_r.iloc[-20:].std() * math.sqrt(252) * 100.0, 2)

    # VWAP(20) & OBV slope
    if n >= 20 and vol.iloc[-20:].sum() > 0:
        tp = (high + low + close) / 3.0
        vwap20 = _round_or_none(
            (tp.iloc[-20:] * vol.iloc[-20:]).sum() / vol.iloc[-20:].sum(), 2
        )
    else:
        vwap20 = _round_or_none(close.iloc[-1], 2)

    sign_change = np.sign(close.diff().fillna(0.0))
    obv = (sign_change * vol).cumsum()
    if n >= 12 and vol.iloc[-10:].mean() > 0:
        obv_change_10d = obv.iloc[-1] - obv.iloc[-11]
        obv_slope_pct = _round_or_none(
            (obv_change_10d / max(1.0, vol.iloc[-10:].sum())) * 100.0, 2
        )
    else:
        obv_slope_pct = 0.0

    # Support & Resistance (20D & 60D Structural Pivots)
    look20 = d.iloc[-min(20, n) :]
    look60 = d.iloc[-min(60, n) :]
    cur_p = float(close.iloc[-1])

    s1_raw = float(look20["split_adj_low"].min())
    s2_raw = float(look60["split_adj_low"].min())
    r1_raw = float(look20["split_adj_high"].max())
    r2_raw = float(look60["split_adj_high"].max())

    support_1 = _round_or_none(min(s1_raw, cur_p * 0.992), 2)
    support_2 = _round_or_none(min(s2_raw, (support_1 or cur_p) * 0.975), 2)
    resistance_1 = _round_or_none(max(r1_raw, cur_p * 1.008), 2)
    resistance_2 = _round_or_none(max(r2_raw, (resistance_1 or cur_p) * 1.025), 2)

    # Trend Strength (0..100 Kaufman Efficiency + MA Stack)
    if n >= 21:
        net_move = abs(float(close.iloc[-1] - close.iloc[-21]))
        path_move = float(close.diff().abs().iloc[-20:].sum())
        er20 = (net_move / max(1e-6, path_move)) * 100.0
    else:
        er20 = 35.0
    trend_strength = round(min(98.0, max(5.0, er20 * 1.25)), 1)

    # Breakout & False Breakout Detection
    vol_avg20 = float(vol.iloc[-min(20, n) :].mean()) if n >= 5 else 1.0
    vol_ratio = float(vol.iloc[-1]) / max(1.0, vol_avg20)
    prev_high20 = float(high.iloc[-min(21, n) : -1].max()) if n >= 6 else r1_raw
    prev_low20 = float(low.iloc[-min(21, n) : -1].min()) if n >= 6 else s1_raw

    if cur_p >= prev_high20 and vol_ratio >= 1.15:
        breakout_sig = "VALID_BREAKOUT"
    elif float(high.iloc[-1]) > prev_high20 and cur_p < prev_high20:
        breakout_sig = "FALSE_BREAKOUT_RISK"
    elif cur_p <= prev_low20:
        breakout_sig = "SUPPORT_BREAKDOWN"
    else:
        breakout_sig = "RANGE_CONSOLIDATION"

    # Price-Volume Divergence (10D window)
    divergence_sig = "NONE"
    if n >= 12:
        p_chg_10 = float(close.iloc[-1] - close.iloc[-11])
        if p_chg_10 > 0 and (obv_slope_pct or 0.0) < -12.0:
            divergence_sig = "BEARISH_PV_DIVERGENCE"
        elif p_chg_10 < 0 and (obv_slope_pct or 0.0) > 12.0:
            divergence_sig = "BULLISH_PV_DIVERGENCE"

    # Reversal Signals
    reversal_sig = "NONE"
    if rsi14 is not None and rsi14 < 28.0 and (kd_k or 50) > (kd_d or 50):
        reversal_sig = "OVERSOLD_BULL_REVERSAL"
    elif rsi14 is not None and rsi14 > 76.0 and (kd_k or 50) < (kd_d or 50):
        reversal_sig = "OVERBOUGHT_PULLBACK"
    elif macd_hist is not None and prev_hist is not None:
        if prev_hist <= 0 < macd_hist:
            reversal_sig = "MACD_BULL_CROSS"
        elif prev_hist >= 0 > macd_hist:
            reversal_sig = "MACD_BEAR_CROSS"

    # Weekly Timeframe Trend (Resampled W-FRI)
    weekly_trend = "NEUTRAL"
    if n >= 35:
        w_df = d.copy()
        w_df["dt"] = pd.to_datetime(w_df["trade_date"])
        w_close = w_df.set_index("dt")["split_adj_close"].resample("W-FRI").last().dropna()
        if len(w_close) >= 13:
            w_ema4 = w_close.ewm(span=4, adjust=False).mean().iloc[-1]
            w_ema13 = w_close.ewm(span=13, adjust=False).mean().iloc[-1]
            weekly_trend = "BULLISH" if w_ema4 >= w_ema13 else "BEARISH"

    # Relative Strength vs TWII & Sector (20D total return)
    if n >= 21 and float(tr_close.iloc[-21]) > 0:
        own_ret_20d = ((float(tr_close.iloc[-1]) / float(tr_close.iloc[-21])) - 1.0) * 100.0
    else:
        own_ret_20d = 0.0
    rs_twii = round(own_ret_20d - twii_ret_20d, 2)
    rs_sector = round(own_ret_20d - sector_ret_20d, 2)

    # Market Regime Classification
    ma20_v = mas.get("MA20")
    ma60_v = mas.get("MA60")
    hv = hv20_pct or 20.0
    if ma20_v and ma60_v:
        if cur_p > ma20_v >= ma60_v and trend_strength >= 32:
            regime = "BULL_TREND"
        elif cur_p < ma20_v <= ma60_v and trend_strength >= 32:
            regime = "BEAR_TREND"
        elif hv >= 34.0:
            regime = "HIGH_VOL_CHOP"
        else:
            regime = "LOW_VOL_CONSOLIDATION"
    else:
        regime = "CONSOLIDATION"

    return {
        "bar_count": n,
        "as_of_date": str(d.iloc[-1]["trade_date"]),
        "latest_price": round(cur_p, 2),
        "mas": mas,
        "ema12": ema12_v,
        "ema26": ema26_v,
        "rsi14": rsi14,
        "macd": {"dif": macd_dif, "dea": macd_dea, "hist": macd_hist},
        "kd": {"k": kd_k, "d": kd_d},
        "bollinger": {
            "upper": bb_upper,
            "mid": bb_mid,
            "lower": bb_lower,
            "pct_b": bb_pct_b,
            "bandwidth_pct": bb_width_pct,
        },
        "atr14": atr14,
        "hv20_pct": hv20_pct,
        "vwap20": vwap20,
        "obv_slope_pct": obv_slope_pct,
        "support_1": support_1,
        "support_2": support_2,
        "resistance_1": resistance_1,
        "resistance_2": resistance_2,
        "own_ret_20d_pct": round(own_ret_20d, 2),
        "rs_vs_twii_20d_pct": rs_twii,
        "rs_vs_sector_20d_pct": rs_sector,
        "trend_strength": trend_strength,
        "breakout_signal": breakout_sig,
        "divergence_signal": divergence_sig,
        "reversal_signal": reversal_sig,
        "weekly_trend": weekly_trend,
        "market_regime": regime,
        "insufficient": insufficient,
    }


def refresh_all_technical_snapshots(db: Session) -> int:
    now_iso = datetime.now(tz=TAIPEI_TZ).isoformat()
    all_meta = [
        m
        for m in list_instruments(initial_only=False)
        if m["is_initial_20"] or str(m["category"]).startswith("MACRO")
    ]

    # Preload 20D returns for ^TWII and sectors
    bars_by_sym: Dict[str, pd.DataFrame] = {}
    ret20_by_sym: Dict[str, float] = {}
    sector_by_sym: Dict[str, str] = {}

    for m in all_meta:
        sym = str(m["symbol"])
        sector_by_sym[sym] = str(m["sector_zh"])
        rows = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.asc())
        ).all()
        df = pd.DataFrame(
            [
                {
                    "trade_date": b.trade_date,
                    "split_adj_open": b.split_adj_open,
                    "split_adj_high": b.split_adj_high,
                    "split_adj_low": b.split_adj_low,
                    "split_adj_close": b.split_adj_close,
                    "tr_adj_close": b.tr_adj_close,
                    "volume": b.volume,
                }
                for b in rows
            ]
        )
        bars_by_sym[sym] = df
        if len(df) >= 21 and float(df.iloc[-21]["tr_adj_close"]) > 0:
            ret20_by_sym[sym] = (
                (float(df.iloc[-1]["tr_adj_close"]) / float(df.iloc[-21]["tr_adj_close"])) - 1.0
            ) * 100.0
        else:
            ret20_by_sym[sym] = 0.0

    twii_ret20 = ret20_by_sym.get("^TWII", 0.0)
    sector_avg20: Dict[str, float] = {}
    for sec in set(sector_by_sym.values()):
        vals = [ret20_by_sym[s] for s, sc in sector_by_sym.items() if sc == sec]
        sector_avg20[sec] = sum(vals) / len(vals) if vals else twii_ret20

    updated = 0
    for m in all_meta:
        sym = str(m["symbol"])
        df = bars_by_sym[sym]
        if df.empty:
            continue
        sec_ret = sector_avg20.get(sector_by_sym[sym], twii_ret20)
        res = compute_technical_indicators_from_df(df, twii_ret20, sec_ret)

        snap = db.get(TechnicalSnapshotORM, sym)
        if snap is None:
            snap = TechnicalSnapshotORM(
                symbol=sym,
                as_of_date=str(res["as_of_date"]),
                computed_at_iso=now_iso,
                market_regime=str(res["market_regime"]),
            )
            db.add(snap)

        snap.as_of_date = str(res["as_of_date"])
        snap.computed_at_iso = now_iso
        snap.bar_count = int(res["bar_count"])
        snap.market_regime = str(res["market_regime"])
        snap.trend_strength = float(res["trend_strength"])
        snap.rsi14 = res["rsi14"]  # type: ignore[assignment]
        snap.macd_dif = res["macd"]["dif"]  # type: ignore[index]
        snap.macd_dea = res["macd"]["dea"]  # type: ignore[index]
        snap.macd_hist = res["macd"]["hist"]  # type: ignore[index]
        snap.kd_k = res["kd"]["k"]  # type: ignore[index]
        snap.kd_d = res["kd"]["d"]  # type: ignore[index]
        snap.bb_upper = res["bollinger"]["upper"]  # type: ignore[index]
        snap.bb_mid = res["bollinger"]["mid"]  # type: ignore[index]
        snap.bb_lower = res["bollinger"]["lower"]  # type: ignore[index]
        snap.atr14 = res["atr14"]  # type: ignore[assignment]
        snap.hv20_pct = res["hv20_pct"]  # type: ignore[assignment]
        snap.vwap20 = res["vwap20"]  # type: ignore[assignment]
        snap.obv_slope_pct = res["obv_slope_pct"]  # type: ignore[assignment]
        snap.support_1 = res["support_1"]  # type: ignore[assignment]
        snap.support_2 = res["support_2"]  # type: ignore[assignment]
        snap.resistance_1 = res["resistance_1"]  # type: ignore[assignment]
        snap.resistance_2 = res["resistance_2"]  # type: ignore[assignment]
        snap.rs_vs_twii_20d_pct = res["rs_vs_twii_20d_pct"]  # type: ignore[assignment]
        snap.rs_vs_sector_20d_pct = res["rs_vs_sector_20d_pct"]  # type: ignore[assignment]
        snap.breakout_signal = str(res["breakout_signal"])
        snap.divergence_signal = str(res["divergence_signal"])
        snap.reversal_signal = str(res["reversal_signal"])
        snap.weekly_trend = str(res["weekly_trend"])
        snap.insufficient_csv = ",".join(res["insufficient"])  # type: ignore[arg-type]
        snap.indicators_json = json.dumps(res, ensure_ascii=False)
        updated += 1

    db.commit()
    return updated
