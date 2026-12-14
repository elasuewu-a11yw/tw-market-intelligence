from __future__ import annotations

import json
import math
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ
from app.core.registry import list_tw_research_universe
from app.db.models import (
    CorporateActionORM,
    DailyBarORM,
    EtfProfileORM,
    QuoteSnapshotORM,
)
from app.services.vnext_p4_p5_engine import ETF_STRUCTURAL_PROFILES


def _load_etf_profile_dict(db: Session, sym: str) -> Optional[Dict[str, Any]]:
    row = db.get(EtfProfileORM, sym)
    if row:
        try:
            top10 = json.loads(row.top10_holdings_json or "[]")
        except Exception:
            top10 = []
        return {
            "symbol": row.symbol,
            "name_zh": row.name_zh,
            "issuer_zh": row.issuer_zh,
            "tracking_index_zh": row.tracking_index_zh,
            "constituents_as_of_date": row.constituents_as_of_date,
            "management_fee_pct": row.management_fee_pct,
            "custodian_fee_pct": row.custodian_fee_pct,
            "total_expense_ratio_pct": row.total_expense_ratio_pct,
            "dividend_freq_zh": row.dividend_freq_zh,
            "top10_holdings": top10,
        }
    base = ETF_STRUCTURAL_PROFILES.get(sym)
    if base:
        return dict(base)
    return None


def compute_dividend_and_fill_leaderboard(db: Session) -> Dict[str, Any]:
    """
    Computes genuine historical ex-dividend calendar, trailing 12-month cash yield,
    and empirical dividend fill-days (填息天數 & 填息成功率) from CorporateActionORM + DailyBarORM.
    Zero fabricated dividends: symbols with 0 dividend actions report `ex_div_count: 0` honestly.
    """
    now_tpe = datetime.now(tz=TAIPEI_TZ)
    one_yr_ago = (now_tpe - timedelta(days=370)).strftime("%Y-%m-%d")

    universe = list_tw_research_universe()
    meta_map = {str(m["symbol"]): m for m in universe}
    quotes = {q.symbol: q for q in db.scalars(select(QuoteSnapshotORM)).all()}

    div_rows = db.scalars(
        select(CorporateActionORM)
        .where(CorporateActionORM.action_type == "DIVIDEND")
        .order_by(CorporateActionORM.action_date.asc())
    ).all()

    divs_by_sym: Dict[str, List[CorporateActionORM]] = {}
    for d in div_rows:
        if d.symbol in meta_map and (d.cash_dividend or 0.0) > 0:
            divs_by_sym.setdefault(d.symbol, []).append(d)

    leaderboard: List[Dict[str, Any]] = []
    recent_calendar: List[Dict[str, Any]] = []

    for sym, meta in meta_map.items():
        bars = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.asc())
        ).all()
        if not bars:
            continue

        q = quotes.get(sym)
        cur_price = float(q.price) if (q and q.price and q.price > 0) else float(bars[-1].split_adj_close)
        sym_divs = divs_by_sym.get(sym, [])

        # Trailing 12m cash dividend sum
        t12_cash = sum(float(d.cash_dividend or 0.0) for d in sym_divs if d.action_date >= one_yr_ago)
        indicated_yield = (
            round(t12_cash / cur_price * 100.0, 2)
            if t12_cash > 0 and cur_price > 0
            else (round(float(q.dividend_yield_pct), 2) if (q and q.dividend_yield_pct) else None)
        )

        # Compute fill-days for each ex-dividend date using split-adjusted daily bars
        bar_dates = [b.trade_date for b in bars]
        fill_days_list: List[int] = []
        filled_cnt = 0
        eval_cnt = 0

        for d in sym_divs:
            ex_d = d.action_date
            cash_amt = float(d.cash_dividend or 0.0)
            # Find first bar on or after ex_date, and the pre-dividend bar strictly before it
            ex_idx = next((i for i, dt in enumerate(bar_dates) if dt >= ex_d), None)
            if ex_idx is None or ex_idx == 0:
                continue
            eval_cnt += 1
            pre_close = float(bars[ex_idx - 1].split_adj_close)
            fill_d: Optional[int] = None
            for step in range(0, min(180, len(bars) - ex_idx)):
                if float(bars[ex_idx + step].split_adj_high) >= pre_close - 1e-4:
                    fill_d = step + 1
                    break
            if fill_d is not None:
                filled_cnt += 1
                fill_days_list.append(fill_d)

            recent_calendar.append(
                {
                    "symbol": sym,
                    "name_zh": str(meta["name_zh"]),
                    "category": str(meta["category"]),
                    "ex_date": ex_d,
                    "cash_dividend": round(cash_amt, 3),
                    "pre_ex_close": round(pre_close, 2),
                    "filled": fill_d is not None,
                    "fill_trading_days": fill_d,
                }
            )

        etf_prof = _load_etf_profile_dict(db, sym)
        leaderboard.append(
            {
                "symbol": sym,
                "name_zh": str(meta["name_zh"]),
                "category": str(meta["category"]),
                "sector_zh": str(meta["sector_zh"]),
                "price": round(cur_price, 2),
                "dividend_freq_zh": (
                    str(etf_prof["dividend_freq_zh"])
                    if etf_prof and etf_prof.get("dividend_freq_zh")
                    else str(meta.get("dividend_policy") or "年配／依公司公告")
                ),
                "expense_ratio_pct": (
                    float(etf_prof["total_expense_ratio_pct"]) if etf_prof else None
                ),
                "trailing_12m_cash_div": round(t12_cash, 3) if t12_cash > 0 else None,
                "indicated_yield_pct": indicated_yield,
                "ex_div_count_2y": eval_cnt,
                "filled_count_2y": filled_cnt,
                "fill_rate_pct": round(filled_cnt / eval_cnt * 100.0, 1) if eval_cnt > 0 else None,
                "avg_fill_days": round(sum(fill_days_list) / len(fill_days_list), 1) if fill_days_list else None,
                "fastest_fill_days": min(fill_days_list) if fill_days_list else None,
                "latest_ex_date": sym_divs[-1].action_date if sym_divs else None,
                "latest_cash_div": round(float(sym_divs[-1].cash_dividend or 0.0), 3) if sym_divs else None,
            }
        )

    leaderboard.sort(
        key=lambda x: (
            x["indicated_yield_pct"] is not None,
            x["indicated_yield_pct"] or -1.0,
            x["ex_div_count_2y"],
        ),
        reverse=True,
    )
    recent_calendar.sort(key=lambda x: str(x["ex_date"]), reverse=True)

    return {
        "as_of_iso": now_tpe.isoformat(),
        "leaderboard": leaderboard,
        "recent_ex_dividend_events": recent_calendar[:28],
    }


def _solve_monthly_irr_annualized_pct(monthly_invest: float, n_months: int, final_val: float) -> float:
    """
    Solve monthly internal rate of return r such that:
      sum_{k=1..n} monthly_invest * (1 + r)^k = final_val
    using monotonic bisection, then convert to annualized ((1 + r)^12 - 1) * 100.
    """
    if n_months <= 0 or monthly_invest <= 0 or final_val <= 0:
        return 0.0
    lo, hi = -0.35, 0.35
    for _ in range(55):
        mid = 0.5 * (lo + hi)
        if abs(mid) < 1e-9:
            fv = monthly_invest * n_months
        else:
            fv = monthly_invest * (1.0 + mid) * (((1.0 + mid) ** n_months - 1.0) / mid)
        if fv < final_val:
            lo = mid
        else:
            hi = mid
    r_m = 0.5 * (lo + hi)
    ann = ((1.0 + r_m) ** 12 - 1.0) * 100.0
    return round(float(max(-95.0, min(300.0, ann))), 2)


def simulate_dca_backtest(
    db: Session,
    symbol: str = "0050",
    monthly_ntd: float = 10_000.0,
    pay_day: int = 6,
    months: int = 24,
) -> Dict[str, Any]:
    """
    True Taiwan Regular Saving (定期定額 DCA) Historical Backtester:
    Executes on the first TWSE trading day >= `pay_day` of each calendar month over `months`,
    comparing Price-Only (`split_adj_close`) vs Dividend-Reinvested Total Return (`tr_adj_close`)
    after realistic Taiwan DCA discounted commission (0.1425% * 0.28, min NT$1).
    """
    sym = symbol.strip().upper()
    amt = float(max(1_000.0, min(1_000_000.0, monthly_ntd)))
    p_day = int(max(1, min(28, pay_day)))
    m_cap = int(max(3, min(60, months)))

    bars = db.scalars(
        select(DailyBarORM)
        .where(DailyBarORM.symbol == sym)
        .order_by(DailyBarORM.trade_date.asc())
    ).all()
    if len(bars) < 25:
        return {
            "symbol": sym,
            "status": "INSUFFICIENT_DATA",
            "executions_count": 0,
            "curve": [],
        }

    # Group bars by YYYY-MM and pick first bar with DD >= pay_day (or last bar of month if month ended early)
    by_ym: Dict[str, List[DailyBarORM]] = {}
    for b in bars:
        by_ym.setdefault(b.trade_date[:7], []).append(b)

    sorted_yms = sorted(by_ym.keys())[-m_cap:]
    shares_price_only = 0.0
    units_tr = 0.0
    total_invested = 0.0
    total_fees = 0.0
    curve: List[Dict[str, Any]] = []

    for ym in sorted_yms:
        m_bars = by_ym[ym]
        chosen = next(
            (b for b in m_bars if int(b.trade_date[8:10]) >= p_day),
            m_bars[-1],
        )
        px_split = float(chosen.split_adj_close)
        px_tr = float(chosen.tr_adj_close or chosen.split_adj_close)
        if px_split <= 0 or px_tr <= 0:
            continue

        fee = max(1.0, round(amt * 0.001425 * 0.28, 2))
        net_amt = amt - fee
        total_invested += amt
        total_fees += fee
        shares_price_only += net_amt / px_split
        units_tr += net_amt / px_tr

        end_bar = m_bars[-1]
        val_po = round(shares_price_only * float(end_bar.split_adj_close), 0)
        val_tr = round(units_tr * float(end_bar.tr_adj_close or end_bar.split_adj_close), 0)
        curve.append(
            {
                "month": ym,
                "exec_date": chosen.trade_date,
                "exec_price": round(px_split, 2),
                "invested_ntd": round(total_invested, 0),
                "price_only_ntd": val_po,
                "total_return_ntd": val_tr,
            }
        )

    if not curve:
        return {"symbol": sym, "status": "INSUFFICIENT_DATA", "executions_count": 0, "curve": []}

    last_b = bars[-1]
    final_po = round(shares_price_only * float(last_b.split_adj_close), 0)
    final_tr = round(units_tr * float(last_b.tr_adj_close or last_b.split_adj_close), 0)
    div_gain = max(0.0, final_tr - final_po)
    tot_ret_pct = round((final_tr / total_invested - 1.0) * 100.0, 2) if total_invested > 0 else 0.0
    po_ret_pct = round((final_po / total_invested - 1.0) * 100.0, 2) if total_invested > 0 else 0.0
    irr_pct = _solve_monthly_irr_annualized_pct(amt, len(curve), final_tr)

    return {
        "symbol": sym,
        "status": "OK",
        "monthly_ntd": amt,
        "pay_day": p_day,
        "executions_count": len(curve),
        "period_start": curve[0]["exec_date"],
        "period_end": last_b.trade_date,
        "total_invested_ntd": round(total_invested, 0),
        "total_fees_ntd": round(total_fees, 0),
        "accumulated_shares": round(shares_price_only, 2),
        "avg_cost_per_share": round(total_invested / max(1e-6, shares_price_only), 2),
        "latest_price": round(float(last_b.split_adj_close), 2),
        "price_only_value_ntd": final_po,
        "total_return_value_ntd": final_tr,
        "dividend_reinvest_gain_ntd": round(div_gain, 0),
        "price_only_return_pct": po_ret_pct,
        "total_return_pct": tot_ret_pct,
        "annualized_irr_pct": irr_pct,
        "curve": curve,
    }


def compute_etf_overlap_and_fee_drag(
    db: Session,
    sym_a: str = "0050",
    sym_b: str = "00878",
    capital_ntd: float = 1_000_000.0,
    years: int = 10,
    assumed_gross_return_pct: float = 8.0,
) -> Dict[str, Any]:
    """
    Computes constituent weight overlap (Overlap %) between two Taiwan ETFs
    and 10-year compounded expense ratio drag comparison.
    """
    a_code = sym_a.strip().upper()
    b_code = sym_b.strip().upper()
    prof_a = _load_etf_profile_dict(db, a_code)
    prof_b = _load_etf_profile_dict(db, b_code)
    if not prof_a or not prof_b:
        return {
            "status": "UNSUPPORTED_ETF",
            "supported_etfs": sorted(ETF_STRUCTURAL_PROFILES.keys()),
        }

    cap = float(max(10_000.0, min(100_000_000.0, capital_ntd)))
    yrs = int(max(1, min(30, years)))
    gross_r = float(assumed_gross_return_pct) / 100.0

    map_a = {str(h["symbol"]): h for h in prof_a.get("top10_holdings", [])}
    map_b = {str(h["symbol"]): h for h in prof_b.get("top10_holdings", [])}

    all_syms = sorted(
        set(map_a.keys()) | set(map_b.keys()),
        key=lambda s: float(map_a.get(s, {}).get("weight_pct", 0.0))
        + float(map_b.get(s, {}).get("weight_pct", 0.0)),
        reverse=True,
    )

    shared_holdings: List[Dict[str, Any]] = []
    overlap_weight_pct = 0.0
    for s in all_syms:
        wa = min(100.0, float(map_a.get(s, {}).get("weight_pct", 0.0)))
        wb = min(100.0, float(map_b.get(s, {}).get("weight_pct", 0.0)))
        inter = round(min(wa, wb), 2)
        if inter > 0:
            overlap_weight_pct += inter
            shared_holdings.append(
                {
                    "symbol": s,
                    "name_zh": str((map_a.get(s) or map_b.get(s) or {}).get("name_zh", s)).replace(
                        "（2x 等效權重）", ""
                    ),
                    "weight_a_pct": round(wa, 2),
                    "weight_b_pct": round(wb, 2),
                    "overlap_pct": inter,
                }
            )

    fee_a = float(prof_a["total_expense_ratio_pct"]) / 100.0
    fee_b = float(prof_b["total_expense_ratio_pct"]) / 100.0
    fv_no_fee = cap * ((1.0 + gross_r) ** yrs)
    fv_a = cap * ((1.0 + gross_r - fee_a) ** yrs)
    fv_b = cap * ((1.0 + gross_r - fee_b) ** yrs)
    drag_a = round(fv_no_fee - fv_a, 0)
    drag_b = round(fv_no_fee - fv_b, 0)

    overlap_rounded = round(min(100.0, overlap_weight_pct), 1)
    if overlap_rounded >= 55.0:
        verdict_zh = f"高度重疊（前十大持股重疊達 {overlap_rounded}%）：兩檔核心曝險極為相近，同時持有主要需考量內扣費用差異。"
    elif overlap_rounded >= 20.0:
        verdict_zh = f"中度重疊（前十大重疊 {overlap_rounded}%）：部分大型權值股共通，搭配持有仍具一定風格互補。"
    else:
        verdict_zh = f"低度重疊（前十大重疊僅 {overlap_rounded}%）：兩檔成分股幾乎互不重複，具備明顯資產配置分散效果。"

    return {
        "status": "OK",
        "supported_etfs": sorted(ETF_STRUCTURAL_PROFILES.keys()),
        "etf_a": {
            "symbol": a_code,
            "name_zh": prof_a["name_zh"],
            "expense_ratio_pct": prof_a["total_expense_ratio_pct"],
            "dividend_freq_zh": prof_a["dividend_freq_zh"],
            "fee_drag_ntd": drag_a,
            "final_value_ntd": round(fv_a, 0),
        },
        "etf_b": {
            "symbol": b_code,
            "name_zh": prof_b["name_zh"],
            "expense_ratio_pct": prof_b["total_expense_ratio_pct"],
            "dividend_freq_zh": prof_b["dividend_freq_zh"],
            "fee_drag_ntd": drag_b,
            "final_value_ntd": round(fv_b, 0),
        },
        "capital_ntd": cap,
        "years": yrs,
        "assumed_gross_return_pct": assumed_gross_return_pct,
        "top10_overlap_weight_pct": overlap_rounded,
        "shared_holdings_count": len(shared_holdings),
        "shared_holdings": shared_holdings,
        "fee_difference_ntd": round(abs(drag_b - drag_a), 0),
        "cheaper_symbol": a_code if drag_a <= drag_b else b_code,
        "verdict_zh": verdict_zh,
    }
