from __future__ import annotations

import json
from datetime import datetime
from typing import Dict, List
import numpy as np
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ
from app.core.registry import list_tw_research_universe
from app.db.models import (
    ActionSignalORM,
    FactorSnapshotORM,
    PredictionSnapshotORM,
    QuoteSnapshotORM,
    TechnicalSnapshotORM,
    WalkForwardBacktestORM,
)


def refresh_all_action_signals(db: Session) -> int:
    """
    Synthesize transparent, multi-gate quantitative research stances:
      BUY (買入) | ACCUMULATE (偏多布局) | HOLD (觀望持有) | REDUCE (逢高減碼) | SELL (賣出避險)
    with concrete numerical reasons and explicit stop/invalidation levels.
    """
    now_iso = datetime.now(tz=TAIPEI_TZ).isoformat()
    all_meta = list_tw_research_universe()

    snaps = {s.symbol: s for s in db.scalars(select(QuoteSnapshotORM)).all()}
    facs = {f.symbol: f for f in db.scalars(select(FactorSnapshotORM)).all()}
    techs = {t.symbol: t for t in db.scalars(select(TechnicalSnapshotORM)).all()}

    latest_ids_subq = (
        select(func.max(PredictionSnapshotORM.id))
        .where(PredictionSnapshotORM.horizon.in_(("5D", "20D")))
        .group_by(PredictionSnapshotORM.symbol, PredictionSnapshotORM.horizon)
    )
    preds_5d: Dict[str, PredictionSnapshotORM] = {}
    preds_20d: Dict[str, PredictionSnapshotORM] = {}
    for p in db.scalars(
        select(PredictionSnapshotORM).where(PredictionSnapshotORM.id.in_(latest_ids_subq))
    ).all():
        if p.horizon == "5D":
            preds_5d[p.symbol] = p
        elif p.horizon == "20D":
            preds_20d[p.symbol] = p

    wf_5d: Dict[str, Dict[str, object]] = {}
    for wf in db.scalars(
        select(WalkForwardBacktestORM).where(WalkForwardBacktestORM.horizon == "5D")
    ).all():
        wf_5d[wf.symbol] = json.loads(wf.metrics_json or "{}")

    updated = 0
    for meta in all_meta:
        sym = str(meta["symbol"])
        arch = str(meta["archetype_code"])
        snap = snaps.get(sym)
        fac = facs.get(sym)
        tech = techs.get(sym)
        p5 = preds_5d.get(sym)
        p20 = preds_20d.get(sym)

        if not snap or not p5:
            continue

        price = snap.price
        f_score = fac.composite_score if fac else 0.0
        exp5 = p5.expected_return_pct
        exp20 = p20.expected_return_pct if p20 else exp5
        prob_spread = p5.prob_up_pct - p5.prob_down_pct
        regime = tech.market_regime if tech else "CONSOLIDATION"
        rsi = tech.rsi14 if tech and tech.rsi14 is not None else 50.0
        hv20 = tech.hv20_pct if tech and tech.hv20_pct is not None else 22.0
        s1 = tech.support_1 if tech and tech.support_1 else round(price * 0.96, 2)
        r1 = tech.resistance_1 if tech and tech.resistance_1 else round(price * 1.04, 2)

        # Combine factor score (-100..+100), 5D expected return, and up-down prob spread into conviction (-100..+100)
        conviction = float(
            np.clip(f_score * 0.52 + exp5 * 14.0 + prob_spread * 1.45, -100.0, 100.0)
        )

        # Special penalty for leveraged ETF in high-volatility chop or overheat RSI > 78
        if arch == "ETF_LEVERAGED_2X" and hv20 > 40.0 and exp20 < 0:
            conviction -= 18.0
        if rsi > 78.0 and conviction > 10.0:
            conviction -= 10.0

        conviction = round(float(np.clip(conviction, -100.0, 100.0)), 1)

        if conviction >= 20.0 and exp5 >= 0.35 and prob_spread >= 3.5 and regime != "BEAR_TREND":
            sig_code = "BUY"
            sig_label = "偏多觀察"
        elif conviction >= 8.0 and exp5 >= 0.10 and prob_spread >= 1.0:
            sig_code = "ACCUMULATE"
            sig_label = "中性偏多"
        elif conviction <= -20.0 and exp5 <= -0.35 and prob_spread <= -3.5:
            sig_code = "SELL"
            sig_label = "偏空警戒"
        elif conviction <= -7.0 or (arch == "ETF_LEVERAGED_2X" and exp20 < -1.0):
            sig_code = "REDUCE"
            sig_label = "防禦減碼觀察"
        else:
            sig_code = "HOLD"
            sig_label = "觀望整理"

        reasons: List[str] = []
        # Reason 1: 5D & 20D Quantitative Forecast & Probabilities
        reasons.append(
            f"預測趨勢：5D 目標 {p5.center_price:.2f} ({exp5:+.2f}%)，看漲 {p5.prob_up_pct}% vs 看跌 {p5.prob_down_pct}%"
        )

        # Reason 2: Orthogonal 8-Factor Top Attribution
        if fac:
            reasons.append(
                f"多因子評分：總分 {f_score:+.1f}（主驅動：{fac.top_driver_summary}）"
            )

        # Reason 3: Technical Structure / Leverage Volatility / OOS Calibration
        if arch == "ETF_LEVERAGED_2X" and hv20 > 35.0:
            reasons.append(
                f"波動耗損警示：HV20 達 {hv20:.1f}%，20D 槓桿耗損預期 {exp20:+.2f}%，不宜久抱"
            )
        elif tech:
            ma20_v = json.loads(tech.indicators_json or "{}").get("mas", {}).get("MA20")
            pos_str = f"站上 MA20({ma20_v})" if (ma20_v and price >= ma20_v) else f"位於 MA20({ma20_v}) 下方"
            regime_zh_map = {
                "BULL_TREND": "多頭上漲格局",
                "BEAR_TREND": "空頭回檔格局",
                "HIGH_VOL_CHOP": "高波動區間震盪",
                "LOW_VOL_CONSOLIDATION": "平穩盤整格局",
                "CONSOLIDATION": "區間盤整",
            }
            regime_zh = regime_zh_map.get(regime, "區間盤整")
            reasons.append(
                f"技術位階：{regime_zh} · {pos_str}，RSI {rsi:.1f}"
            )

        wf_all = wf_5d.get(sym, {}).get("ALL", {})
        if isinstance(wf_all, dict) and wf_all.get("dir_hit_rate_pct") is not None:
            reasons.append(
                f"歷史驗證：5D 樣本外方向命中率 {wf_all['dir_hit_rate_pct']}%（樣本 {wf_all.get('sample_count', 0)} 筆）"
            )

        if sig_code in ("BUY", "ACCUMULATE"):
            trigger_note = f"防守支撐 {s1}（收盤跌破則轉觀望；上方壓力觀察 {r1}）"
        elif sig_code in ("SELL", "REDUCE"):
            trigger_note = f"壓力反壓 {r1}（放量突破且因子翻正再解除避險；下方支撐 {s1}）"
        else:
            trigger_note = f"區間震盪 [{s1} ~ {r1}]，待突破壓力或回測支撐不破再行動"

        row = db.get(ActionSignalORM, sym)
        if row is None:
            row = ActionSignalORM(
                symbol=sym,
                as_of_iso=now_iso,
                signal_code=sig_code,
                signal_label_zh=sig_label,
                conviction_score=conviction,
            )
            db.add(row)

        row.as_of_iso = now_iso
        row.signal_code = sig_code
        row.signal_label_zh = sig_label
        row.conviction_score = conviction
        row.confidence_pct = p5.confidence_pct
        row.target_price_5d = p5.center_price
        row.defense_support = s1
        row.watch_resistance = r1
        row.reasons_json = json.dumps(reasons[:4], ensure_ascii=False)
        row.risk_trigger_note = trigger_note
        updated += 1

    db.commit()
    return updated
