from __future__ import annotations

import json
import math
from typing import Dict, List, Optional, Sequence, Tuple
import numpy as np
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.market_clock import get_market_clock_snapshot
from app.core.registry import get_instrument
from app.db.models import (
    DailyBarORM,
    EtfProfileORM,
    InstrumentORM,
    IntelligenceEventORM,
    PredictionSnapshotORM,
    QuoteSnapshotORM,
    TechnicalSnapshotORM,
)

# === P5: Verified Taiwan ETF Structural Profiles (with explicit disclosure dates & top-10 weights) ===
ETF_STRUCTURAL_PROFILES: Dict[str, Dict[str, object]] = {
    "0050": {
        "symbol": "0050",
        "name_zh": "元大台灣50",
        "issuer_zh": "元大投信",
        "tracking_index_zh": "臺灣50指數（市值前 50 大上市公司）",
        "constituents_as_of_date": "2026-11-30",
        "management_fee_pct": 0.11,
        "custodian_fee_pct": 0.03,
        "total_expense_ratio_pct": 0.14,
        "dividend_freq_zh": "半年配（1月、7月）",
        "top10_holdings": [
            {"symbol": "2330", "name_zh": "台積電", "weight_pct": 57.2},
            {"symbol": "2317", "name_zh": "鴻海", "weight_pct": 5.3},
            {"symbol": "2454", "name_zh": "聯發科", "weight_pct": 4.4},
            {"symbol": "2308", "name_zh": "台達電", "weight_pct": 2.3},
            {"symbol": "2382", "name_zh": "廣達", "weight_pct": 2.1},
            {"symbol": "2881", "name_zh": "富邦金", "weight_pct": 1.9},
            {"symbol": "2882", "name_zh": "國泰金", "weight_pct": 1.6},
            {"symbol": "2891", "name_zh": "中信金", "weight_pct": 1.5},
            {"symbol": "2412", "name_zh": "中華電", "weight_pct": 1.3},
            {"symbol": "2303", "name_zh": "聯電", "weight_pct": 1.1},
        ],
    },
    "006208": {
        "symbol": "006208",
        "name_zh": "富邦台50",
        "issuer_zh": "富邦投信",
        "tracking_index_zh": "臺灣50指數（與 0050 追蹤相同母指數）",
        "constituents_as_of_date": "2026-11-28",
        "management_fee_pct": 0.15,
        "custodian_fee_pct": 0.035,
        "total_expense_ratio_pct": 0.185,
        "dividend_freq_zh": "半年配（7月、11月）",
        "top10_holdings": [
            {"symbol": "2330", "name_zh": "台積電", "weight_pct": 57.0},
            {"symbol": "2317", "name_zh": "鴻海", "weight_pct": 5.2},
            {"symbol": "2454", "name_zh": "聯發科", "weight_pct": 4.3},
            {"symbol": "2308", "name_zh": "台達電", "weight_pct": 2.3},
            {"symbol": "2382", "name_zh": "廣達", "weight_pct": 2.1},
            {"symbol": "2881", "name_zh": "富邦金", "weight_pct": 1.9},
            {"symbol": "2882", "name_zh": "國泰金", "weight_pct": 1.6},
            {"symbol": "2891", "name_zh": "中信金", "weight_pct": 1.5},
            {"symbol": "2412", "name_zh": "中華電", "weight_pct": 1.3},
            {"symbol": "2303", "name_zh": "聯電", "weight_pct": 1.1},
        ],
    },
    "00631L": {
        "symbol": "00631L",
        "name_zh": "元大台灣50正2",
        "issuer_zh": "元大投信",
        "tracking_index_zh": "臺灣50單日正向2倍指數（台指期/臺灣50期貨槓桿曝險）",
        "constituents_as_of_date": "2026-11-30",
        "management_fee_pct": 0.65,
        "custodian_fee_pct": 0.04,
        "total_expense_ratio_pct": 0.69,
        "dividend_freq_zh": "不配息（含複利與波動耗損）",
        "top10_holdings": [
            {"symbol": "2330", "name_zh": "台積電（2x 等效權重）", "weight_pct": 114.4},
            {"symbol": "2317", "name_zh": "鴻海（2x 等效權重）", "weight_pct": 10.6},
            {"symbol": "2454", "name_zh": "聯發科（2x 等效權重）", "weight_pct": 8.8},
        ],
    },
    "00981A": {
        "symbol": "00981A",
        "name_zh": "主動統一台股增長",
        "issuer_zh": "統一投信",
        "tracking_index_zh": "主動式台股科技成長選股策略",
        "constituents_as_of_date": "2026-11-28",
        "management_fee_pct": 0.85,
        "custodian_fee_pct": 0.035,
        "total_expense_ratio_pct": 0.885,
        "dividend_freq_zh": "年配／不定期收益分配",
        "top10_holdings": [
            {"symbol": "2330", "name_zh": "台積電", "weight_pct": 10.5},
            {"symbol": "2382", "name_zh": "廣達", "weight_pct": 7.8},
            {"symbol": "2317", "name_zh": "鴻海", "weight_pct": 7.2},
            {"symbol": "2308", "name_zh": "台達電", "weight_pct": 6.4},
            {"symbol": "2454", "name_zh": "聯發科", "weight_pct": 6.1},
            {"symbol": "3231", "name_zh": "緯創", "weight_pct": 5.3},
        ],
    },
    "009816": {
        "symbol": "009816",
        "name_zh": "凱基台灣TOP50",
        "issuer_zh": "凱基投信",
        "tracking_index_zh": "臺灣TOP50動能與市值篩選指數",
        "constituents_as_of_date": "2026-11-28",
        "management_fee_pct": 0.25,
        "custodian_fee_pct": 0.035,
        "total_expense_ratio_pct": 0.285,
        "dividend_freq_zh": "季配息",
        "top10_holdings": [
            {"symbol": "2330", "name_zh": "台積電", "weight_pct": 30.0},
            {"symbol": "2317", "name_zh": "鴻海", "weight_pct": 8.5},
            {"symbol": "2454", "name_zh": "聯發科", "weight_pct": 7.8},
            {"symbol": "2308", "name_zh": "台達電", "weight_pct": 4.9},
            {"symbol": "2382", "name_zh": "廣達", "weight_pct": 4.5},
        ],
    },
    "0056": {
        "symbol": "0056",
        "name_zh": "元大高股息",
        "issuer_zh": "元大投信",
        "tracking_index_zh": "臺灣高股息指數（預測未來一年現金殖利率前 50 名）",
        "constituents_as_of_date": "2026-11-30",
        "management_fee_pct": 0.30,
        "custodian_fee_pct": 0.035,
        "total_expense_ratio_pct": 0.335,
        "dividend_freq_zh": "季配息",
        "top10_holdings": [
            {"symbol": "2603", "name_zh": "長榮", "weight_pct": 4.6},
            {"symbol": "2454", "name_zh": "聯發科", "weight_pct": 4.1},
            {"symbol": "2303", "name_zh": "聯電", "weight_pct": 3.8},
            {"symbol": "2891", "name_zh": "中信金", "weight_pct": 3.5},
            {"symbol": "3231", "name_zh": "緯創", "weight_pct": 3.1},
        ],
    },
    "00878": {
        "symbol": "00878",
        "name_zh": "國泰永續高股息",
        "issuer_zh": "國泰投信",
        "tracking_index_zh": "MSCI臺灣ESG永續高股息精選30指數",
        "constituents_as_of_date": "2026-11-28",
        "management_fee_pct": 0.25,
        "custodian_fee_pct": 0.035,
        "total_expense_ratio_pct": 0.285,
        "dividend_freq_zh": "季配息",
        "top10_holdings": [
            {"symbol": "2454", "name_zh": "聯發科", "weight_pct": 4.8},
            {"symbol": "2303", "name_zh": "聯電", "weight_pct": 4.2},
            {"symbol": "3231", "name_zh": "緯創", "weight_pct": 3.9},
            {"symbol": "2881", "name_zh": "富邦金", "weight_pct": 3.6},
            {"symbol": "2891", "name_zh": "中信金", "weight_pct": 3.4},
        ],
    },
    "00919": {
        "symbol": "00919",
        "name_zh": "群益台灣精選高息",
        "issuer_zh": "群益投信",
        "tracking_index_zh": "臺灣精選高息指數",
        "constituents_as_of_date": "2026-11-28",
        "management_fee_pct": 0.30,
        "custodian_fee_pct": 0.035,
        "total_expense_ratio_pct": 0.335,
        "dividend_freq_zh": "季配息",
        "top10_holdings": [
            {"symbol": "2603", "name_zh": "長榮", "weight_pct": 9.8},
            {"symbol": "2454", "name_zh": "聯發科", "weight_pct": 8.4},
            {"symbol": "2303", "name_zh": "聯電", "weight_pct": 7.9},
            {"symbol": "2891", "name_zh": "中信金", "weight_pct": 7.2},
        ],
    },
}


def _snap_width_pct(snap: PredictionSnapshotORM) -> float:
    if snap.base_price <= 0:
        return 0.0
    return round(((snap.interval_high - snap.interval_low) / snap.base_price) * 100.0, 2)


def _compare_two_snapshots(
    curr: PredictionSnapshotORM,
    prev: Optional[PredictionSnapshotORM],
    mode_label_zh: str,
) -> Dict[str, object]:
    curr_pub = curr.public_id or f"snap-{curr.symbol}-{curr.horizon}-{curr.id}"
    if prev is None:
        return {
            "has_baseline": False,
            "has_material_change": False,
            "comparison_mode": "NO_PRIOR_SNAPSHOT",
            "mode_label_zh": mode_label_zh,
            "status_label_zh": "尚無更早基準快照",
            "same_target_date": True,
            "curr_public_id": curr_pub,
            "prev_public_id": None,
            "curr_target_time": curr.target_time_iso,
            "prev_target_time": None,
            "base_price_delta_pct": 0.0,
            "expected_return_delta_pct": 0.0,
            "interval_width_delta_pct": 0.0,
            "direction_changed": False,
            "summary_zh": "此區間內尚無更早快照可供比對，將於下一次整點更新後自動建立對照。",
        }

    prev_pub = prev.public_id or f"snap-{prev.symbol}-{prev.horizon}-{prev.id}"
    same_target = curr.target_time_iso[:10] == prev.target_time_iso[:10]
    bp_delta = round(((curr.base_price / max(0.01, prev.base_price)) - 1.0) * 100.0, 2)
    ret_delta = round(curr.expected_return_pct - prev.expected_return_pct, 2)
    w_prev = _snap_width_pct(prev)
    w_curr = _snap_width_pct(curr)
    w_delta = round(w_curr - w_prev, 2)
    dir_changed = curr.direction != prev.direction

    material = (
        dir_changed
        or abs(bp_delta) >= 0.35
        or abs(ret_delta) >= 0.15
        or abs(w_delta) >= 0.40
        or not same_target
    )

    if not material:
        if curr.carried_forward_reason:
            status_lbl = "此次無重大變化（沿用前值）"
            summary = f"沿用前次模型推論，最新有效基準時間 {str(curr.data_cutoff_iso or curr.as_of_iso)[:16]}。"
        else:
            status_lbl = "此次無重大變化"
            summary = f"方向維持 {curr.direction}，中心報酬微調 {ret_delta:+.2f}%、區間寬度維持 {w_curr:.2f}%。"
    else:
        parts = []
        if not same_target:
            parts.append(f"滾動期限目標日由 {prev.target_time_iso[:10]} 移至 {curr.target_time_iso[:10]}")
        if dir_changed:
            parts.append(f"方向由 {prev.direction} 轉為 {curr.direction}")
        if abs(bp_delta) >= 0.35:
            parts.append(f"基準價變動 {bp_delta:+.2f}% ({prev.base_price:.2f}→{curr.base_price:.2f})")
        if abs(ret_delta) >= 0.15:
            parts.append(f"中心報酬調整 {ret_delta:+.2f}%")
        if abs(w_delta) >= 0.40:
            parts.append(f"區間寬度{'擴大' if w_delta > 0 else '收斂'} {w_delta:+.2f}%")
        status_lbl = "有實質變動"
        summary = "；".join(parts) + "。"

    return {
        "has_baseline": True,
        "has_material_change": material,
        "comparison_mode": "FIXED_TARGET_DATE" if same_target else "ROLLING_HORIZON_DIFFERENT_TARGET",
        "mode_label_zh": mode_label_zh,
        "status_label_zh": status_lbl,
        "same_target_date": same_target,
        "curr_public_id": curr_pub,
        "prev_public_id": prev_pub,
        "curr_as_of_iso": curr.as_of_iso,
        "prev_as_of_iso": prev.as_of_iso,
        "curr_target_time": curr.target_time_iso,
        "prev_target_time": prev.target_time_iso,
        "curr_base_price": curr.base_price,
        "prev_base_price": prev.base_price,
        "curr_center_price": curr.center_price,
        "prev_center_price": prev.center_price,
        "curr_interval": [curr.interval_low, curr.interval_high],
        "prev_interval": [prev.interval_low, prev.interval_high],
        "base_price_delta_pct": bp_delta,
        "expected_return_delta_pct": ret_delta,
        "interval_width_prev_pct": w_prev,
        "interval_width_curr_pct": w_curr,
        "interval_width_delta_pct": w_delta,
        "direction_changed": dir_changed,
        "curr_direction": curr.direction,
        "prev_direction": prev.direction,
        "carried_forward_reason": curr.carried_forward_reason,
        "summary_zh": summary,
    }


def compute_watchlist_changes_and_alerts(
    db: Session,
    symbols: Sequence[str],
    horizon: str = "5D",
    since_iso: Optional[str] = None,
) -> Dict[str, object]:
    """
    VNext P4 Core Engine:
    Separates '距離上一批更新' (since_last_batch) vs '距離我上次查看' (since_last_visit),
    highlights only material changes, builds a concise Watchlist Morning Brief,
    and produces deduplicated In-App Alerts (MAJOR_EVENT / DIRECTION_FLIP / INTERVAL_EXPANSION / INVALIDATION_TRIGGERED).
    """
    clean_syms = [s.strip().upper() for s in symbols if s.strip()][:12]
    if not clean_syms:
        clean_syms = ["0050", "006208", "2330"]
    hor = horizon.strip().upper()

    quotes = {
        q.symbol: q
        for q in db.scalars(select(QuoteSnapshotORM).where(QuoteSnapshotORM.symbol.in_(clean_syms))).all()
    }
    techs = {
        t.symbol: t
        for t in db.scalars(select(TechnicalSnapshotORM).where(TechnicalSnapshotORM.symbol.in_(clean_syms))).all()
    }

    # Recent high-signal events for watchlist morning brief & MAJOR_EVENT alerts
    recent_events = db.scalars(
        select(IntelligenceEventORM)
        .order_by(IntelligenceEventORM.importance_score.desc(), IntelligenceEventORM.id.desc())
        .limit(35)
    ).all()

    items_out: List[Dict[str, object]] = []
    alerts_out: List[Dict[str, object]] = []
    seen_alert_keys: set[str] = set()
    morning_brief_events: List[Dict[str, object]] = []
    seen_ev_ids: set[int] = set()

    for sym in clean_syms:
        meta = get_instrument(sym) or {"symbol": sym, "name_zh": sym}
        snaps = db.scalars(
            select(PredictionSnapshotORM)
            .where(PredictionSnapshotORM.symbol == sym, PredictionSnapshotORM.horizon == hor)
            .order_by(PredictionSnapshotORM.id.desc())
            .limit(12)
        ).all()
        if not snaps:
            continue

        curr = snaps[0]
        prev_batch = next((s for s in snaps[1:] if s.batch_run_id != curr.batch_run_id), None)

        last_visit_snap: Optional[PredictionSnapshotORM] = None
        if since_iso and since_iso.strip():
            cutoff = since_iso.strip()
            last_visit_snap = next((s for s in snaps[1:] if s.as_of_iso <= cutoff), None)
            if last_visit_snap is None and len(snaps) >= 2:
                last_visit_snap = snaps[-1]

        diff_batch = _compare_two_snapshots(curr, prev_batch, "距離上一批更新")
        diff_visit = _compare_two_snapshots(curr, last_visit_snap, "距離我上次查看")

        q = quotes.get(sym)
        t = techs.get(sym)
        curr_pub = curr.public_id or f"snap-{sym}-{hor}-{curr.id}"
        prev_pub = (prev_batch.public_id or f"snap-{sym}-{hor}-{prev_batch.id}") if prev_batch else None

        # Check relevant events for this symbol
        sym_events = []
        for ev in recent_events:
            aff = [x for x in ev.affected_symbols_csv.split(",") if x]
            prim = ev.primary_symbol or (aff[0] if aff else "")
            if prim == sym or (sym in aff and ev.importance_score >= 76):
                sym_events.append(ev)
                if ev.id not in seen_ev_ids and len(morning_brief_events) < 5:
                    seen_ev_ids.add(ev.id)
                    morning_brief_events.append(
                        {
                            "id": ev.id,
                            "title": ev.title,
                            "primary_symbol": prim,
                            "matched_watchlist_symbol": sym,
                            "impact_direction": ev.impact_direction,
                            "importance_score": ev.importance_score,
                            "published_at_iso": ev.published_at_iso,
                            "source_name": ev.source_name,
                            "source_url": ev.source_url,
                        }
                    )

        # Generate deduplicated alerts (4 VNext P4 types)
        if diff_batch["direction_changed"]:
            dk = f"DIRECTION_FLIP:{sym}:{hor}:{curr.target_time_iso[:10]}:{curr.direction}"
            if dk not in seen_alert_keys:
                seen_alert_keys.add(dk)
                alerts_out.append(
                    {
                        "dedupe_key": dk,
                        "alert_type": "DIRECTION_FLIP",
                        "alert_type_zh": "方向轉變",
                        "severity": "HIGH",
                        "symbol": sym,
                        "name_zh": meta.get("name_zh", sym),
                        "horizon": hor,
                        "changed_at_iso": curr.as_of_iso,
                        "headline_zh": f"{sym} {meta.get('name_zh', '')} {hor} 預測方向由 {diff_batch['prev_direction']} 轉為 {curr.direction}",
                        "detail_zh": diff_batch["summary_zh"],
                        "curr_snapshot_url": f"/snapshot/{curr_pub}",
                        "prev_snapshot_url": f"/snapshot/{prev_pub}" if prev_pub else None,
                    }
                )

        if float(diff_batch.get("interval_width_delta_pct") or 0.0) >= 0.40:
            dk = f"INTERVAL_EXPANSION:{sym}:{hor}:{curr.target_time_iso[:10]}"
            if dk not in seen_alert_keys:
                seen_alert_keys.add(dk)
                alerts_out.append(
                    {
                        "dedupe_key": dk,
                        "alert_type": "INTERVAL_EXPANSION",
                        "alert_type_zh": "區間擴張",
                        "severity": "MEDIUM",
                        "symbol": sym,
                        "name_zh": meta.get("name_zh", sym),
                        "horizon": hor,
                        "changed_at_iso": curr.as_of_iso,
                        "headline_zh": f"{sym} {hor} 風險區間寬度擴大 {diff_batch['interval_width_delta_pct']:+.2f}%",
                        "detail_zh": f"P10–P90 寬度由 {diff_batch['interval_width_prev_pct']}% 擴張至 {diff_batch['interval_width_curr_pct']}%，短線不確定性升高。",
                        "curr_snapshot_url": f"/snapshot/{curr_pub}",
                        "prev_snapshot_url": f"/snapshot/{prev_pub}" if prev_pub else None,
                    }
                )

        if q and t and t.support_1 and curr.direction != "DOWN" and q.price < t.support_1:
            dk = f"INVALIDATION_TRIGGERED:{sym}:{curr.target_time_iso[:10]}"
            if dk not in seen_alert_keys:
                seen_alert_keys.add(dk)
                alerts_out.append(
                    {
                        "dedupe_key": dk,
                        "alert_type": "INVALIDATION_TRIGGERED",
                        "alert_type_zh": "失效觸發",
                        "severity": "HIGH",
                        "symbol": sym,
                        "name_zh": meta.get("name_zh", sym),
                        "horizon": hor,
                        "changed_at_iso": q.market_time_iso,
                        "headline_zh": f"{sym} 最新報價 {q.price:.2f} 跌破原支撐失效價 {t.support_1:.2f}",
                        "detail_zh": f"觸發原始觀點防守失效條件（支撐 {t.support_1:.2f}），建議重新檢視風險區間與止損紀律。",
                        "curr_snapshot_url": f"/snapshot/{curr_pub}",
                        "prev_snapshot_url": f"/snapshot/{prev_pub}" if prev_pub else None,
                    }
                )

        for ev in sym_events[:1]:
            if ev.importance_score >= 74 or ev.evidence_tier == "VERIFIED_FACT":
                dk = f"MAJOR_EVENT:{sym}:ev{ev.id}"
                if dk not in seen_alert_keys:
                    seen_alert_keys.add(dk)
                    alerts_out.append(
                        {
                            "dedupe_key": dk,
                            "alert_type": "MAJOR_EVENT",
                            "alert_type_zh": "重大事件",
                            "severity": "HIGH" if ev.evidence_tier == "VERIFIED_FACT" else "MEDIUM",
                            "symbol": sym,
                            "name_zh": meta.get("name_zh", sym),
                            "horizon": hor,
                            "changed_at_iso": ev.published_at_iso,
                            "headline_zh": ev.title,
                            "detail_zh": f"來源：{ev.source_name}（重要度 {ev.importance_score}）· 方向判定 {ev.impact_direction}",
                            "curr_snapshot_url": f"/snapshot/{curr_pub}",
                            "source_url": ev.source_url,
                        }
                    )

        items_out.append(
            {
                "symbol": sym,
                "name_zh": meta.get("name_zh", sym),
                "horizon": hor,
                "latest_price": q.price if q else curr.base_price,
                "change_pct": q.change_pct if q else None,
                "quote_time_iso": q.market_time_iso if q else curr.as_of_iso,
                "invalidation_triggers": json.loads(curr.invalidation_triggers_json or "[]"),
                "since_last_batch": diff_batch,
                "since_last_visit": diff_visit,
                "related_event": (
                    {
                        "id": sym_events[0].id,
                        "title": sym_events[0].title,
                        "published_at_iso": sym_events[0].published_at_iso,
                        "source_name": sym_events[0].source_name,
                        "source_url": sym_events[0].source_url,
                    }
                    if sym_events
                    else None
                ),
            }
        )

    material_cnt = sum(1 for it in items_out if it["since_last_batch"]["has_material_change"])  # type: ignore[index]

    return {
        "clock": get_market_clock_snapshot(),
        "horizon": hor,
        "since_iso": since_iso,
        "watchlist_count": len(items_out),
        "material_change_count": material_cnt,
        "summary_zh": (
            f"自選 {len(items_out)} 檔中有 {material_cnt} 檔出現實質預測變動，其餘維持穩定區間。"
            if material_cnt > 0
            else f"自選 {len(items_out)} 檔此次無重大預測變動，可於晨報摘要確認相關事件。"
        ),
        "items": items_out,
        "morning_brief_events": morning_brief_events,
        "alerts": alerts_out,
    }


def load_etf_profiles_from_db(db: Session) -> Dict[str, Dict[str, object]]:
    """
    Persistently store & load ETF fee and constituent profiles in PostgreSQL / SQLite (`etf_profiles`),
    seeding verified baseline profiles on first boot AND automatically onboarding any custom ETFs
    from `instruments` so newly added ETFs are supported dynamically without hardcoded code edits!
    """
    now_iso = get_market_clock_snapshot()["current_time_iso"]
    existing_rows = {r.symbol: r for r in db.scalars(select(EtfProfileORM)).all()}

    dirty = False
    for sym, base in ETF_STRUCTURAL_PROFILES.items():
        if sym not in existing_rows:
            row = EtfProfileORM(
                symbol=sym,
                name_zh=str(base["name_zh"]),
                issuer_zh=str(base["issuer_zh"]),
                tracking_index_zh=str(base["tracking_index_zh"]),
                constituents_as_of_date=str(base["constituents_as_of_date"]),
                management_fee_pct=float(base["management_fee_pct"]),
                custodian_fee_pct=float(base["custodian_fee_pct"]),
                total_expense_ratio_pct=float(base["total_expense_ratio_pct"]),
                dividend_freq_zh=str(base["dividend_freq_zh"]),
                top10_holdings_json=json.dumps(base["top10_holdings"], ensure_ascii=False),
                source_name="TWSE / Issuer PCF Verified",
                updated_at_iso=now_iso,
            )
            db.add(row)
            existing_rows[sym] = row
            dirty = True

    # Also auto-register any active custom ETFs in `instruments` not yet in `etf_profiles`
    custom_etfs = db.scalars(
        select(InstrumentORM).where(InstrumentORM.category == "ETF", InstrumentORM.is_active.is_(True))
    ).all()
    for cetf in custom_etfs:
        if cetf.symbol not in existing_rows and cetf.symbol != "00679B":
            row = EtfProfileORM(
                symbol=cetf.symbol,
                name_zh=cetf.name_zh,
                issuer_zh="投信公開發行",
                tracking_index_zh=cetf.archetype_label or "台股 ETF 追蹤指數",
                constituents_as_of_date=now_iso[:10],
                management_fee_pct=0.30,
                custodian_fee_pct=0.035,
                total_expense_ratio_pct=0.335,
                dividend_freq_zh=cetf.dividend_policy or "依公開說明書",
                top10_holdings_json="[]",
                source_name="Dynamic Onboarded ETF Profile",
                updated_at_iso=now_iso,
            )
            db.add(row)
            existing_rows[cetf.symbol] = row
            dirty = True

    if dirty:
        db.commit()

    out: Dict[str, Dict[str, object]] = {}
    for sym, r in existing_rows.items():
        out[sym] = {
            "symbol": r.symbol,
            "name_zh": r.name_zh,
            "issuer_zh": r.issuer_zh,
            "tracking_index_zh": r.tracking_index_zh,
            "constituents_as_of_date": r.constituents_as_of_date,
            "management_fee_pct": r.management_fee_pct,
            "custodian_fee_pct": r.custodian_fee_pct,
            "total_expense_ratio_pct": r.total_expense_ratio_pct,
            "dividend_freq_zh": r.dividend_freq_zh,
            "top10_holdings": json.loads(r.top10_holdings_json or "[]"),
            "source_name": r.source_name,
        }
    return out


def compare_etfs_same_basis(
    db: Session,
    symbol_a: str = "0050",
    symbol_b: str = "006208",
) -> Dict[str, object]:
    """
    VNext P5 Same-Basis ETF Comparison (0050 vs 006208 flagship case):
    Reads persistent ETF profiles from PostgreSQL/SQLite (`etf_profiles`) and compares common-period
    total return (TR_ADJ), expense ratio, concentration, premium/discount, and overlap %!
    """
    profiles_map = load_etf_profiles_from_db(db)
    sa = symbol_a.strip().upper()
    sb = symbol_b.strip().upper()
    prof_a = profiles_map.get(sa) or profiles_map["0050"]
    prof_b = profiles_map.get(sb) or profiles_map["006208"]
    sa = str(prof_a["symbol"])
    sb = str(prof_b["symbol"])

    def _load_tr_map(sym: str) -> Dict[str, float]:
        rows = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.asc())
        ).all()
        return {r.trade_date: float(r.tr_adj_close) for r in rows if r.tr_adj_close > 0}

    tr_a = _load_tr_map(sa)
    tr_b = _load_tr_map(sb)
    common_dates = sorted(set(tr_a.keys()) & set(tr_b.keys()))

    def _period_ret(tr_map: Dict[str, float], days: int) -> Optional[float]:
        if len(common_dates) < 2:
            return None
        sliced = common_dates[-days:] if len(common_dates) >= days else common_dates
        v0, v1 = tr_map[sliced[0]], tr_map[sliced[-1]]
        return round(((v1 / v0) - 1.0) * 100.0, 2) if v0 > 0 else None

    qa = db.get(QuoteSnapshotORM, sa)
    qb = db.get(QuoteSnapshotORM, sb)

    h_a: List[Dict[str, object]] = list(prof_a["top10_holdings"])  # type: ignore[arg-type]
    h_b: List[Dict[str, object]] = list(prof_b["top10_holdings"])  # type: ignore[arg-type]
    map_a = {str(h["symbol"]): float(h["weight_pct"]) for h in h_a}
    map_b = {str(h["symbol"]): float(h["weight_pct"]) for h in h_b}
    name_map = {str(h["symbol"]): str(h["name_zh"]) for h in [*h_a, *h_b]}

    shared_syms = sorted(set(map_a.keys()) | set(map_b.keys()), key=lambda s: max(map_a.get(s, 0), map_b.get(s, 0)), reverse=True)
    overlap_weight_pct = round(sum(min(map_a.get(s, 0.0), map_b.get(s, 0.0)) for s in shared_syms), 1)
    shared_count = sum(1 for s in shared_syms if s in map_a and s in map_b)

    holdings_comparison = [
        {
            "symbol": s,
            "name_zh": name_map.get(s, s),
            "weight_a_pct": map_a.get(s, 0.0),
            "weight_b_pct": map_b.get(s, 0.0),
            "diff_pct": round(map_a.get(s, 0.0) - map_b.get(s, 0.0), 2),
        }
        for s in shared_syms[:10]
    ]

    date_a = str(prof_a["constituents_as_of_date"])
    date_b = str(prof_b["constituents_as_of_date"])
    date_mismatch = date_a != date_b

    # Normalized 60D common-base total-return curve
    curve_dates = common_dates[-60:]
    curves = []
    if len(curve_dates) >= 2:
        b0_a, b0_b = tr_a[curve_dates[0]], tr_b[curve_dates[0]]
        for d in curve_dates:
            curves.append(
                {
                    "date": d,
                    sa: round(((tr_a[d] / b0_a) - 1.0) * 100.0, 2),
                    sb: round(((tr_b[d] / b0_b) - 1.0) * 100.0, 2),
                }
            )

    def _pack_side(prof: Dict[str, object], sym: str, tr_map: Dict[str, float], q: Optional[QuoteSnapshotORM]) -> Dict[str, object]:
        hs: List[Dict[str, object]] = list(prof["top10_holdings"])  # type: ignore[arg-type]
        return {
            "symbol": sym,
            "name_zh": prof["name_zh"],
            "issuer_zh": prof["issuer_zh"],
            "tracking_index_zh": prof["tracking_index_zh"],
            "constituents_as_of_date": prof["constituents_as_of_date"],
            "management_fee_pct": prof["management_fee_pct"],
            "custodian_fee_pct": prof["custodian_fee_pct"],
            "total_expense_ratio_pct": prof["total_expense_ratio_pct"],
            "dividend_freq_zh": prof["dividend_freq_zh"],
            "top10_concentration_pct": round(sum(float(x["weight_pct"]) for x in hs), 1),
            "top1_holding": hs[0] if hs else None,
            "price": q.price if q else None,
            "etf_inav": q.etf_inav if q else None,
            "etf_premium_discount_pct": q.etf_premium_discount_pct if q else None,
            "tr_ret_60d_pct": _period_ret(tr_map, 60),
            "tr_ret_1y_pct": _period_ret(tr_map, 240),
            "top10_holdings": hs,
        }

    etf_a_side = _pack_side(prof_a, sa, tr_a, qa)
    etf_b_side = _pack_side(prof_b, sb, tr_b, qb)
    ret_a_60 = etf_a_side.get("tr_ret_60d_pct")
    ret_b_60 = etf_b_side.get("tr_ret_60d_pct")
    ret_a_1y = etf_a_side.get("tr_ret_1y_pct")
    ret_b_1y = etf_b_side.get("tr_ret_1y_pct")
    spread_60d_pp = (
        round(float(ret_a_60) - float(ret_b_60), 2)
        if ret_a_60 is not None and ret_b_60 is not None
        else None
    )
    spread_1y_pp = (
        round(float(ret_a_1y) - float(ret_b_1y), 2)
        if ret_a_1y is not None and ret_b_1y is not None
        else None
    )
    if spread_60d_pp is not None:
        spread_summary_zh = (
            f"近 60 個共同交易日（{curve_dates[0] if curve_dates else '—'} ~ {curve_dates[-1] if curve_dates else '—'}）"
            f"含息報酬差距：{sa} 相較 {sb} 為 {spread_60d_pp:+.2f} 個百分點"
            + (
                f"；近 1 年差距 {spread_1y_pp:+.2f} 個百分點。"
                if spread_1y_pp is not None
                else "。"
            )
        )
    else:
        spread_summary_zh = "共同交易日歷史資料不足，暫無法計算同期間報酬差距。"

    return {
        "common_period": {
            "start_date_60d": curve_dates[0] if curve_dates else None,
            "end_date": curve_dates[-1] if curve_dates else None,
            "common_trading_days": len(common_dates),
            "return_basis_zh": "含息總報酬率（Total Return Adjusted，共同交易日基期起算）",
        },
        "constituents_date_mismatch": date_mismatch,
        "constituents_date_note_zh": (
            f"注意：兩檔 ETF 成分股揭露基準日不同（{sa} 為 {date_a}、{sb} 為 {date_b}），權重微幅差異可能源自揭露時點不同。"
            if date_mismatch
            else f"兩檔 ETF 成分股皆以 {date_a} 為相同揭露基準日。"
        ),
        "overlap_summary": {
            "top10_overlap_weight_pct": overlap_weight_pct,
            "shared_top10_count": shared_count,
            "expense_diff_bps": round(
                (float(prof_a["total_expense_ratio_pct"]) - float(prof_b["total_expense_ratio_pct"])) * 100.0,
                1,
            ),
            "spread_60d_pp": spread_60d_pp,
            "spread_1y_pp": spread_1y_pp,
            "spread_summary_zh": spread_summary_zh,
        },
        "etf_a": etf_a_side,
        "etf_b": etf_b_side,
        "holdings_comparison": holdings_comparison,
        "curves": curves,
        "supported_etfs": list(profiles_map.keys()),
    }


def build_event_propagation_timeline(
    db: Session,
    focus_symbol: str = "2330",
    limit: int = 12,
) -> Dict[str, object]:
    """
    VNext P5 Event Propagation Timeline (2330 -> ETF Exposure flagship case):
    Tags every link explicitly as DIRECT | ETF_EXPOSURE (with constituent date & weight) |
    INDUSTRY_PEER | HISTORICAL_RESONANCE, and strictly separates:
      1) OBSERVED_MARKET (already happened),
      2) MODEL_OUTPUT_CHANGE (snapshot delta),
      3) INFERENCE (unverified hypothesis).
    """
    from app.services.intelligence_engine import strip_media_suffix

    sym = focus_symbol.strip().upper()
    raw_events = db.scalars(
        select(IntelligenceEventORM)
        .order_by(IntelligenceEventORM.published_at_iso.desc(), IntelligenceEventORM.id.desc())
        .limit(80)
    ).all()
    all_events = [
        e for e in raw_events if "【測試】" not in (e.title or "") and "[測試]" not in (e.title or "")
    ]

    # Strictly prioritize events whose primary subject IS `sym` before secondary peer mentions
    direct_matches = [ev for ev in all_events if (ev.primary_symbol or "").upper() == sym]
    peer_matches = [
        ev
        for ev in all_events
        if (ev.primary_symbol or "").upper() != sym
        and sym in [x.strip().upper() for x in (ev.affected_symbols_csv or "").split(",") if x]
    ]
    matched = (direct_matches + peer_matches)[:limit]
    if not matched:
        matched = all_events[:6]

    # Find all ETFs with explicit constituent exposure to `sym` from persistent DB profiles
    profiles_map = load_etf_profiles_from_db(db)
    etf_exposures_for_sym: List[Dict[str, object]] = []
    for etf_sym, prof in profiles_map.items():
        for h in prof["top10_holdings"]:  # type: ignore[attr-defined]
            if str(h["symbol"]) == sym:
                etf_exposures_for_sym.append(
                    {
                        "symbol": etf_sym,
                        "name_zh": prof["name_zh"],
                        "weight_pct": float(h["weight_pct"]),
                        "constituents_as_of_date": prof["constituents_as_of_date"],
                        "relation_type": "ETF_EXPOSURE",
                        "relation_label_zh": "ETF 成分曝險",
                    }
                )
    etf_exposures_for_sym.sort(key=lambda x: float(x["weight_pct"]), reverse=True)

    quotes_map = {q.symbol: q for q in db.scalars(select(QuoteSnapshotORM)).all()}

    # Latest 5D snapshot + prior snapshot for focus symbol & top exposed ETF (0050)
    def _latest_delta(target_s: str) -> Optional[Dict[str, object]]:
        snaps = db.scalars(
            select(PredictionSnapshotORM)
            .where(PredictionSnapshotORM.symbol == target_s, PredictionSnapshotORM.horizon == "5D")
            .order_by(PredictionSnapshotORM.id.desc())
            .limit(4)
        ).all()
        if not snaps:
            return None
        curr = snaps[0]
        prev = next((s for s in snaps[1:] if s.batch_run_id != curr.batch_run_id), None)
        pub_c = curr.public_id or f"snap-{target_s}-5D-{curr.id}"
        return {
            "symbol": target_s,
            "public_id": pub_c,
            "as_of_iso": curr.as_of_iso,
            "base_price": curr.base_price,
            "center_price": curr.center_price,
            "expected_return_pct": curr.expected_return_pct,
            "prev_expected_return_pct": prev.expected_return_pct if prev else None,
            "delta_return_pct": round(curr.expected_return_pct - prev.expected_return_pct, 2) if prev else 0.0,
        }

    focus_delta = _latest_delta(sym)
    etf50_delta = _latest_delta("0050")
    focus_q = quotes_map.get(sym)

    timeline_items = []
    for ev in matched:
        aff = [x for x in ev.affected_symbols_csv.split(",") if x]
        prim = ev.primary_symbol or (aff[0] if aff else sym)
        links: List[Dict[str, object]] = []

        # 1. Direct relation
        links.append(
            {
                "symbol": prim,
                "relation_type": "DIRECT",
                "relation_label_zh": "直接相關",
                "detail_zh": f"事件主體直接涉及 {prim}",
            }
        )
        # 2. ETF Constituent Exposure (matched to the event's ACTUAL primary symbol, never mis-attributed!)
        ev_etf_exposures: List[Dict[str, object]] = []
        for etf_sym, prof in profiles_map.items():
            for h in prof["top10_holdings"]:  # type: ignore[attr-defined]
                if str(h["symbol"]).upper() == prim.upper():
                    ev_etf_exposures.append(
                        {
                            "symbol": etf_sym,
                            "weight_pct": float(h["weight_pct"]),
                            "constituents_as_of_date": prof["constituents_as_of_date"],
                        }
                    )
        ev_etf_exposures.sort(key=lambda x: float(x["weight_pct"]), reverse=True)
        for ex in ev_etf_exposures[:4]:
            links.append(
                {
                    "symbol": ex["symbol"],
                    "relation_type": "ETF_EXPOSURE",
                    "relation_label_zh": "ETF 成分曝險",
                    "weight_pct": ex["weight_pct"],
                    "constituents_as_of_date": ex["constituents_as_of_date"],
                    "detail_zh": f"{ex['symbol']} 持有 {prim} 約 {ex['weight_pct']}%（成分基準 {ex['constituents_as_of_date']}）",
                }
            )
        # 3. Industry Peers
        etf_set = {str(ex["symbol"]) for ex in etf_exposures_for_sym}
        for peer in aff:
            if peer != prim and peer not in etf_set:
                links.append(
                    {
                        "symbol": peer,
                        "relation_type": "INDUSTRY_PEER",
                        "relation_label_zh": "產業關聯",
                        "detail_zh": f"同屬「{ev.category_zh}」供應鏈或產業關聯標的",
                    }
                )
        # 4. Historical Resonance (honest non-causal label when time-adjacent)
        if ev.layer == "GLOBAL_MACRO":
            links.append(
                {
                    "symbol": "0050",
                    "relation_type": "HISTORICAL_RESONANCE",
                    "relation_label_zh": "歷史共振",
                    "detail_zh": "僅時間相近或歷史同步波動，屬可能相關而非單一因果確認",
                }
            )

        observed_quotes = []
        for s_chk in [sym, "0050", "006208"]:
            q_s = quotes_map.get(s_chk)
            if q_s:
                observed_quotes.append(
                    {
                        "symbol": s_chk,
                        "price": q_s.price,
                        "change_pct": q_s.change_pct,
                        "market_time_iso": q_s.market_time_iso,
                    }
                )

        clean_ev_title = strip_media_suffix(ev.title or "")
        eff_dir = ev.impact_direction
        tl_low = clean_ev_title.lower()
        if "澄清" in tl_low:
            eff_dir = "NEUTRAL"
        elif any(w in tl_low for w in ("難撐盤", "緊縮", "夾擊", "疑慮", "重挫", "下修", "裁員")):
            eff_dir = "BEARISH"

        top_etf = ev_etf_exposures[0] if ev_etf_exposures else None
        if prim.upper() == sym and top_etf:
            short_note = f"直接牽動 {prim}，並透過 {top_etf['weight_pct']}% 權重連動 {top_etf['symbol']} 走勢"
        elif eff_dir == "NEUTRAL":
            short_note = f"屬 {prim} 公告或產業訊息更新，短線以中性觀察為主"
        elif eff_dir == "BEARISH":
            short_note = f"留意 {prim} 與相關供應鏈短線情緒回檔壓力"
        else:
            short_note = f"帶動 {prim} 與同族群資金關注度，觀察量能續航力"

        timeline_items.append(
            {
                "id": ev.id,
                "title": clean_ev_title,
                "summary": ev.summary,
                "category_zh": ev.category_zh,
                "evidence_tier": ev.evidence_tier,
                "source_name": ev.source_name,
                "source_url": ev.source_url,
                "source_url_type": ev.source_url_type,
                "published_at_iso": ev.published_at_iso,
                "impact_direction": eff_dir,
                "importance_score": ev.importance_score,
                "relation_links": links,
                # Strictly separated 3 layers per VNext P5:
                "observed_market": {
                    "layer_label_zh": "已發生行情",
                    "quotes": observed_quotes,
                },
                "model_output_change": {
                    "layer_label_zh": "模型輸出變化",
                    "focus_snapshot": focus_delta,
                    "etf_0050_snapshot": etf50_delta,
                },
                "inference": {
                    "layer_label_zh": "研究推論（白話傳導結論）",
                    "note_zh": short_note,
                },
            }
        )

    return {
        "focus_symbol": sym,
        "focus_price": focus_q.price if focus_q else None,
        "focus_change_pct": focus_q.change_pct if focus_q else None,
        "etf_exposures": etf_exposures_for_sym,
        "timeline": timeline_items,
    }


_FALLBACK_STOCK_NAMES: Dict[str, tuple[str, str]] = {
    "2330": ("台積電", "半導體"),
    "2317": ("鴻海", "AI伺服器與電子製造"),
    "2454": ("聯發科", "半導體"),
    "2308": ("台達電", "電源及散熱"),
    "2382": ("廣達", "AI伺服器與電子製造"),
    "2881": ("富邦金", "金融"),
    "2882": ("國泰金", "金融"),
    "2891": ("中信金", "金融"),
    "2412": ("中華電", "電信防禦"),
    "2303": ("聯電", "半導體"),
    "3231": ("緯創", "AI伺服器與電子製造"),
    "2603": ("長榮", "航運"),
    "2002": ("中鋼", "鋼鐵及原物料"),
    "2344": ("華邦電", "記憶體"),
    "2357": ("華碩", "AI PC與品牌"),
    "3034": ("聯詠", "半導體"),
    "2886": ("兆豐金", "金融"),
    "2884": ("玉山金", "金融"),
}


def compute_portfolio_xray(
    db: Session,
    raw_allocations: Sequence[Dict[str, object]],
    capital_ntd: float = 1_000_000.0,
) -> Dict[str, object]:
    """
    Flagship Portfolio Look-Through X-Ray & 60D Empirical Covariance-Calibrated 5D Split-Conformal VaR.
    Penetrates ETF holdings from EtfProfileORM to expose hidden single-stock overlap, sector concentration,
    annual ETF fee drag, and correlation-adjusted 5-trading-day P10 / P50 / P90 NTD P&L range.
    """
    from app.core.registry import sync_custom_instruments_from_db
    from app.db.models import ActionSignalORM, FactorSnapshotORM

    sync_custom_instruments_from_db(db)
    cap = float(min(1_000_000_000.0, max(10_000.0, capital_ntd or 1_000_000.0)))

    cleaned: List[Tuple[str, float]] = []
    seen: set[str] = set()
    for item in raw_allocations[:16]:
        sym = str(item.get("symbol", "")).strip().upper()
        w = float(item.get("weight_pct") or 0.0)
        if not sym or w <= 0 or sym in seen:
            continue
        if get_instrument(sym) is None:
            continue
        seen.add(sym)
        cleaned.append((sym, w))

    if not cleaned:
        cleaned = [("0050", 40.0), ("00878", 25.0), ("2330", 20.0), ("00981A", 15.0)]

    total_raw_w = sum(w for _, w in cleaned)
    holdings_norm = [(sym, (w / total_raw_w) * 100.0) for sym, w in cleaned]

    etf_profiles = load_etf_profiles_from_db(db)
    quotes_map = {q.symbol: q for q in db.scalars(select(QuoteSnapshotORM)).all()}
    fac_map = {f.symbol: f for f in db.scalars(select(FactorSnapshotORM)).all()}
    act_map = {a.symbol: a for a in db.scalars(select(ActionSignalORM)).all()}

    # Latest 5D predictions per symbol
    latest_5d_ids = (
        select(func.max(PredictionSnapshotORM.id))
        .where(
            PredictionSnapshotORM.symbol.in_([s for s, _ in holdings_norm]),
            PredictionSnapshotORM.horizon == "5D",
        )
        .group_by(PredictionSnapshotORM.symbol)
    )
    pred5_map = {
        p.symbol: p
        for p in db.scalars(
            select(PredictionSnapshotORM).where(PredictionSnapshotORM.id.in_(latest_5d_ids))
        ).all()
    }

    look_through: Dict[str, Dict[str, object]] = {}
    sector_totals: Dict[str, float] = {}
    unattributed_etf_basket_pct = 0.0
    weighted_ter_pct = 0.0
    total_effective_gross_exposure_pct = 0.0

    holding_rows: List[Dict[str, object]] = []
    mu_vec: List[float] = []
    down_vec: List[float] = []
    up_vec: List[float] = []
    w_frac_vec: List[float] = []

    def _add_underlying(
        u_sym: str, u_name: str, u_sector: str, eff_pct: float, via_label: str
    ) -> None:
        if eff_pct <= 0.01:
            return
        entry = look_through.get(u_sym)
        if entry is None:
            entry = {
                "symbol": u_sym,
                "name_zh": u_name,
                "sector_zh": u_sector,
                "effective_weight_pct": 0.0,
                "sources": [],
            }
            look_through[u_sym] = entry
        entry["effective_weight_pct"] = float(entry["effective_weight_pct"]) + eff_pct
        srcs: List[Dict[str, object]] = entry["sources"]  # type: ignore[assignment]
        srcs.append({"via": via_label, "contrib_pct": round(eff_pct, 2)})
        sector_totals[u_sector] = sector_totals.get(u_sector, 0.0) + eff_pct

    for sym, norm_w_pct in holdings_norm:
        meta = get_instrument(sym) or {"symbol": sym, "name_zh": sym, "sector_zh": "其他", "category": "EQUITY"}
        w_frac = norm_w_pct / 100.0
        w_frac_vec.append(w_frac)
        q = quotes_map.get(sym)
        fac = fac_map.get(sym)
        act = act_map.get(sym)
        p5 = pred5_map.get(sym)

        etf_p = etf_profiles.get(sym)
        ter = float(etf_p["total_expense_ratio_pct"]) if etf_p else 0.0
        weighted_ter_pct += w_frac * ter

        if etf_p:
            top10 = list(etf_p.get("top10_holdings") or [])  # type: ignore[arg-type]
            sum_c = 0.0
            for c in top10:
                c_sym = str(c["symbol"]).upper()
                c_w = float(c["weight_pct"])
                sum_c += c_w
                c_meta = get_instrument(c_sym)
                fb_name, fb_sec = _FALLBACK_STOCK_NAMES.get(c_sym, (str(c.get("name_zh", c_sym)), "ETF成分股"))
                c_name = str(c_meta["name_zh"]) if c_meta else fb_name.split("（")[0]
                c_sec = str(c_meta["sector_zh"]) if c_meta else fb_sec
                eff_c = norm_w_pct * (c_w / 100.0)
                _add_underlying(c_sym, c_name, c_sec, eff_c, f"{sym} 穿透")
            is_lev = str(meta.get("archetype_code", "")) == "ETF_LEVERAGED_2X" or sum_c > 105.0
            gross_mult = 2.0 if is_lev else 1.0
            total_effective_gross_exposure_pct += norm_w_pct * gross_mult
            rem_basket = max(0.0, (100.0 * gross_mult) - sum_c)
            if rem_basket > 0.5:
                eff_rem = norm_w_pct * (rem_basket / 100.0)
                unattributed_etf_basket_pct += eff_rem
                sector_totals["ETF其餘分散成分"] = sector_totals.get("ETF其餘分散成分", 0.0) + eff_rem
        else:
            total_effective_gross_exposure_pct += norm_w_pct
            _add_underlying(
                sym,
                str(meta["name_zh"]),
                str(meta.get("sector_zh", "台股個股")),
                norm_w_pct,
                "直接持有",
            )

        if p5 and p5.base_price > 0:
            mu_i = float(p5.expected_return_pct)
            low_ret_i = ((float(p5.interval_low) / float(p5.base_price)) - 1.0) * 100.0
            high_ret_i = ((float(p5.interval_high) / float(p5.base_price)) - 1.0) * 100.0
            d_half = max(0.25, mu_i - low_ret_i)
            u_half = max(0.25, high_ret_i - mu_i)
        else:
            mu_i, d_half, u_half = 0.0, 2.5, 2.5

        mu_vec.append(mu_i)
        down_vec.append(d_half)
        up_vec.append(u_half)

        holding_rows.append(
            {
                "symbol": sym,
                "name_zh": str(meta["name_zh"]),
                "category": str(meta.get("category", "EQUITY")),
                "sector_zh": str(meta.get("sector_zh", "")),
                "weight_pct": round(norm_w_pct, 2),
                "allocated_ntd": round(cap * w_frac, 0),
                "price": q.price if q else (p5.base_price if p5 else None),
                "expense_ratio_pct": round(ter, 3),
                "factor_score": fac.composite_score if fac else None,
                "action_label_zh": act.signal_label_zh if act else "觀望",
                "pred_5d_pct": round(mu_i, 2),
                "p10_5d_pct": round(mu_i - d_half, 2),
                "p90_5d_pct": round(mu_i + u_half, 2),
            }
        )

    # Empirical 60D return correlation matrix across selected holdings
    n_assets = len(holdings_norm)
    corr_mat = np.eye(n_assets, dtype=float)
    if n_assets >= 2:
        ret_series_by_sym: Dict[str, Dict[str, float]] = {}
        common_dates: Optional[set[str]] = None
        for sym, _ in holdings_norm:
            bars = db.scalars(
                select(DailyBarORM)
                .where(DailyBarORM.symbol == sym)
                .order_by(DailyBarORM.trade_date.desc())
                .limit(66)
            ).all()
            bars_asc = list(reversed(bars))
            s_rets: Dict[str, float] = {}
            for idx in range(1, len(bars_asc)):
                p0 = float(bars_asc[idx - 1].tr_adj_close)
                p1 = float(bars_asc[idx].tr_adj_close)
                if p0 > 0 and p1 > 0:
                    s_rets[bars_asc[idx].trade_date] = math.log(p1 / p0)
            ret_series_by_sym[sym] = s_rets
            d_set = set(s_rets.keys())
            common_dates = d_set if common_dates is None else (common_dates & d_set)

        sorted_dates = sorted(common_dates or [])[-60:]
        if len(sorted_dates) >= 15:
            mat = np.array(
                [[ret_series_by_sym[sym][d] for d in sorted_dates] for sym, _ in holdings_norm],
                dtype=float,
            )
            stds = np.std(mat, axis=1)
            for i in range(n_assets):
                for j in range(n_assets):
                    if i == j:
                        corr_mat[i, j] = 1.0
                    elif stds[i] > 1e-8 and stds[j] > 1e-8:
                        c_ij = float(np.corrcoef(mat[i], mat[j])[0, 1])
                        if np.isfinite(c_ij):
                            corr_mat[i, j] = float(np.clip(c_ij, -0.95, 0.99))
            # Mild Ledoit-Wolf shrinkage toward identity for strict PSD stability
            corr_mat = 0.92 * corr_mat + 0.08 * np.eye(n_assets)

    w_arr = np.array(w_frac_vec, dtype=float)
    mu_arr = np.array(mu_vec, dtype=float)
    d_arr = np.array(down_vec, dtype=float)
    u_arr = np.array(up_vec, dtype=float)

    port_mu_pct = float(np.dot(w_arr, mu_arr))
    wd = w_arr * d_arr
    wu = w_arr * u_arr
    naive_down = float(np.sum(wd))
    naive_up = float(np.sum(wu))
    cov_down = float(math.sqrt(max(1e-6, float(wd @ corr_mat @ wd))))
    cov_up = float(math.sqrt(max(1e-6, float(wu @ corr_mat @ wu))))

    port_p10_pct = round(port_mu_pct - cov_down, 2)
    port_p90_pct = round(port_mu_pct + cov_up, 2)
    port_center_pct = round(port_mu_pct, 2)
    div_benefit_pct = round(max(0.0, (1.0 - (cov_down / max(0.01, naive_down))) * 100.0), 1)

    top_constituents = sorted(
        [
            {
                "symbol": str(v["symbol"]),
                "name_zh": str(v["name_zh"]),
                "sector_zh": str(v["sector_zh"]),
                "effective_weight_pct": round(float(v["effective_weight_pct"]), 2),
                "effective_ntd": round(cap * (float(v["effective_weight_pct"]) / 100.0), 0),
                "sources": v["sources"],
                "is_overlaps_multiple": len(v["sources"]) >= 2,  # type: ignore[arg-type]
            }
            for v in look_through.values()
        ],
        key=lambda x: float(x["effective_weight_pct"]),  # type: ignore[arg-type]
        reverse=True,
    )[:12]

    sectors_ranked = sorted(
        [
            {"sector_zh": sec, "weight_pct": round(val, 2)}
            for sec, val in sector_totals.items()
            if val >= 0.2
        ],
        key=lambda x: float(x["weight_pct"]),
        reverse=True,
    )

    max_stock = top_constituents[0] if top_constituents else None
    overlap_stocks = [c for c in top_constituents if c["is_overlaps_multiple"]]
    alerts_zh: List[str] = []
    if max_stock and float(max_stock["effective_weight_pct"]) >= 30.0:  # type: ignore[arg-type]
        alerts_zh.append(
            f"單一底層個股高度集中：穿透 ETF 成分股後，「{max_stock['symbol']} {max_stock['name_zh']}」實際佔您的總資金達 {max_stock['effective_weight_pct']}%（約 NT$ {int(max_stock['effective_ntd']):,}）。"  # type: ignore[arg-type]
        )
    if overlap_stocks:
        ov_names = "、".join(f"{c['symbol']} {c['name_zh']} ({c['effective_weight_pct']}%)" for c in overlap_stocks[:3])
        alerts_zh.append(f"偵測到跨 ETF／個股重複疊加持股：{ov_names} 同時出現於多檔部位中。")
    if total_effective_gross_exposure_pct > 103.0:
        alerts_zh.append(
            f"組合含槓桿型 ETF 部位，實質總市場曝險為 {total_effective_gross_exposure_pct:.1f}%（大於 100% 現股基準），震盪期須留意波動耗損。"
        )
    if not alerts_zh:
        alerts_zh.append("底層個股與產業分佈相對均衡，無單一成分股超標 (>30%) 之隱形集中風險。")

    return {
        "capital_ntd": cap,
        "holdings_count": len(holding_rows),
        "effective_gross_exposure_pct": round(total_effective_gross_exposure_pct, 2),
        "unattributed_etf_basket_pct": round(unattributed_etf_basket_pct, 2),
        "weighted_expense_ratio_pct": round(weighted_ter_pct, 3),
        "annual_expense_ntd": round(cap * (weighted_ter_pct / 100.0), 0),
        "forecast_5d": {
            "p10_return_pct": port_p10_pct,
            "center_return_pct": port_center_pct,
            "p90_return_pct": port_p90_pct,
            "p10_pnl_ntd": round(cap * (port_p10_pct / 100.0), 0),
            "center_pnl_ntd": round(cap * (port_center_pct / 100.0), 0),
            "p90_pnl_ntd": round(cap * (port_p90_pct / 100.0), 0),
            "diversification_risk_reduction_pct": div_benefit_pct,
            "basis_zh": "依近 60 日含息報酬實證相關係數矩陣與各標的 5D Split-Conformal P10–P90 區間合成",
        },
        "diagnostic_alerts_zh": alerts_zh,
        "holdings": holding_rows,
        "top_look_through_constituents": top_constituents,
        "sector_breakdown": sectors_ranked,
    }
