from __future__ import annotations

import json
import math
import re
import time
from datetime import datetime
from typing import Dict, List, Optional, Tuple
import numpy as np
import pandas as pd
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ
from app.core.registry import (
    InstrumentMeta,
    get_instrument,
    list_instruments,
    register_custom_instrument,
    sync_custom_instruments_from_db,
    unregister_custom_instrument,
)
from app.db.models import (
    ActionSignalORM,
    DailyBarORM,
    FactorSnapshotORM,
    InstrumentORM,
    PredictionSnapshotORM,
    QuoteSnapshotORM,
    TechnicalSnapshotORM,
    WalkForwardBacktestORM,
)
from app.services.action_signal_engine import refresh_all_action_signals
from app.services.factor_engine import refresh_all_factor_snapshots
from app.services.market_ingestion import (
    _http_get_text,
    _safe_float,
    ingest_intraday_60m,
    ingest_twse_live_quotes_and_etf_nav,
    ingest_yahoo_daily_and_actions,
)
from app.services.prediction_engine import MODEL_VERSION, generate_and_persist_predictions
from app.services.technical_engine import refresh_all_technical_snapshots
from app.services.verification_engine import (
    EVAL_HORIZONS,
    WINDOWS_MAP,
    aggregate_verification_metrics,
    run_purged_walk_forward_for_symbol,
)

_CATALOG_CACHE: Dict[str, object] = {"fetched_at": 0.0, "items": []}
_SYMBOL_RE = re.compile(r"^[0-9A-Z]{3,8}$")


def _load_tw_market_catalog() -> List[Dict[str, object]]:
    """
    Fetch and cache (~6h TTL) official TWSE + TPEx stock & ETF directory
    so users can search by code or Chinese name across ~2,000 Taiwan securities.
    """
    now_ts = time.time()
    cached = _CATALOG_CACHE.get("items") or []
    if cached and (now_ts - float(_CATALOG_CACHE.get("fetched_at", 0.0))) < 21600:
        return list(cached)  # type: ignore[arg-type]

    catalog: Dict[str, Dict[str, object]] = {}

    # Seed with built-in TW instruments first (instant offline guarantee)
    for m in list_instruments(initial_only=False):
        if m["market"] in ("TWSE", "TPEX"):
            catalog[str(m["symbol"])] = {
                "symbol": str(m["symbol"]),
                "name_zh": str(m["name_zh"]),
                "market": str(m["market"]),
                "close_price": None,
            }

    # 1. Official TWSE STOCK_DAY_ALL
    try:
        txt, _ = _http_get_text("https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", timeout=10.0)
        for row in json.loads(txt):
            code = str(row.get("Code", "")).strip().upper()
            name = str(row.get("Name", "")).strip()
            if code and name and _SYMBOL_RE.match(code):
                catalog[code] = {
                    "symbol": code,
                    "name_zh": name,
                    "market": "TWSE",
                    "close_price": _safe_float(row.get("ClosingPrice")),
                }
    except Exception:
        pass

    # 2. Official TPEx Mainboard & ETFs
    try:
        txt_otc, _ = _http_get_text(
            "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes",
            timeout=10.0,
        )
        for row in json.loads(txt_otc):
            code = str(row.get("SecuritiesCompanyCode", "")).strip().upper()
            name = str(row.get("CompanyName", "")).strip()
            if code and name and _SYMBOL_RE.match(code) and len(code) <= 6:
                catalog[code] = {
                    "symbol": code,
                    "name_zh": name,
                    "market": "TPEX",
                    "close_price": _safe_float(row.get("Close")),
                }
    except Exception:
        pass

    items = sorted(catalog.values(), key=lambda x: str(x["symbol"]))
    _CATALOG_CACHE["fetched_at"] = now_ts
    _CATALOG_CACHE["items"] = items
    return items


def search_tw_catalog(db: Session, query: str, limit: int = 12) -> List[Dict[str, object]]:
    sync_custom_instruments_from_db(db)
    active_syms = {
        str(m["symbol"]).upper()
        for m in list_instruments(initial_only=False)
        if m["is_initial_20"] or m.get("is_custom") or str(m["category"]).startswith("MACRO")
    }
    q = query.strip().upper()
    q_lower = query.strip().lower()
    catalog = _load_tw_market_catalog()

    if not q:
        # Suggest popular non-initial Taiwan blue-chips & ETFs for quick 1-click onboarding
        featured = ["00713", "00929", "2379", "3037", "6488", "6669", "2357", "2618", "2882", "8069"]
        cat_map = {str(x["symbol"]): x for x in catalog}
        out = []
        for code in featured:
            item = cat_map.get(code, {"symbol": code, "name_zh": code, "market": "TWSE", "close_price": None})
            out.append({**item, "already_added": code in active_syms})
        return out[:limit]

    exact: List[Dict[str, object]] = []
    prefix: List[Dict[str, object]] = []
    contains: List[Dict[str, object]] = []

    for item in catalog:
        sym = str(item["symbol"]).upper()
        name = str(item["name_zh"]).lower()
        enriched = {**item, "already_added": sym in active_syms}
        if sym == q or name == q_lower:
            exact.append(enriched)
        elif sym.startswith(q) or name.startswith(q_lower):
            prefix.append(enriched)
        elif q in sym or q_lower in name:
            contains.append(enriched)

    return (exact + prefix + contains)[:limit]


def infer_archetype_and_sector(symbol: str, name_zh: str, market: str) -> Tuple[str, str, str, str]:
    """Return `(category, sector_zh, archetype_code, archetype_label)` for any TWSE/TPEx security."""
    sym = symbol.upper()
    if sym.startswith("00"):
        if sym.endswith("L") or "正2" in name_zh:
            return ("ETF", "槓桿型ETF", "ETF_LEVERAGED_2X", "槓桿型 ETF 每日重置與波動耗損模型")
        if sym.endswith("B") or "債" in name_zh:
            return ("ETF", f"債券ETF({'上櫃' if market == 'TPEX' else '上市'})", "MACRO_RATES_BOND", "債券殖利率與避險模型")
        if sym.endswith("A") or "主動" in name_zh:
            return ("ETF", "主動式ETF", "ETF_ACTIVE", "主動式 ETF 持股穿透模型")
        if any(k in name_zh for k in ("高息", "高股息", "優息", "精選", "高填息", "低波")):
            return ("ETF", "高股息ETF", "ETF_HIGH_DIVIDEND", "高股息 ETF 專屬模型")
        return ("ETF", "市值/主題ETF", "ETF_MARKET_CAP", "市值與主題型 ETF 專屬模型")

    # Equities classification
    if any(k in name_zh for k in ("金", "銀", "產險", "人壽", "證", "票")):
        return ("EQUITY", "金融", "FINANCIAL_HOLDING", "金融與利率淨利差模型")
    if any(k in name_zh for k in ("航", "海", "鋼", "塑", "泥", "紙", "玻", "橡", "化")):
        return ("EQUITY", "航運與原物料", "CYCLICAL_SHIPPING_MATERIALS", "景氣循環與原物料模型")
    if any(k in name_zh for k in ("達電", "光寶", "雙鴻", "奇鋐", "健策", "高力", "重電", "華城", "士電", "中興電")):
        return ("EQUITY", "電源及散熱", "AI_POWER_THERMAL", "AI 電源與散熱基礎設施模型")
    if any(k in name_zh for k in ("鴻", "廣達", "緯創", "緯穎", "英業達", "仁寶", "華碩", "技嘉", "微星", "神達", "和碩")):
        return ("EQUITY", "AI伺服器與電子製造", "AI_SERVER_EMS", "AI 伺服器與電子製造模型")
    if any(k in name_zh for k in ("聯發", "瑞昱", "聯詠", "世芯", "創意", "力旺", "信驊", "祥碩", "群聯", "譜瑞")):
        return ("EQUITY", "半導體IC設計", "SEMI_IC_DESIGN", "半導體 IC 設計與 ASIC 模型")
    if any(k in name_zh for k in ("台積", "聯電", "世界", "力積", "環球晶", "中美晶", "日月光", "京元", "南亞科", "華邦", "旺宏", "威剛")):
        return ("EQUITY", "半導體製造與記憶體", "SEMI_MATURE_MEMORY", "半導體製程與記憶體景氣模型")

    return ("EQUITY", "台灣上市櫃個股", "SEMI_IC_DESIGN", "多因子橫斷面量化模型")


def _probe_mis_symbol(symbol: str) -> Optional[Tuple[str, str]]:
    """Probe TWSE MIS (`tse_` and `otc_`) to resolve `(name_zh, market)` when not in cached catalog."""
    url = f"https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=tse_{symbol}.tw|otc_{symbol}.tw&json=1&delay=0"
    try:
        txt, _ = _http_get_text(url, timeout=8.0)
        arr = json.loads(txt).get("msgArray") or []
        for item in arr:
            name = str(item.get("n") or "").strip()
            ex = str(item.get("ex") or "").strip().lower()
            if name and name != symbol:
                return (name, "TPEX" if ex == "otc" else "TWSE")
    except Exception:
        pass
    return None


def _run_single_symbol_walk_forward(db: Session, symbol: str, archetype_code: str) -> int:
    rows = db.scalars(
        select(DailyBarORM)
        .where(DailyBarORM.symbol == symbol)
        .order_by(DailyBarORM.trade_date.asc())
    ).all()
    if len(rows) < 75:
        return 0

    df_sym = pd.DataFrame(
        [
            {
                "trade_date": b.trade_date,
                "split_adj_close": b.split_adj_close,
                "tr_adj_close": b.tr_adj_close,
            }
            for b in rows
        ]
    )
    sox_rows = db.scalars(select(DailyBarORM).where(DailyBarORM.symbol == "^SOX")).all()
    twii_rows = db.scalars(select(DailyBarORM).where(DailyBarORM.symbol == "^TWII")).all()
    b0050_rows = db.scalars(
        select(DailyBarORM).where(DailyBarORM.symbol == "0050").order_by(DailyBarORM.trade_date.asc())
    ).all()

    sox_map = {b.trade_date: b.tr_adj_close for b in sox_rows}
    twii_map = {b.trade_date: b.tr_adj_close for b in twii_rows}
    sigma_0050_map: Dict[str, float] = {}
    if b0050_rows:
        arr = np.array([b.tr_adj_close for b in b0050_rows], dtype=float)
        lr = np.diff(np.log(np.maximum(arr, 1e-6)), prepend=0.0)
        lr[0] = 0.0
        v50 = 0.0002
        for idx, b in enumerate(b0050_rows):
            if idx >= 1:
                v50 = 0.94 * v50 + 0.06 * float(lr[idx] ** 2)
            sigma_0050_map[b.trade_date] = math.sqrt(max(1e-8, v50))

    now_iso = datetime.now(tz=TAIPEI_TZ).isoformat()
    db.execute(delete(WalkForwardBacktestORM).where(WalkForwardBacktestORM.symbol == symbol))
    saved = 0
    for h_code, h_days in EVAL_HORIZONS:
        recs = run_purged_walk_forward_for_symbol(
            df_sym, sox_map, twii_map, sigma_0050_map, archetype_code, h_days
        )
        if not recs:
            continue
        win_m = {
            w_lbl: aggregate_verification_metrics(
                recs[-w_cnt:] if w_cnt < len(recs) else recs, h_days
            )
            for w_lbl, w_cnt in WINDOWS_MAP.items()
        }
        db.add(
            WalkForwardBacktestORM(
                symbol=symbol,
                horizon=h_code,
                computed_at_iso=now_iso,
                model_version=MODEL_VERSION,
                sample_count=len(recs),
                effective_sample_count=max(1, len(recs) // h_days),
                metrics_json=json.dumps(win_m, ensure_ascii=False),
                records_json=json.dumps(recs[-180:], ensure_ascii=False),
            )
        )
        saved += 1
    db.commit()
    return saved


def onboard_custom_instrument(db: Session, raw_symbol: str) -> Dict[str, object]:
    """
    Dynamically validate, onboard, ingest, and (only if DataSufficiencyGate passes!)
    compute multi-factor scores, forecasts, walk-forward verification, and AI action stance
    for any TWSE or TPEx stock/ETF.
    """
    sync_custom_instruments_from_db(db)
    sym = raw_symbol.strip().upper().replace(".TW", "").replace(".TWO", "")
    if not _SYMBOL_RE.match(sym):
        raise ValueError(f"無效的股票代號格式：{raw_symbol}")

    existing = get_instrument(sym)
    if existing and (existing["is_initial_20"] or existing.get("is_custom") or str(existing["category"]).startswith("MACRO")):
        bar_cnt = db.scalar(select(func.count()).select_from(DailyBarORM).where(DailyBarORM.symbol == sym)) or 0
        return {
            "symbol": sym,
            "already_existed": True,
            "bar_count": bar_cnt,
            "sufficiency_gate": "FULL_HISTORY_OK" if bar_cnt >= 240 else ("COLD_START_UNDER_240D" if bar_cnt >= 30 else "INSUFFICIENT_UNDER_30D"),
            "predictions_generated": 0,
            "instrument": existing,
        }

    # Resolve official Chinese name & exchange (TWSE vs TPEX)
    cat_map = {str(x["symbol"]): x for x in _load_tw_market_catalog()}
    cat_hit = cat_map.get(sym)
    name_zh: Optional[str] = str(cat_hit["name_zh"]) if cat_hit else None
    market: str = str(cat_hit["market"]) if cat_hit else "TWSE"

    if not name_zh:
        mis_hit = _probe_mis_symbol(sym)
        if mis_hit:
            name_zh, market = mis_hit

    # Ingest 2Y daily bars (try resolved market first, then fallback to alternate TW/TWO suffix)
    candidates = (
        [(market, f"{sym}.TW" if market == "TWSE" else f"{sym}.TWO")]
        + ([("TPEX", f"{sym}.TWO")] if market == "TWSE" else [("TWSE", f"{sym}.TW")])
    )

    ingested_bars = 0
    chosen_market = market
    chosen_yahoo = f"{sym}.TW"
    for mkt_try, y_sym in candidates:
        cnt = ingest_yahoo_daily_and_actions(db, sym, y_sym, "2y")
        if cnt > 0:
            ingested_bars = cnt
            chosen_market = mkt_try
            chosen_yahoo = y_sym
            break

    total_bars = db.scalar(select(func.count()).select_from(DailyBarORM).where(DailyBarORM.symbol == sym)) or 0
    if ingested_bars == 0 and total_bars == 0 and not name_zh:
        raise LookupError(f"查無台股／上櫃代號 {sym} 之公開交易資料，請確認代號是否正確。")

    if not name_zh:
        name_zh = sym

    category, sector_zh, arch_code, arch_label = infer_archetype_and_sector(sym, name_zh, chosen_market)
    mis_prefix = "otc" if chosen_market == "TPEX" else "tse"
    mis_key = f"{mis_prefix}_{sym}.tw"

    first_bar_date = (
        db.scalar(
            select(DailyBarORM.trade_date)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.asc())
            .limit(1)
        )
        or datetime.now(tz=TAIPEI_TZ).strftime("%Y-%m-%d")
    )

    # Strict Section 03 Data Sufficiency Gate
    if total_bars < 30:
        suff_gate = "INSUFFICIENT_UNDER_30D"
        suff_note: Optional[str] = (
            f"歷史交易日僅 {total_bars} 日（未滿 30 日最低門檻），依規範暫停生成缺乏依據之預測，僅提供行情追蹤"
        )
    elif total_bars < 240:
        suff_gate = "COLD_START_UNDER_240D"
        suff_note = f"歷史交易日 {total_bars} 日（未滿 240 日），MA240 標記資料不足並採冷啟動收縮模型"
    else:
        suff_gate = "FULL_HISTORY_OK"
        suff_note = None

    orm_row = db.get(InstrumentORM, sym)
    if orm_row is None:
        orm_row = InstrumentORM(
            symbol=sym,
            name_zh=name_zh,
            market=chosen_market,
            category=category,
            archetype_code=arch_code,
            archetype_label=arch_label,
            sector_zh=sector_zh,
            yahoo_symbol=chosen_yahoo,
            twse_mis_key=mis_key,
            is_initial_20=False,
            is_core_benchmark=False,
            listing_date=first_bar_date,
            dividend_policy="依公開說明書/財報",
            corporate_action_note="自選動態擴充標的（已啟用三軌分割與除息還原）",
            data_sufficiency_note=suff_note,
            is_active=True,
        )
        db.add(orm_row)
    else:
        orm_row.name_zh = name_zh
        orm_row.market = chosen_market
        orm_row.category = category
        orm_row.archetype_code = arch_code
        orm_row.archetype_label = arch_label
        orm_row.sector_zh = sector_zh
        orm_row.yahoo_symbol = chosen_yahoo
        orm_row.twse_mis_key = mis_key
        orm_row.data_sufficiency_note = suff_note
        orm_row.is_active = True
    db.commit()

    meta_obj = InstrumentMeta(
        symbol=sym,
        name_zh=name_zh,
        market=chosen_market,
        category=category,
        archetype_code=arch_code,
        archetype_label=arch_label,
        sector_zh=sector_zh,
        yahoo_symbol=chosen_yahoo,
        twse_mis_key=mis_key,
        is_initial_20=False,
        is_core_benchmark=False,
        listing_date=first_bar_date,
        dividend_policy="依公開說明書/財報",
        corporate_action_note="自選動態擴充標的（已啟用三軌分割與除息還原）",
        data_sufficiency_note=suff_note,
        is_custom=True,
    )
    register_custom_instrument(meta_obj)

    # Fetch intraday & live quote (with safe fallback from latest daily bar if MIS closed/offline)
    ingest_intraday_60m(db, sym, chosen_yahoo)
    ingest_twse_live_quotes_and_etf_nav(db)

    if db.get(QuoteSnapshotORM, sym) is None and total_bars > 0:
        last_two = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.desc())
            .limit(2)
        ).all()
        cur_b = last_two[0]
        prev_c = last_two[1].split_adj_close if len(last_two) > 1 else cur_b.split_adj_open
        chg_v = round(cur_b.split_adj_close - prev_c, 2)
        chg_p = round(((cur_b.split_adj_close / prev_c) - 1.0) * 100.0, 2) if prev_c > 0 else 0.0
        db.add(
            QuoteSnapshotORM(
                symbol=sym,
                price=cur_b.split_adj_close,
                prev_close=prev_c,
                change_val=chg_v,
                change_pct=chg_p,
                open_price=cur_b.split_adj_open,
                high_price=cur_b.split_adj_high,
                low_price=cur_b.split_adj_low,
                volume=cur_b.volume,
                source_name="Yahoo Daily Close Fallback",
                is_realtime=False,
                delay_seconds=900,
                market_time_iso=f"{cur_b.trade_date}T13:30:00+08:00",
                fetched_at_iso=datetime.now(tz=TAIPEI_TZ).isoformat(),
                quality_state="DELAYED",
            )
        )
        db.commit()

    preds_created = 0
    if total_bars >= 30:
        refresh_all_technical_snapshots(db)
        refresh_all_factor_snapshots(db)
        pred_res = generate_and_persist_predictions(db, symbols=[sym])
        preds_created = int(pred_res.get("snapshots_created", 0))
        _run_single_symbol_walk_forward(db, sym, arch_code)
        refresh_all_action_signals(db)

    return {
        "symbol": sym,
        "already_existed": False,
        "bar_count": total_bars,
        "sufficiency_gate": suff_gate,
        "predictions_generated": preds_created,
        "instrument": get_instrument(sym),
    }


def remove_custom_instrument(db: Session, symbol: str) -> Dict[str, object]:
    sync_custom_instruments_from_db(db)
    sym = symbol.strip().upper()
    meta = get_instrument(sym)
    if not meta:
        raise LookupError(f"標的 {sym} 不存在。")
    if not meta.get("is_custom"):
        raise PermissionError(f"標的 {sym} 為系統核心研究基準，不可移除（僅允許移除自訂新增標的）。")

    row = db.get(InstrumentORM, sym)
    if row:
        row.is_active = False
        db.commit()
    unregister_custom_instrument(sym)
    return {"symbol": sym, "removed": True}


def compare_multiple_instruments(db: Session, symbols: List[str]) -> Dict[str, object]:
    """
    Side-by-side multi-stock comparison across normalized 60D return curves,
    orthogonal 8-factor scores, multi-horizon forecasts, AI buy/sell stances, and OOS hit rates.
    """
    sync_custom_instruments_from_db(db)
    clean_syms: List[str] = []
    for s in symbols:
        u = s.strip().upper()
        if u and u not in clean_syms and get_instrument(u):
            clean_syms.append(u)
    clean_syms = clean_syms[:5]
    if not clean_syms:
        clean_syms = ["0050", "2330", "2317"]

    snaps = {s.symbol: s for s in db.scalars(select(QuoteSnapshotORM).where(QuoteSnapshotORM.symbol.in_(clean_syms))).all()}
    facs = {f.symbol: f for f in db.scalars(select(FactorSnapshotORM).where(FactorSnapshotORM.symbol.in_(clean_syms))).all()}
    techs = {t.symbol: t for t in db.scalars(select(TechnicalSnapshotORM).where(TechnicalSnapshotORM.symbol.in_(clean_syms))).all()}
    acts = {a.symbol: a for a in db.scalars(select(ActionSignalORM).where(ActionSignalORM.symbol.in_(clean_syms))).all()}

    wfs_5d: Dict[str, Dict[str, object]] = {}
    for wf in db.scalars(
        select(WalkForwardBacktestORM).where(
            WalkForwardBacktestORM.symbol.in_(clean_syms),
            WalkForwardBacktestORM.horizon == "5D",
        )
    ).all():
        m_json = json.loads(wf.metrics_json or "{}")
        wfs_5d[wf.symbol] = m_json.get("90D") or m_json.get("ALL") or {}

    # Latest forecasts per symbol
    preds_by_sym: Dict[str, Dict[str, PredictionSnapshotORM]] = {}
    for sym in clean_syms:
        b_id = db.scalar(
            select(PredictionSnapshotORM.batch_run_id)
            .where(PredictionSnapshotORM.symbol == sym)
            .order_by(PredictionSnapshotORM.id.desc())
            .limit(1)
        )
        if b_id:
            p_rows = db.scalars(
                select(PredictionSnapshotORM).where(
                    PredictionSnapshotORM.symbol == sym,
                    PredictionSnapshotORM.batch_run_id == b_id,
                )
            ).all()
            preds_by_sym[sym] = {p.horizon: p for p in p_rows}

    # Build aligned 60-trading-day normalized return curves from an exact common base date (0.00% at t0)
    raw_tr_map: Dict[str, Dict[str, float]] = {}
    date_sets: List[ set[str] ] = []
    for sym in clean_syms:
        b_rows = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.desc())
            .limit(70)
        ).all()
        b_rows = list(reversed(b_rows))
        if b_rows:
            tr_dict = {b.trade_date: float(b.tr_adj_close) for b in b_rows if b.tr_adj_close > 0}
            raw_tr_map[sym] = tr_dict
            if tr_dict:
                date_sets.append(set(tr_dict.keys()))

    common_dates = sorted(set.intersection(*date_sets))[-60:] if date_sets else []
    if len(common_dates) < 2:
        union_d: set[str] = set()
        for dset in date_sets:
            union_d.update(dset)
        common_dates = sorted(union_d)[-60:]

    common_base_date = common_dates[0] if common_dates else None
    data_end_date = common_dates[-1] if common_dates else None
    base_tr: Dict[str, float] = {}
    for sym in clean_syms:
        s_dict = raw_tr_map.get(sym, {})
        if common_base_date and common_base_date in s_dict:
            base_tr[sym] = s_dict[common_base_date]
        elif s_dict:
            first_k = sorted(s_dict.keys())[0]
            base_tr[sym] = s_dict[first_k]
        else:
            base_tr[sym] = 1.0

    last_known: Dict[str, float] = {sym: 0.0 for sym in clean_syms}
    normalized_curves: List[Dict[str, object]] = []
    for dt in common_dates:
        pt: Dict[str, object] = {"date": dt}
        for sym in clean_syms:
            v = raw_tr_map.get(sym, {}).get(dt)
            if v is not None and base_tr.get(sym, 0) > 0:
                last_known[sym] = round(((v / base_tr[sym]) - 1.0) * 100.0, 2)
            pt[sym] = last_known[sym]
        normalized_curves.append(pt)

    items_out: List[Dict[str, object]] = []
    for sym in clean_syms:
        meta = get_instrument(sym) or {}
        snap = snaps.get(sym)
        fac = facs.get(sym)
        tech = techs.get(sym)
        act = acts.get(sym)
        pmap = preds_by_sym.get(sym, {})
        p1 = pmap.get("1D")
        p5 = pmap.get("5D")
        p20 = pmap.get("20D")
        wf_m = wfs_5d.get(sym, {})

        fac_items = json.loads(fac.factors_json or "[]") if fac else []
        fac_scores = {str(f["factor_key"]): round(float(f["score"]), 1) for f in fac_items}

        items_out.append(
            {
                "symbol": sym,
                "name_zh": meta.get("name_zh", sym),
                "market": meta.get("market", "TWSE"),
                "category": meta.get("category", "EQUITY"),
                "sector_zh": meta.get("sector_zh", ""),
                "archetype_label": meta.get("archetype_label", ""),
                "is_custom": bool(meta.get("is_custom", False)),
                "price": snap.price if snap else None,
                "change_pct": snap.change_pct if snap else None,
                "composite_factor_score": fac.composite_score if fac else None,
                "factor_scores": fac_scores,
                "pred_1d_pct": p1.expected_return_pct if p1 else None,
                "pred_5d_pct": p5.expected_return_pct if p5 else None,
                "pred_5d_target": p5.center_price if p5 else None,
                "pred_5d_prob_up": p5.prob_up_pct if p5 else None,
                "pred_20d_pct": p20.expected_return_pct if p20 else None,
                "hv20_pct": tech.hv20_pct if tech else None,
                "rsi14": tech.rsi14 if tech else None,
                "market_regime": tech.market_regime if tech else None,
                "oos_5d_hit_rate_pct": wf_m.get("dir_hit_rate_pct"),
                "ret_60d_pct": last_known.get(sym, 0.0),
                "action_signal": (
                    {
                        "code": act.signal_code,
                        "label_zh": act.signal_label_zh,
                        "conviction_score": act.conviction_score,
                        "confidence_pct": act.confidence_pct,
                        "target_price_5d": act.target_price_5d,
                        "defense_support": act.defense_support,
                        "watch_resistance": act.watch_resistance,
                        "reasons": json.loads(act.reasons_json or "[]"),
                        "risk_trigger_note": act.risk_trigger_note,
                    }
                    if act
                    else None
                ),
            }
        )

    return {
        "symbols": clean_syms,
        "comparison_meta": {
            "common_base_date": common_base_date,
            "data_as_of_date": data_end_date,
            "trading_days_count": len(common_dates),
            "period_label_zh": f"近 {len(common_dates)} 個共同交易日",
            "return_basis_code": "TOTAL_RETURN_ADJ",
            "return_basis_zh": "含息總報酬率（計入除權息與股票分割還原）",
        },
        "items": items_out,
        "curves": normalized_curves,
    }
