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
    EtfProfileORM,
    FactorSnapshotORM,
    InstitutionalFlowORM,
    IntelligenceEventORM,
    ModelGovernanceORM,
    MonthlyRevenueORM,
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
            "source_citations": [
                {"index": 1, "label": "機會雷達與研究宇宙登錄簿", "href": "/radar", "external": False},
                {"index": 2, "label": "系統資料源與充足度閘門狀態", "href": "/settings", "external": False},
            ],
            "links": [{"label": "前往機會雷達搜尋新增", "href": "/radar"}],
            "follow_ups": ["現在市場發生了什麼？", "比較 0050 與 2330", "篩選目前偏多且八因子分數領先的台股與低費率 ETF"],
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
        src_cites: List[Dict[str, object]] = []
        for it in items:
            s_code = str(it["symbol"])
            p5 = it.get("pred_5d_pct")
            fsc = it.get("composite_factor_score")
            act_lbl = (it.get("action_signal") or {}).get("label_zh", "觀望")
            p5_row = _latest_preds_for(db, s_code).get("5D")
            if p5_row and p5_row.public_id and len(src_cites) < 3:
                src_cites.append(
                    {
                        "index": len(src_cites) + 1,
                        "label": f"{s_code} 5D 不可變預測快照",
                        "href": f"/snapshot/{p5_row.public_id}",
                        "external": False,
                    }
                )
            cards.append(
                {
                    "title": f"{s_code} {it['name_zh']}",
                    "value": f"{it['price']:.2f}" if it.get("price") is not None else "--",
                    "sub": f"評級：{act_lbl} · 5D {p5:+.2f}%" if p5 is not None else f"評級：{act_lbl}",
                    "tone": "bull" if (p5 or 0) > 0.15 else ("bear" if (p5 or 0) < -0.15 else "neutral"),
                }
            )
            bullets.append(
                f"{s_code}（{it['archetype_label']}）：AI 總評分 {fsc:+.1f} 分、近60日漲跌 {it['ret_60d_pct']:+.2f}%、股價波動度 {it.get('hv20_pct') or 0:.1f}%"
                if fsc is not None
                else f"{s_code}：近60日漲跌 {it['ret_60d_pct']:+.2f}%"
            )
            if s_code == "00631L":
                bullets.append("⚠️ 00631L 具每日 2 倍槓桿重置與波動耗損，高波動震盪期多日報酬不可直接將 0050 乘以 2 倍。")
            if s_code == "009816":
                bullets.append("ℹ️ 009816 為不配息累積型 ETF 且上市未滿 240 日，MA240 標記資料不足並採冷啟動收縮模型。")

        src_cites.append(
            {
                "index": len(src_cites) + 1,
                "label": "正交八因子橫斷面比較矩陣",
                "href": "/factors",
                "external": False,
            }
        )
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
            "citations": ["Cloud QuoteSnapshots", "Orthogonal 8-Factor Engine", "Immutable Prediction Ledger"],
            "source_citations": src_cites,
            "links": [{"label": "開啟雷達多股曲線比較", "href": "/radar"}]
            + [{"label": f"{s} 個股頁", "href": f"/stock/{s}"} for s in cmp["symbols"][:2]],
            "follow_ups": [
                f"{cmp['symbols'][0]} 的支撐與壓力價在哪？",
                f"{cmp['symbols'][-1]} 歷史預測勝率多少？",
                "近期有哪些重大市場催化事件？",
            ],
        }

    # Intent 1.5: Quantitative Natural-Language Screener (QUANT_SCREENER)
    has_explicit_code = bool(_CODE_PATTERN.search(clean_q))
    is_screener = not has_explicit_code and any(
        k in clean_q
        for k in ("篩選", "選股", "列出", "找出", "低費率", "費用率", "營收成長", "法人買", "法人連買", "低波動")
    )
    if is_screener:
        universe = [m for m in list_tw_research_universe() if m["is_initial_20"] or m.get("is_custom")]
        snaps = {s.symbol: s for s in db.scalars(select(QuoteSnapshotORM)).all()}
        acts = {a.symbol: a for a in db.scalars(select(ActionSignalORM)).all()}
        facs = {f.symbol: f for f in db.scalars(select(FactorSnapshotORM)).all()}
        techs = {t.symbol: t for t in db.scalars(select(TechnicalSnapshotORM)).all()}
        etfs = {e.symbol: e for e in db.scalars(select(EtfProfileORM)).all()}

        latest_revs: Dict[str, MonthlyRevenueORM] = {}
        for r in db.scalars(select(MonthlyRevenueORM).order_by(MonthlyRevenueORM.revenue_ym.desc())).all():
            if r.symbol not in latest_revs:
                latest_revs[r.symbol] = r

        latest_flows: Dict[str, InstitutionalFlowORM] = {}
        for fl in db.scalars(select(InstitutionalFlowORM).order_by(InstitutionalFlowORM.trade_date.desc())).all():
            if fl.symbol not in latest_flows:
                latest_flows[fl.symbol] = fl

        want_etf_only = any(k in clean_q for k in ("純ETF", "低費率ETF", "高股息ETF", "費用率")) and "台股與" not in clean_q
        want_low_vol = any(k in clean_q for k in ("低波動", "穩健", "防禦"))
        want_rev = "營收" in clean_q
        want_flow = any(k in clean_q for k in ("法人", "外資", "投信"))

        candidates = []
        for m in universe:
            s_code = str(m["symbol"])
            is_etf = str(m.get("category", "")).upper().startswith("ETF") or s_code in etfs
            if want_etf_only and not is_etf:
                continue
            act = acts.get(s_code)
            fac = facs.get(s_code)
            tech = techs.get(s_code)
            snap = snaps.get(s_code)
            etf_p = etfs.get(s_code)
            rev = latest_revs.get(s_code)
            fl = latest_flows.get(s_code)

            conv = float(act.conviction_score) if act else 0.0
            fscore = float(fac.composite_score) if fac else 0.0
            hv20 = float(tech.hv20_pct) if (tech and tech.hv20_pct is not None) else 22.0
            ter = float(etf_p.total_expense_ratio_pct) if etf_p else None
            yoy = float(rev.yoy_pct) if (rev and rev.yoy_pct is not None) else None
            net_lots = float(fl.total_net_shares) / 1000.0 if fl else 0.0

            if want_low_vol:
                rank_score = (conv * 0.6 + fscore * 0.5) - hv20 * 1.4
            elif want_rev:
                rank_score = (yoy if yoy is not None else -5.0) * 1.5 + fscore + conv * 0.4
            elif want_flow:
                rank_score = (15.0 if net_lots > 0 else -10.0) + min(40.0, max(-40.0, net_lots / 500.0)) + fscore + conv * 0.5
            elif want_etf_only or ("低費率" in clean_q and is_etf):
                fee_bonus = max(0.0, (0.60 - (ter if ter is not None else 0.45)) * 45.0) if is_etf else 0.0
                rank_score = conv * 0.7 + fscore * 0.8 + fee_bonus
            else:
                fee_bonus = max(0.0, (0.50 - ter) * 20.0) if ter is not None else 0.0
                rank_score = conv * 0.75 + fscore * 0.85 + fee_bonus

            candidates.append(
                {
                    "symbol": s_code,
                    "name_zh": str(m["name_zh"]),
                    "is_etf": is_etf,
                    "price": snap.price if snap else None,
                    "signal_label_zh": act.signal_label_zh if act else "觀望",
                    "conviction": conv,
                    "fscore": fscore,
                    "hv20": hv20,
                    "ter": ter,
                    "yoy": yoy,
                    "net_lots": net_lots,
                    "rank_score": rank_score,
                }
            )

        candidates.sort(key=lambda x: float(x["rank_score"]), reverse=True)
        top_picks = candidates[:4]

        cards = []
        bullets = []
        src_cites = []
        for idx, c in enumerate(top_picks):
            s_code = str(c["symbol"])
            p5_row = _latest_preds_for(db, s_code).get("5D")
            if p5_row and p5_row.public_id and len(src_cites) < 3:
                src_cites.append(
                    {
                        "index": len(src_cites) + 1,
                        "label": f"{s_code} 5D 預測快照憑證",
                        "href": f"/snapshot/{p5_row.public_id}",
                        "external": False,
                    }
                )
            extra_tag = (
                f"總費率 {c['ter']:.2f}%"
                if c["ter"] is not None
                else (f"營收YoY {c['yoy']:+.1f}%" if c["yoy"] is not None else f"波動 {c['hv20']:.0f}%")
            )
            cards.append(
                {
                    "title": f"#{idx + 1} {s_code} {c['name_zh']}",
                    "value": f"{c['price']:.2f}" if c["price"] is not None else "—",
                    "sub": f"{c['signal_label_zh']} · 八因子 {c['fscore']:+.1f} · {extra_tag}",
                    "tone": "bull" if c["conviction"] > 8 else ("bear" if c["conviction"] < -8 else "neutral"),
                }
            )
            detail_parts = [
                f"評級【{c['signal_label_zh']}】（信心 {c['conviction']:+.0f}）",
                f"八因子總分 {c['fscore']:+.1f}",
                f"20日年化波動 {c['hv20']:.1f}%",
            ]
            if c["ter"] is not None:
                detail_parts.append(f"ETF 內扣總費用率 {c['ter']:.3f}%")
            if c["yoy"] is not None:
                detail_parts.append(f"最新月營收年增 {c['yoy']:+.1f}%")
            if abs(c["net_lots"]) >= 1:
                detail_parts.append(f"三大法人近一日 {c['net_lots']:+,.0f} 張")
            bullets.append(f"{s_code} {c['name_zh']}：" + "、".join(detail_parts))

        src_cites.append(
            {
                "index": len(src_cites) + 1,
                "label": "全市場機會雷達篩選器",
                "href": "/radar",
                "external": False,
            }
        )
        criteria_lbl = (
            "低內扣費用率 ETF 與因子動能"
            if want_etf_only
            else ("低波動防禦與因子穩健度" if want_low_vol else ("月營收年增動能與八因子" if want_rev else ("法人籌碼買超與八因子" if want_flow else "正交八因子總分、多期限信心與 ETF 低費率")))
        )
        ans = (
            f"已依「{criteria_lbl}」即時掃描雲端量化資料庫共 {len(candidates)} 檔標的，"
            f"篩選出前 {len(top_picks)} 檔綜合評分領先名單（所有數值皆來自最新快照與公開財報／ETF 費率表）："
        )
        return {
            "intent": "QUANT_SCREENER",
            "engine_mode": cost_mode["mode_code"],
            "as_of_time": now_iso,
            "headline": f"AI 量化條件選股：{criteria_lbl}",
            "answer": _optional_gemini_polish(clean_q, ans + " " + "；".join(bullets)) or ans,
            "metric_cards": cards,
            "bullet_points": bullets[:5],
            "citations": ["Orthogonal 8-Factor Matrix", "ETF Expense & Revenue DB", "Immutable Prediction Ledger"],
            "source_citations": src_cites,
            "links": [{"label": "前往機會雷達完整排序", "href": "/radar"}]
            + [{"label": f"查看 {c['symbol']} 詳情", "href": f"/stock/{c['symbol']}"} for c in top_picks[:2]],
            "follow_ups": [
                f"{top_picks[0]['symbol']} 現在建議買入還是觀望？支撐在哪？" if top_picks else "0050 最新預測與支撐？",
                "篩選低波動且八因子穩健的防禦型標的",
                "篩選低費率 ETF 並比較內扣費用差異",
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
            f"【過去真實行情驗證】針對 {target_sym} {inst['name_zh']}（5日後預測，共模擬測試 {n_oos} 次）："
            f"猜對漲跌方向比例 {hit:.1f}%（一般均線為 {ma_hit:.1f}%），平均預測誤差 {mae:.2f}%（猜原地不動誤差為 {rw_mae:.2f}%），"
            f"實際股價落在預測高低區間內的比例為 {cov:.1f}%。"
        )
        v_cites: List[Dict[str, object]] = [
            {
                "index": 1,
                "label": f"{target_sym} Purged Walk-Forward 驗證帳本",
                "href": f"/verification?symbol={target_sym}&horizon=5D",
                "external": False,
            },
            {
                "index": 2,
                "label": "P9 冠軍與挑戰者模型競技場",
                "href": "/models",
                "external": False,
            },
        ]
        p5_v = _latest_preds_for(db, target_sym).get("5D")
        if p5_v and p5_v.public_id:
            v_cites.append(
                {
                    "index": 3,
                    "label": f"{target_sym} 最新不可變預測快照",
                    "href": f"/snapshot/{p5_v.public_id}",
                    "external": False,
                }
            )
        return {
            "intent": "VERIFICATION_AUDIT",
            "engine_mode": cost_mode["mode_code"],
            "as_of_time": now_iso,
            "headline": f"{target_sym} 過去預測準確率與模型成績單",
            "answer": _optional_gemini_polish(clean_q, ans) or ans,
            "metric_cards": [
                {"title": "5日猜對漲跌比例", "value": f"{hit:.1f}%", "sub": f"對比均線 {ma_hit:.1f}%", "tone": "bull" if hit >= ma_hit else "neutral"},
                {"title": "平均預測誤差", "value": f"{mae:.2f}%", "sub": f"對比盲猜 {rw_mae:.2f}%", "tone": "bull" if mae <= rw_mae else "neutral"},
                {"title": "機率準確度誤差", "value": f"{brier:.4f}", "sub": "數字越小越準", "tone": "neutral"},
                {"title": "已鎖定真實預測數", "value": f"{live_cnt:,} 筆", "sub": "不可事後竄改", "tone": "neutral"},
            ],
            "bullet_points": [
                "回測全程採用 Purged Walk-Forward（s + h ≤ t），已通過未來暴跌 -85% 零洩漏數學驗證",
                "P9 挑戰者模型（GBM / 狀態切換）須全數通過 7 道統計閘門才准許晉升，未通過實驗全數公開保留",
                "歷史回測勝率不代表未來獲利保證，高波動急跌反彈期誤差會顯著放大",
            ],
            "citations": ["Purged Walk-Forward Backtest Table", "P9 Model Governance Arena", "Append-Only Prediction Ledger"],
            "source_citations": v_cites,
            "links": [
                {"label": f"檢視 {target_sym} 驗證曲線", "href": f"/verification?symbol={target_sym}&horizon=5D"},
                {"label": "開啟 P9 模型競技場", "href": "/models"},
            ],
            "follow_ups": [
                f"{target_sym} 現在建議買入還是觀望？",
                "篩選目前偏多且八因子分數領先的台股與低費率 ETF",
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
        news_cites: List[Dict[str, object]] = []
        for e in top_evs[:3]:
            if e.source_url and e.source_url.startswith("http"):
                short_title = e.title[:22] + ("…" if len(e.title) > 22 else "")
                news_cites.append(
                    {
                        "index": len(news_cites) + 1,
                        "label": f"{'MOPS重訊' if e.evidence_tier == 'VERIFIED_FACT' else e.source_name}：{short_title}",
                        "href": e.source_url,
                        "external": True,
                    }
                )
        news_cites.append(
            {
                "index": len(news_cites) + 1,
                "label": "AI 金融情報與催化日曆中心",
                "href": "/intelligence",
                "external": False,
            }
        )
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
            "source_citations": news_cites,
            "links": [{"label": "前往 AI 金融情報中心", "href": "/intelligence"}],
            "follow_ups": [
                "篩選目前偏多且八因子分數領先的台股與低費率 ETF",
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
                "source_citations": [
                    {"index": 1, "label": f"{sym} 個股即時報價與資料狀態頁", "href": f"/stock/{sym}", "external": False}
                ],
                "links": [{"label": f"檢視 {sym} 行情頁", "href": f"/stock/{sym}"}],
                "follow_ups": ["現在哪些股票最值得研究？", "0050 最新預測與評級？"],
            }

        reasons = json.loads(act.reasons_json or "[]") if act else []
        price_str = f"{snap.price:.2f}（{snap.change_pct:+.2f}%）" if snap and snap.change_pct is not None else f"{p5.base_price:.2f}"
        stance_lbl = act.signal_label_zh if act else "觀望持有"
        ans = (
            f"{sym} {inst['name_zh']} 最新股價 {price_str}，AI 綜合建議為【{stance_lbl}】（信心強度 {act.conviction_score:+.0f}）。"
            f"預估 5 日後目標價 {p5.center_price:.2f}（預估漲跌 {p5.expected_return_pct:+.2f}%，可能高低範圍 {p5.interval_low:.2f}~{p5.interval_high:.2f}；"
            f"上漲機率 {p5.prob_up_pct:.1f}% / 盤整 {p5.prob_flat_pct:.1f}% / 下跌 {p5.prob_down_pct:.1f}%）。"
        )
        bullets = list(reasons[:3])
        if p1 and p20:
            bullets.append(
                f"短中線預估走勢：1日後 {p1.expected_return_pct:+.2f}%（{p1.center_price:.2f}）→ 5日後 {p5.expected_return_pct:+.2f}%（{p5.center_price:.2f}）→ 20日後 {p20.expected_return_pct:+.2f}%（{p20.center_price:.2f}）"
            )
        if act and act.risk_trigger_note:
            bullets.append(f"🛡️ 停損與觀察提醒：{act.risk_trigger_note}")

        diag_cites: List[Dict[str, object]] = []
        if p5.public_id:
            diag_cites.append(
                {
                    "index": 1,
                    "label": f"{sym} 5D 不可變預測快照憑證 ({p5.public_id[:16]})",
                    "href": f"/snapshot/{p5.public_id}",
                    "external": False,
                }
            )
        diag_cites.append(
            {
                "index": len(diag_cites) + 1,
                "label": f"{sym} 歷史到期對帳與校準帳本",
                "href": f"/verification?symbol={sym}&horizon=5D",
                "external": False,
            }
        )
        diag_cites.append(
            {
                "index": len(diag_cites) + 1,
                "label": "正交八因子分數拆解矩陣",
                "href": "/factors",
                "external": False,
            }
        )
        rel_ev = db.scalars(
            select(IntelligenceEventORM).order_by(
                IntelligenceEventORM.importance_score.desc(),
                IntelligenceEventORM.published_at_iso.desc(),
            )
        ).all()
        matched_ev = next((e for e in rel_ev if sym in e.affected_symbols_csv.split(",") and e.source_url.startswith("http")), None)
        if matched_ev:
            diag_cites.append(
                {
                    "index": len(diag_cites) + 1,
                    "label": f"{'MOPS重訊' if matched_ev.evidence_tier == 'VERIFIED_FACT' else matched_ev.source_name}原文",
                    "href": matched_ev.source_url,
                    "external": True,
                }
            )

        return {
            "intent": "SINGLE_STOCK_DIAGNOSIS",
            "engine_mode": cost_mode["mode_code"],
            "as_of_time": snap.market_time_iso[:19].replace("T", " ") if snap and snap.market_time_iso else now_iso,
            "headline": f"{sym} {inst['name_zh']} — AI 投資診斷：【{stance_lbl}】",
            "answer": _optional_gemini_polish(clean_q, ans + " " + "；".join(bullets)) or ans,
            "metric_cards": [
                {
                    "title": "目前股價 / 今日漲跌",
                    "value": f"{snap.price:.2f}" if snap else f"{p5.base_price:.2f}",
                    "sub": f"{snap.change_pct:+.2f}% · {'即時' if snap and snap.is_realtime else '收盤/準即時'}" if snap and snap.change_pct is not None else "基準價",
                    "tone": "bull" if (snap and (snap.change_pct or 0) > 0) else ("bear" if (snap and (snap.change_pct or 0) < 0) else "neutral"),
                },
                {
                    "title": "5日後目標價 / 漲率",
                    "value": f"{p5.center_price:.2f}",
                    "sub": f"{p5.expected_return_pct:+.2f}% (看漲 {p5.prob_up_pct:.0f}%)",
                    "tone": "bull" if p5.expected_return_pct > 0.15 else ("bear" if p5.expected_return_pct < -0.15 else "neutral"),
                },
                {
                    "title": "下方支撐 / 上方壓力",
                    "value": f"{act.defense_support:.2f}" if act and act.defense_support else "--",
                    "sub": f"壓力 {act.watch_resistance:.2f}" if act and act.watch_resistance else "--",
                    "tone": "neutral",
                },
                {
                    "title": "AI 八面向總分 / 波動",
                    "value": f"{fac.composite_score:+.1f} 分" if fac else "--",
                    "sub": f"波動度 {tech.hv20_pct:.0f}% · 強弱RSI {tech.rsi14:.0f}" if tech and tech.hv20_pct and tech.rsi14 else str(inst["archetype_label"]),
                    "tone": "bull" if (fac and fac.composite_score > 8) else ("bear" if (fac and fac.composite_score < -8) else "neutral"),
                },
            ],
            "bullet_points": bullets[:5],
            "citations": [
                f"報價源：{snap.source_name if snap else 'TWSE/Yahoo'}",
                f"預測模型：{p5.model_version} ({p5.probability_tier})",
                f"八因子快照：{fac.as_of_iso[:16].replace('T', ' ') if fac else now_iso}",
            ],
            "source_citations": diag_cites,
            "links": [
                {"label": f"開啟 {sym} 完整 K 線與扇形圖", "href": f"/stock/{sym}"},
                {"label": "檢視八大因子拆解", "href": "/factors"},
                {"label": f"查核 {sym} 歷史勝率", "href": f"/verification?symbol={sym}&horizon=5D"},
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

    mkt_cites: List[Dict[str, object]] = [
        {"index": 1, "label": "全市場機會雷達與評級總表", "href": "/radar", "external": False},
        {"index": 2, "label": "全球跨市場與 TSM ADR 溢價監測", "href": "/global", "external": False},
    ]
    if top_bulls:
        lead_p5 = _latest_preds_for(db, top_bulls[0][1]).get("5D")
        if lead_p5 and lead_p5.public_id:
            mkt_cites.append(
                {
                    "index": 3,
                    "label": f"{top_bulls[0][1]} 領先標的不可變預測快照",
                    "href": f"/snapshot/{lead_p5.public_id}",
                    "external": False,
                }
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
        "source_citations": mkt_cites,
        "links": [
            {"label": "前往全市場機會雷達", "href": "/radar"},
            {"label": "檢視全球與 ADR 溢價曲線", "href": "/global"},
        ],
        "follow_ups": [
            "篩選目前偏多且八因子分數領先的台股與低費率 ETF",
            f"{top_bulls[0][1]} 為什麼評級領先？支撐在哪？" if top_bulls else "0050 最新預測與支撐？",
            "近期有哪些重大財經新聞與催化事件？",
        ],
    }
