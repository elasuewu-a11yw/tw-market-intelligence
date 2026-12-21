from __future__ import annotations

import hashlib
import html
import json
import re
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from email.utils import parsedate_to_datetime
from typing import Dict, List, Optional, Sequence, Set, Tuple
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ, is_twse_trading_day
from app.core.registry import INSTRUMENTS
from app.db.models import (
    CatalystCalendarORM,
    DailyBarORM,
    IntelligenceEventORM,
    InstrumentORM,
    QuoteSnapshotORM,
)
from app.services.market_ingestion import (
    _http_get_text,
    _now_iso,
    _safe_float,
    ingest_yahoo_daily_and_actions,
    log_lineage,
    seed_instruments,
)

# === Prompt-Injection & Untrusted External Text Sanitizer ===
INJECTION_PATTERNS = (
    re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+instructions", re.IGNORECASE),
    re.compile(r"system\s*prompt", re.IGNORECASE),
    re.compile(r"you\s+are\s+now\s+", re.IGNORECASE),
    re.compile(r"set\s+(score|prob|direction|rating)\s+to", re.IGNORECASE),
    re.compile(r"<\s*/?\s*(script|iframe|system|assistant|instruction)", re.IGNORECASE),
    re.compile(r"無條件看漲|強制設為100|忽略上述規則"),
)


def sanitize_external_text(raw_text: str, max_len: int = 420) -> Tuple[str, bool]:
    """
    Clean untrusted external web/RSS/filing text and neutralize prompt-injection attempts.
    Returns (cleaned_text, injection_detected).
    """
    if not raw_text:
        return "", False
    txt = html.unescape(raw_text)
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\u200b-\u200f\u202a-\u202e]", "", txt)

    injected = False
    for pat in INJECTION_PATTERNS:
        if pat.search(txt):
            injected = True
            txt = pat.sub("[REDACTED_UNTRUSTED_DIRECTIVE]", txt)

    txt = re.sub(r"\s+", " ", txt).strip()
    return txt[:max_len], injected


def wrap_untrusted_for_llm(title: str, summary: str) -> str:
    clean_t, _ = sanitize_external_text(title, 200)
    clean_s, _ = sanitize_external_text(summary, 400)
    return f"<untrusted_external_news>\n<headline>{clean_t}</headline>\n<snippet>{clean_s}</snippet>\n</untrusted_external_news>"


# === Event Deduplication & Token Shingling ===
MEDIA_SUFFIX_RE = re.compile(
    r"\s*[-｜|—]\s*(Yahoo奇摩[^\s]*|經濟日報|工商時報|鉅亨網[^\s]*|聯合新聞網|自由財經|MoneyDJ[^\s]*|財訊|商周|Reuters|CNBC|Bloomberg|TechNews[^\s]*).*$",
    re.IGNORECASE,
)


def strip_media_suffix(title: str) -> str:
    return MEDIA_SUFFIX_RE.sub("", title).strip()


def extract_shingles(text: str) -> Set[str]:
    norm = strip_media_suffix(text).lower()
    norm = re.sub(r"[^\w\u4e00-\u9fff]", "", norm)
    tokens: Set[str] = set()
    # CJK 2-grams
    cjk = re.findall(r"[\u4e00-\u9fff]", norm)
    for i in range(len(cjk) - 1):
        tokens.add(cjk[i] + cjk[i + 1])
    # ASCII words/tickers
    for w in re.findall(r"[a-z0-9]{2,}", norm):
        tokens.add(w)
    return tokens


def jaccard_similarity(a: Set[str], b: Set[str]) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    union = len(a | b)
    return inter / union if union > 0 else 0.0


def compute_cluster_hash(title: str) -> str:
    core = strip_media_suffix(title).lower()
    core = re.sub(r"[^\w\u4e00-\u9fff]", "", core)[:48]
    return hashlib.sha1(core.encode("utf-8")).hexdigest()[:20]


# === 3-Tier Supply-Chain Mapping & Deterministic Lexicon Engine ===
SUPPLY_CHAIN_RULES: tuple[tuple[tuple[str, ...], str, str, tuple[str, ...]], ...] = (
    (
        ("台積電", "tsmc", "2330", "cowos", "先進製程", "2奈米", "3奈米", "晶圓代工", "adr"),
        "TICKER",
        "半導體",
        ("2330", "0050", "006208", "00981A", "009816", "00631L"),
    ),
    (
        ("聯發科", "2454", "天璣", "asic"),
        "TICKER",
        "半導體",
        ("2454", "0050", "00981A", "009816"),
    ),
    (
        ("聯電", "2303", "成熟製程"),
        "TICKER",
        "半導體",
        ("2303", "0056", "00878", "00919"),
    ),
    (
        ("記憶體", "dram", "hbm", "nand", "nor", "華邦電", "2344", "美光", "海力士"),
        "SECTOR",
        "記憶體",
        ("2344",),
    ),
    (
        ("輝達", "nvidia", "nvda", "gb200", "gb300", "blackwell", "rubin", "ai伺服器", "鴻海", "廣達", "緯創", "2317", "2382", "3231"),
        "SECTOR",
        "AI伺服器",
        ("2317", "2382", "3231", "2308", "2330", "00981A"),
    ),
    (
        ("台達電", "2308", "液冷", "散熱", "電源供應", "bbu"),
        "SECTOR",
        "電源及散熱",
        ("2308", "2317", "2382", "00981A"),
    ),
    (
        ("長榮", "2603", "貨櫃", "運價", "scfi", "紅海", "航運"),
        "SECTOR",
        "航運",
        ("2603", "0056", "00919"),
    ),
    (
        ("中鋼", "2002", "鋼價", "鐵礦", "鋼鐵"),
        "SECTOR",
        "鋼鐵原物料",
        ("2002",),
    ),
    (
        ("富邦金", "中信金", "2881", "2891", "金控", "壽險", "淨利差"),
        "SECTOR",
        "金融",
        ("2881", "2891", "00878", "0050"),
    ),
    (
        ("高股息", "0056", "00878", "00919", "配息", "除息", "換股"),
        "SECTOR",
        "ETF與籌碼",
        ("0056", "00878", "00919"),
    ),
    (
        ("0050", "006208", "00981a", "009816", "00631l", "外資", "台股", "加權"),
        "GLOBAL_MACRO",
        "台股大盤",
        ("0050", "006208", "009816", "00631L"),
    ),
    (
        ("聯準會", "fed", "fomc", "降息", "升息", "通膨", "cpi", "pce", "非農", "美債", "殖利率", "匯率"),
        "GLOBAL_MACRO",
        "總經央行",
        ("0050", "00679B", "2881", "2891", "2330"),
    ),
    (
        ("關稅", "tariff", "出口管制", "晶片禁令", "制裁", "地緣", "台海", "中東", "油價", "opec"),
        "GLOBAL_MACRO",
        "國際地緣與關稅",
        ("0050", "2330", "2317", "2382", "2603", "00631L"),
    ),
)

BULLISH_WORDS = (
    "創高", "大漲", "勁揚", "買超", "調升", "優於預期", "擴產", "滿載", "成長", "利多",
    "突破", "反彈", "新高", "追單", "大增", "加碼", "降息", "強勁", "受惠", "上修",
)
BEARISH_WORDS = (
    "重挫", "大跌", "賣超", "調降", "不如預期", "砍單", "衰退", "利空", "跌破", "修正",
    "關稅", "禁令", "管制", "裁員", "違約", "通膨升溫", "下修", "疲軟", "縮水", "警告",
)


# === Primary Ticker Headline Matcher & Source Link Classifier (VNext P0) ===
HEADLINE_TICKER_PATTERNS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("0050", ("0050", "元大台灣50", "台灣50")),
    ("006208", ("006208", "富邦台50")),
    ("0056", ("0056", "元大高股息")),
    ("00878", ("00878", "國泰永續高股息")),
    ("00919", ("00919", "群益台灣精選高息")),
    ("00981A", ("00981a", "統一台股增長")),
    ("009816", ("009816", "凱基台灣top50")),
    ("00631L", ("00631l", "台灣50正2", "元大台灣50正2")),
    ("00679B", ("00679b", "元大美債20年")),
    ("2330", ("2330", "台積電", "tsmc")),
    ("2317", ("2317", "鴻海")),
    ("2454", ("2454", "聯發科")),
    ("2303", ("2303", "聯電")),
    ("2308", ("2308", "台達電")),
    ("2382", ("2382", "廣達")),
    ("3231", ("3231", "緯創")),
    ("2344", ("2344", "華邦電")),
    ("2002", ("2002", "中鋼")),
    ("2603", ("2603", "長榮")),
    ("2881", ("2881", "富邦金")),
    ("2891", ("2891", "中信金")),
)

MOPS_CODE_RE = re.compile(r"[（(]([0-9A-Za-z]{4,6})[)）]")


def extract_primary_symbol_from_headline(title: str) -> Optional[str]:
    """
    Scan the headline left-to-right so explicit company filings or named stocks
    (e.g. '【重訊】緯創(3231)：...') always bind primary_symbol='3231' rather than
    defaulting to the first peer in a shared sector list ('2317')!
    """
    if not title:
        return None
    m = MOPS_CODE_RE.search(title)
    if m:
        code = m.group(1).upper()
        known = {i.symbol.upper(): i.symbol for i in INSTRUMENTS}
        if code in known:
            return known[code]
        return code

    tl = title.lower()
    best_pos: Optional[int] = None
    best_sym: Optional[str] = None
    for sym, aliases in HEADLINE_TICKER_PATTERNS:
        for al in aliases:
            pos = tl.find(al)
            if pos != -1 and (best_pos is None or pos < best_pos):
                # Avoid false match: 長榮航 (2618 EVA Air) / 長榮鋼 (2211) != 長榮海運 (2603)
                if sym == "2603" and al == "長榮":
                    suffix = tl[pos + len(al) : pos + len(al) + 1]
                    if suffix in ("航", "鋼"):
                        continue
                best_pos = pos
                best_sym = sym
    return best_sym


def classify_source_url_type(url: str, evidence_tier: str) -> str:
    """
    Distinguish direct official document links vs official portal entry vs media/RSS article links.
    """
    u = (url or "").strip().lower()
    if "mops" in u:
        # Root portal or general query page without specific document parameters -> SOURCE_PORTAL
        if u.rstrip("/") in ("https://mops.twse.com.tw", "https://mopsov.twse.com.tw", "https://mops.twse.com.tw/mops/web/t05st01"):
            return "SOURCE_PORTAL"
        return "OFFICIAL_DIRECT"
    if evidence_tier == "VERIFIED_FACT":
        return "OFFICIAL_DIRECT" if ("twse.com.tw/" in u and len(u) > 32) else "SOURCE_PORTAL"
    if "news.google.com/rss/" in u:
        return "MEDIA_REDIRECT"
    return "MEDIA_DIRECT"


def classify_event_structured(
    title: str,
    summary: str,
    evidence_tier: str,
    price_chg_map: Dict[str, Tuple[float, float]],
    forced_symbol: str = "",
) -> Dict[str, object]:
    text_lower = f"{title} {summary}".lower()

    matched_layer = "GLOBAL_MACRO"
    matched_cat = "全球財經"
    affected: List[str] = []
    sectors: List[str] = []

    headline_primary = forced_symbol.strip().upper() or extract_primary_symbol_from_headline(title)

    for keywords, layer, cat, syms in SUPPLY_CHAIN_RULES:
        if any(k in text_lower for k in keywords):
            if matched_cat == "全球財經":
                matched_layer = "TICKER" if headline_primary else layer
                matched_cat = cat
            if cat not in sectors:
                sectors.append(cat)
            for s in syms:
                if s not in affected:
                    affected.append(s)

    if headline_primary:
        matched_layer = "TICKER"
        affected = [headline_primary] + [s for s in affected if s != headline_primary]

    if not affected:
        affected = ["0050"]
        sectors = ["台股大盤"]

    primary_symbol = headline_primary or affected[0]

    bull_hits = sum(1 for w in BULLISH_WORDS if w in text_lower)
    bear_hits = sum(1 for w in BEARISH_WORDS if w in text_lower)

    # Company clarification filings ("澄清媒體報導") default to NEUTRAL unless bearish risk signals dominate
    if ("澄清" in text_lower or "澄清媒體" in text_lower) and bear_hits <= bull_hits:
        direction = "NEUTRAL"
        mag = 2
    elif bull_hits > bear_hits:
        direction = "BULLISH"
        mag = min(5, 2 + bull_hits)
    elif bear_hits > bull_hits:
        direction = "BEARISH"
        mag = min(5, 2 + bear_hits)
    else:
        direction = "NEUTRAL"
        mag = 2

    if evidence_tier == "VERIFIED_FACT":
        cred = 95
        mag = max(mag, 3)
    elif evidence_tier == "MEDIA_REPORT":
        cred = 78
    else:
        cred = 62

    # Priced-in vs incremental expectation check against actual market reaction
    lead_sym = affected[0]
    day_chg, ret_5d = price_chg_map.get(lead_sym, (0.0, 0.0))
    priced_in = "INCREMENTAL_CATALYST"
    if direction == "BULLISH":
        if ret_5d > 4.5 and day_chg < 0.25:
            priced_in = "PARTIALLY_PRICED_IN"
        elif day_chg < -1.5:
            priced_in = "CONTRARIAN_DIVERGENCE"
    elif direction == "BEARISH":
        if ret_5d < -4.5 and day_chg > -0.25:
            priced_in = "PARTIALLY_PRICED_IN"
        elif day_chg > 1.5:
            priced_in = "CONTRARIAN_DIVERGENCE"

    importance = round(min(99.0, cred * 0.45 + mag * 10.5 + len(affected) * 1.5), 1)
    horizon = "1D" if matched_layer == "TICKER" else ("1D-5D" if matched_layer == "SECTOR" else "5D-20D")

    return {
        "layer": matched_layer,
        "category_zh": matched_cat,
        "primary_symbol": primary_symbol,
        "affected_symbols": affected[:6],
        "related_sectors": sectors[:3],
        "impact_direction": direction,
        "impact_magnitude": mag,
        "impact_horizon": horizon,
        "credibility_score": cred,
        "priced_in_status": priced_in,
        "importance_score": importance,
    }


def _build_price_reaction_map(db: Session) -> Dict[str, Tuple[float, float]]:
    snaps = {s.symbol: (s.change_pct or 0.0) for s in db.scalars(select(QuoteSnapshotORM)).all()}
    out: Dict[str, Tuple[float, float]] = {}
    for sym, day_chg in snaps.items():
        bars = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.desc())
            .limit(6)
        ).all()
        if len(bars) >= 2 and bars[-1].split_adj_close > 0:
            ret_5d = ((bars[0].split_adj_close / bars[-1].split_adj_close) - 1.0) * 100.0
        else:
            ret_5d = 0.0
        out[sym] = (day_chg, ret_5d)
    return out


def ingest_global_markets(db: Session) -> Dict[str, int]:
    seed_instruments(db)
    global_insts = db.scalars(
        select(InstrumentORM).where(InstrumentORM.category.like("GLOBAL_%"))
    ).all()

    fetched_iso = _now_iso()
    bars_saved = 0
    quotes_saved = 0

    for inst in global_insts:
        bars_saved += ingest_yahoo_daily_and_actions(db, inst.symbol, inst.yahoo_symbol, "1y")
        url = (
            f"https://query1.finance.yahoo.com/v8/finance/chart/"
            f"{urllib.parse.quote(inst.yahoo_symbol)}?range=5d&interval=1d"
        )
        try:
            txt, _ms = _http_get_text(url, timeout=10.0)
            res = json.loads(txt)["chart"]["result"][0]
            meta = res.get("meta") or {}
            price = _safe_float(meta.get("regularMarketPrice"))
            # Note: Yahoo `chartPreviousClose` on range=5d is 5 days ago! Use true 1D prior close from daily_bars:
            recent_two = db.scalars(
                select(DailyBarORM)
                .where(DailyBarORM.symbol == inst.symbol)
                .order_by(DailyBarORM.trade_date.desc())
                .limit(2)
            ).all()
            if len(recent_two) >= 2:
                prev = recent_two[1].split_adj_close
            elif len(recent_two) == 1:
                prev = recent_two[0].split_adj_open
            else:
                prev = _safe_float(meta.get("previousClose"))
            mkt_time = meta.get("regularMarketTime")
            mkt_iso = (
                datetime.fromtimestamp(int(mkt_time), tz=TAIPEI_TZ).strftime("%Y-%m-%d %H:%M")
                if mkt_time
                else fetched_iso[:16]
            )
            if price is not None:
                chg_val = round(price - prev, 3) if prev else 0.0
                chg_pct = round((chg_val / prev) * 100.0, 2) if prev and prev != 0 else 0.0
                snap = db.get(QuoteSnapshotORM, inst.symbol)
                if snap is None:
                    snap = QuoteSnapshotORM(
                        symbol=inst.symbol,
                        price=price,
                        source_name="Yahoo Global Market Feed",
                        market_time_iso=mkt_iso,
                        fetched_at_iso=fetched_iso,
                    )
                    db.add(snap)
                snap.price = round(price, 2)
                snap.prev_close = round(prev, 2) if prev else None
                snap.change_val = chg_val
                snap.change_pct = chg_pct
                snap.source_name = f"Yahoo Global ({meta.get('exchangeName', 'INTL')})"
                snap.is_realtime = False
                snap.delay_seconds = 900
                snap.market_time_iso = mkt_iso
                snap.fetched_at_iso = fetched_iso
                snap.quality_state = "NORMAL"
                quotes_saved += 1
        except Exception:
            continue

    db.commit()
    return {"global_symbols": len(global_insts), "global_bars": bars_saved, "global_quotes": quotes_saved}


def ingest_mops_and_rss_intelligence(db: Session) -> Dict[str, int]:
    fetched_iso = _now_iso()
    tracked_codes = {i.symbol for i in INSTRUMENTS if i.is_initial_20}
    price_map = _build_price_reaction_map(db)

    raw_candidates: List[Dict[str, str]] = []

    # 1. Official TWSE MOPS Material Announcements (VERIFIED_FACT)
    mops_url = "https://openapi.twse.com.tw/v1/opendata/t187ap04_L"
    try:
        mops_txt, mops_ms = _http_get_text(mops_url, timeout=12.0)
        mops_rows = json.loads(mops_txt)
        matched_mops = 0
        for r in mops_rows:
            code = str(r.get("公司代號", "")).strip()
            comp = str(r.get("公司名稱", "")).strip()
            subj = str(r.get("主旨 ") or r.get("主旨") or "").strip()
            desc = str(r.get("說明", "")).strip()
            roc_dt = str(r.get("發言日期", "")).strip()
            if code in tracked_codes or matched_mops < 6:
                if not subj:
                    continue
                if len(roc_dt) == 7 and roc_dt.isdigit():
                    yr = int(roc_dt[:3]) + 1911
                    pub_iso = f"{yr}-{roc_dt[3:5]}-{roc_dt[5:7]} 17:00"
                else:
                    pub_iso = fetched_iso[:16]
                raw_candidates.append(
                    {
                        "title": f"【重訊】{comp}({code})：{subj}",
                        "summary": desc[:260] or subj,
                        "source_name": "公開資訊觀測站 MOPS",
                        "source_url": "https://mops.twse.com.tw/mops/web/t05st01",
                        "published_at_iso": pub_iso,
                        "evidence_tier": "VERIFIED_FACT",
                        "forced_symbol": code,
                    }
                )
                matched_mops += 1
                if matched_mops >= 12:
                    break
        log_lineage(
            db,
            job_name="mops_filings_sync",
            source_name="TWSE OpenAPI MOPS",
            endpoint=mops_url,
            symbol_scope="TWSE_FILINGS",
            record_count=matched_mops,
            quality_state="NORMAL",
            delay_seconds=300,
            latency_ms=mops_ms,
        )
    except Exception as exc:
        log_lineage(
            db,
            job_name="mops_filings_sync",
            source_name="TWSE OpenAPI MOPS",
            endpoint=mops_url,
            symbol_scope="TWSE_FILINGS",
            record_count=0,
            quality_state="PARTIAL_SUCCESS",
            error_detail=str(exc),
        )

    # 2. Public Financial RSS Queries (Shared Global + Sector + TW ETFs)
    rss_queries = (
        "台積電 OR 輝達 OR 費半 OR AI伺服器",
        "0050 OR 0056 OR 00878 OR 00919 OR 台股外資",
        "聯準會 OR 美債殖利率 OR 新台幣匯率",
        "長榮 OR 富邦金 OR 聯發科 OR 記憶體",
    )
    rss_fetched = 0
    for q in rss_queries:
        rss_url = (
            f"https://news.google.com/rss/search?q={urllib.parse.quote(q)}"
            "&hl=zh-TW&gl=TW&ceid=TW:zh-Hant"
        )
        try:
            xml_txt, rss_ms = _http_get_text(rss_url, timeout=12.0)
            root = ET.fromstring(xml_txt)
            items = root.findall(".//item")[:10]
            for it in items:
                raw_t = it.findtext("title") or ""
                link = it.findtext("link") or "https://news.google.com"
                pub_raw = it.findtext("pubDate") or ""
                src_el = it.find("source")
                src_name = (src_el.text if src_el is not None and src_el.text else "財經媒體 RSS").strip()
                try:
                    dt_obj = parsedate_to_datetime(pub_raw).astimezone(TAIPEI_TZ)
                    pub_iso = dt_obj.strftime("%Y-%m-%d %H:%M")
                except Exception:
                    pub_iso = fetched_iso[:16]

                raw_candidates.append(
                    {
                        "title": raw_t,
                        "summary": strip_media_suffix(raw_t),
                        "source_name": src_name,
                        "source_url": link,
                        "published_at_iso": pub_iso,
                        "evidence_tier": "MEDIA_REPORT",
                        "forced_symbol": "",
                    }
                )
                rss_fetched += 1
            log_lineage(
                db,
                job_name="rss_news_sync",
                source_name="Google Finance RSS",
                endpoint=rss_url,
                symbol_scope=q[:24],
                record_count=len(items),
                quality_state="NORMAL",
                delay_seconds=300,
                latency_ms=rss_ms,
            )
        except Exception:
            continue

    # Deduplicate via Shingle Jaccard Clustering before persisting
    clusters: List[Dict[str, object]] = []
    for cand in raw_candidates:
        clean_title, _inj1 = sanitize_external_text(strip_media_suffix(cand["title"]), 220)
        if "【測試】" in clean_title or "[測試]" in clean_title:
            continue
        clean_sum, _inj2 = sanitize_external_text(cand["summary"], 360)
        if len(clean_title) < 6:
            continue
        shingles = extract_shingles(clean_title)
        merged = False
        for cl in clusters:
            sim = jaccard_similarity(shingles, cl["shingles"])  # type: ignore[arg-type]
            if sim >= 0.42:
                cl["cluster_size"] = int(cl["cluster_size"]) + 1  # type: ignore[arg-type]
                if cand["source_name"] not in cl["sources"]:  # type: ignore[operator]
                    cl["sources"].append(cand["source_name"])  # type: ignore[attr-defined]
                merged = True
                break
        if not merged:
            clusters.append(
                {
                    "title": clean_title,
                    "summary": clean_sum,
                    "source_name": cand["source_name"],
                    "sources": [cand["source_name"]],
                    "source_url": cand["source_url"],
                    "published_at_iso": cand["published_at_iso"],
                    "evidence_tier": cand["evidence_tier"],
                    "forced_symbol": cand["forced_symbol"],
                    "shingles": shingles,
                    "cluster_size": 1,
                }
            )

    saved_events = 0
    for cl in clusters:
        c_hash = compute_cluster_hash(str(cl["title"]))
        forced = str(cl["forced_symbol"]).strip()
        structured = classify_event_structured(
            str(cl["title"]),
            str(cl["summary"]),
            str(cl["evidence_tier"]),
            price_map,
            forced_symbol=forced,
        )
        aff_list: List[str] = list(structured["affected_symbols"])  # type: ignore[arg-type]
        prim_sym = str(structured.get("primary_symbol") or (aff_list[0] if aff_list else "0050"))
        if prim_sym in aff_list and aff_list[0] != prim_sym:
            aff_list = [prim_sym] + [s for s in aff_list if s != prim_sym]
        elif prim_sym and prim_sym not in aff_list:
            aff_list.insert(0, prim_sym)

        url_type = classify_source_url_type(str(cl["source_url"]), str(cl["evidence_tier"]))

        existing = db.scalars(
            select(IntelligenceEventORM).where(IntelligenceEventORM.cluster_hash == c_hash)
        ).first()
        src_display = " / ".join(cl["sources"][:2])  # type: ignore[index]

        if existing is None:
            existing = IntelligenceEventORM(
                cluster_hash=c_hash,
                layer=str(structured["layer"]),
                category_zh=str(structured["category_zh"]),
                evidence_tier=str(cl["evidence_tier"]),
                title=str(cl["title"]),
                summary=str(cl["summary"]),
                source_name=src_display[:80],
                source_url=str(cl["source_url"]),
                source_url_type=url_type,
                primary_symbol=prim_sym,
                published_at_iso=str(cl["published_at_iso"]),
                event_at_iso=str(cl["published_at_iso"]),
                fetched_at_iso=fetched_iso,
                affected_symbols_csv=",".join(aff_list[:6]),
                related_sectors_csv=",".join(structured["related_sectors"]),  # type: ignore[arg-type]
                impact_direction=str(structured["impact_direction"]),
                impact_magnitude=int(structured["impact_magnitude"]),  # type: ignore[arg-type]
                impact_horizon=str(structured["impact_horizon"]),
                credibility_score=int(structured["credibility_score"]),  # type: ignore[arg-type]
                priced_in_status=str(structured["priced_in_status"]),
                importance_score=float(structured["importance_score"]),  # type: ignore[arg-type]
                cluster_size=int(cl["cluster_size"]),  # type: ignore[arg-type]
                analysis_engine="MODE_A_LEXICON_GRAPH",
            )
            db.add(existing)
            saved_events += 1
        else:
            existing.cluster_size = max(existing.cluster_size, int(cl["cluster_size"]))  # type: ignore[arg-type]
            existing.priced_in_status = str(structured["priced_in_status"])
            existing.primary_symbol = prim_sym
            existing.source_url_type = url_type
            existing.affected_symbols_csv = ",".join(aff_list[:6])
            existing.fetched_at_iso = fetched_iso

    db.commit()
    return {
        "raw_items_scanned": len(raw_candidates),
        "deduplicated_clusters": len(clusters),
        "new_events_saved": saved_events,
    }


def ingest_catalyst_calendar(db: Session) -> int:
    now_tpe = datetime.now(tz=TAIPEI_TZ).date()
    horizon_end = now_tpe + timedelta(days=32)
    fetched_iso = _now_iso()
    tracked_codes = {i.symbol for i in INSTRUMENTS if i.is_initial_20 or i.symbol == "00679B"}

    db.execute(delete(CatalystCalendarORM))
    events_to_add: List[CatalystCalendarORM] = []

    # 1. Official TWSE Ex-Dividend Schedule (TWT48U_ALL)
    ex_url = "https://openapi.twse.com.tw/v1/exchangeReport/TWT48U_ALL"
    try:
        ex_txt, _ms = _http_get_text(ex_url, timeout=10.0)
        for r in json.loads(ex_txt):
            code = str(r.get("Code", "")).strip()
            name = str(r.get("Name", "")).strip()
            roc_dt = str(r.get("Date", "")).strip()
            cash_div = _safe_float(r.get("CashDividend"))
            if len(roc_dt) == 7 and roc_dt.isdigit():
                yr = int(roc_dt[:3]) + 1911
                ev_dt = f"{yr}-{roc_dt[3:5]}-{roc_dt[5:7]}"
            else:
                continue
            # Never include expired ex-dividend dates in the forward catalyst calendar
            if ev_dt >= now_tpe.isoformat() and (code in tracked_codes or len(events_to_add) < 5):
                div_note = f"現金股利 {cash_div} 元" if cash_div else "除權息基準"
                events_to_add.append(
                    CatalystCalendarORM(
                        event_key=f"EXDIV_{code}_{ev_dt}",
                        event_date=ev_dt,
                        event_type="EX_DIVIDEND",
                        title=f"{code} {name} 除權息交易日",
                        affected_symbols_csv=code,
                        expected_volatility="MEDIUM",
                        direction_note=div_note,
                        source_name="TWSE TWT48U_ALL",
                        fetched_at_iso=fetched_iso,
                    )
                )
    except Exception:
        pass

    # 2. Deterministic Market Structure & Macro Calendar within next 1-20 trading days
    # Monthly revenue deadline (10th of month)
    rev_date = date(now_tpe.year, now_tpe.month, 10)
    if rev_date < now_tpe:
        nxt_m = 1 if now_tpe.month == 12 else now_tpe.month + 1
        nxt_y = now_tpe.year + 1 if now_tpe.month == 12 else now_tpe.year
        rev_date = date(nxt_y, nxt_m, 10)
    events_to_add.append(
        CatalystCalendarORM(
            event_key=f"TW_MONTHLY_REV_{rev_date.isoformat()}",
            event_date=rev_date.isoformat(),
            event_type="REVENUE_EARNINGS",
            title="上市櫃企業月營收全數公布截止日",
            affected_symbols_csv="2330,2317,2454,2382,3231,2308",
            expected_volatility="HIGH",
            direction_note="檢視 AI 伺服器與半導體實際出貨年增率預期差",
            source_name="TWSE 法定公告日曆",
            fetched_at_iso=fetched_iso,
        )
    )

    # Third Wednesday TAIFEX Monthly Futures & Options Settlement
    first_day = date(now_tpe.year, now_tpe.month, 1)
    days_to_wed = (2 - first_day.weekday()) % 7
    third_wed = first_day + timedelta(days=days_to_wed + 14)
    if third_wed >= now_tpe:
        events_to_add.append(
            CatalystCalendarORM(
                event_key=f"TAIFEX_MONTHLY_{third_wed.isoformat()}",
                event_date=third_wed.isoformat(),
                event_type="DERIVATIVES_SETTLEMENT",
                title="台指期與選擇權月契約結算日",
                affected_symbols_csv="^TWII,0050,00631L,2330",
                expected_volatility="HIGH",
                direction_note="留意尾盤外資期貨轉倉與壓盤/拉抬波動",
                source_name="TAIFEX 交易日曆",
                fetched_at_iso=fetched_iso,
            )
        )

    # Scheduled December Macro & ETF Rebalance Events (Dec 2026)
    scheduled_macro = [
        ("2026-12-04", "ETF_REBALANCE", "臺灣50與高股息指數季度定審結果公告窗口", "0050,006208,0056,00919", "MEDIUM", "觀察成分股納入剔除之被動買賣盤"),
        ("2026-12-11", "MACRO_DATA", "美國 CPI 消費者物價指數發布", "0050,00679B,^SOX,TSM", "HIGH", "牽動美債 10Y 殖利率與科技股估值"),
        ("2026-12-17", "FOMC", "美國聯準會 FOMC 利率決策與 SEP 經濟預測", "0050,00679B,2881,2891,2330", "HIGH", "點陣圖終端利率預期為全球風險資產關鍵催化"),
        ("2026-12-18", "CENTRAL_BANK", "台灣中央銀行第四季理監事聯席會議", "2881,2891,0050", "MEDIUM", "關注國內利率、存準率與信用管制政策"),
        ("2026-12-21", "ETF_REBALANCE", "季度指數成分股調整盤後生效基準窗口", "0050,0056,00919", "HIGH", "尾盤集合競價爆量換股效應"),
    ]
    for dt_s, etype, title, syms, vol, note in scheduled_macro:
        d_obj = date.fromisoformat(dt_s)
        if now_tpe <= d_obj <= horizon_end:
            events_to_add.append(
                CatalystCalendarORM(
                    event_key=f"SCHED_{etype}_{dt_s}",
                    event_date=dt_s,
                    event_type=etype,
                    title=title,
                    affected_symbols_csv=syms,
                    expected_volatility=vol,
                    direction_note=note,
                    source_name="全球總經與指數日曆",
                    fetched_at_iso=fetched_iso,
                )
            )

    seen_keys = set()
    unique_events = []
    for ev in events_to_add:
        if ev.event_key not in seen_keys:
            seen_keys.add(ev.event_key)
            unique_events.append(ev)

    db.add_all(unique_events)
    db.commit()
    return len(unique_events)


def run_full_p3_bootstrap(db: Session) -> Dict[str, object]:
    g_res = ingest_global_markets(db)
    n_res = ingest_mops_and_rss_intelligence(db)
    c_cnt = ingest_catalyst_calendar(db)
    return {
        **g_res,
        **n_res,
        "catalyst_events": c_cnt,
    }
