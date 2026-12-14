from __future__ import annotations

import json
from datetime import datetime
from typing import Dict, List, Tuple
import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ
from app.core.registry import list_tw_research_universe
from app.db.models import (
    CatalystCalendarORM,
    DailyBarORM,
    FactorSnapshotORM,
    InstitutionalFlowORM,
    IntelligenceEventORM,
    MarginShortORM,
    MonthlyRevenueORM,
    QuoteSnapshotORM,
    TdccHoldingORM,
    TechnicalSnapshotORM,
)
from app.schemas.contracts import EightFactorBundleContract, FactorScoreContract
from app.services.global_risk_engine import (
    apply_dynamic_global_weights,
    compute_global_situation_snapshot,
)

# Archetype-specific weight profiles (Section 08 & 10). Every profile strictly sums to 100.0%!
ARCHETYPE_WEIGHTS: Dict[str, Tuple[float, float, float, float, float, float, float, float]] = {
    "ETF_MARKET_CAP": (18.0, 18.0, 16.0, 15.0, 11.0, 10.0, 6.0, 6.0),
    "ETF_HIGH_DIVIDEND": (10.0, 14.0, 15.0, 18.0, 17.0, 13.0, 6.0, 7.0),
    "ETF_ACTIVE": (15.0, 15.0, 17.0, 16.0, 16.0, 8.0, 7.0, 6.0),
    "ETF_LEVERAGED_2X": (18.0, 20.0, 18.0, 12.0, 8.0, 8.0, 6.0, 10.0),
    "SEMI_FOUNDRY_LEADER": (20.0, 11.0, 15.0, 15.0, 17.0, 8.0, 8.0, 6.0),
    "SEMI_IC_DESIGN": (18.0, 12.0, 16.0, 15.0, 17.0, 8.0, 8.0, 6.0),
    "SEMI_MATURE_MEMORY": (16.0, 12.0, 17.0, 16.0, 17.0, 8.0, 8.0, 6.0),
    "AI_SERVER_EMS": (18.0, 11.0, 15.0, 16.0, 18.0, 8.0, 8.0, 6.0),
    "AI_POWER_THERMAL": (17.0, 11.0, 16.0, 16.0, 18.0, 8.0, 8.0, 6.0),
    "FINANCIAL_HOLDING": (10.0, 13.0, 14.0, 15.0, 15.0, 20.0, 6.0, 7.0),
    "CYCLICAL_SHIPPING_MATERIALS": (12.0, 11.0, 16.0, 15.0, 18.0, 14.0, 7.0, 7.0),
    "DEFAULT": (14.0, 14.0, 16.0, 16.0, 14.0, 10.0, 8.0, 8.0),
}


def _clip100(val: float) -> float:
    return round(float(np.clip(val, -100.0, 100.0)), 1)


def _ret_nd(bars: List[DailyBarORM], n_days: int) -> float:
    if len(bars) <= n_days:
        return 0.0
    p_now = bars[-1].tr_adj_close
    p_old = bars[-1 - n_days].tr_adj_close
    return ((p_now / p_old) - 1.0) * 100.0 if p_old > 0 else 0.0


def _compute_rolling_ols_tw_residual(
    twii_bars: List[DailyBarORM],
    sox_bars: List[DailyBarORM],
    gspc_bars: List[DailyBarORM],
) -> Tuple[float, float]:
    """
    Compute 60-trading-day empirical OLS beta of ^TWII daily log returns on US overnight
    tech/broad market (0.6 * ^SOX + 0.4 * ^GSPC), returning `(beta_hat, residual_5d_pct)`.
    Eliminates magic-number double-counting of US overnight rallies!
    """
    tw_ret_map = {
        twii_bars[i].trade_date: (twii_bars[i].tr_adj_close / twii_bars[i - 1].tr_adj_close - 1.0) * 100.0
        for i in range(1, len(twii_bars))
        if twii_bars[i - 1].tr_adj_close > 0
    }
    sox_ret_map = {
        sox_bars[i].trade_date: (sox_bars[i].tr_adj_close / sox_bars[i - 1].tr_adj_close - 1.0) * 100.0
        for i in range(1, len(sox_bars))
        if sox_bars[i - 1].tr_adj_close > 0
    }
    sp_ret_map = {
        gspc_bars[i].trade_date: (gspc_bars[i].tr_adj_close / gspc_bars[i - 1].tr_adj_close - 1.0) * 100.0
        for i in range(1, len(gspc_bars))
        if gspc_bars[i - 1].tr_adj_close > 0
    }
    common = sorted(set(tw_ret_map.keys()) & set(sox_ret_map.keys()))[-65:]
    if len(common) < 20:
        tw_5d = _ret_nd(twii_bars, 5)
        us_5d = 0.6 * _ret_nd(sox_bars, 5) + 0.4 * _ret_nd(gspc_bars, 5)
        return 0.48, round(tw_5d - 0.48 * us_5d, 2)

    y = np.array([tw_ret_map[d] for d in common], dtype=float)
    x = np.array(
        [0.6 * sox_ret_map[d] + 0.4 * sp_ret_map.get(d, sox_ret_map[d]) for d in common],
        dtype=float,
    )
    xc = x - float(np.mean(x))
    yc = y - float(np.mean(y))
    denom = float(np.dot(xc, xc))
    beta_hat = float(np.clip(np.dot(xc, yc) / denom, 0.15, 1.35)) if denom > 1e-8 else 0.48

    tw_5d = _ret_nd(twii_bars, 5)
    us_5d = 0.6 * _ret_nd(sox_bars, 5) + 0.4 * _ret_nd(gspc_bars, 5)
    resid_5d = round(tw_5d - beta_hat * us_5d, 2)
    return round(beta_hat, 2), resid_5d


def refresh_all_factor_snapshots(db: Session) -> int:
    now_iso = datetime.now(tz=TAIPEI_TZ).isoformat()
    all_meta = list_tw_research_universe()

    snaps = {s.symbol: s for s in db.scalars(select(QuoteSnapshotORM)).all()}
    techs = {t.symbol: t for t in db.scalars(select(TechnicalSnapshotORM)).all()}
    tdccs = {t.symbol: t for t in db.scalars(select(TdccHoldingORM)).all()}
    events = db.scalars(select(IntelligenceEventORM)).all()
    catalysts = db.scalars(select(CatalystCalendarORM)).all()

    # Load latest monthly revenue & latest margin/short balance per symbol
    latest_rev_map: Dict[str, MonthlyRevenueORM] = {}
    for r in db.scalars(
        select(MonthlyRevenueORM).order_by(MonthlyRevenueORM.revenue_ym.asc())
    ).all():
        latest_rev_map[r.symbol] = r

    latest_margin_map: Dict[str, MarginShortORM] = {}
    for m_row in db.scalars(
        select(MarginShortORM).order_by(MarginShortORM.trade_date.asc())
    ).all():
        latest_margin_map[m_row.symbol] = m_row

    bars_cache: Dict[str, List[DailyBarORM]] = {}
    for sym in ["^SOX", "TSM", "NVDA", "^GSPC", "^TWII", "^TWOII", "TWD=X", "^TNX", "^VIX", "CL=F", "00679B"] + [
        str(m["symbol"]) for m in all_meta
    ]:
        bars_cache[sym] = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.asc())
        ).all()

    # Shared Factor 1: Global Market & Forward Overnight Lead-Lag Signal
    global_sit = compute_global_situation_snapshot(db)
    dyn_global_boost = float(global_sit["dynamic_global_weight_boost_pct"])
    global_risk_idx = float(global_sit["global_risk_index"])
    unpriced_gap = float(global_sit["unpriced_overnight_gap_pct"])
    vix_5d_chg = float(global_sit["vix_5d_change_pct"])

    sox_5d = _ret_nd(bars_cache.get("^SOX", []), 5)
    tsm_5d = _ret_nd(bars_cache.get("TSM", []), 5)
    nvda_5d = _ret_nd(bars_cache.get("NVDA", []), 5)
    sp_5d = _ret_nd(bars_cache.get("^GSPC", []), 5)
    vix_lvl = snaps["^VIX"].price if "^VIX" in snaps else 20.0
    vix_adj = (20.0 - vix_lvl) * 1.8 - max(0.0, vix_5d_chg) * 0.45

    f1_global_base = _clip100(
        sox_5d * 4.6
        + tsm_5d * 3.6
        + nvda_5d * 2.2
        + sp_5d * 3.8
        + unpriced_gap * 8.5
        + vix_adj
    )

    # Shared Factor 2: Taiwan Market Residual (60D Rolling OLS Orthogonalized against US Beta!)
    twii_5d = _ret_nd(bars_cache.get("^TWII", []), 5)
    twoii_5d = _ret_nd(bars_cache.get("^TWOII", []), 5)
    ols_beta_tw, ols_resid_5d = _compute_rolling_ols_tw_residual(
        bars_cache.get("^TWII", []),
        bars_cache.get("^SOX", []),
        bars_cache.get("^GSPC", []),
    )
    up_20 = sum(
        1
        for m in all_meta
        if m["is_initial_20"] and m["symbol"] in snaps and (snaps[str(m["symbol"])].change_pct or 0.0) > 0
    )
    breadth_score = ((up_20 / 20.0) - 0.5) * 65.0
    f2_tw_residual = _clip100(ols_resid_5d * 9.0 + (twoii_5d - ols_beta_tw * sp_5d) * 3.5 + breadth_score)

    # Macro raw signals
    fx_5d = _ret_nd(bars_cache.get("TWD=X", []), 5)  # positive = USD up / TWD weaker
    tnx_5d = _ret_nd(bars_cache.get("^TNX", []), 5)
    bond_5d = _ret_nd(bars_cache.get("00679B", []), 5)
    oil_5d = _ret_nd(bars_cache.get("CL=F", []), 5)

    # AI Growth Basket 5D return for active ETF 00981A look-through
    ai_basket_5d = float(
        np.mean([_ret_nd(bars_cache.get(s, []), 5) for s in ("2330", "2454", "2308", "2382")])
    )

    # Live ADR premium for 2330 / Semi
    adr_prem = 0.0
    if "TSM" in snaps and "2330" in snaps and "TWD=X" in snaps and snaps["2330"].price > 0:
        adr_prem = (((snaps["TSM"].price * snaps["TWD=X"].price) / 5.0) / snaps["2330"].price - 1.0) * 100.0

    updated = 0
    for meta in all_meta:
        sym = str(meta["symbol"])
        arch = str(meta["archetype_code"])
        base_weights = ARCHETYPE_WEIGHTS.get(arch, ARCHETYPE_WEIGHTS["DEFAULT"])
        # Regime-adaptive global weight boost (higher sensitivity for Semi/AI/Leveraged, lower for High-Div)
        arch_boost_mult = (
            1.15 if ("SEMI" in arch or "AI_" in arch or "LEVERAGED" in arch)
            else (0.75 if "HIGH_DIVIDEND" in arch else 1.0)
        )
        weights = apply_dynamic_global_weights(base_weights, dyn_global_boost * arch_boost_mult)
        tech = techs.get(sym)
        snap = snaps.get(sym)
        tdcc = tdccs.get(sym)
        sym_bars = bars_cache.get(sym, [])

        # F1: Global (customized sensitivity by archetype)
        global_beta_mult = 1.15 if "SEMI" in arch or "AI_" in arch else (0.75 if "FINANCIAL" in arch else 1.0)
        s_f1 = _clip100(f1_global_base * global_beta_mult)

        # F2: Taiwan Market Residual
        s_f2 = f2_tw_residual

        # F3: Technical Structure (Orthogonal Alpha + Multi-Indicator Consensus)
        if tech:
            cur_p = snap.price if snap else (sym_bars[-1].split_adj_close if sym_bars else 0.0)
            ind = json.loads(tech.indicators_json or "{}")
            mas = ind.get("mas", {})
            ma20 = mas.get("MA20")
            ma60 = mas.get("MA60")
            ma_score = 0.0
            if ma20 and cur_p > 0:
                ma_score += np.clip(((cur_p / ma20) - 1.0) * 450.0, -35.0, 35.0)
            if ma20 and ma60:
                ma_score += 18.0 if ma20 >= ma60 else -18.0
            rsi_val = tech.rsi14 if tech.rsi14 is not None else 50.0
            rsi_score = np.clip((rsi_val - 50.0) * 0.9, -22.0, 22.0)
            macd_score = 14.0 if (tech.macd_hist or 0.0) > 0 else -14.0
            rs_alpha = np.clip((tech.rs_vs_twii_20d_pct or 0.0) * 3.2, -25.0, 25.0)
            s_f3 = _clip100(ma_score + rsi_score * 0.55 + macd_score + rs_alpha)
            tech_comp = 100.0 if not tech.insufficient_csv else 82.0
        else:
            s_f3 = 0.0
            tech_comp = 40.0

        # F4: Chip & Institutional Capital Flow
        flows = db.scalars(
            select(InstitutionalFlowORM)
            .where(InstitutionalFlowORM.symbol == sym)
            .order_by(InstitutionalFlowORM.trade_date.desc())
            .limit(5)
        ).all()
        avg_vol_shares = (
            float(np.mean([b.volume for b in sym_bars[-20:]])) if len(sym_bars) >= 5 else 1e7
        )
        if flows and avg_vol_shares > 0:
            net_5d_shares = sum(f.total_net_shares for f in flows)
            flow_ratio = net_5d_shares / max(1.0, avg_vol_shares * 5.0)
            inst_score = float(np.clip(flow_ratio * 650.0, -65.0, 65.0))
            chip_comp = 95.0
        else:
            inst_score = float(np.clip(((tech.obv_slope_pct if tech else 0.0) or 0.0) * 1.4, -35.0, 35.0))
            chip_comp = 65.0

        whale_bonus = 0.0
        if tdcc and tdcc.whale_400_pct > 0:
            whale_bonus = float(np.clip((tdcc.whale_400_pct - 45.0) * 0.45, -18.0, 18.0))

        etf_prem_adj = 0.0
        if snap and snap.etf_premium_discount_pct is not None:
            # Excessive premium (>1%) risks mean-reversion; slight discount/fair iNAV is healthy
            if snap.etf_premium_discount_pct > 0.8:
                etf_prem_adj = -12.0
            elif snap.etf_premium_discount_pct < -0.5:
                etf_prem_adj = 8.0

        margin_adj = 0.0
        margin_note = ""
        m_info = latest_margin_map.get(sym)
        if m_info and m_info.margin_balance_lots > 0:
            m_chg_pct = (m_info.margin_change_lots / max(100.0, m_info.margin_balance_lots)) * 100.0
            # Retail margin deleveraging while institutions buy = healthy chip consolidation (+);
            # retail margin surge while institutions sell = crowded retail risk (-).
            if m_chg_pct < -0.5 and inst_score >= 0:
                margin_adj += min(12.0, abs(m_chg_pct) * 3.0)
            elif m_chg_pct > 1.5 and inst_score < 0:
                margin_adj -= min(14.0, m_chg_pct * 2.8)
            if m_info.short_margin_ratio_pct >= 18.0:
                margin_adj += 6.0  # high short-to-margin squeeze support
            margin_note = f" · 融資增減 {m_info.margin_change_lots:+.0f}張(券資比 {m_info.short_margin_ratio_pct:.1f}%)"

        s_f4 = _clip100(inst_score + whale_bonus + etf_prem_adj + margin_adj)

        # F5: Sector & Specialized Archetype Fundamental Factor (Section 08!)
        dy = (snap.dividend_yield_pct or 0.0) if snap else 0.0
        pe = (snap.pe_ratio or 0.0) if snap else 0.0
        hv = (tech.hv20_pct or 22.0) if tech else 22.0

        if arch == "ETF_LEVERAGED_2X":
            # Explicitly penalize volatility decay drag: -0.5 * L*(L-1) * sigma^2
            vol_drag_penalty = -max(0.0, (hv - 20.0) * 1.65)
            s_f5 = _clip100(twii_5d * 3.5 + vol_drag_penalty)
            f5_rationale = f"2倍槓桿每日重置模型：納入 HV20={hv:.1f}% 波動耗損扣減"
        elif arch == "ETF_ACTIVE":
            s_f5 = _clip100(ai_basket_5d * 6.5 + (tech.rs_vs_twii_20d_pct or 0.0) * 2.5 if tech else 0.0)
            f5_rationale = f"主動式持股穿透模型：AI與高成長權值籃 5D 動能 {ai_basket_5d:+.2f}%"
        elif arch == "ETF_HIGH_DIVIDEND":
            s_f5 = _clip100(15.0 + bond_5d * 4.0 - tnx_5d * 2.5 + (dy - 4.0) * 3.5)
            f5_rationale = "高股息選股與殖利率保護因子"
        elif "SEMI" in arch:
            val_adj = 8.0 if (0 < pe < 28) else (-6.0 if pe > 45 else 0.0)
            s_f5 = _clip100(adr_prem * 4.8 + sox_5d * 3.2 + val_adj)
            f5_rationale = f"半導體供應鏈與 TSM ADR 溢價 ({adr_prem:+.2f}%) 傳導"
        elif "AI_" in arch:
            s_f5 = _clip100(nvda_5d * 4.2 + ai_basket_5d * 4.5 + (4.0 if dy > 2.5 else 0.0))
            f5_rationale = f"AI 伺服器／電源散熱資本支出與 NVDA ({nvda_5d:+.2f}%) 連動"
        elif arch == "FINANCIAL_HOLDING":
            val_adj = 12.0 if dy >= 4.0 else 4.0
            s_f5 = _clip100(val_adj + bond_5d * 5.0 - abs(fx_5d) * 4.0)
            f5_rationale = "金控債券評價、匯兌避險成本與殖利率保護"
        elif arch == "CYCLICAL_SHIPPING_MATERIALS":
            s_f5 = _clip100((tech.rs_vs_sector_20d_pct or 0.0) * 3.5 - oil_5d * 2.8 + (10.0 if dy >= 5.0 else 0.0) if tech else 0.0)
            f5_rationale = "航運原物料景氣循環、燃油成本與高息保護"
        else:
            s_f5 = _clip100(adr_prem * 2.5 + twii_5d * 3.5)
            f5_rationale = "大型權值成分股與台灣50基本面動能"

        # Enrich F5 with mandatory Taiwan Monthly Revenue YoY / MoM acceleration when available!
        rev_info = latest_rev_map.get(sym)
        if rev_info and rev_info.yoy_pct is not None:
            yoy_v = float(rev_info.yoy_pct)
            mom_v = float(rev_info.mom_pct or 0.0)
            rev_bonus = float(np.clip(yoy_v * 0.55 + mom_v * 0.25, -24.0, 26.0))
            s_f5 = _clip100(s_f5 + rev_bonus)
            f5_rationale = f"{f5_rationale} · {rev_info.revenue_ym}營收年增 {yoy_v:+.1f}%"

        # F6: Macro & Rates / FX
        if arch == "FINANCIAL_HOLDING":
            # Banks benefit from stable yields, insurers sensitive to bond drawdowns & TWD spikes
            s_f6 = _clip100(bond_5d * 6.0 + fx_5d * 3.5)
        elif arch == "MACRO_RATES_BOND":
            s_f6 = _clip100(-tnx_5d * 10.0 + bond_5d * 8.0)
        else:
            # Equity inflow prefers stronger TWD (fx_5d < 0) and stable/lower US10Y yields
            s_f6 = _clip100(-fx_5d * 9.5 - tnx_5d * 4.5)

        # F7: Deduplicated News & Expectation Gap (discounts PARTIALLY_PRICED_IN!)
        rel_events = [
            ev
            for ev in events
            if sym in ev.affected_symbols_csv.split(",") or ev.layer == "GLOBAL_MACRO"
        ][:12]
        if rel_events:
            ev_acc = 0.0
            for ev in rel_events:
                sign = 1.0 if ev.impact_direction == "BULLISH" else (-1.0 if ev.impact_direction == "BEARISH" else 0.0)
                disc = 0.45 if ev.priced_in_status == "PARTIALLY_PRICED_IN" else (
                    -0.35 if ev.priced_in_status == "CONTRARIAN_DIVERGENCE" else 1.0
                )
                sym_boost = 1.6 if sym in ev.affected_symbols_csv.split(",") else 0.45
                ev_acc += sign * ev.impact_magnitude * 5.2 * disc * sym_boost
            s_f7 = _clip100(ev_acc)
        else:
            s_f7 = 0.0

        # F8: Upcoming Catalyst, Geopolitical Stress & Volatility Risk (-100 = high imminent risk, + = benign)
        rel_cats = [
            c
            for c in catalysts
            if sym in c.affected_symbols_csv.split(",") or c.expected_volatility == "HIGH"
        ]
        high_vol_cnt = sum(1 for c in rel_cats[:5] if c.expected_volatility == "HIGH")
        geo_stress_pen = max(0.0, (global_risk_idx - 42.0) * 0.72)
        risk_score = (
            20.0
            - high_vol_cnt * 8.5
            - max(0.0, (hv - 25.0) * 1.05)
            - max(0.0, (vix_lvl - 20.0) * 1.9)
            - geo_stress_pen
        )
        s_f8 = _clip100(risk_score)

        raw_scores = [
            ("F1_GLOBAL_MARKET", "全球市場", s_f1, 95.0, "1D-5D", f"隔夜領先差 {unpriced_gap:+.2f}% · SOX 5D {sox_5d:+.1f}% · VIX {vix_lvl:.1f}"),
            ("F2_TW_MARKET", "台股趨勢", s_f2, 95.0, "1D-5D", f"OLS正交殘差 {ols_resid_5d:+.2f}% (β={ols_beta_tw:.2f}) · 廣度 {up_20}/20 上漲"),
            ("F3_TECHNICAL", "技術結構", s_f3, tech_comp, "1D-10D", f"狀態 {tech.market_regime if tech else 'N/A'} · RSI {tech.rsi14 if tech else '—'}"),
            ("F4_CHIP_FLOW", "籌碼資金", s_f4, chip_comp, "3D-10D", f"法人動能與集保 >400張大戶 ({tdcc.whale_400_pct if tdcc else '—'}%){margin_note}"),
            ("F5_FUNDAMENTAL_SECTOR", "產業基本", s_f5, 85.0, "5D-20D", f5_rationale),
            ("F6_MACRO", "總經匯率", s_f6, 90.0, "5D-20D", f"USD/TWD 5D {fx_5d:+.2f}% · US10Y {tnx_5d:+.1f}% · 原油 {oil_5d:+.1f}%"),
            ("F7_NEWS_SENTIMENT", "新聞預期", s_f7, 88.0, "1D-5D", f"關聯去重情報 {len(rel_events)} 則（含國際關稅／政經傳導）"),
            ("F8_EVENT_RISK", "國際與事件風險", s_f8, 94.0, "1D-20D", f"{global_sit['regime_label_zh']} (風險 {global_risk_idx:.0f}/100) · 高波動事件 {high_vol_cnt} 項"),
        ]

        factor_objs: List[FactorScoreContract] = []
        for idx, (fkey, fname, fscore, comp, hor, rat) in enumerate(raw_scores):
            w = weights[idx]
            contrib = round((fscore * w) / 100.0, 2)
            factor_objs.append(
                FactorScoreContract(
                    factor_key=fkey,
                    factor_name_zh=fname,
                    score=fscore,
                    weight_pct=w,
                    completeness_pct=comp,
                    confidence_pct=round(comp * 0.85, 1),
                    freshness_minutes=15,
                    impact_horizon=hor,
                    contribution=contrib,
                    rationale=rat,
                )
            )

        # Enforce Pydantic validation (strictly verifies sum(weight_pct) == 100.0%)
        bundle = EightFactorBundleContract(
            symbol=sym,
            as_of_iso=now_iso,
            model_status_note="ORTHOGONAL_MULTI_FACTOR_V1",
            factors=factor_objs,
        )

        composite = round(sum(f.contribution for f in bundle.factors), 2)
        scores_arr = np.array([f.score for f in bundle.factors], dtype=float)
        conflict_idx = round(float(np.std(scores_arr)), 1)

        top_sorted = sorted(bundle.factors, key=lambda x: abs(x.contribution), reverse=True)
        top_summary = " / ".join(
            f"{f.factor_name_zh}({f.score:+.0f})" for f in top_sorted[:3]
        )

        fsnap = db.get(FactorSnapshotORM, sym)
        if fsnap is None:
            fsnap = FactorSnapshotORM(
                symbol=sym,
                as_of_iso=now_iso,
                archetype_code=arch,
                composite_score=composite,
                factors_json="[]",
            )
            db.add(fsnap)

        fsnap.as_of_iso = now_iso
        fsnap.archetype_code = arch
        fsnap.composite_score = composite
        fsnap.signal_conflict_index = conflict_idx
        fsnap.top_driver_summary = top_summary
        fsnap.model_status_note = "ORTHOGONAL_MULTI_FACTOR_V1"
        fsnap.factors_json = json.dumps([f.model_dump() for f in bundle.factors], ensure_ascii=False)
        updated += 1

    db.commit()
    return updated
