from __future__ import annotations

import json
import os
import re
import urllib.request
from datetime import datetime
from typing import Dict, List, Optional, Tuple
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import get_active_cost_mode
from app.core.market_clock import TAIPEI_TZ
from app.core.registry import (
    get_instrument,
    list_instruments,
    list_tw_research_universe,
    sync_custom_instruments_from_db,
)
from app.db.models import (
    ActionSignalORM,
    CatalystCalendarORM,
    FactorSnapshotORM,
    IntelligenceEventORM,
    ModelGovernanceORM,
    PredictionSnapshotORM,
    QuoteSnapshotORM,
    TechnicalSnapshotORM,
    WalkForwardBacktestORM,
)
from app.services.intelligence_engine import sanitize_external_text
from app.services.market_ingestion import SSL_CTX
from app.services.universe_engine import compare_multiple_instruments

_CODE_PATTERN = re.compile(r"\b([0-9]{4,6}[A-Z]?)\b", re.IGNORECASE)

_NAME_ALIASES: Dict[str, str] = {
    "台灣50": "0050",
    "元大50": "0050",
    "富邦50": "006208",
    "高股息": "0056",
    "國泰高股息": "00878",
    "群益高息": "00919",
    "正2": "00631L",
    "50正2": "00631L",
    "台積": "2330",
    "發哥": "2454",
    "海公公": "2317",
    "美債": "00679B",
    "費半": "^SOX",
    "加權": "^TWII",
}


def _extract_symbols(
    db: Session, query: str, context_symbol: Optional[str] = None
) -> Tuple[List[str], Optional[str]]:
    """
    Return `(matched_registered_symbols, unlisted_candidate_code)`.
    Preserves mention order in the user's question.
    """
    sync_custom_instruments_from_db(db)
    all_inst = list_instruments(initial_only=False)
    q_up = query.upper()

    found: List[str] = []

    # 1. Match registered symbol codes & official Chinese names
    for inst in all_inst:
        sym = str(inst["symbol"]).upper()
        name = str(inst["name_zh"])
        if sym in q_up or (len(name) >= 2 and name in query):
            if sym not in found:
                found.append(sym)

    # 2. Match common colloquial aliases
    for alias, target in _NAME_ALIASES.items():
        if alias in query and target not in found:
            found.append(target)

    # 3. Detect 4-6 char Taiwan stock code not yet onboarded
    unlisted: Optional[str] = None
    for m in _CODE_PATTERN.finditer(q_up):
        cand = m.group(1).upper()
        if cand not in found and not get_instrument(cand):
            unlisted = cand
            break

    # 4. Fallback to page context_symbol if user asks "這檔 / 可以買嗎 / 支撐在哪"
    if not found and not unlisted and context_symbol:
        ctx = context_symbol.strip().upper()
        if get_instrument(ctx):
            deictic = ("這檔", "這支", "此股", "買", "賣", "支撐", "壓力", "目標", "預測", "如何", "怎麼看", "準")
            if any(k in query for k in deictic):
                found.append(ctx)

    return found, unlisted


def _latest_preds_for(db: Session, symbol: str) -> Dict[str, PredictionSnapshotORM]:
    b_id = db.scalar(
        select(PredictionSnapshotORM.batch_run_id)
        .where(PredictionSnapshotORM.symbol == symbol)
        .order_by(PredictionSnapshotORM.id.desc())
        .limit(1)
    )
    if not b_id:
        return {}
    rows = db.scalars(
        select(PredictionSnapshotORM).where(
            PredictionSnapshotORM.symbol == symbol,
            PredictionSnapshotORM.batch_run_id == b_id,
        )
    ).all()
    return {r.horizon: r for r in rows}


def _optional_gemini_polish(question: str, facts_summary: str) -> Optional[str]:
    """
    Optional Mode B narrative polish if GEMINI_API_KEY is configured.
    Strictly bound to verified DB facts; silently returns None in Mode A ($0 default) or on any error.
    """
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return None
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
    prompt = (
        "你是專業台股量化研究助理。請嚴格根據以下【資料庫已驗證數據】用繁體中文精簡回答使用者問題（限 3 句話內，禁止編造任何未出現的數字，不保證獲利）：\n"
        f"【使用者問題】：{question}\n"
        f"【資料庫已驗證數據】：{facts_summary}"
    )
    body = json.dumps(
        {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.15, "maxOutputTokens": 240},
        }
    ).encode("utf-8")
    try:
        req = urllib.request.Request(
            url, data=body, headers={"Content-Type": "application/json"}, method="POST"
        )
        with urllib.request.urlopen(req, timeout=6.0, context=SSL_CTX) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
            txt = payload["candidates"][0]["content"]["parts"][0]["text"].strip()
            return txt if txt else None
    except Exception:
        return None


def answer_research_question(
    db: Session,
    raw_question: str,
    context_symbol: Optional[str] = None,
) -> Dict[str, object]:
    """
    Zero-cost ($0 Mode A default) database-grounded AI Research Assistant.
    Every number, timestamp, factor score, forecast cone, and OOS hit rate is read live from SQLite/Postgres.
    """
    clean_q, _ = sanitize_external_text(raw_question)
    clean_q = clean_q.strip()[:280]
    now_iso = datetime.now(tz=TAIPEI_TZ).strftime("%Y-%m-%d %H:%M:%S")
    cost_mode = get_active_cost_mode()

    syms, unlisted_code = _extract_symbols(db, clean_q, context_symbol)
    tw_syms = [s for s in syms if not s.startswith("^") and s not in {"TSM", "NVDA", "TWD=X"}]

    # Case 0: User asked about a valid Taiwan stock code not yet in the research universe
    if unlisted_code and not tw_syms:
        return {
            "intent": "UNLISTED_ONBOARD_PROMPT",
            "engine_mode": cost_mode["mode_code"],
            "as_of_time": now_iso,
            "headline": f"標的 {unlisted_code} 尚未納入研究宇宙",
            "answer": (
                f"目前資料庫尚未建立「{unlisted_code}」的歷史三軌 K 線與八大因子快照。"
                f"依據第 03 與 17 節誠實揭露原則，系統絕不編造未入庫股價或預測；"
                f"請直接點擊下方按鈕一鍵抓取 {unlisted_code} 公開歷史資料並啟動 AI 預測！"
            ),
            "onboard_symbol": unlisted_code,
            "metric_cards": [],
            "bullet_points": [
                "納入時將自動執行「歷史資料充足度閘門（≥30日預測、≥240日完整年線）」",
                "完成後即可立即查詢八大因子、5D/20D 目標區間與買賣操作評級",
            ],
            "citations": ["Unified Instrument Registry", "Data Sufficiency Gate (Section 03)"],
            "links": [{"label": "前往機會雷達搜尋新增", "href": "/radar"}],
            "follow_ups": ["現在市場發生了什麼？", "比較 0050 與 2330", "這套預測方法過去準不準？"],
        }

    # Intent 1: Multi-Stock Comparison (>=2 TW stocks or explicit compare keyword with >=2 symbols)
    is_compare = len(tw_syms) >= 2 or (
        any(k in clean_q for k in ("比較", "差異", "哪檔", "哪支", "PK", "pk", "對比")) and len(syms) >= 2
    )
    if is_compare:
        target_cmp = (tw_syms if len(tw_syms) >= 2 else syms)[:4]
        cmp = compare_multiple_instruments(db, target_cmp)
        items = cmp["items"]
        ranked = sorted(items, key=lambda x: float(x.get("pred_5d_pct") or -99.0), reverse=True)
        leader = ranked[0] if ranked else None

        cards = []
        bullets = []
        for it in items:
            s_code = str(it["symbol"])
            p5 = it.get("pred_5d_pct")
            fsc = it.get("composite_factor_score")
            act_lbl = (it.get("action_signal") or {}).get("label_zh", "觀望")
            cards.append(
                {
                    "title": f"{s_code} {it['name_zh']}",
                    "value": f"{it['price']:.2f}" if it.get("price") is not None else "--",
                    "sub": f"評級：{act_lbl} · 5D {p5:+.2f}%" if p5 is not None else f"評級：{act_lbl}",
                    "tone": "bull" if (p5 or 0) > 0.15 else ("bear" if (p5 or 0) < -0.15 else "neutral"),
                }
            )
            bullets.append(
                f"{s_code}（{it['archetype_label']}）：八因子 {fsc:+.1f} 分、近60日報酬 {it['ret_60d_pct']:+.2f}%、年化波動 {it.get('hv20_pct') or 0:.1f}%"
                if fsc is not None
                else f"{s_code}：近60日報酬 {it['ret_60d_pct']:+.2f}%"
            )
            if s_code == "00631L":
                bullets.append("⚠️ 00631L 具每日 2 倍槓桿重置與波動耗損，高波動震盪期多日報酬不可直接將 0050 乘以 2 倍。")
            if s_code == "009816":
                bullets.append("ℹ️ 009816 為不配息累積型 ETF 且上市未滿 240 日，MA240 標記資料不足並採冷啟動收縮模型。")

        base_ans = (
            f"已完成 {', '.join(cmp['symbols'])} 即時量化並排對比。"
            + (
                f"目前短期 5D 預期動能以 {leader['symbol']} {leader['name_zh']}（{leader['pred_5d_pct']:+.2f}%，評級：{leader['action_signal']['label_zh']}）相對領先。"
                if leader and leader.get("pred_5d_pct") is not None and leader.get("action_signal")
                else ""
            )
        )
        polished = _optional_gemini_polish(clean_q, base_ans + " " + "；".join(bullets))
        return {
            "intent": "COMPARE_STOCKS",
            "engine_mode": cost_mode["mode_code"],
            "as_of_time": now_iso,
            "headline": f"多股量化對比：{' vs '.join(cmp['symbols'])}",
            "answer": polished or base_ans,
            "metric_cards": cards,
            "bullet_points": bullets[:5],
            "citations": ["SQLite QuoteSnapshots", "Orthogonal 8-Factor Engine", "Immutable Prediction Ledger"],
            "links": [{"label": "開啟雷達多股曲線比較", "href": "/radar"}]
            + [{"label": f"{s} 個股頁", "href": f"/stock/{s}"} for s in cmp["symbols"][:2]],
            "follow_ups": [
                f"{cmp['symbols'][0]} 的支撐與壓力價在哪？",
                f"{cmp['symbols'][-1]} 歷史預測勝率多少？",
                "近期有哪些重大市場催化事件？",
            ],
        }

    # Intent 2: Historical Accuracy & Model Verification Audit
    if any(k in clean_q for k in ("準不準", "準確", "勝率", "命中率", "回測", "驗證", "Brier", "模型")):
        target_sym = tw_syms[0] if tw_syms else "0050"
        inst = get_instrument(target_sym) or {"symbol": target_sym, "name_zh": target_sym}
        wf = db.scalars(
            select(WalkForwardBacktestORM).where(
                WalkForwardBacktestORM.symbol == target_sym,
                WalkForwardBacktestORM.horizon == "5D",
            )
        ).first()
        gov = db.get(ModelGovernanceORM, "5D")
        live_cnt = db.scalar(select(func.count()).select_from(PredictionSnapshotORM)) or 0

        m90 = json.loads(wf.metrics_json).get("ALL", {}) if wf else {}
        hit = m90.get("dir_hit_rate_pct", 0.0)
        ma_hit = m90.get("baseline_ma_hit_rate_pct", 50.0)
        mae = m90.get("mae_pct", 0.0)
        rw_mae = m90.get("baseline_rw_mae_pct", 0.0)
        brier = m90.get("brier_score", 0.0)
        cov = m90.get("interval_coverage_pct", 0.0)
        n_oos = m90.get("sample_count", 0)

        ans = (
            f"【零洩漏誠實回測揭露】針對 {target_sym} {inst['name_zh']}（5D 期限，共 {n_oos} 個嚴格隔離樣本外時間點）："
            f"方向命中率 {hit:.1f}%（均線基準 {ma_hit:.1f}%），平均絕對誤差 MAE {mae:.2f}%（隨機漫步 {rw_mae:.2f}%），"
            f"P10–P90 信賴區間實際覆蓋率 {cov:.1f}%。"
        )
        return {
            "intent": "VERIFICATION_AUDIT",
            "engine_mode": cost_mode["mode_code"],
            "as_of_time": now_iso,
            "headline": f"{target_sym} 歷史樣本外驗證與 P9 治理審計",
            "answer": _optional_gemini_polish(clean_q, ans) or ans,
            "metric_cards": [
                {"title": "5D 樣本外命中率", "value": f"{hit:.1f}%", "sub": f"均線基準 {ma_hit:.1f}%", "tone": "bull" if hit >= ma_hit else "neutral"},
                {"title": "5D 誤差 MAE", "value": f"{mae:.2f}%", "sub": f"RW 基準 {rw_mae:.2f}%", "tone": "bull" if mae <= rw_mae else "neutral"},
                {"title": "Brier 機率分數", "value": f"{brier:.4f}", "sub": "越低代表校準越佳", "tone": "neutral"},
                {"title": "線上不可變快照", "value": f"{live_cnt:,} 筆", "sub": f"冠軍：{gov.champion_code if gov else 'C0_HYBRID'}", "tone": "neutral"},
            ],
            "bullet_points": [
                "回測全程採用 Purged Walk-Forward（s + h ≤ t），已通過未來暴跌 -85% 零洩漏數學驗證",
                "P9 挑戰者模型（GBM / 狀態切換）須全數通過 7 道統計閘門才准許晉升，未通過實驗全數公開保留",
                "歷史回測勝率不代表未來獲利保證，高波動急跌反彈期誤差會顯著放大",
            ],
            "citations": ["Purged Walk-Forward Backtest Table", "P9 Model Governance Arena", "Append-Only Prediction Ledger"],
            "links": [
                {"label": f"檢視 {target_sym} 驗證曲線", "href": "/verification"},
                {"label": "開啟 P9 模型競技場", "href": "/models"},
            ],
            "follow_ups": [
                f"{target_sym} 現在建議買入還是觀望？",
                "現在市場發生了什麼？",
                "比較 0050 與 2330",
            ],
        }

    # Intent 3: News & Upcoming Catalysts
    if any(k in clean_q for k in ("新聞", "重訊", "消息", "情報", "事件", "日曆", "催化", "法說", "除息", "FOMC")):
        target_sym = tw_syms[0] if tw_syms else None
        ev_rows = db.scalars(
            select(IntelligenceEventORM).order_by(
                IntelligenceEventORM.importance_score.desc(),
                IntelligenceEventORM.published_at_iso.desc(),
            )
        ).all()
        if target_sym:
            ev_rows = [e for e in ev_rows if target_sym in e.affected_symbols_csv.split(",")] or ev_rows[:4]
        top_evs = ev_rows[:4]
        cats = db.scalars(
            select(CatalystCalendarORM).order_by(CatalystCalendarORM.event_date.asc()).limit(4)
        ).all()

        bullets = [
            f"[{'MOPS重訊' if e.evidence_tier == 'VERIFIED_FACT' else e.source_name}] {e.title}（{e.impact_direction} · {e.priced_in_status}）"
            for e in top_evs
        ]
        for c in cats[:2]:
            bullets.append(f"📅 近期催化 [{c.event_date}]：{c.title}（預期波動 {c.expected_volatility}）")

        scope_lbl = f"{target_sym} 相關" if target_sym else "全市場重點"
        ans = f"已彙整最新去重後之 {scope_lbl}財經情報（共檢索 {len(ev_rows)} 則獨立事件聚類）與未來 1–20 日關鍵催化日曆："
        return {
            "intent": "NEWS_CATALYSTS",
            "engine_mode": cost_mode["mode_code"],
            "as_of_time": now_iso,
            "headline": f"{scope_lbl}金融情報與催化事件",
            "answer": _optional_gemini_polish(clean_q, ans + " " + "；".join(bullets)) or ans,
            "metric_cards": [
                {"title": "檢索獨立事件", "value": f"{len(ev_rows)} 則", "sub": "已過濾重複媒體轉載", "tone": "neutral"},
                {"title": "近期關鍵催化", "value": f"{len(cats)} 項", "sub": cats[0].event_date if cats else "--", "tone": "neutral"},
            ],
            "bullet_points": bullets[:5],
            "citations": ["TWSE MOPS OpenAPI (t187ap04_L)", "Deduplicated Financial RSS", "1-20D Catalyst Calendar"],
            "links": [{"label": "前往 AI 金融情報中心", "href": "/intelligence"}],
            "follow_ups": [
                "現在哪些股票最值得研究？",
                "2330 台積電最新預測與評級？",
                "0050 最新買賣評級與支撐價？",
            ],
        }

    # Intent 4: Single-Stock Deep Diagnosis (when 1 stock matched/inferred)
    if len(tw_syms) == 1:
        sym = tw_syms[0]
        inst = get_instrument(sym) or {"symbol": sym, "name_zh": sym, "archetype_label": "量化模型"}
        snap = db.get(QuoteSnapshotORM, sym)
        act = db.get(ActionSignalORM, sym)
        fac = db.get(FactorSnapshotORM, sym)
        tech = db.get(TechnicalSnapshotORM, sym)
        preds = _latest_preds_for(db, sym)
        p1 = preds.get("1D")
        p5 = preds.get("5D")
        p20 = preds.get("20D")

        if not p5:
            return {
                "intent": "SINGLE_STOCK_INSUFFICIENT",
                "engine_mode": cost_mode["mode_code"],
                "as_of_time": now_iso,
                "headline": f"{sym} {inst['name_zh']} — 歷史資料不足暫停預測",
                "answer": inst.get("data_sufficiency_note") or f"{sym} 歷史交易日未達 30 日最低門檻，依規範僅提供報價追蹤，不生成缺乏依據之預測。",
                "metric_cards": [
                    {"title": "最新報價", "value": f"{snap.price:.2f}" if snap else "--", "sub": snap.source_name if snap else "無報價", "tone": "neutral"}
                ],
                "bullet_points": [],
                "citations": ["Data Sufficiency Gate"],
                "links": [{"label": f"檢視 {sym} 行情頁", "href": f"/stock/{sym}"}],
                "follow_ups": ["現在哪些股票最值得研究？", "0050 最新預測與評級？"],
            }

        reasons = json.loads(act.reasons_json or "[]") if act else []
        price_str = f"{snap.price:.2f}（{snap.change_pct:+.2f}%）" if snap and snap.change_pct is not None else f"{p5.base_price:.2f}"
        stance_lbl = act.signal_label_zh if act else "觀望持有"
        ans = (
            f"{sym} {inst['name_zh']} 最新報價 {price_str}，AI 五級量化立場為【{stance_lbl}】（強度 {act.conviction_score:+.0f}）。"
            f"5D 預測目標價 {p5.center_price:.2f}（預期 {p5.expected_return_pct:+.2f}%，P10–P90 區間 {p5.interval_low:.2f}~{p5.interval_high:.2f}；"
            f"看漲 {p5.prob_up_pct:.1f}% / 盤整 {p5.prob_flat_pct:.1f}% / 看跌 {p5.prob_down_pct:.1f}%）。"
        )
        bullets = list(reasons[:3])
        if p1 and p20:
            bullets.append(
                f"多期限軌跡：1D {p1.expected_return_pct:+.2f}%（{p1.center_price:.2f}）→ 5D {p5.expected_return_pct:+.2f}%（{p5.center_price:.2f}）→ 20D {p20.expected_return_pct:+.2f}%（{p20.center_price:.2f}）"
            )
        if act and act.risk_trigger_note:
            bullets.append(f"🛡️ 風控失效條件：{act.risk_trigger_note}")

        return {
            "intent": "SINGLE_STOCK_DIAGNOSIS",
            "engine_mode": cost_mode["mode_code"],
            "as_of_time": snap.market_time_iso[:19].replace("T", " ") if snap and snap.market_time_iso else now_iso,
            "headline": f"{sym} {inst['name_zh']} — AI 量化診斷：【{stance_lbl}】",
            "answer": _optional_gemini_polish(clean_q, ans + " " + "；".join(bullets)) or ans,
            "metric_cards": [
                {
                    "title": "現價 / 當日漲跌",
                    "value": f"{snap.price:.2f}" if snap else f"{p5.base_price:.2f}",
                    "sub": f"{snap.change_pct:+.2f}% · {'即時' if snap and snap.is_realtime else '準即時/收盤'}" if snap and snap.change_pct is not None else "基準價",
                    "tone": "bull" if (snap and (snap.change_pct or 0) > 0) else ("bear" if (snap and (snap.change_pct or 0) < 0) else "neutral"),
                },
                {
                    "title": "5D 目標 / 預期報酬",
                    "value": f"{p5.center_price:.2f}",
                    "sub": f"{p5.expected_return_pct:+.2f}% (漲率 {p5.prob_up_pct:.0f}%)",
                    "tone": "bull" if p5.expected_return_pct > 0.15 else ("bear" if p5.expected_return_pct < -0.15 else "neutral"),
                },
                {
                    "title": "防守支撐 / 壓力價",
                    "value": f"{act.defense_support:.2f}" if act and act.defense_support else "--",
                    "sub": f"壓力 {act.watch_resistance:.2f}" if act and act.watch_resistance else "--",
                    "tone": "neutral",
                },
                {
                    "title": "正交八因子 / 波動",
                    "value": f"{fac.composite_score:+.1f}" if fac else "--",
                    "sub": f"HV20 {tech.hv20_pct:.1f}% · RSI {tech.rsi14:.0f}" if tech and tech.hv20_pct and tech.rsi14 else str(inst["archetype_label"]),
                    "tone": "bull" if (fac and fac.composite_score > 8) else ("bear" if (fac and fac.composite_score < -8) else "neutral"),
                },
            ],
            "bullet_points": bullets[:5],
            "citations": [
                f"報價源：{snap.source_name if snap else 'TWSE/Yahoo'}",
                f"預測模型：{p5.model_version} ({p5.probability_tier})",
                f"八因子快照：{fac.as_of_iso[:16].replace('T', ' ') if fac else now_iso}",
            ],
            "links": [
                {"label": f"開啟 {sym} 完整 K 線與扇形圖", "href": f"/stock/{sym}"},
                {"label": "檢視八大因子拆解", "href": "/factors"},
                {"label": f"查核 {sym} 歷史勝率", "href": "/verification"},
            ],
            "follow_ups": [
                f"{sym} 過去預測準不準？",
                f"比較 {sym} 與 0050",
                f"{sym} 最近有什麼相關新聞？",
            ],
        }

    # Intent 5 (Default): Full Market Pulse & Top High-Conviction Radar Picks
    snaps = {s.symbol: s for s in db.scalars(select(QuoteSnapshotORM)).all()}
    acts = {a.symbol: a for a in db.scalars(select(ActionSignalORM)).all()}
    universe = [m for m in list_tw_research_universe() if m["is_initial_20"] or m.get("is_custom")]

    up_c = sum(1 for m in universe if str(m["symbol"]) in snaps and (snaps[str(m["symbol"])].change_pct or 0) > 0.05)
    dn_c = sum(1 for m in universe if str(m["symbol"]) in snaps and (snaps[str(m["symbol"])].change_pct or 0) < -0.05)

    twii = snaps.get("^TWII")
    sox = snaps.get("^SOX")
    vix = snaps.get("^VIX")
    tsm = snaps.get("TSM")
    tw2330 = snaps.get("2330")
    fx = snaps.get("TWD=X")
    adr_prem = (
        round((((tsm.price * fx.price) / 5.0) / tw2330.price - 1.0) * 100.0, 2)
        if (tsm and fx and tw2330 and tw2330.price > 0)
        else None
    )

    scored = sorted(
        [
            (acts[str(m["symbol"])].conviction_score, str(m["symbol"]), str(m["name_zh"]), acts[str(m["symbol"])])
            for m in universe
            if str(m["symbol"]) in acts
        ],
        key=lambda x: x[0],
        reverse=True,
    )
    top_bulls = scored[:3]
    top_bears = list(reversed(scored[-2:])) if len(scored) >= 4 else []

    bullets = [
        f"🔥 偏多首選：{sym} {nm} — 評級【{a.signal_label_zh}】（強度 {sc:+.0f}，5D 目標 {a.target_price_5d:.2f}）"
        for sc, sym, nm, a in top_bulls
    ]
    for sc, sym, nm, a in top_bears:
        if sc < 5:
            bullets.append(f"⚠️ 風險警戒：{sym} {nm} — 評級【{a.signal_label_zh}】（強度 {sc:+.0f}，留意波動與支撐防守 {a.defense_support}）")

    ans = (
        f"台股研究宇宙目前上漲 {up_c} 檔 / 下跌 {dn_c} 檔；"
        + (f"加權指數 {twii.price:,.0f}（{twii.change_pct:+.2f}%），" if twii and twii.change_pct is not None else "")
        + (f"費城半導體 {sox.change_pct:+.2f}%，" if sox and sox.change_pct is not None else "")
        + (f"TSM ADR 換算溢價率 {adr_prem:+.2f}%。" if adr_prem is not None else "")
        + "以下為正交八因子與多期限模型篩選出最值得關注的焦點標的："
    )

    return {
        "intent": "MARKET_OVERVIEW",
        "engine_mode": cost_mode["mode_code"],
        "as_of_time": now_iso,
        "headline": "台股與全球跨市場即時量化總覽",
        "answer": _optional_gemini_polish(clean_q, ans + " " + "；".join(bullets)) or ans,
        "metric_cards": [
            {
                "title": "加權指數 ^TWII",
                "value": f"{twii.price:,.0f}" if twii else "--",
                "sub": f"{twii.change_pct:+.2f}%" if twii and twii.change_pct is not None else "--",
                "tone": "bull" if (twii and (twii.change_pct or 0) >= 0) else "bear",
            },
            {
                "title": "費半 ^SOX / VIX",
                "value": f"{sox.change_pct:+.2f}%" if sox and sox.change_pct is not None else "--",
                "sub": f"VIX {vix.price:.1f}" if vix else "--",
                "tone": "bull" if (sox and (sox.change_pct or 0) >= 0) else "bear",
            },
            {
                "title": "TSM ADR 溢價率",
                "value": f"{adr_prem:+.2f}%" if adr_prem is not None else "--",
                "sub": "1 ADR = 5股 2330",
                "tone": "bull" if (adr_prem or 0) > 0 else "neutral",
            },
            {
                "title": "研究宇宙多空比",
                "value": f"{up_c} 漲 / {dn_c} 跌",
                "sub": f"共 {len(universe)} 檔追蹤中",
                "tone": "bull" if up_c >= dn_c else "bear",
            },
        ],
        "bullet_points": bullets[:5],
        "citations": ["TWSE MIS & Global Market Feed", "Action Signal Engine", "Orthogonal 8-Factor Matrix"],
        "links": [
            {"label": "前往全市場機會雷達", "href": "/radar"},
            {"label": "檢視全球與 ADR 溢價曲線", "href": "/global"},
        ],
        "follow_ups": [
            f"{top_bulls[0][1]} 為什麼評級領先？支撐在哪？" if top_bulls else "0050 最新預測與支撐？",
            "比較 0050、006208 與 00631L",
            "近期有哪些重大財經新聞與催化事件？",
        ],
    }
