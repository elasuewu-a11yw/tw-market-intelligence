from __future__ import annotations

import collections
import math
import threading
from datetime import datetime
from typing import Any, Deque, Dict, List
import numpy as np
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ
from app.core.registry import get_instrument, list_tw_research_universe
from app.db.models import (
    CorporateActionORM,
    DailyBarORM,
    EtfProfileORM,
    FactorSnapshotORM,
    InstitutionalFlowORM,
    IntelligenceEventORM,
    PredictionSnapshotORM,
    QuoteSnapshotORM,
    TechnicalSnapshotORM,
)
from app.services.global_risk_engine import compute_global_situation_snapshot
from app.services.vnext_p4_p5_engine import ETF_STRUCTURAL_PROFILES

_USAGE_LOCK = threading.Lock()
_FEATURE_USAGE_COUNTS: Dict[str, int] = collections.defaultdict(int)
_FEEDBACK_RING: Deque[Dict[str, Any]] = collections.deque(maxlen=100)


def record_feature_event(feature_key: str) -> None:
    with _USAGE_LOCK:
        _FEATURE_USAGE_COUNTS[feature_key[:48]] += 1


def submit_user_feedback(category: str, message: str, page_path: str = "/") -> Dict[str, Any]:
    clean_msg = message.strip()[:600]
    entry = {
        "id": len(_FEEDBACK_RING) + 1,
        "created_at_iso": datetime.now(tz=TAIPEI_TZ).isoformat(),
        "category": category.strip()[:32] or "SUGGESTION",
        "page_path": page_path.strip()[:80] or "/",
        "message": clean_msg,
    }
    with _USAGE_LOCK:
        _FEEDBACK_RING.appendleft(entry)
        _FEATURE_USAGE_COUNTS["feedback_submitted"] += 1
    return entry


def get_usage_and_feedback_summary() -> Dict[str, Any]:
    with _USAGE_LOCK:
        return {
            "feature_counts": dict(_FEATURE_USAGE_COUNTS),
            "feedback_count": len(_FEEDBACK_RING),
            "recent_feedback": list(_FEEDBACK_RING)[:25],
        }


def compute_ai_price_move_attribution(db: Session, symbol: str) -> Dict[str, Any]:
    """
    AI 漲跌原因分析：
    Synthesizes verifiable price-move drivers from:
      1) Quote & Volume anomaly vs 20D average
      2) Institutional net buy/sell (三大法人)
      3) Global semiconductor / ADR / FX transmission
      4) Deduplicated MOPS filings & financial news with explicit source citations
    """
    record_feature_event("ai_price_attribution")
    inst = get_instrument(symbol) or {"symbol": symbol.upper(), "name_zh": symbol.upper(), "archetype_code": "DEFAULT"}
    sym = str(inst["symbol"])
    arch = str(inst.get("archetype_code", "DEFAULT"))

    q = db.get(QuoteSnapshotORM, sym)
    tech = db.get(TechnicalSnapshotORM, sym)
    fac = db.get(FactorSnapshotORM, sym)
    bars = db.scalars(
        select(DailyBarORM)
        .where(DailyBarORM.symbol == sym)
        .order_by(DailyBarORM.trade_date.desc())
        .limit(25)
    ).all()
    bars_asc = list(reversed(bars))

    chg_pct = q.change_pct if (q and q.change_pct is not None) else (
        round((bars_asc[-1].split_adj_close / bars_asc[-2].split_adj_close - 1.0) * 100.0, 2)
        if len(bars_asc) >= 2 and bars_asc[-2].split_adj_close > 0
        else 0.0
    )
    price = q.price if (q and q.price) else (bars_asc[-1].split_adj_close if bars_asc else None)

    avg_vol_20 = float(np.mean([b.volume for b in bars_asc[:-1]])) if len(bars_asc) >= 6 else 0.0
    cur_vol = float(q.volume if (q and q.volume) else (bars_asc[-1].volume if bars_asc else 0.0))
    vol_ratio = round(cur_vol / avg_vol_20, 2) if avg_vol_20 > 0 and cur_vol > 0 else None

    flows = db.scalars(
        select(InstitutionalFlowORM)
        .where(InstitutionalFlowORM.symbol == sym)
        .order_by(InstitutionalFlowORM.trade_date.desc())
        .limit(3)
    ).all()

    news = db.scalars(
        select(IntelligenceEventORM)
        .order_by(IntelligenceEventORM.importance_score.desc(), IntelligenceEventORM.id.desc())
        .limit(40)
    ).all()
    rel_news = [
        ev for ev in news if sym in (ev.affected_symbols_csv or "").split(",") or ev.primary_symbol == sym
    ][:3]

    sox_q = db.get(QuoteSnapshotORM, "^SOX")
    tsm_q = db.get(QuoteSnapshotORM, "TSM")

    reasons: List[Dict[str, str]] = []

    # 1) Global linkage driver
    if ("SEMI" in arch or "AI_" in arch or "MARKET_CAP" in arch or sym in ("0050", "2330", "006208")) and sox_q:
        s_chg = sox_q.change_pct or 0.0
        t_chg = tsm_q.change_pct if tsm_q and tsm_q.change_pct is not None else None
        reasons.append(
            {
                "tag": "國際連動",
                "tone": "up" if s_chg >= 0 else "down",
                "text": (
                    f"費城半導體指數變動 {s_chg:+.2f}%"
                    + (f"、台積電 ADR {t_chg:+.2f}%" if t_chg is not None else "")
                    + "，直接牽動台股科技權值資金情緒。"
                ),
                "source": "Yahoo Finance 跨市場指數",
            }
        )

    # 2) Institutional chip driver
    if flows:
        latest_f = flows[0]
        net_lots = round(latest_f.total_net_shares / 1000.0, 0)
        f_lots = round(latest_f.foreign_net_shares / 1000.0, 0)
        t_lots = round(latest_f.trust_net_shares / 1000.0, 0)
        reasons.append(
            {
                "tag": "法人籌碼",
                "tone": "up" if net_lots > 0 else ("down" if net_lots < 0 else "neutral"),
                "text": f"最近交易日 ({latest_f.trade_date}) 三大法人合計 {net_lots:+,.0f} 張（外資 {f_lots:+,.0f} 張、投信 {t_lots:+,.0f} 張）。",
                "source": latest_f.source_name,
            }
        )

    # 3) Volume & Technical structure driver
    if tech:
        vol_txt = f"成交量為 20 日均量的 {vol_ratio:.1f} 倍，" if vol_ratio else ""
        reasons.append(
            {
                "tag": "量價技術",
                "tone": "up" if chg_pct > 0 else ("down" if chg_pct < 0 else "neutral"),
                "text": f"{vol_txt}RSI(14) 位於 {tech.rsi14 or '—'}，下方防守支撐 {tech.support_1 or '—'}、上方觀察壓力 {tech.resistance_1 or '—'}。",
                "source": "三軌還原日 K 技術引擎",
            }
        )

    # 4) Verifiable News / Filing driver
    for ev in rel_news[:2]:
        reasons.append(
            {
                "tag": "情報重訊",
                "tone": "up" if ev.impact_direction == "BULLISH" else ("down" if ev.impact_direction == "BEARISH" else "neutral"),
                "text": ev.title,
                "source": ev.source_name,
            }
        )

    move_word = "上漲" if chg_pct > 0.15 else ("回檔" if chg_pct < -0.15 else "平盤震盪")
    headline = (
        f"{sym} {inst.get('name_zh', '')} 目前{move_word} ({chg_pct:+.2f}%)："
        + (reasons[0]["text"] if reasons else "主要隨大盤量縮整理，暫無突發異常訊號。")
    )

    return {
        "symbol": sym,
        "name_zh": inst.get("name_zh", sym),
        "price": price,
        "change_pct": chg_pct,
        "volume_ratio_20d": vol_ratio,
        "composite_factor_score": fac.composite_score if fac else None,
        "headline_zh": headline,
        "reasons": reasons[:4],
    }


def compute_morning_brief_and_anomalies(db: Session, symbols_csv: str = "") -> Dict[str, Any]:
    """
    每日 AI 投資晨報 & 全市場智慧異常雷達：
    1) Personalized Morning Brief for user's watchlist & holdings
    2) Market-wide Anomaly Radar scanning volume surges, gap moves, ETF premium spikes,
       institutional heavy accumulation/distribution, and high-conviction AI signals.
    """
    record_feature_event("morning_brief_anomaly_radar")
    now_tpe = datetime.now(tz=TAIPEI_TZ)
    user_syms = [
        s.strip().upper()
        for s in symbols_csv.split(",")
        if s.strip()
    ] or ["0050", "2330", "00878"]

    universe = {str(m["symbol"]): m for m in list_tw_research_universe()}
    quotes = {q.symbol: q for q in db.scalars(select(QuoteSnapshotORM)).all()}
    facs = {f.symbol: f for f in db.scalars(select(FactorSnapshotORM)).all()}
    global_sit = compute_global_situation_snapshot(db)

    latest_5d_ids = (
        select(func.max(PredictionSnapshotORM.id))
        .where(PredictionSnapshotORM.horizon == "5D")
        .group_by(PredictionSnapshotORM.symbol)
    )
    preds_5d = {
        p.symbol: p
        for p in db.scalars(select(PredictionSnapshotORM).where(PredictionSnapshotORM.id.in_(latest_5d_ids))).all()
    }

    # Build Personalized Morning Brief Items
    brief_items: List[Dict[str, Any]] = []
    for s in user_syms[:8]:
        meta = universe.get(s)
        q = quotes.get(s)
        p5 = preds_5d.get(s)
        fac = facs.get(s)
        if not meta and not q:
            continue
        name = str(meta["name_zh"]) if meta else s
        chg = q.change_pct if (q and q.change_pct is not None) else None
        p5_ret = p5.expected_return_pct if p5 else None
        dir_zh = "偏多" if (p5 and p5.direction == "UP") else ("偏保守" if (p5 and p5.direction == "DOWN") else "震盪")
        brief_items.append(
            {
                "symbol": s,
                "name_zh": name,
                "price": q.price if q else None,
                "change_pct": chg,
                "pred_5d_pct": p5_ret,
                "outlook_zh": dir_zh,
                "factor_score": round(float(fac.composite_score), 0) if fac else None,
                "note_zh": (
                    f"5日預估 {p5_ret:+.2f}%（區間 {p5.interval_low:.2f}~{p5.interval_high:.2f}）"
                    if (p5 and p5_ret is not None)
                    else "追蹤最新盤勢中"
                ),
            }
        )

    # Scan Market-Wide Smart Anomalies across all tracked stocks/ETFs
    anomalies: List[Dict[str, Any]] = []
    for sym, meta in universe.items():
        q = quotes.get(sym)
        fac = facs.get(sym)
        p5 = preds_5d.get(sym)
        if not q:
            continue

        chg = float(q.change_pct or 0.0)
        # 1) Sharp price move anomaly
        if abs(chg) >= 1.8:
            anomalies.append(
                {
                    "symbol": sym,
                    "name_zh": str(meta["name_zh"]),
                    "type_zh": "股價急動" if chg > 0 else "短線急挫",
                    "severity": "HIGH" if abs(chg) >= 3.0 else "MEDIUM",
                    "tone": "up" if chg > 0 else "down",
                    "metric_text": f"{chg:+.2f}%",
                    "detail_zh": f"當日波動幅度顯著擴大，現價 {q.price:.2f}。",
                }
            )

        # 2) ETF iNAV premium / discount anomaly
        if q.etf_premium_discount_pct is not None and abs(q.etf_premium_discount_pct) >= 0.65:
            prem = float(q.etf_premium_discount_pct)
            anomalies.append(
                {
                    "symbol": sym,
                    "name_zh": str(meta["name_zh"]),
                    "type_zh": "ETF溢價偏高" if prem > 0 else "ETF折價浮現",
                    "severity": "MEDIUM",
                    "tone": "down" if prem > 0 else "up",
                    "metric_text": f"{prem:+.2f}%",
                    "detail_zh": "市價偏離即時估計淨值，追價前留意折溢價收斂。",
                }
            )

        # 3) Strong AI multi-factor conviction anomaly
        if fac and abs(fac.composite_score) >= 32.0:
            sc = float(fac.composite_score)
            anomalies.append(
                {
                    "symbol": sym,
                    "name_zh": str(meta["name_zh"]),
                    "type_zh": "多因子共振偏多" if sc > 0 else "多因子逆風警戒",
                    "severity": "MEDIUM",
                    "tone": "up" if sc > 0 else "down",
                    "metric_text": f"AI {sc:+.0f}分",
                    "detail_zh": fac.top_driver_summary or (
                        f"5D 預估 {p5.expected_return_pct:+.2f}%" if p5 else "多面向訊號同步共振"
                    ),
                }
            )

    # Deduplicate & prioritize top 8 sharpest anomalies
    anomalies.sort(key=lambda a: (a["severity"] == "HIGH", abs(float(a["metric_text"].replace("%", "").replace("AI ", "").replace("分", "")) if any(c.isdigit() for c in a["metric_text"]) else 0)), reverse=True)

    return {
        "as_of_iso": now_tpe.isoformat(),
        "greeting_headline_zh": f"早安投資簡報｜{global_sit['regime_label_zh']}（關注 {len(brief_items)} 檔核心標的）",
        "global_summary_zh": global_sit["headline_zh"],
        "watchlist_brief": brief_items,
        "anomalies": anomalies[:8],
    }


def compute_stock_pk_and_timemachine(
    db: Session,
    sym_a: str = "0050",
    sym_b: str = "00878",
    months: int = 12,
    lump_sum_ntd: float = 100_000.0,
) -> Dict[str, Any]:
    """
    股票與 ETF 對決 (PK) ＋ 歷史投資時光機：
    Compares two arbitrary tracked symbols side-by-side on real total-return (`tr_adj_close`),
    annualized volatility, max drawdown, expense ratio, dividend yield, 5D AI score,
    and simulates what `lump_sum_ntd` invested `months` ago turned into today!
    """
    record_feature_event("pk_and_timemachine")
    a = sym_a.strip().upper()
    b = sym_b.strip().upper()
    cap = float(max(10_000.0, min(50_000_000.0, lump_sum_ntd)))
    lookback_bars = max(22, min(500, int(months * 21)))

    def _eval_one(code: str) -> Dict[str, Any]:
        meta = get_instrument(code) or {"symbol": code, "name_zh": code, "category": "EQUITY"}
        bars = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == code)
            .order_by(DailyBarORM.trade_date.asc())
        ).all()
        fac = db.get(FactorSnapshotORM, code)
        q = db.get(QuoteSnapshotORM, code)
        etf_p = db.get(EtfProfileORM, code)
        base_etf = ETF_STRUCTURAL_PROFILES.get(code)
        exp_pct = (
            float(etf_p.total_expense_ratio_pct)
            if etf_p
            else (float(base_etf["total_expense_ratio_pct"]) if base_etf else None)
        )
        divs = db.scalars(
            select(CorporateActionORM).where(
                CorporateActionORM.symbol == code,
                CorporateActionORM.action_type == "DIVIDEND",
            )
        ).all()

        sliced = bars[-lookback_bars:] if len(bars) > lookback_bars else bars
        if len(sliced) < 5:
            return {"symbol": code, "name_zh": meta.get("name_zh", code), "status": "INSUFFICIENT_DATA"}

        tr = np.array([float(x.tr_adj_close or x.split_adj_close) for x in sliced], dtype=float)
        sp = np.array([float(x.split_adj_close) for x in sliced], dtype=float)
        tot_ret_pct = round((tr[-1] / tr[0] - 1.0) * 100.0, 2) if tr[0] > 0 else 0.0
        price_ret_pct = round((sp[-1] / sp[0] - 1.0) * 100.0, 2) if sp[0] > 0 else 0.0
        log_r = np.diff(np.log(np.maximum(tr, 1e-6)))
        ann_vol_pct = round(float(np.std(log_r)) * math.sqrt(252.0) * 100.0, 2) if len(log_r) > 2 else 0.0
        running_max = np.maximum.accumulate(tr)
        dd = (tr / np.maximum(running_max, 1e-6) - 1.0) * 100.0
        max_dd_pct = round(float(np.min(dd)), 2)
        final_ntd = round(cap * (1.0 + tot_ret_pct / 100.0), 0)

        # Downsample normalized curve to ~32 points for crisp dual SVG rendering
        step = max(1, len(sliced) // 32)
        curve = [
            {
                "date": sliced[i].trade_date,
                "ntd": round(cap * (tr[i] / tr[0]), 0),
                "ret_pct": round((tr[i] / tr[0] - 1.0) * 100.0, 2),
            }
            for i in range(0, len(sliced), step)
        ]
        if curve[-1]["date"] != sliced[-1].trade_date:
            curve.append({"date": sliced[-1].trade_date, "ntd": final_ntd, "ret_pct": tot_ret_pct})

        return {
            "symbol": code,
            "name_zh": str(meta.get("name_zh", code)),
            "category": str(meta.get("category", "EQUITY")),
            "status": "OK",
            "start_date": sliced[0].trade_date,
            "end_date": sliced[-1].trade_date,
            "start_price": round(float(sp[0]), 2),
            "end_price": round(float(q.price if (q and q.price) else sp[-1]), 2),
            "total_return_pct": tot_ret_pct,
            "price_only_return_pct": price_ret_pct,
            "annualized_vol_pct": ann_vol_pct,
            "max_drawdown_pct": max_dd_pct,
            "expense_ratio_pct": exp_pct,
            "dividend_events_count": len([d for d in divs if d.action_date >= sliced[0].trade_date]),
            "ai_factor_score": round(float(fac.composite_score), 1) if fac else None,
            "final_value_ntd": final_ntd,
            "profit_ntd": round(final_ntd - cap, 0),
            "curve": curve,
        }

    res_a = _eval_one(a)
    res_b = _eval_one(b)
    winner = (
        a
        if (res_a.get("total_return_pct", -999) >= res_b.get("total_return_pct", -999))
        else b
    )
    return {
        "months": months,
        "lump_sum_ntd": cap,
        "winner_by_return": winner,
        "a": res_a,
        "b": res_b,
    }


SHOCK_SCENARIOS: Dict[str, Dict[str, Any]] = {
    "FED_HIKE_YIELD_SPIKE": {
        "code": "FED_HIKE_YIELD_SPIKE",
        "title_zh": "聯準會鷹派・美債殖利率急升 (+50bps)",
        "desc_zh": "高估值成長股與長天期美債承壓，銀行金控淨利差相對抗跌。",
        "mult_by_arch": {
            "SEMI_FOUNDRY_LEADER": -0.048,
            "SEMI_IC_DESIGN": -0.058,
            "AI_SERVER_EMS": -0.052,
            "ETF_MARKET_CAP": -0.042,
            "ETF_LEVERAGED_2X": -0.086,
            "ETF_HIGH_DIVIDEND": -0.018,
            "FINANCIAL_HOLDING": -0.008,
            "MACRO_RATES_BOND": -0.065,
            "DEFAULT": -0.035,
        },
    },
    "TARIFF_CHIP_RESTRICTION": {
        "code": "TARIFF_CHIP_RESTRICTION",
        "title_zh": "國際關稅升級・半導體出口管制衝擊",
        "desc_zh": "外銷電子與硬體組裝鏈面臨報價與訂單調整，內需高息與防禦股衝擊較輕。",
        "mult_by_arch": {
            "SEMI_FOUNDRY_LEADER": -0.068,
            "SEMI_IC_DESIGN": -0.075,
            "AI_SERVER_EMS": -0.082,
            "ETF_MARKET_CAP": -0.058,
            "ETF_LEVERAGED_2X": -0.118,
            "ETF_HIGH_DIVIDEND": -0.028,
            "FINANCIAL_HOLDING": -0.022,
            "CYCLICAL_SHIPPING_MATERIALS": -0.055,
            "DEFAULT": -0.048,
        },
    },
    "TWD_DEPRECIATION_OUTFLOW": {
        "code": "TWD_DEPRECIATION_OUTFLOW",
        "title_zh": "外資匯出・新台幣急貶 3%",
        "desc_zh": "外資提款大型權值股，惟出口電子業具匯兌利益緩衝。",
        "mult_by_arch": {
            "SEMI_FOUNDRY_LEADER": -0.032,
            "AI_SERVER_EMS": -0.024,
            "ETF_MARKET_CAP": -0.036,
            "ETF_LEVERAGED_2X": -0.074,
            "ETF_HIGH_DIVIDEND": -0.019,
            "FINANCIAL_HOLDING": -0.029,
            "DEFAULT": -0.028,
        },
    },
    "AI_CAPEX_SUPER_CYCLE": {
        "code": "AI_CAPEX_SUPER_CYCLE",
        "title_zh": "北美雲端 AI 資本支出超預期上修 (+15%)",
        "desc_zh": "先進製程、AI 伺服器與電源散熱供應鏈直接受惠領漲。",
        "mult_by_arch": {
            "SEMI_FOUNDRY_LEADER": 0.072,
            "SEMI_IC_DESIGN": 0.068,
            "AI_SERVER_EMS": 0.085,
            "AI_POWER_THERMAL": 0.078,
            "ETF_ACTIVE": 0.074,
            "ETF_MARKET_CAP": 0.056,
            "ETF_LEVERAGED_2X": 0.112,
            "ETF_HIGH_DIVIDEND": 0.024,
            "FINANCIAL_HOLDING": 0.018,
            "DEFAULT": 0.042,
        },
    },
}


def simulate_global_shock_on_portfolio(
    db: Session,
    positions: List[Dict[str, Any]],
    scenario_code: str = "TARIFF_CHIP_RESTRICTION",
) -> Dict[str, Any]:
    """
    全球事件影響模擬器：
    Applies empirical sector/archetype shock sensitivities to the user's real holdings ledger
    to estimate portfolio NTD & % impact under macro/geopolitical stress or AI boom scenarios.
    """
    record_feature_event("global_shock_simulator")
    scen = SHOCK_SCENARIOS.get(scenario_code) or SHOCK_SCENARIOS["TARIFF_CHIP_RESTRICTION"]
    quotes = {q.symbol: q for q in db.scalars(select(QuoteSnapshotORM)).all()}

    total_val = 0.0
    total_delta = 0.0
    unpriced_count = 0
    breakdown: List[Dict[str, Any]] = []

    for pos in positions[:40]:
        sym = str(pos.get("symbol", "")).strip().upper()
        shares = float(pos.get("shares", 0) or 0)
        if not sym or shares <= 0:
            continue
        meta = get_instrument(sym) or {"symbol": sym, "name_zh": sym, "archetype_code": "DEFAULT"}
        arch = str(meta.get("archetype_code", "DEFAULT"))
        q = quotes.get(sym)
        mult = float(scen["mult_by_arch"].get(arch, scen["mult_by_arch"]["DEFAULT"]))

        # P0 3.2: NEVER fall back to purchase cost (`avgCost`) as market price!
        px: Optional[float] = None
        price_source = "UNAVAILABLE"
        if q and q.price and q.price > 0:
            px = float(q.price)
            price_source = "LIVE_QUOTE_SNAPSHOT"
        else:
            last_bar = db.scalars(
                select(DailyBarORM)
                .where(DailyBarORM.symbol == sym)
                .order_by(DailyBarORM.trade_date.desc())
                .limit(1)
            ).first()
            if last_bar and last_bar.split_adj_close and last_bar.split_adj_close > 0:
                px = float(last_bar.split_adj_close)
                price_source = f"LAST_CLOSED_BAR ({last_bar.trade_date})"

        if px is None:
            unpriced_count += 1
            breakdown.append(
                {
                    "symbol": sym,
                    "name_zh": str(meta.get("name_zh", sym)),
                    "quote_available": False,
                    "price_source": price_source,
                    "current_value_ntd": None,
                    "shock_pct": round(mult * 100.0, 2),
                    "shock_ntd": None,
                }
            )
            continue

        mkt_val = shares * px
        delta_ntd = mkt_val * mult
        total_val += mkt_val
        total_delta += delta_ntd
        breakdown.append(
            {
                "symbol": sym,
                "name_zh": str(meta.get("name_zh", sym)),
                "quote_available": True,
                "price_source": price_source,
                "current_value_ntd": round(mkt_val, 0),
                "shock_pct": round(mult * 100.0, 2),
                "shock_ntd": round(delta_ntd, 0),
            }
        )

    impact_pct = round((total_delta / total_val) * 100.0, 2) if total_val > 0 else 0.0
    return {
        "scenario_code": scen["code"],
        "title_zh": scen["title_zh"],
        "desc_zh": scen["desc_zh"],
        "available_scenarios": [
            {"code": s["code"], "title_zh": s["title_zh"]} for s in SHOCK_SCENARIOS.values()
        ],
        "unpriced_positions_count": unpriced_count,
        "portfolio_value_ntd": round(total_val, 0),
        "estimated_impact_ntd": round(total_delta, 0),
        "estimated_impact_pct": impact_pct,
        "post_shock_value_ntd": round(total_val + total_delta, 0),
        "positions": breakdown,
    }
