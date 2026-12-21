from __future__ import annotations

import math
from datetime import datetime
from typing import Any, Dict, List, Tuple
import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ
from app.db.models import (
    CatalystCalendarORM,
    DailyBarORM,
    IntelligenceEventORM,
    QuoteSnapshotORM,
)

GEOPOLITICAL_KEYWORDS: Tuple[str, ...] = (
    "關稅",
    "tariff",
    "出口管制",
    "晶片禁令",
    "禁令",
    "制裁",
    "sanction",
    "地緣",
    "台海",
    "中東",
    "紅海",
    "戰爭",
    "衝突",
    "聯準會",
    "fomc",
    "fed",
    "降息",
    "升息",
    "通膨",
    "cpi",
    "pce",
    "非農",
    "美債",
    "殖利率",
    "匯率",
    "油價",
    "opec",
)


def _ret_nd(bars: List[DailyBarORM], n_days: int) -> float:
    if len(bars) <= n_days:
        return 0.0
    p_now = float(bars[-1].tr_adj_close or bars[-1].split_adj_close or 0.0)
    p_old = float(bars[-1 - n_days].tr_adj_close or bars[-1 - n_days].split_adj_close or 0.0)
    return ((p_now / p_old) - 1.0) * 100.0 if p_old > 0 else 0.0


def _clip(val: float, lo: float, hi: float) -> float:
    return round(float(np.clip(val, lo, hi)), 2)


def apply_dynamic_global_weights(
    base_weights: Tuple[float, float, float, float, float, float, float, float],
    weight_boost_pct: float,
) -> Tuple[float, float, float, float, float, float, float, float]:
    """
    Regime-Adaptive Dynamic Factor Weighting:
    Shifts `weight_boost_pct` (0..12%) into Global/Macro/Event-Risk factors (indices 0, 5, 7)
    when international macro or geopolitical risk surges, scaling domestic factors (1, 2, 3, 4, 6)
    proportionally so the 8 weights ALWAYS sum to exact 100.0%.
    """
    boost = float(np.clip(weight_boost_pct, 0.0, 14.0))
    if boost < 0.15:
        return base_weights

    w = list(base_weights)
    global_idxs = (0, 5, 7)  # F1_GLOBAL_MARKET, F6_MACRO, F8_EVENT_RISK
    dom_idxs = (1, 2, 3, 4, 6)
    dom_sum = sum(w[i] for i in dom_idxs)
    if dom_sum <= boost + 10.0:
        return base_weights

    # Distribute boost: 48% to F1 Global, 26% to F6 Macro/FX/Rates, 26% to F8 Event/Geopolitical Risk
    w[0] += boost * 0.48
    w[5] += boost * 0.26
    w[7] += boost * 0.26

    scale = (dom_sum - boost) / dom_sum
    for i in dom_idxs:
        w[i] = w[i] * scale

    rounded = [round(v, 1) for v in w]
    diff = round(100.0 - sum(rounded), 1)
    # Adjust largest weight by residual 0.1% so sum == 100.0 exactly
    max_i = int(np.argmax(rounded))
    rounded[max_i] = round(rounded[max_i] + diff, 1)
    return (
        rounded[0],
        rounded[1],
        rounded[2],
        rounded[3],
        rounded[4],
        rounded[5],
        rounded[6],
        rounded[7],
    )


def compute_global_situation_snapshot(db: Session) -> Dict[str, Any]:
    """
    5-Pillar Forward Global Situation & Geopolitical Risk Transmission Engine ($0 Public Data):
      1. Cross-Border Overnight Lead-Lag Gap (^SOX, TSM ADR spread, NVDA, ^GSPC vs ^TWII)
      2. Global Volatility & Fear Velocity (^VIX level + 1D/5D surge acceleration)
      3. FX, US Treasury Yields & Energy Geopolitical Shock (TWD=X, ^TNX, CL=F)
      4. Geopolitical & Macro Policy News Radar (time-decayed global headlines & trade/tariff signals)
      5. Imminent 7-Day Global Catalyst Window (FOMC, CPI, mega-cap tech earnings, tariff dates)
    """
    now_tpe = datetime.now(tz=TAIPEI_TZ)
    today_str = now_tpe.strftime("%Y-%m-%d")

    macro_syms = ("^SOX", "TSM", "NVDA", "^GSPC", "^TWII", "2330", "TWD=X", "^TNX", "^VIX", "CL=F", "00679B")
    snaps = {
        s.symbol: s
        for s in db.scalars(select(QuoteSnapshotORM).where(QuoteSnapshotORM.symbol.in_(macro_syms))).all()
    }
    bars_map: Dict[str, List[DailyBarORM]] = {}
    for sym in macro_syms:
        bars_map[sym] = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.asc())
        ).all()

    # Pillar 1: Cross-Border Overnight Lead-Lag Gap
    sox_1d = _ret_nd(bars_map["^SOX"], 1)
    sox_5d = _ret_nd(bars_map["^SOX"], 5)
    sp_1d = _ret_nd(bars_map["^GSPC"], 1)
    sp_5d = _ret_nd(bars_map["^GSPC"], 5)
    nvda_5d = _ret_nd(bars_map["NVDA"], 5)
    tw_1d = _ret_nd(bars_map["^TWII"], 1)

    us_comp_1d = 0.65 * sox_1d + 0.35 * sp_1d
    unpriced_overnight_gap = round(0.55 * us_comp_1d - tw_1d, 2)

    adr_prem = 0.0
    if "TSM" in snaps and "2330" in snaps and "TWD=X" in snaps and (snaps["2330"].price or 0) > 0:
        adr_prem = (
            (((snaps["TSM"].price * snaps["TWD=X"].price) / 5.0) / snaps["2330"].price - 1.0) * 100.0
        )

    p1_bias = _clip(
        unpriced_overnight_gap * 14.0 + sox_5d * 4.2 + nvda_5d * 2.2 + (adr_prem - 12.0) * 1.6,
        -100.0,
        100.0,
    )
    p1_risk = _clip(abs(unpriced_overnight_gap) * 16.0 + max(0.0, -sox_5d) * 7.5 + 18.0, 8.0, 96.0)

    # Pillar 2: Global Fear & Volatility Velocity (^VIX level + 5D surge velocity)
    vix_bars = bars_map["^VIX"]
    vix_lvl = (
        float(snaps["^VIX"].price)
        if "^VIX" in snaps and snaps["^VIX"].price
        else (float(vix_bars[-1].raw_close) if vix_bars else 18.5)
    )
    vix_5d_chg = _ret_nd(vix_bars, 5)
    p2_risk = _clip((vix_lvl - 13.5) * 4.2 + max(0.0, vix_5d_chg) * 1.35 + 15.0, 5.0, 98.0)
    p2_bias = _clip((19.0 - vix_lvl) * 3.8 - vix_5d_chg * 1.1, -100.0, 100.0)

    # Pillar 3: FX, US10Y Yields & Energy Geopolitical Shock
    fx_5d = _ret_nd(bars_map["TWD=X"], 5)  # + = TWD depreciation (foreign outflow pressure)
    tnx_5d = _ret_nd(bars_map["^TNX"], 5)
    oil_5d = _ret_nd(bars_map["CL=F"], 5)
    p3_risk = _clip(
        20.0 + max(0.0, fx_5d) * 22.0 + abs(tnx_5d) * 5.5 + max(0.0, abs(oil_5d) - 2.5) * 6.5,
        8.0,
        96.0,
    )
    p3_bias = _clip(-fx_5d * 18.0 - tnx_5d * 4.5 - max(0.0, oil_5d - 3.0) * 4.0, -100.0, 100.0)

    # Pillar 4: Geopolitical & Macro Policy Intelligence Radar
    events = db.scalars(
        select(IntelligenceEventORM).order_by(IntelligenceEventORM.id.desc()).limit(60)
    ).all()
    geo_hits: List[Dict[str, Any]] = []
    geo_weighted_dir = 0.0
    geo_stress_acc = 0.0

    for ev in events:
        text_low = f"{ev.title} {ev.summary}".lower()
        is_geo = ev.layer == "GLOBAL_MACRO" or any(kw in text_low for kw in GEOPOLITICAL_KEYWORDS)
        if not is_geo:
            continue
        # Recency decay (half-life ~36h)
        age_hours = 18.0
        try:
            pub_dt = datetime.fromisoformat(ev.published_at_iso.replace("Z", "+00:00"))
            if pub_dt.tzinfo is None:
                pub_dt = pub_dt.replace(tzinfo=TAIPEI_TZ)
            age_hours = max(0.5, (now_tpe - pub_dt).total_seconds() / 3600.0)
        except Exception:
            age_hours = 18.0
        decay = math.exp(-age_hours / 48.0)
        sign = 1.0 if ev.impact_direction == "BULLISH" else (-1.0 if ev.impact_direction == "BEARISH" else 0.0)
        mag = float(ev.impact_magnitude or 2)
        cred = float(ev.credibility_score or 75) / 100.0
        geo_weighted_dir += sign * mag * cred * decay * 14.0
        geo_stress_acc += (1.35 if sign < 0 else 0.65) * mag * cred * decay * 11.0
        if len(geo_hits) < 5:
            geo_hits.append(
                {
                    "id": ev.id,
                    "title": ev.title,
                    "impact_direction": ev.impact_direction,
                    "category_zh": ev.category_zh,
                    "published_at_iso": ev.published_at_iso,
                    "source_name": ev.source_name,
                }
            )

    p4_bias = _clip(geo_weighted_dir, -100.0, 100.0)
    p4_risk = _clip(22.0 + geo_stress_acc, 10.0, 96.0)

    # Pillar 5: Imminent 7-Day Global & Taiwan Market Catalyst Countdown
    catalysts = db.scalars(
        select(CatalystCalendarORM)
        .where(CatalystCalendarORM.event_date >= today_str)
        .order_by(CatalystCalendarORM.event_date.asc())
        .limit(12)
    ).all()
    imminent_list: List[Dict[str, Any]] = []
    cat_risk_acc = 14.0
    macro_cat_cnt = 0
    tw_cat_cnt = 0
    for c in catalysts:
        try:
            days_until = (
                datetime.strptime(c.event_date[:10], "%Y-%m-%d").date() - now_tpe.date()
            ).days
        except Exception:
            days_until = 10
        if days_until <= 7:
            clean_t = (c.title or "").replace("季度指數成分股調整盤後生效基準窗口", "季度指數調整生效")
            is_routine_div = ("除息" in clean_t or "除權" in clean_t)
            is_tw_local = is_routine_div or bool("00" in clean_t or "台股" in clean_t or "指數調整" in clean_t)
            if is_tw_local:
                tw_cat_cnt += 1
            else:
                macro_cat_cnt += 1
            # Routine ETF ex-dividends should not inflate macro shock risk to 75+
            if is_routine_div:
                vol_w = 5.0
            elif is_tw_local:
                vol_w = 10.0
            else:
                vol_w = 22.0 if c.expected_volatility == "HIGH" else 12.0
            prox_mult = 1.25 if days_until <= 2 else (1.0 if days_until <= 5 else 0.75)
            cat_risk_acc += vol_w * prox_mult
            imminent_list.append(
                {
                    "event_date": c.event_date,
                    "days_until": max(0, days_until),
                    "title": clean_t,
                    "expected_volatility": c.expected_volatility,
                    "event_type": c.event_type,
                }
            )
    p5_risk = _clip(cat_risk_acc, 12.0, 95.0)

    # Composite Global Risk Index (0..100) & Forward Global Directional Bias (-100..+100)
    global_risk_index = _clip(
        0.24 * p1_risk + 0.26 * p2_risk + 0.20 * p3_risk + 0.16 * p4_risk + 0.14 * p5_risk,
        5.0,
        98.0,
    )
    global_direction_bias = _clip(
        0.42 * p1_bias + 0.22 * p2_bias + 0.20 * p3_bias + 0.16 * p4_bias,
        -100.0,
        100.0,
    )

    if global_risk_index >= 68.0:
        regime_code = "GEOPOLITICAL_STRESS"
        regime_zh = "國際高壓震盪（防禦優先）"
        regime_en = "High Global / Geopolitical Stress"
    elif global_risk_index >= 48.0:
        regime_code = "MACRO_VIGILANCE"
        regime_zh = "國際宏觀警戒（波動放大）"
        regime_en = "Elevated Macro Vigilance"
    elif global_direction_bias >= 15.0:
        regime_code = "CALM_TAILWIND"
        regime_zh = "國際順風領漲（科技偏多）"
        regime_en = "Global Risk-On Tailwind"
    else:
        regime_code = "NORMAL_LINKAGE"
        regime_zh = "常態跨國連動（均衡觀察）"
        regime_en = "Normal Cross-Market Linkage"

    # Dynamic weight shift into Global/Macro/Event-Risk factors when global stress rises above 34
    dynamic_weight_boost = _clip(max(0.0, (global_risk_index - 34.0) * 0.24), 0.0, 12.0)
    # Proactive interval expansion multiplier & downside tail protection
    vol_expansion_mult = round(
        float(np.clip(1.0 + max(0.0, global_risk_index - 42.0) * 0.0062, 1.0, 1.34)), 3
    )
    downside_skew_z = round(
        float(np.clip(-max(0.0, global_risk_index - 48.0) * 0.0045, -0.24, 0.0)), 3
    )

    pillars = [
        {
            "key": "CROSS_BORDER_LEAD",
            "name_zh": "跨市場隔夜領先差",
            "name_en": "Overnight US Lead-Lag",
            "risk_score": p1_risk,
            "direction_bias": p1_bias,
            "detail_zh": f"美股領先缺口 {unpriced_overnight_gap:+.2f}% · 費半5D {sox_5d:+.1f}% · TSM溢價 {adr_prem:+.2f}%",
        },
        {
            "key": "VIX_FEAR_VELOCITY",
            "name_zh": "國際恐慌與波動增速",
            "name_en": "VIX Fear & Velocity",
            "risk_score": p2_risk,
            "direction_bias": p2_bias,
            "detail_zh": f"VIX 指數 {vix_lvl:.1f}（5日變動 {vix_5d_chg:+.1f}%）",
        },
        {
            "key": "FX_YIELD_ENERGY",
            "name_zh": "匯率・美債・能源衝擊",
            "name_en": "FX, US10Y & Oil Shock",
            "risk_score": p3_risk,
            "direction_bias": p3_bias,
            "detail_zh": f"USD/TWD 5D {fx_5d:+.2f}% · 美債10Y {tnx_5d:+.1f}% · 原油 {oil_5d:+.1f}%",
        },
        {
            "key": "GEOPOLITICAL_POLICY_NEWS",
            "name_zh": "國際政經與關稅情報",
            "name_en": "Geopolitics & Trade Policy",
            "risk_score": p4_risk,
            "direction_bias": p4_bias,
            "detail_zh": f"近48h加權國際政經情報 {len(geo_hits)} 則（多空傾向 {p4_bias:+.0f}）",
        },
        {
            "key": "IMMINENT_CATALYSTS",
            "name_zh": "未來7日台股與國際事件",
            "name_en": "7-Day Macro & TW Catalysts",
            "risk_score": p5_risk,
            "direction_bias": 0.0,
            "detail_zh": (
                f"國際總經 {macro_cat_cnt} 項 · 台股除息／調整 {tw_cat_cnt} 項"
                if imminent_list
                else "未來 7 日無已排定重大央行／財報事件"
            ),
        },
    ]

    bias_phrase = "偏多順風" if global_direction_bias >= 12 else ("偏空逆風" if global_direction_bias <= -12 else "多空拉鋸")
    headline_zh = (
        f"今日跨市開盤風向：{bias_phrase}（費半5日 {sox_5d:+.1f}%、TSM ADR 溢價 {adr_prem:+.2f}%、VIX {vix_lvl:.1f}），"
        f"建議留意匯率與隔夜美股波動對台股權值股的開盤傳導。"
    )
    headline_en = (
        f"Cross-Market Wind: SOX 5D {sox_5d:+.1f}%, TSM ADR Premium {adr_prem:+.2f}%, VIX {vix_lvl:.1f}."
    )

    return {
        "as_of_iso": now_tpe.isoformat(),
        "regime_code": regime_code,
        "regime_label_zh": regime_zh,
        "regime_label_en": regime_en,
        "global_risk_index": global_risk_index,
        "global_direction_bias": global_direction_bias,
        "dynamic_global_weight_boost_pct": dynamic_weight_boost,
        "vol_expansion_mult": vol_expansion_mult,
        "downside_skew_z": downside_skew_z,
        "unpriced_overnight_gap_pct": unpriced_overnight_gap,
        "tsm_adr_premium_pct": round(adr_prem, 2),
        "vix_level": round(vix_lvl, 2),
        "vix_5d_change_pct": round(vix_5d_chg, 2),
        "fx_twd_5d_pct": round(fx_5d, 2),
        "oil_5d_pct": round(oil_5d, 2),
        "us10y_5d_pct": round(tnx_5d, 2),
        "headline_zh": headline_zh,
        "headline_en": headline_en,
        "pillars": pillars,
        "geopolitical_headlines": geo_hits,
        "imminent_catalysts": imminent_list[:4],
    }


def fit_causal_global_lead_lag_ridge(
    sym_bars: List[DailyBarORM],
    sox_bars: List[DailyBarORM],
    vix_bars: List[DailyBarORM],
    fx_bars: List[DailyBarORM],
    horizon_days: int,
) -> Tuple[float, float]:
    """
    Strictly causal (zero look-ahead) L2-regularized Ridge regression learning how each
    Taiwan stock/ETF empirically responds over forward `h` trading days to:
      [own_5d, own_20d, sox_1d_lead, sox_5d, vix_5d_chg, fx_twd_5d].
    Falls back gracefully to 0.0 if aligned macro sample < 75 trading days.
    Returns `(pred_return_pct, learned_sox_sensitivity)`.
    """
    h = max(1, horizon_days)
    if len(sym_bars) < 85 + h or len(sox_bars) < 60:
        return 0.0, 0.0

    def _close_map(bars: List[DailyBarORM], use_raw: bool = False) -> Dict[str, float]:
        out: Dict[str, float] = {}
        for b in bars:
            px = float(b.raw_close if use_raw else (b.tr_adj_close or b.split_adj_close or 0.0))
            if px > 0:
                out[b.trade_date] = math.log(px)
        return out

    sym_lp = _close_map(sym_bars)
    sox_lp = _close_map(sox_bars)
    vix_lp = _close_map(vix_bars, use_raw=True)
    fx_lp = _close_map(fx_bars, use_raw=True)

    dates = [b.trade_date for b in sym_bars if b.trade_date in sym_lp]
    n = len(dates)
    if n < 85 + h:
        return 0.0, 0.0

    # Forward-fill macro log prices onto Taiwan trading calendar causally (only past <= date!)
    def _align_series(lp_map: Dict[str, float], default_val: float = 0.0) -> np.ndarray:
        arr = np.zeros(n, dtype=float)
        sorted_k = sorted(lp_map.keys())
        if not sorted_k:
            return arr
        ptr = 0
        last_v = lp_map[sorted_k[0]] if sorted_k else default_val
        for i, d in enumerate(dates):
            while ptr < len(sorted_k) and sorted_k[ptr] <= d:
                last_v = lp_map[sorted_k[ptr]]
                ptr += 1
            arr[i] = last_v
        return arr

    s_arr = np.array([sym_lp[d] for d in dates], dtype=float)
    sox_arr = _align_series(sox_lp)
    vix_arr = _align_series(vix_lp)
    fx_arr = _align_series(fx_lp)

    # Build causal design matrix on [20 .. n - h - 1]
    t_idx = np.arange(20, n - h)
    if len(t_idx) < 45:
        return 0.0, 0.0

    y = s_arr[t_idx + h] - s_arr[t_idx]
    X = np.column_stack(
        [
            s_arr[t_idx] - s_arr[t_idx - 5],
            s_arr[t_idx] - s_arr[t_idx - 20],
            sox_arr[t_idx] - sox_arr[t_idx - 1],
            sox_arr[t_idx] - sox_arr[t_idx - 5],
            vix_arr[t_idx] - vix_arr[t_idx - 5],
            fx_arr[t_idx] - fx_arr[t_idx - 5],
        ]
    )

    # Heavy L2 Ridge penalty (lambda = 32.0) prevents overfitting macro noise!
    lam_eye = np.diag([25.0, 25.0, 32.0, 32.0, 38.0, 38.0])
    w = np.linalg.solve(X.T @ X + lam_eye, X.T @ y)

    cur_x = np.array(
        [
            s_arr[-1] - s_arr[-6],
            s_arr[-1] - s_arr[-21],
            sox_arr[-1] - sox_arr[-2],
            sox_arr[-1] - sox_arr[-6],
            vix_arr[-1] - vix_arr[-6],
            fx_arr[-1] - fx_arr[-6],
        ],
        dtype=float,
    )
    pred_pct = float(np.dot(w, cur_x)) * 100.0
    sox_sens = round(float(w[2] + w[3]), 3)
    return pred_pct, sox_sens


def evaluate_global_ablation_backtest(
    db: Session, symbol: str = "0050", horizon_days: int = 5
) -> Dict[str, Any]:
    """
    Out-of-Sample Walk-Forward Ablation Study comparing:
      A) Domestic-Only Autoregressive Baseline (ignoring ^SOX / ^VIX / USD-TWD)
      B) Global-Situation & Risk-Augmented Model (incorporating causal US lead-lag + VIX/FX stress)
    Strictly expanding window with purge gap `h` so zero future leakage occurs.
    """
    h = max(1, horizon_days)
    sym_bars = db.scalars(
        select(DailyBarORM)
        .where(DailyBarORM.symbol == symbol)
        .order_by(DailyBarORM.trade_date.asc())
    ).all()
    sox_bars = db.scalars(
        select(DailyBarORM).where(DailyBarORM.symbol == "^SOX").order_by(DailyBarORM.trade_date.asc())
    ).all()
    vix_bars = db.scalars(
        select(DailyBarORM).where(DailyBarORM.symbol == "^VIX").order_by(DailyBarORM.trade_date.asc())
    ).all()
    fx_bars = db.scalars(
        select(DailyBarORM).where(DailyBarORM.symbol == "TWD=X").order_by(DailyBarORM.trade_date.asc())
    ).all()

    if len(sym_bars) < 140 + h or len(sox_bars) < 80:
        return {
            "symbol": symbol,
            "horizon": f"{h}D",
            "sample_count": 0,
            "status": "INSUFFICIENT_HISTORY",
        }

    def _lp_map(bars: List[DailyBarORM], raw: bool = False) -> Dict[str, float]:
        return {
            b.trade_date: math.log(float(b.raw_close if raw else (b.tr_adj_close or b.split_adj_close)))
            for b in bars
            if float(b.raw_close if raw else (b.tr_adj_close or b.split_adj_close or 0.0)) > 0
        }

    sym_lp = _lp_map(sym_bars)
    sox_lp = _lp_map(sox_bars)
    vix_lp = _lp_map(vix_bars, raw=True)
    fx_lp = _lp_map(fx_bars, raw=True)
    dates = [b.trade_date for b in sym_bars if b.trade_date in sym_lp]
    n = len(dates)

    def _align(lp: Dict[str, float]) -> np.ndarray:
        arr = np.zeros(n, dtype=float)
        sk = sorted(lp.keys())
        if not sk:
            return arr
        p = 0
        lv = lp[sk[0]]
        for i, d in enumerate(dates):
            while p < len(sk) and sk[p] <= d:
                lv = lp[sk[p]]
                p += 1
            arr[i] = lv
        return arr

    s_arr = np.array([sym_lp[d] for d in dates], dtype=float)
    sox_arr = _align(sox_lp)
    vix_arr = _align(vix_lp)
    fx_arr = _align(fx_lp)

    err_dom: List[float] = []
    err_glb: List[float] = []
    hit_dom = 0
    hit_glb = 0
    cov_dom = 0
    cov_glb = 0

    eval_start = max(100, n - 120 - h)
    lam_dom = 25.0 * np.eye(2)
    lam_glb = np.diag([25.0, 25.0, 32.0, 32.0, 38.0, 38.0])

    for t in range(eval_start, n - h):
        tr_idx = np.arange(20, t - h)
        if len(tr_idx) < 45:
            continue
        y_tr = s_arr[tr_idx + h] - s_arr[tr_idx]
        X_dom = np.column_stack([s_arr[tr_idx] - s_arr[tr_idx - 5], s_arr[tr_idx] - s_arr[tr_idx - 20]])
        X_glb = np.column_stack(
            [
                X_dom,
                sox_arr[tr_idx] - sox_arr[tr_idx - 1],
                sox_arr[tr_idx] - sox_arr[tr_idx - 5],
                vix_arr[tr_idx] - vix_arr[tr_idx - 5],
                fx_arr[tr_idx] - fx_arr[tr_idx - 5],
            ]
        )
        w_d = np.linalg.solve(X_dom.T @ X_dom + lam_dom, X_dom.T @ y_tr)
        w_g = np.linalg.solve(X_glb.T @ X_glb + lam_glb, X_glb.T @ y_tr)

        xd_t = np.array([s_arr[t] - s_arr[t - 5], s_arr[t] - s_arr[t - 20]])
        xg_t = np.array(
            [
                xd_t[0],
                xd_t[1],
                sox_arr[t] - sox_arr[t - 1],
                sox_arr[t] - sox_arr[t - 5],
                vix_arr[t] - vix_arr[t - 5],
                fx_arr[t] - fx_arr[t - 5],
            ]
        )
        pred_d = float(np.dot(w_d, xd_t)) * 100.0
        pred_g = float(np.dot(w_g, xg_t)) * 100.0
        act = (math.exp(float(s_arr[t + h] - s_arr[t])) - 1.0) * 100.0

        err_dom.append(abs(act - pred_d))
        err_glb.append(abs(act - pred_g))
        if (pred_d >= 0 and act >= 0) or (pred_d < 0 and act < 0):
            hit_dom += 1
        if (pred_g >= 0 and act >= 0) or (pred_g < 0 and act < 0):
            hit_glb += 1

        # Trailing 20D realized vol + VIX shock buffer check
        loc_sig = float(np.std(np.diff(s_arr[max(0, t - 25) : t + 1]))) * math.sqrt(h) * 100.0
        loc_sig = max(0.5, loc_sig)
        vix_jump = max(0.0, float(vix_arr[t] - vix_arr[t - 5]))
        glb_sig = loc_sig * min(1.32, 1.0 + vix_jump * 0.85)
        if abs(act - pred_d) <= 1.2816 * loc_sig:
            cov_dom += 1
        if abs(act - pred_g) <= 1.2816 * glb_sig:
            cov_glb += 1

    cnt = len(err_dom)
    if cnt == 0:
        return {"symbol": symbol, "horizon": f"{h}D", "sample_count": 0, "status": "INSUFFICIENT_HISTORY"}

    mae_d = round(float(np.mean(err_dom)), 3)
    mae_g = round(float(np.mean(err_glb)), 3)
    cov_d_pct = round(cov_dom / cnt * 100.0, 1)
    cov_g_pct = round(cov_glb / cnt * 100.0, 1)
    return {
        "symbol": symbol,
        "horizon": f"{h}D",
        "sample_count": cnt,
        "status": "OK",
        "domestic_only": {
            "mae_pct": mae_d,
            "dir_hit_rate_pct": round(hit_dom / cnt * 100.0, 1),
            "interval_coverage_pct": cov_d_pct,
        },
        "global_risk_augmented": {
            "mae_pct": mae_g,
            "dir_hit_rate_pct": round(hit_glb / cnt * 100.0, 1),
            "interval_coverage_pct": cov_g_pct,
        },
        "mae_delta_pct": round(mae_g - mae_d, 3),
        "coverage_gain_pct": round(cov_g_pct - cov_d_pct, 1),
    }
