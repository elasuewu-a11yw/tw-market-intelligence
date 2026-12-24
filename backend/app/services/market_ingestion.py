from __future__ import annotations

import json
import ssl
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Sequence, Tuple
import numpy as np
import pandas as pd
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ
from app.core.registry import INSTRUMENTS
from app.db.models import (
    CorporateActionORM,
    DailyBarORM,
    DataLineageLogORM,
    InstitutionalFlowORM,
    InstrumentORM,
    IntradayBarORM,
    MarginShortORM,
    MonthlyRevenueORM,
    QuoteSnapshotORM,
    TdccHoldingORM,
)
from app.services.corporate_actions import (
    adjust_raw_series_for_splits_and_dividends,
    reconstruct_raw_from_split_adjusted,
)

SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
}


def _now_iso() -> str:
    return datetime.now(tz=TAIPEI_TZ).isoformat()


def _http_get_text(
    url: str,
    timeout: float = 15.0,
    extra_headers: Optional[Dict[str, str]] = None,
) -> tuple[str, int]:
    t0 = time.perf_counter()
    req_headers = dict(HEADERS)
    if extra_headers:
        req_headers.update(extra_headers)
    req = urllib.request.Request(url, headers=req_headers)
    with urllib.request.urlopen(req, timeout=timeout, context=SSL_CTX) as resp:
        raw = resp.read()
        ms = int((time.perf_counter() - t0) * 1000)
        return raw.decode("utf-8", errors="replace"), ms


def _safe_float(val: object) -> Optional[float]:
    if val is None:
        return None
    s = str(val).strip().replace(",", "")
    if not s or s in {"-", "--", "N/A", "null", "None"}:
        return None
    try:
        v = float(s)
        return v if np.isfinite(v) else None
    except ValueError:
        return None


def log_lineage(
    db: Session,
    *,
    job_name: str,
    source_name: str,
    endpoint: str,
    symbol_scope: str,
    record_count: int,
    quality_state: str = "NORMAL",
    is_realtime: bool = False,
    delay_seconds: int = 0,
    latency_ms: int = 0,
    published_at_iso: Optional[str] = None,
    event_at_iso: Optional[str] = None,
    error_detail: Optional[str] = None,
) -> None:
    db.add(
        DataLineageLogORM(
            job_name=str(job_name)[:120],
            source_name=str(source_name)[:120],
            endpoint=str(endpoint)[:4000],
            symbol_scope=str(symbol_scope)[:120],
            published_at_iso=str(published_at_iso)[:40] if published_at_iso else None,
            event_at_iso=str(event_at_iso)[:40] if event_at_iso else None,
            fetched_at_iso=_now_iso(),
            data_version="v1",
            record_count=record_count,
            quality_state=str(quality_state)[:24],
            is_realtime=is_realtime,
            delay_seconds=delay_seconds,
            latency_ms=latency_ms,
            error_detail=str(error_detail)[:4000] if error_detail else None,
        )
    )


def seed_instruments(db: Session) -> int:
    count = 0
    for meta in INSTRUMENTS:
        existing = db.get(InstrumentORM, meta.symbol)
        if existing is None:
            db.add(
                InstrumentORM(
                    symbol=meta.symbol,
                    name_zh=meta.name_zh,
                    market=meta.market,
                    category=meta.category,
                    archetype_code=meta.archetype_code,
                    archetype_label=meta.archetype_label,
                    sector_zh=meta.sector_zh,
                    yahoo_symbol=meta.yahoo_symbol,
                    twse_mis_key=meta.twse_mis_key,
                    is_initial_20=meta.is_initial_20,
                    is_core_benchmark=meta.is_core_benchmark,
                    listing_date=meta.listing_date,
                    dividend_policy=meta.dividend_policy,
                    corporate_action_note=meta.corporate_action_note,
                    data_sufficiency_note=meta.data_sufficiency_note,
                    is_active=True,
                )
            )
            count += 1
        else:
            existing.name_zh = meta.name_zh
            existing.archetype_label = meta.archetype_label
            existing.corporate_action_note = meta.corporate_action_note
            existing.data_sufficiency_note = meta.data_sufficiency_note
    db.commit()
    return count


def _ingest_finmind_tw_daily_fallback(
    db: Session, symbol: str, days_back: int = 730
) -> int:
    """Zero-key fallback for Taiwan stocks/ETFs when Yahoo Finance rate-limits cloud IPs (HTTP 429)."""
    if symbol.startswith("^") or not any(ch.isdigit() for ch in symbol):
        return 0
    start_dt = (datetime.now(tz=TAIPEI_TZ) - timedelta(days=days_back)).strftime("%Y-%m-%d")
    url = (
        "https://api.finmindtrade.com/api/v4/data"
        f"?dataset=TaiwanStockPrice&data_id={urllib.parse.quote(symbol)}&start_date={start_dt}"
    )
    fetched_iso = _now_iso()
    try:
        txt, ms = _http_get_text(url, timeout=15.0)
        rows = json.loads(txt).get("data") or []
    except Exception:
        return 0
    if not rows:
        return 0

    bar_objs: List[DailyBarORM] = []
    seen: set[str] = set()
    for r in rows:
        d = str(r.get("date", ""))
        if not d or d in seen:
            continue
        o = _safe_float(r.get("open"))
        h = _safe_float(r.get("max"))
        l = _safe_float(r.get("min"))
        c = _safe_float(r.get("close"))
        v = _safe_float(r.get("Trading_Volume")) or 0.0
        if o is None or h is None or l is None or c is None or c <= 0:
            continue
        seen.add(d)
        bar_objs.append(
            DailyBarORM(
                symbol=symbol,
                trade_date=d,
                raw_open=o,
                raw_high=h,
                raw_low=l,
                raw_close=c,
                split_adj_open=o,
                split_adj_high=h,
                split_adj_low=l,
                split_adj_close=c,
                tr_adj_close=c,
                volume=v,
                source_name="FinMind TaiwanStockPrice v4 (Yahoo 429 Fallback)",
                quality_state="NORMAL",
                fetched_at_iso=fetched_iso,
            )
        )
    if not bar_objs:
        return 0
    db.execute(delete(DailyBarORM).where(DailyBarORM.symbol == symbol))
    db.add_all(bar_objs)
    log_lineage(
        db,
        job_name="daily_ohlcv_sync",
        source_name="FinMind TaiwanStockPrice v4",
        endpoint=url,
        symbol_scope=symbol,
        record_count=len(bar_objs),
        quality_state="NORMAL",
        latency_ms=ms,
    )
    db.commit()
    return len(bar_objs)


_STOOQ_SYMBOL_MAP: Dict[str, str] = {
    "^TWII": "^twse",
    "^SOX": "^sox",
    "^GSPC": "^spx",
    "^IXIC": "^ndq",
    "^DJI": "^dji",
    "^N225": "^nkx",
    "^KS11": "^kospi",
    "^HSI": "^hsi",
    "TSM": "tsm.us",
    "NVDA": "nvda.us",
    "AAPL": "aapl.us",
    "MSFT": "msft.us",
    "AMD": "amd.us",
    "AVGO": "avgo.us",
    "ASML": "asml.us",
    "TWD=X": "usdtwd",
    "DX-Y.NYB": "dx.f",
    "GC=F": "gc.f",
    "CL=F": "cl.f",
}


def _ingest_stooq_daily_fallback(db: Session, symbol: str, days_back: int = 730) -> int:
    """Zero-key CSV fallback for global indices/ADR/FX when Yahoo Finance rate-limits cloud IPs."""
    stooq_sym = _STOOQ_SYMBOL_MAP.get(symbol)
    if not stooq_sym:
        return 0
    url = f"https://stooq.com/q/d/l/?s={urllib.parse.quote(stooq_sym)}&i=d"
    fetched_iso = _now_iso()
    cutoff = (datetime.now(tz=TAIPEI_TZ) - timedelta(days=days_back)).strftime("%Y-%m-%d")
    try:
        txt, ms = _http_get_text(url, timeout=15.0)
    except Exception:
        return 0
    lines = [ln.strip() for ln in txt.splitlines() if ln.strip()]
    if len(lines) < 10 or not lines[0].lower().startswith("date,"):
        return 0
    bar_objs: List[DailyBarORM] = []
    for ln in lines[1:]:
        parts = ln.split(",")
        if len(parts) < 5:
            continue
        d = parts[0].strip()
        if d < cutoff:
            continue
        o, h, l, c = _safe_float(parts[1]), _safe_float(parts[2]), _safe_float(parts[3]), _safe_float(parts[4])
        v = _safe_float(parts[5]) if len(parts) > 5 else 0.0
        if o is None or h is None or l is None or c is None or c <= 0:
            continue
        bar_objs.append(
            DailyBarORM(
                symbol=symbol,
                trade_date=d,
                raw_open=o,
                raw_high=h,
                raw_low=l,
                raw_close=c,
                split_adj_open=o,
                split_adj_high=h,
                split_adj_low=l,
                split_adj_close=c,
                tr_adj_close=c,
                volume=v or 0.0,
                source_name="Stooq Daily CSV (Yahoo 429 Fallback)",
                quality_state="NORMAL",
                fetched_at_iso=fetched_iso,
            )
        )
    if not bar_objs:
        return 0
    db.execute(delete(DailyBarORM).where(DailyBarORM.symbol == symbol))
    db.add_all(bar_objs)
    log_lineage(
        db,
        job_name="daily_ohlcv_sync",
        source_name="Stooq Daily CSV",
        endpoint=url,
        symbol_scope=symbol,
        record_count=len(bar_objs),
        quality_state="NORMAL",
        latency_ms=ms,
    )
    db.commit()
    return len(bar_objs)


def ingest_yahoo_daily_and_actions(db: Session, symbol: str, yahoo_symbol: str, range_str: str = "2y") -> int:
    encoded_sym = urllib.parse.quote(yahoo_symbol)
    hosts = ("query1.finance.yahoo.com", "query2.finance.yahoo.com")
    fetched_iso = _now_iso()
    result = None
    url = f"https://{hosts[0]}/v8/finance/chart/{encoded_sym}?range={range_str}&interval=1d&events=div%2Csplits"
    ms = 0
    last_exc: Optional[Exception] = None
    for attempt, host in enumerate(hosts):
        url = f"https://{host}/v8/finance/chart/{encoded_sym}?range={range_str}&interval=1d&events=div%2Csplits"
        try:
            extra_ua = (
                {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15"}
                if attempt > 0
                else None
            )
            txt, ms = _http_get_text(url, timeout=15.0, extra_headers=extra_ua)
            payload = json.loads(txt)
            result = payload["chart"]["result"][0]
            break
        except Exception as exc:
            last_exc = exc
            if attempt == 0:
                time.sleep(0.6)
    if result is None:
        # Automatic multi-source failover when Yahoo Finance rate-limits cloud IPs (HTTP 429)
        days_back = 730 if range_str in ("2y", "5y", "max") else 180
        fb_cnt = _ingest_finmind_tw_daily_fallback(db, symbol, days_back=days_back)
        if fb_cnt > 0:
            return fb_cnt
        fb_stooq = _ingest_stooq_daily_fallback(db, symbol, days_back=days_back)
        if fb_stooq > 0:
            return fb_stooq
        log_lineage(
            db,
            job_name="daily_ohlcv_sync",
            source_name="Yahoo Finance v8",
            endpoint=url,
            symbol_scope=symbol,
            record_count=0,
            quality_state="UPDATE_FAILED",
            latency_ms=0,
            error_detail=str(last_exc),
        )
        db.commit()
        return 0

    timestamps = result.get("timestamp") or []
    quote = (result.get("indicators", {}).get("quote") or [{}])[0]
    adj_list = (result.get("indicators", {}).get("adjclose") or [{}])[0].get("adjclose") or []
    events = result.get("events") or {}

    splits_raw = events.get("splits") or {}
    divs_raw = events.get("dividends") or {}

    splits: List[Dict[str, object]] = []
    db.execute(delete(CorporateActionORM).where(CorporateActionORM.symbol == symbol))

    for sp in splits_raw.values():
        dt_str = datetime.fromtimestamp(int(sp["date"]), tz=TAIPEI_TZ).strftime("%Y-%m-%d")
        num = float(sp.get("numerator") or 1.0)
        den = float(sp.get("denominator") or 1.0)
        splits.append({"action_date": dt_str, "numerator": num, "denominator": den})
        db.add(
            CorporateActionORM(
                symbol=symbol,
                action_date=dt_str,
                action_type="SPLIT",
                split_numerator=num,
                split_denominator=den,
                cash_dividend=None,
                source_name="Yahoo Corporate Events",
                fetched_at_iso=fetched_iso,
            )
        )

    dividends: List[Dict[str, object]] = []
    for dv in divs_raw.values():
        dt_str = datetime.fromtimestamp(int(dv["date"]), tz=TAIPEI_TZ).strftime("%Y-%m-%d")
        amt = float(dv.get("amount") or 0.0)
        dividends.append({"action_date": dt_str, "cash_dividend": amt})
        db.add(
            CorporateActionORM(
                symbol=symbol,
                action_date=dt_str,
                action_type="DIVIDEND",
                split_numerator=None,
                split_denominator=None,
                cash_dividend=amt,
                source_name="Yahoo Corporate Events",
                fetched_at_iso=fetched_iso,
            )
        )

    opens = quote.get("open") or []
    highs = quote.get("high") or []
    lows = quote.get("low") or []
    closes = quote.get("close") or []
    vols = quote.get("volume") or []

    rows = []
    seen_dates = set()
    for idx, ts in enumerate(timestamps):
        c = closes[idx] if idx < len(closes) else None
        o = opens[idx] if idx < len(opens) else None
        h = highs[idx] if idx < len(highs) else None
        l = lows[idx] if idx < len(lows) else None
        if c is None or o is None or h is None or l is None:
            continue
        trade_date = datetime.fromtimestamp(int(ts), tz=TAIPEI_TZ).strftime("%Y-%m-%d")
        if trade_date in seen_dates:
            continue
        seen_dates.add(trade_date)
        adj_c = adj_list[idx] if idx < len(adj_list) and adj_list[idx] is not None else c
        v = vols[idx] if idx < len(vols) and vols[idx] is not None else 0
        rows.append(
            {
                "trade_date": trade_date,
                "in_open": float(o),
                "in_high": float(h),
                "in_low": float(l),
                "in_close": float(c),
                "in_adj_close": float(adj_c),
                "volume": float(v),
            }
        )

    if not rows:
        db.commit()
        return 0

    df = pd.DataFrame(rows).sort_values("trade_date").reset_index(drop=True)

    # Detect whether input OHLC is already split-adjusted or raw around split dates
    is_already_split_adjusted = True
    for sp in splits:
        sp_date = str(sp["action_date"])
        ratio = float(sp["numerator"]) / max(float(sp["denominator"]), 1e-9)
        if ratio >= 1.5:
            before = df[df["trade_date"] < sp_date]
            after = df[df["trade_date"] >= sp_date]
            if not before.empty and not after.empty:
                jump = float(before.iloc[-1]["in_close"]) / max(float(after.iloc[0]["in_close"]), 1e-9)
                if jump > 0.6 * ratio:
                    is_already_split_adjusted = False

    if is_already_split_adjusted:
        df["split_adj_open"] = df["in_open"]
        df["split_adj_high"] = df["in_high"]
        df["split_adj_low"] = df["in_low"]
        df["split_adj_close"] = df["in_close"]
        df["tr_adj_close"] = df["in_adj_close"]
        df = reconstruct_raw_from_split_adjusted(df, splits)
    else:
        df["raw_open"] = df["in_open"]
        df["raw_high"] = df["in_high"]
        df["raw_low"] = df["in_low"]
        df["raw_close"] = df["in_close"]
        df = adjust_raw_series_for_splits_and_dividends(df, splits, dividends)

    db.execute(delete(DailyBarORM).where(DailyBarORM.symbol == symbol))
    bar_objs = [
        DailyBarORM(
            symbol=symbol,
            trade_date=r.trade_date,
            raw_open=float(r.raw_open),
            raw_high=float(r.raw_high),
            raw_low=float(r.raw_low),
            raw_close=float(r.raw_close),
            split_adj_open=float(r.split_adj_open),
            split_adj_high=float(r.split_adj_high),
            split_adj_low=float(r.split_adj_low),
            split_adj_close=float(r.split_adj_close),
            tr_adj_close=float(r.tr_adj_close),
            volume=float(r.volume),
            source_name="Yahoo Finance v8 (3-Track Verified)",
            quality_state="NORMAL",
            fetched_at_iso=fetched_iso,
        )
        for r in df.itertuples(index=False)
    ]
    db.add_all(bar_objs)

    log_lineage(
        db,
        job_name="daily_ohlcv_sync",
        source_name="Yahoo Finance v8",
        endpoint=url,
        symbol_scope=symbol,
        record_count=len(bar_objs),
        quality_state="NORMAL",
        is_realtime=False,
        delay_seconds=900,
        latency_ms=ms,
        event_at_iso=str(df.iloc[-1]["trade_date"]),
    )
    db.commit()
    return len(bar_objs)


def ingest_intraday_60m(db: Session, symbol: str, yahoo_symbol: str) -> int:
    url = (
        f"https://query1.finance.yahoo.com/v8/finance/chart/"
        f"{urllib.parse.quote(yahoo_symbol)}?range=30d&interval=60m"
    )
    fetched_iso = _now_iso()
    try:
        txt, ms = _http_get_text(url, timeout=12.0)
        res = json.loads(txt)["chart"]["result"][0]
        timestamps = res.get("timestamp") or []
        q = (res.get("indicators", {}).get("quote") or [{}])[0]
    except Exception as exc:
        log_lineage(
            db,
            job_name="intraday_60m_sync",
            source_name="Yahoo Finance 60m",
            endpoint=url,
            symbol_scope=symbol,
            record_count=0,
            quality_state="PARTIAL_SUCCESS",
            error_detail=str(exc),
        )
        db.commit()
        return 0

    db.execute(
        delete(IntradayBarORM).where(
            IntradayBarORM.symbol == symbol, IntradayBarORM.interval == "60m"
        )
    )
    objs = []
    seen = set()
    for idx, ts in enumerate(timestamps):
        c = (q.get("close") or [None])[idx] if idx < len(q.get("close") or []) else None
        o = (q.get("open") or [None])[idx] if idx < len(q.get("open") or []) else None
        h = (q.get("high") or [None])[idx] if idx < len(q.get("high") or []) else None
        l = (q.get("low") or [None])[idx] if idx < len(q.get("low") or []) else None
        v = (q.get("volume") or [0])[idx] if idx < len(q.get("volume") or []) else 0
        if c is None or o is None or h is None or l is None:
            continue
        bar_iso = datetime.fromtimestamp(int(ts), tz=TAIPEI_TZ).strftime("%Y-%m-%d %H:%M")
        if bar_iso in seen:
            continue
        seen.add(bar_iso)
        objs.append(
            IntradayBarORM(
                symbol=symbol,
                bar_time_iso=bar_iso,
                interval="60m",
                open=round(float(o), 2),
                high=round(float(h), 2),
                low=round(float(l), 2),
                close=round(float(c), 2),
                volume=float(v or 0),
                source_name="Yahoo Intraday 60m",
                fetched_at_iso=fetched_iso,
            )
        )
    db.add_all(objs)
    log_lineage(
        db,
        job_name="intraday_60m_sync",
        source_name="Yahoo Intraday 60m",
        endpoint=url,
        symbol_scope=symbol,
        record_count=len(objs),
        quality_state="NORMAL",
        delay_seconds=60,
        latency_ms=ms,
    )
    db.commit()
    return len(objs)


def hydrate_quotes_from_daily_bars_fast(db: Session) -> int:
    """
    Zero-network-call (<30ms) instant quote hydration from already-ingested DailyBarORM.
    Ensures market overview and watchlist strip NEVER show 0/20 quotes when historical daily bars exist.
    """
    fetched_iso = _now_iso()
    inst_rows = db.scalars(select(InstrumentORM).where(InstrumentORM.is_active.is_(True))).all()
    existing_snaps = {s.symbol: s for s in db.scalars(select(QuoteSnapshotORM)).all()}

    missing_syms = [
        i.symbol
        for i in inst_rows
        if i.symbol not in existing_snaps or existing_snaps[i.symbol].price is None
    ]
    if not missing_syms:
        return 0

    created = 0
    for sym in missing_syms:
        recent_bars = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.desc())
            .limit(2)
        ).all()
        if not recent_bars:
            continue
        latest_bar = recent_bars[0]
        prev_bar = recent_bars[1] if len(recent_bars) > 1 else None
        price = round(float(latest_bar.split_adj_close), 2)
        prev_close = round(
            float(prev_bar.split_adj_close if prev_bar else latest_bar.split_adj_open), 2
        )
        change_val = round(price - prev_close, 2) if prev_close else 0.0
        change_pct = (
            round((change_val / prev_close) * 100.0, 2)
            if prev_close and prev_close > 0
            else 0.0
        )
        snap = existing_snaps.get(sym)
        if snap is None:
            snap = QuoteSnapshotORM(
                symbol=sym,
                price=price,
                source_name="Daily Historical Close Fallback",
                market_time_iso=latest_bar.trade_date,
                fetched_at_iso=fetched_iso,
            )
            db.add(snap)
        snap.price = price
        snap.prev_close = prev_close
        snap.change_val = change_val
        snap.change_pct = change_pct
        snap.open_price = round(float(latest_bar.split_adj_open), 2)
        snap.high_price = round(float(latest_bar.split_adj_high), 2)
        snap.low_price = round(float(latest_bar.split_adj_low), 2)
        snap.volume = float(latest_bar.volume) / 1000.0
        snap.source_name = "Daily Historical Close Fallback"
        snap.is_realtime = False
        snap.delay_seconds = 900
        snap.market_time_iso = latest_bar.trade_date
        snap.fetched_at_iso = fetched_iso
        snap.quality_state = "DELAYED"
        created += 1

    if created > 0:
        db.commit()
    return created


def _fetch_yahoo_intraday_quotes_batch(
    inst_rows: Sequence[InstrumentORM],
) -> Tuple[Dict[str, Dict[str, object]], int]:
    """
    Tier-2 Cloud-Resilient Intraday Stream via Yahoo Finance v8 (`range=2d&interval=5m`).
    Works reliably from overseas AWS/Render containers even when TWSE MIS rate-limits cloud IPs,
    returning today's intraday/closing price, high/low/open/volume, and exact Taipei timestamp.
    """
    t0 = time.perf_counter()
    out: Dict[str, Dict[str, object]] = {}
    targets = [i for i in inst_rows if i.yahoo_symbol]
    if not targets:
        return out, 0

    def _one(inst: InstrumentORM) -> Tuple[str, Optional[Dict[str, object]]]:
        url = (
            f"https://query1.finance.yahoo.com/v8/finance/chart/"
            f"{urllib.parse.quote(inst.yahoo_symbol)}?range=2d&interval=5m"
        )
        try:
            txt, _ = _http_get_text(url, timeout=4.2)
            res_list = json.loads(txt).get("chart", {}).get("result") or []
            if not res_list:
                return inst.symbol, None
            res = res_list[0]
            meta = res.get("meta") or {}
            timestamps = res.get("timestamp") or []
            q = (res.get("indicators", {}).get("quote") or [{}])[0]
            closes = q.get("close") or []
            opens = q.get("open") or []
            highs = q.get("high") or []
            lows = q.get("low") or []
            vols = q.get("volume") or []

            price = _safe_float(meta.get("regularMarketPrice"))
            mkt_ts = meta.get("regularMarketTime")
            if price is None and closes:
                for c_val in reversed(closes):
                    if c_val is not None:
                        price = _safe_float(c_val)
                        break
            if price is None:
                return inst.symbol, None

            if mkt_ts:
                mkt_dt = datetime.fromtimestamp(int(mkt_ts), tz=TAIPEI_TZ)
            elif timestamps:
                mkt_dt = datetime.fromtimestamp(int(timestamps[-1]), tz=TAIPEI_TZ)
            else:
                mkt_dt = datetime.now(tz=TAIPEI_TZ)

            mkt_date_str = mkt_dt.strftime("%Y-%m-%d")
            mkt_time_iso = mkt_dt.strftime("%Y-%m-%d %H:%M:%S")

            day_open: Optional[float] = None
            day_highs: List[float] = []
            day_lows: List[float] = []
            prev_day_last_close: Optional[float] = None

            for idx, ts in enumerate(timestamps):
                b_date = datetime.fromtimestamp(int(ts), tz=TAIPEI_TZ).strftime("%Y-%m-%d")
                c_v = _safe_float(closes[idx]) if idx < len(closes) else None
                o_v = _safe_float(opens[idx]) if idx < len(opens) else None
                h_v = _safe_float(highs[idx]) if idx < len(highs) else None
                l_v = _safe_float(lows[idx]) if idx < len(lows) else None
                if b_date < mkt_date_str and c_v is not None:
                    prev_day_last_close = c_v
                elif b_date == mkt_date_str:
                    if day_open is None and o_v is not None:
                        day_open = o_v
                    if h_v is not None:
                        day_highs.append(h_v)
                    if l_v is not None:
                        day_lows.append(l_v)

            high_p = _safe_float(meta.get("regularMarketDayHigh")) or (
                max(day_highs) if day_highs else price
            )
            low_p = _safe_float(meta.get("regularMarketDayLow")) or (
                min(day_lows) if day_lows else price
            )
            vol_raw = _safe_float(meta.get("regularMarketVolume"))
            if vol_raw is None and vols:
                vol_raw = float(
                    sum(
                        (_safe_float(vols[idx]) or 0.0)
                        for idx, ts in enumerate(timestamps)
                        if idx < len(vols)
                        and datetime.fromtimestamp(int(ts), tz=TAIPEI_TZ).strftime("%Y-%m-%d")
                        == mkt_date_str
                    )
                )

            age_sec = max(5, int((datetime.now(tz=TAIPEI_TZ) - mkt_dt).total_seconds()))
            return inst.symbol, {
                "price": price,
                "open": day_open or price,
                "high": high_p,
                "low": low_p,
                "volume_lots": round((vol_raw or 0.0) / 1000.0, 1)
                if not inst.symbol.startswith("^")
                else (vol_raw or 0.0),
                "prev_close_yahoo": prev_day_last_close or _safe_float(meta.get("previousClose")),
                "mkt_date_str": mkt_date_str,
                "mkt_time_iso": mkt_time_iso,
                "age_sec": age_sec,
            }
        except Exception:
            return inst.symbol, None

    with ThreadPoolExecutor(max_workers=8) as pool:
        for sym, res_dict in pool.map(_one, targets):
            if res_dict is not None:
                out[sym] = res_dict

    return out, int((time.perf_counter() - t0) * 1000)


def ingest_twse_live_quotes_and_etf_nav(db: Session) -> int:
    """
    3-Tier Resilient Intraday & Post-Close Quote Engine:
      - Tier 1: Concurrent batched TWSE MIS (`getStockInfo.jsp` + `all_etf.txt` + `BWIBBU_ALL`) with official Referer.
      - Tier 2: Concurrent Yahoo Finance v8 Intraday 5m stream (`range=2d&interval=5m`) when TWSE MIS blocks cloud IPs.
      - Tier 3: DailyBarORM historical close fallback WITH strict monotonic timestamp protection (never overwrites a newer quote backwards!).
    """
    fetched_iso = _now_iso()
    inst_rows = db.scalars(select(InstrumentORM).where(InstrumentORM.is_active.is_(True))).all()

    etf_url = "https://mis.twse.com.tw/stock/data/all_etf.txt"
    val_url = "https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL"
    mis_keys = [i.twse_mis_key for i in inst_rows if i.twse_mis_key]
    mis_url = f"https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch={urllib.parse.quote('|'.join(mis_keys))}"

    twse_mis_headers = {
        "Referer": "https://mis.twse.com.tw/stock/fibest.jsp",
        "Accept": "application/json, text/javascript, */*; q=0.01",
        "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
        "Connection": "close",
    }

    def _safe_fetch(
        target_url: str, hdrs: Optional[Dict[str, str]] = None
    ) -> tuple[Optional[str], int, Optional[str]]:
        try:
            txt, ms = _http_get_text(target_url, timeout=3.8, extra_headers=hdrs)
            return txt, ms, None
        except Exception as exc:
            return None, 0, str(exc)

    with ThreadPoolExecutor(max_workers=3) as pool:
        fut_etf = pool.submit(_safe_fetch, etf_url, twse_mis_headers)
        fut_val = pool.submit(_safe_fetch, val_url, None)
        fut_mis = pool.submit(_safe_fetch, mis_url, twse_mis_headers)
        etf_txt, etf_ms, etf_err = fut_etf.result()
        val_txt, val_ms, val_err = fut_val.result()
        mis_txt, mis_ms, mis_err = fut_mis.result()

    # 1. Parse ETF iNAV & Premium/Discount
    etf_map: Dict[str, Dict[str, object]] = {}
    if etf_txt and not etf_err:
        try:
            etf_json = json.loads(etf_txt)
            for grp in etf_json.get("a1", []):
                for item in grp.get("msgArray", []):
                    code = str(item.get("a", "")).strip()
                    if code:
                        etf_map[code] = item
            log_lineage(
                db,
                job_name="etf_inav_sync",
                source_name="TWSE MIS ETF iNAV",
                endpoint=etf_url,
                symbol_scope="ALL_ETF",
                record_count=len(etf_map),
                quality_state="NORMAL",
                is_realtime=True,
                delay_seconds=15,
                latency_ms=etf_ms,
            )
        except Exception as exc:
            etf_err = str(exc)
    if etf_err:
        log_lineage(
            db,
            job_name="etf_inav_sync",
            source_name="TWSE MIS ETF iNAV",
            endpoint=etf_url,
            symbol_scope="ALL_ETF",
            record_count=0,
            quality_state="PARTIAL_SUCCESS",
            error_detail=etf_err,
        )

    # 2. Parse Valuation (PE / PB / Yield) from TWSE OpenAPI BWIBBU_ALL
    val_map: Dict[str, Dict[str, Optional[float]]] = {}
    if val_txt and not val_err:
        try:
            for item in json.loads(val_txt):
                c = str(item.get("Code", "")).strip()
                val_map[c] = {
                    "pe": _safe_float(item.get("PEratio")),
                    "pb": _safe_float(item.get("PBratio")),
                    "dy": _safe_float(item.get("DividendYield")),
                }
            log_lineage(
                db,
                job_name="valuation_sync",
                source_name="TWSE OpenAPI BWIBBU_ALL",
                endpoint=val_url,
                symbol_scope="TWSE_EQUITIES",
                record_count=len(val_map),
                quality_state="NORMAL",
                delay_seconds=86400,
                latency_ms=val_ms,
            )
        except Exception as exc:
            val_err = str(exc)
    if val_err:
        log_lineage(
            db,
            job_name="valuation_sync",
            source_name="TWSE OpenAPI BWIBBU_ALL",
            endpoint=val_url,
            symbol_scope="TWSE_EQUITIES",
            record_count=0,
            quality_state="PARTIAL_SUCCESS",
            error_detail=val_err,
        )

    # 3. Parse Single Batched TWSE MIS Quote Snapshot
    mis_by_code: Dict[str, Dict[str, object]] = {}
    if mis_txt and not mis_err:
        try:
            mis_json = json.loads(mis_txt)
            for row in mis_json.get("msgArray", []):
                code = str(row.get("c", "")).strip()
                if code == "t00":
                    mis_by_code["^TWII"] = row
                elif code == "o00":
                    mis_by_code["^TWOII"] = row
                elif code:
                    mis_by_code[code] = row
            log_lineage(
                db,
                job_name="mis_batch_quotes",
                source_name="TWSE MIS Batch Snapshot",
                endpoint=mis_url,
                symbol_scope=f"{len(mis_keys)}_SYMBOLS",
                record_count=len(mis_by_code),
                quality_state="NORMAL",
                is_realtime=False,
                delay_seconds=5,
                latency_ms=mis_ms,
            )
        except Exception as exc:
            mis_err = str(exc)
    if mis_err:
        log_lineage(
            db,
            job_name="mis_batch_quotes",
            source_name="TWSE MIS Batch Snapshot",
            endpoint=mis_url,
            symbol_scope="ALL",
            record_count=0,
            quality_state="PARTIAL_SUCCESS",
            error_detail=mis_err,
        )

    # Tier-2 Intraday Fallback: if TWSE MIS missed any active TW ticker (e.g. AWS IP rate-limited),
    # fetch live intraday 5m stream from Yahoo Finance v8 in parallel (<0.5s total)!
    tw_targets_missing_mis = [
        i for i in inst_rows if i.twse_mis_key and i.symbol not in mis_by_code
    ]
    yahoo_intraday_map: Dict[str, Dict[str, object]] = {}
    if tw_targets_missing_mis:
        yahoo_intraday_map, y_ms = _fetch_yahoo_intraday_quotes_batch(tw_targets_missing_mis)
        log_lineage(
            db,
            job_name="yahoo_intraday_quotes",
            source_name="Yahoo Finance Intraday 5m",
            endpoint="https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?range=2d&interval=5m",
            symbol_scope=f"{len(tw_targets_missing_mis)}_TW_SYMBOLS",
            record_count=len(yahoo_intraday_map),
            quality_state="NORMAL" if yahoo_intraday_map else "PARTIAL_SUCCESS",
            is_realtime=False,
            delay_seconds=900,
            latency_ms=y_ms,
        )

    updated = 0
    for inst in inst_rows:
        if not inst.twse_mis_key:
            continue
        sym = inst.symbol
        mis = mis_by_code.get(sym)
        y_intra = yahoo_intraday_map.get(sym)
        etf = etf_map.get(sym)
        val = val_map.get(sym, {})
        snap = db.get(QuoteSnapshotORM, sym)

        # Recent two DailyBarORM records for verified previous trading day close & Tier-3 fallback
        recent_bars = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.desc())
            .limit(2)
        ).all()

        latest_bar = recent_bars[0] if recent_bars else None
        prev_bar = recent_bars[1] if len(recent_bars) > 1 else None

        price: Optional[float] = None
        prev_close: Optional[float] = None
        open_p: Optional[float] = None
        high_p: Optional[float] = None
        low_p: Optional[float] = None
        vol: Optional[float] = None
        mkt_time_iso = fetched_iso
        src_name = "Daily Historical Close Fallback"
        delay_sec = 900
        q_state = "DELAYED"

        # Tier 1: TWSE MIS Live Batch
        if mis:
            prev_close = _safe_float(mis.get("y"))
            open_p = _safe_float(mis.get("o"))
            high_p = _safe_float(mis.get("h"))
            low_p = _safe_float(mis.get("l"))
            vol = _safe_float(mis.get("v"))  # lots in TWSE MIS
            z_price = _safe_float(mis.get("z"))
            if z_price is None:
                # Between 5-sec ticks, check best bid/ask or ETF market price
                bid_first = _safe_float(str(mis.get("b", "")).split("_")[0])
                ask_first = _safe_float(str(mis.get("a", "")).split("_")[0])
                if bid_first and ask_first:
                    z_price = round((bid_first + ask_first) / 2.0, 2)
                elif bid_first:
                    z_price = bid_first
                elif etf and _safe_float(etf.get("e")):
                    z_price = _safe_float(etf.get("e"))
                elif prev_close:
                    z_price = prev_close

            if z_price is not None:
                price = z_price
                src_name = "TWSE MIS Snapshot"
                delay_sec = 5
                q_state = "NORMAL"
                d_str = str(mis.get("d", ""))
                t_str = str(mis.get("t", ""))
                if len(d_str) == 8 and t_str:
                    mkt_time_iso = f"{d_str[:4]}-{d_str[4:6]}-{d_str[6:8]} {t_str}"

        # Tier 2: Yahoo Finance v8 Intraday 5m Stream (when TWSE MIS is unreachable/rate-limited)
        if price is None and y_intra is not None:
            y_date = str(y_intra["mkt_date_str"])
            price = float(y_intra["price"])  # type: ignore[arg-type]
            open_p = float(y_intra["open"])  # type: ignore[arg-type]
            high_p = float(y_intra["high"])  # type: ignore[arg-type]
            low_p = float(y_intra["low"])  # type: ignore[arg-type]
            vol = float(y_intra["volume_lots"])  # type: ignore[arg-type]
            mkt_time_iso = str(y_intra["mkt_time_iso"])
            if latest_bar and latest_bar.trade_date < y_date:
                prev_close = latest_bar.split_adj_close
            elif prev_bar and prev_bar.trade_date < y_date:
                prev_close = prev_bar.split_adj_close
            else:
                prev_close = _safe_float(y_intra.get("prev_close_yahoo"))
            age_s = int(y_intra.get("age_sec") or 900)  # type: ignore[arg-type]
            delay_sec = 60 if sym.startswith("^") and age_s <= 180 else min(1200, max(60, age_s))
            src_name = "Yahoo Finance Intraday Stream"
            q_state = "NORMAL" if delay_sec <= 120 else "DELAYED"

        # Tier 3: DailyBarORM Historical Close Fallback WITH Strict Monotonic Timestamp Guard
        if price is None and latest_bar is not None:
            existing_date = str(snap.market_time_iso)[:10] if (snap and snap.market_time_iso) else ""
            if snap is not None and existing_date > latest_bar.trade_date:
                # Never overwrite a newer intraday quote backwards to yesterday's daily bar!
                if val.get("pe") is not None:
                    snap.pe_ratio = val.get("pe")
                if val.get("pb") is not None:
                    snap.pb_ratio = val.get("pb")
                if val.get("dy") is not None:
                    snap.dividend_yield_pct = val.get("dy")
                continue
            price = latest_bar.split_adj_close
            prev_close = prev_bar.split_adj_close if prev_bar else latest_bar.split_adj_open
            open_p = latest_bar.split_adj_open
            high_p = latest_bar.split_adj_high
            low_p = latest_bar.split_adj_low
            vol = latest_bar.volume / 1000.0
            mkt_time_iso = latest_bar.trade_date

        if price is None:
            continue

        change_val = round(price - prev_close, 2) if prev_close else 0.0
        change_pct = round((change_val / prev_close) * 100.0, 2) if prev_close and prev_close > 0 else 0.0

        if snap is None:
            snap = QuoteSnapshotORM(
                symbol=sym,
                price=price,
                source_name=src_name,
                market_time_iso=mkt_time_iso,
                fetched_at_iso=fetched_iso,
            )
            db.add(snap)

        snap.price = round(price, 2)
        snap.prev_close = round(prev_close, 2) if prev_close else None
        snap.change_val = change_val
        snap.change_pct = change_pct
        snap.open_price = round(open_p, 2) if open_p else None
        snap.high_price = round(high_p, 2) if high_p else None
        snap.low_price = round(low_p, 2) if low_p else None
        snap.volume = vol
        snap.etf_inav = _safe_float(etf.get("f")) if etf else None
        snap.etf_premium_discount_pct = _safe_float(etf.get("g")) if etf else None
        snap.etf_units = _safe_float(etf.get("c")) if etf else None
        snap.etf_unit_change = _safe_float(etf.get("d")) if etf else None
        snap.pe_ratio = val.get("pe")
        snap.pb_ratio = val.get("pb")
        snap.dividend_yield_pct = val.get("dy")
        snap.source_name = src_name
        snap.is_realtime = delay_sec <= 15
        snap.delay_seconds = delay_sec
        snap.market_time_iso = mkt_time_iso
        snap.fetched_at_iso = fetched_iso
        snap.quality_state = q_state
        updated += 1

    db.commit()
    return updated


def ingest_institutional_flows_finmind(db: Session, symbols: Sequence[str], days_back: int = 35) -> int:
    start_dt = (datetime.now(tz=TAIPEI_TZ) - timedelta(days=days_back)).strftime("%Y-%m-%d")
    fetched_iso = _now_iso()
    total_saved = 0

    for sym in symbols:
        if sym.startswith("^"):
            continue
        url = (
            "https://api.finmindtrade.com/api/v4/data"
            f"?dataset=TaiwanStockInstitutionalInvestorsBuySell&data_id={urllib.parse.quote(sym)}&start_date={start_dt}"
        )
        try:
            txt, ms = _http_get_text(url, timeout=15.0)
            payload = json.loads(txt)
            rows = payload.get("data") or []
        except Exception as exc:
            log_lineage(
                db,
                job_name="inst_flow_sync",
                source_name="FinMind API v4",
                endpoint=url,
                symbol_scope=sym,
                record_count=0,
                quality_state="PARTIAL_SUCCESS",
                error_detail=str(exc),
            )
            continue

        if not rows:
            continue

        by_date: Dict[str, Dict[str, float]] = {}
        for r in rows:
            d = str(r.get("date", ""))
            if not d:
                continue
            bucket = by_date.setdefault(d, {"foreign": 0.0, "trust": 0.0, "dealer": 0.0})
            net = float(r.get("buy") or 0.0) - float(r.get("sell") or 0.0)
            name = str(r.get("name", ""))
            if "Foreign" in name:
                bucket["foreign"] += net
            elif "Investment_Trust" in name:
                bucket["trust"] += net
            elif "Dealer" in name:
                bucket["dealer"] += net

        flow_objs = []
        for d, vals in sorted(by_date.items()):
            tot = vals["foreign"] + vals["trust"] + vals["dealer"]
            flow_objs.append(
                InstitutionalFlowORM(
                    symbol=sym,
                    trade_date=d,
                    foreign_net_shares=vals["foreign"],
                    trust_net_shares=vals["trust"],
                    dealer_net_shares=vals["dealer"],
                    total_net_shares=tot,
                    source_name="FinMind Institutional v4",
                    published_at_iso=f"{d}T16:30:00+08:00",
                    fetched_at_iso=fetched_iso,
                )
            )
            total_saved += 1
        # Bulk replace (1 DELETE + 1 batched INSERT per symbol) instead of one
        # SELECT+INSERT round-trip per row via db.merge, which hammered the cloud DB.
        if flow_objs:
            db.execute(
                delete(InstitutionalFlowORM).where(
                    InstitutionalFlowORM.symbol == sym,
                    InstitutionalFlowORM.trade_date.in_(list(by_date.keys())),
                )
            )
            db.add_all(flow_objs)

        log_lineage(
            db,
            job_name="inst_flow_sync",
            source_name="FinMind Institutional v4",
            endpoint=url,
            symbol_scope=sym,
            record_count=len(by_date),
            quality_state="NORMAL",
            delay_seconds=3600,
            latency_ms=ms,
        )
    db.commit()
    return total_saved


def ingest_margin_short_history_finmind(db: Session, symbols: Sequence[str], days_back: int = 730) -> int:
    """
    Backfill TWSE dual-track short balances ($0 FinMind API v4):
      1. Retail Margin/Short (`TaiwanStockMarginPurchaseShortSale`) -> margin_balance_lots, short_balance_lots
      2. Institutional SBL Short (`TaiwanStockSecuritiesLending`) -> sbl_balance_lots, sbl_change_lots
    Separating retail margin from institutional SBL prevents semantic distortion per TEJ methodology!
    """
    start_dt = (datetime.now(tz=TAIPEI_TZ) - timedelta(days=days_back)).strftime("%Y-%m-%d")
    fetched_iso = _now_iso()
    total_saved = 0

    for sym in symbols:
        if sym.startswith("^"):
            continue
        url_m = (
            "https://api.finmindtrade.com/api/v4/data"
            f"?dataset=TaiwanStockMarginPurchaseShortSale&data_id={urllib.parse.quote(sym)}&start_date={start_dt}"
        )
        m_rows: List[Dict[str, object]] = []
        try:
            txt, _ = _http_get_text(url_m, timeout=15.0)
            m_rows = json.loads(txt).get("data") or []
        except Exception:
            m_rows = []

        url_sbl = (
            "https://api.finmindtrade.com/api/v4/data"
            f"?dataset=TaiwanStockMarginShortSaleSuspension&data_id={urllib.parse.quote(sym)}"
        )
        # Institutional Securities Lending & Borrowing (借券賣出 / SBL short)
        url_sbl = (
            "https://api.finmindtrade.com/api/v4/data"
            f"?dataset=TaiwanStockSecuritiesLending&data_id={urllib.parse.quote(sym)}&start_date={start_dt}"
        )
        sbl_by_date: Dict[str, Tuple[float, float]] = {}
        try:
            txt_s, _ = _http_get_text(url_sbl, timeout=15.0)
            s_rows = json.loads(txt_s).get("data") or []
            prev_bal: Optional[float] = None
            for sr in sorted(s_rows, key=lambda x: str(x.get("date", ""))):
                dt_s = str(sr.get("date", ""))
                if not dt_s:
                    continue
                # FinMind TaiwanStockSecuritiesLending volume/balance fields vary; safely aggregate shares -> lots (/1000)
                bal_raw = (
                    _safe_float(sr.get("volume"))
                    or _safe_float(sr.get("SecuritiesLendingBalance"))
                    or _safe_float(sr.get("balance"))
                )
                if bal_raw is None:
                    continue
                bal_lots = round(bal_raw / 1000.0, 2) if bal_raw > 50000 else round(bal_raw, 2)
                prev_lots = bal_lots if prev_bal is None else prev_bal
                sbl_by_date[dt_s] = (bal_lots, round(bal_lots - prev_lots, 2))
                prev_bal = bal_lots
        except Exception:
            pass

        if not m_rows:
            continue

        margin_objs: Dict[str, MarginShortORM] = {}
        for r in m_rows:
            d = str(r.get("date", ""))
            if not d:
                continue
            m_prev = _safe_float(r.get("MarginPurchaseYesterdayBalance")) or 0.0
            m_curr = _safe_float(r.get("MarginPurchaseTodayBalance")) or 0.0
            s_prev = _safe_float(r.get("ShortSaleYesterdayBalance")) or 0.0
            s_curr = _safe_float(r.get("ShortSaleTodayBalance")) or 0.0
            ratio = round((s_curr / m_curr) * 100.0, 2) if m_curr > 0 else 0.0
            sbl_pair = sbl_by_date.get(d)
            margin_objs[d] = MarginShortORM(
                symbol=sym,
                trade_date=d,
                margin_balance_lots=m_curr,
                margin_change_lots=round(m_curr - m_prev, 1),
                short_balance_lots=s_curr,
                short_change_lots=round(s_curr - s_prev, 1),
                short_margin_ratio_pct=ratio,
                sbl_balance_lots=sbl_pair[0] if sbl_pair else None,
                sbl_change_lots=sbl_pair[1] if sbl_pair else None,
                source_name="FinMind Margin+SBL v4",
                fetched_at_iso=fetched_iso,
            )
        if margin_objs:
            date_keys = list(margin_objs.keys())
            for i in range(0, len(date_keys), 400):
                db.execute(
                    delete(MarginShortORM).where(
                        MarginShortORM.symbol == sym,
                        MarginShortORM.trade_date.in_(date_keys[i : i + 400]),
                    )
                )
            db.add_all(list(margin_objs.values()))
            total_saved += len(margin_objs)
        db.commit()

    db.commit()
    return total_saved


def backfill_global_macro_2y(db: Session, range_str: str = "2y") -> Dict[str, int]:
    """Ensure all global macro & peer symbols (`^SOX`, `TSM`, `^VIX`, `^TNX`, `TWD=X`, etc.) have 2y+ history."""
    insts = db.scalars(
        select(InstrumentORM).where(
            InstrumentORM.is_active.is_(True),
            InstrumentORM.category.like("GLOBAL_%"),
        )
    ).all()
    counts: Dict[str, int] = {}
    for inst in insts:
        cnt = ingest_yahoo_daily_and_actions(db, inst.symbol, inst.yahoo_symbol, range_str=range_str)
        counts[inst.symbol] = cnt
    return counts


def backfill_historical_macro_and_chips(db: Session, days_back: int = 730) -> Dict[str, object]:
    """
    One-shot $0 historical data upgrade:
      1. Global macro & cross-border semiconductor peers -> 2y daily OHLCV (500+ bars)
      2. TWSE institutional flows (`T86` / FinMind) -> 2y daily history
      3. TWSE dual-track margin/short + institutional SBL -> 2y daily history
    """
    macro_counts = backfill_global_macro_2y(db, range_str="2y")
    tw_syms = [
        r.symbol
        for r in db.scalars(
            select(InstrumentORM).where(
                InstrumentORM.is_active.is_(True),
                ~InstrumentORM.category.like("GLOBAL_%"),
                ~InstrumentORM.symbol.like("^%"),
            )
        ).all()
    ]
    inst_saved = ingest_institutional_flows_finmind(db, tw_syms, days_back=days_back)
    margin_saved = ingest_margin_short_history_finmind(db, tw_syms, days_back=days_back)
    return {
        "macro_symbols_synced": len([k for k, v in macro_counts.items() if v > 0]),
        "macro_bars_by_symbol": macro_counts,
        "institutional_flow_rows_saved": inst_saved,
        "margin_sbl_rows_saved": margin_saved,
    }


def ingest_tdcc_shareholder_distribution(db: Session) -> int:
    url = "https://smart.tdcc.com.tw/opendata/getOD.ashx?id=1-5"
    fetched_iso = _now_iso()
    target_syms = {i.symbol for i in INSTRUMENTS if not i.symbol.startswith("^")}

    try:
        txt, ms = _http_get_text(url, timeout=20.0)
    except Exception as exc:
        log_lineage(
            db,
            job_name="tdcc_holders_sync",
            source_name="TDCC OpenData 1-5",
            endpoint=url,
            symbol_scope="ALL_TW",
            record_count=0,
            quality_state="PARTIAL_SUCCESS",
            error_detail=str(exc),
        )
        db.commit()
        return 0

    agg: Dict[str, Dict[str, float]] = {}
    data_date_str = ""
    for line in txt.splitlines()[1:]:
        parts = line.strip().split(",")
        if len(parts) < 6:
            continue
        raw_dt, code, lvl_str, cnt_str, _shares, pct_str = (
            parts[0].strip(),
            parts[1].strip(),
            parts[2].strip(),
            parts[3].strip(),
            parts[4].strip(),
            parts[5].strip(),
        )
        if code not in target_syms:
            continue
        if len(raw_dt) == 8:
            data_date_str = f"{raw_dt[:4]}-{raw_dt[4:6]}-{raw_dt[6:8]}"
        else:
            data_date_str = raw_dt

        entry = agg.setdefault(
            code, {"holders": 0.0, "whale400": 0.0, "whale1000": 0.0, "retail10": 0.0}
        )
        try:
            lvl = int(lvl_str)
            cnt = int(cnt_str)
            pct = float(pct_str)
        except ValueError:
            continue

        if lvl == 17:
            entry["holders"] = cnt
        elif lvl in (1, 2, 3):
            entry["retail10"] += pct
        elif lvl in (12, 13, 14, 15):
            entry["whale400"] += pct
            if lvl == 15:
                entry["whale1000"] += pct

    if data_date_str:
        db.execute(delete(TdccHoldingORM).where(TdccHoldingORM.data_date == data_date_str))

    saved = 0
    for code, vals in agg.items():
        db.add(
            TdccHoldingORM(
                symbol=code,
                data_date=data_date_str or fetched_iso[:10],
                total_holders=int(vals["holders"]),
                whale_400_pct=round(vals["whale400"], 2),
                whale_1000_pct=round(vals["whale1000"], 2),
                retail_under_10_pct=round(vals["retail10"], 2),
                source_name="TDCC Weekly OpenData",
                fetched_at_iso=fetched_iso,
            )
        )
        saved += 1

    log_lineage(
        db,
        job_name="tdcc_holders_sync",
        source_name="TDCC Weekly OpenData",
        endpoint=url,
        symbol_scope=f"{saved}_SYMBOLS",
        record_count=saved,
        quality_state="NORMAL",
        delay_seconds=86400,
        latency_ms=ms,
        event_at_iso=data_date_str,
    )
    db.commit()
    return saved


def sync_incremental_daily_bars_and_flows(db: Session, force: bool = False) -> Dict[str, int]:
    """
    Ensure DailyBarORM (3-track split/dividend adjusted K-lines), 60m IntradayBarORM,
    and InstitutionalFlowORM stay automatically up to date every trading day without manual intervention.
    """
    now_tpe = datetime.now(tz=TAIPEI_TZ)
    today_iso = now_tpe.date().isoformat()
    insts = db.scalars(
        select(InstrumentORM).where(
            InstrumentORM.is_active.is_(True),
            ~InstrumentORM.category.like("GLOBAL_%"),
        )
    ).all()

    latest_0050_date = db.scalar(
        select(DailyBarORM.trade_date)
        .where(DailyBarORM.symbol == "0050")
        .order_by(DailyBarORM.trade_date.desc())
        .limit(1)
    )
    from app.core.market_clock import is_twse_trading_day

    need_daily_settlement = force or (
        is_twse_trading_day(now_tpe.date())
        and now_tpe.hour >= 14
        and (not latest_0050_date or latest_0050_date < today_iso)
    )

    daily_synced = 0
    if need_daily_settlement:
        for inst in insts:
            daily_synced += ingest_yahoo_daily_and_actions(db, inst.symbol, inst.yahoo_symbol, "2y")

    intraday_synced = 0
    for sym in ("0050", "2330", "^TWII"):
        found = db.get(InstrumentORM, sym)
        if found:
            intraday_synced += ingest_intraday_60m(db, found.symbol, found.yahoo_symbol)

    # Backfill any TW equity/ETF missing institutional flows, or refresh all post-16:30 settlement
    existing_flow_syms = set(
        db.scalars(select(InstitutionalFlowORM.symbol).distinct()).all()
    )
    tw_non_index = [i.symbol for i in insts if not i.symbol.startswith("^")]
    missing_flow_syms = [s for s in tw_non_index if s not in existing_flow_syms]
    flow_targets = tw_non_index if (force or (need_daily_settlement and now_tpe.hour >= 16)) else missing_flow_syms[:8]
    flows_synced = ingest_institutional_flows_finmind(db, flow_targets, days_back=35) if flow_targets else 0

    rev_synced = ingest_monthly_revenues(db)
    margin_synced = ingest_margin_and_short(db)

    return {
        "daily_bars_synced": daily_synced,
        "intraday_bars_synced": intraday_synced,
        "institutional_flows_synced": flows_synced,
        "monthly_revenues_synced": rev_synced,
        "margin_short_synced": margin_synced,
    }


def ingest_monthly_revenues(db: Session) -> int:
    """
    Ingest Taiwan listed company monthly revenue YoY / MoM from TWSE OpenAPI (`t187ap05_L`).
    Single batched public JSON covering all TWSE listed companies ($0 free, zero API key).
    """
    url = "https://openapi.twse.com.tw/v1/opendata/t187ap05_L"
    fetched_iso = _now_iso()
    active_syms = {
        r.symbol
        for r in db.scalars(select(InstrumentORM).where(InstrumentORM.is_active.is_(True))).all()
    }
    saved = 0
    try:
        txt, ms = _http_get_text(url, timeout=6.0)
        rows = json.loads(txt)
        for item in rows:
            sym = str(item.get("公司代號", "")).strip()
            if not sym or sym not in active_syms:
                continue
            raw_ym = str(item.get("資料年月", "")).strip()  # e.g. "11310" (ROC YYYMM)
            if len(raw_ym) >= 5 and raw_ym[:-2].isdigit() and raw_ym[-2:].isdigit():
                ad_year = int(raw_ym[:-2]) + 1911
                ym = f"{ad_year:04d}-{int(raw_ym[-2:]):02d}"
            else:
                ym = fetched_iso[:7]
            rev_k = _safe_float(item.get("營業收入-當月營收")) or 0.0
            mom = _safe_float(item.get("營業收入-上月比較增減(%)"))
            yoy = _safe_float(item.get("營業收入-去年同月增減(%)"))
            cum_yoy = _safe_float(item.get("累計營業收入-前期比較增減(%)"))
            db.merge(
                MonthlyRevenueORM(
                    symbol=sym,
                    revenue_ym=ym,
                    revenue_ntd_k=rev_k,
                    mom_pct=round(mom, 2) if mom is not None else None,
                    yoy_pct=round(yoy, 2) if yoy is not None else None,
                    cum_yoy_pct=round(cum_yoy, 2) if cum_yoy is not None else None,
                    source_name="TWSE OpenAPI t187ap05_L",
                    fetched_at_iso=fetched_iso,
                )
            )
            saved += 1
        db.commit()
        log_lineage(
            db,
            job_name="monthly_revenue_sync",
            source_name="TWSE OpenAPI t187ap05_L",
            endpoint=url,
            symbol_scope="TWSE_EQUITIES",
            record_count=saved,
            quality_state="NORMAL",
            latency_ms=ms,
        )
    except Exception as exc:
        log_lineage(
            db,
            job_name="monthly_revenue_sync",
            source_name="TWSE OpenAPI t187ap05_L",
            endpoint=url,
            symbol_scope="TWSE_EQUITIES",
            record_count=0,
            quality_state="PARTIAL_SUCCESS",
            error_detail=str(exc),
        )
    return saved


def ingest_margin_and_short(db: Session) -> int:
    """
    Ingest Taiwan stock & ETF daily margin balance and short-sale positioning from
    TWSE OpenAPI (`MI_MARGN`) in one batched public JSON call ($0 free).
    """
    url = "https://openapi.twse.com.tw/v1/exchangeReport/MI_MARGN"
    fetched_iso = _now_iso()
    trade_date = fetched_iso[:10]
    active_syms = {
        r.symbol
        for r in db.scalars(select(InstrumentORM).where(InstrumentORM.is_active.is_(True))).all()
    }
    saved = 0
    try:
        txt, ms = _http_get_text(url, timeout=6.0)
        rows = json.loads(txt)
        for item in rows:
            sym = str(item.get("股票代號") or item.get("Code") or "").strip()
            if not sym or sym not in active_syms:
                continue
            m_prev = _safe_float(item.get("融資前日餘額")) or 0.0
            m_curr = _safe_float(item.get("融資今日餘額")) or 0.0
            s_prev = _safe_float(item.get("融券前日餘額")) or 0.0
            s_curr = _safe_float(item.get("融券今日餘額")) or 0.0
            ratio = round((s_curr / m_curr) * 100.0, 2) if m_curr > 0 else 0.0
            db.merge(
                MarginShortORM(
                    symbol=sym,
                    trade_date=trade_date,
                    margin_balance_lots=m_curr,
                    margin_change_lots=round(m_curr - m_prev, 1),
                    short_balance_lots=s_curr,
                    short_change_lots=round(s_curr - s_prev, 1),
                    short_margin_ratio_pct=ratio,
                    source_name="TWSE OpenAPI MI_MARGN",
                    fetched_at_iso=fetched_iso,
                )
            )
            saved += 1
        db.commit()
        log_lineage(
            db,
            job_name="margin_short_sync",
            source_name="TWSE OpenAPI MI_MARGN",
            endpoint=url,
            symbol_scope="TWSE_ALL",
            record_count=saved,
            quality_state="NORMAL",
            latency_ms=ms,
        )
    except Exception as exc:
        log_lineage(
            db,
            job_name="margin_short_sync",
            source_name="TWSE OpenAPI MI_MARGN",
            endpoint=url,
            symbol_scope="TWSE_ALL",
            record_count=0,
            quality_state="PARTIAL_SUCCESS",
            error_detail=str(exc),
        )
    return saved


def run_full_p2_bootstrap(db: Session) -> Dict[str, int]:
    seed_instruments(db)
    insts = db.scalars(select(InstrumentORM).where(InstrumentORM.is_active.is_(True))).all()

    daily_bars_total = 0
    intraday_total = 0
    for inst in insts:
        daily_bars_total += ingest_yahoo_daily_and_actions(db, inst.symbol, inst.yahoo_symbol, "2y")

    # Sync 60m intraday for core benchmark + flagship tickers
    for sym in ("0050", "2330", "^TWII", "00981A", "009816", "00631L", "2454", "2317"):
        found = db.get(InstrumentORM, sym)
        if found:
            intraday_total += ingest_intraday_60m(db, found.symbol, found.yahoo_symbol)

    quotes_updated = ingest_twse_live_quotes_and_etf_nav(db)
    tw_non_index = [i.symbol for i in insts if not i.symbol.startswith("^") and not i.category.startswith("GLOBAL")]
    inst_flows = ingest_institutional_flows_finmind(
        db,
        tw_non_index,
        days_back=35,
    )
    tdcc_saved = ingest_tdcc_shareholder_distribution(db)

    return {
        "instruments": len(insts),
        "daily_bars": daily_bars_total,
        "intraday_60m_bars": intraday_total,
        "live_quotes": quotes_updated,
        "institutional_flow_rows": inst_flows,
        "tdcc_records": tdcc_saved,
    }
