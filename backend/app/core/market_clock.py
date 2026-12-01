from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from typing import Dict

try:
    from zoneinfo import ZoneInfo

    TAIPEI_TZ = ZoneInfo("Asia/Taipei")
except Exception:
    TAIPEI_TZ = timezone(timedelta(hours=8), name="Asia/Taipei")

# Official TWSE scheduled holidays for 2026 (ROC 115) for deterministic calendar checks
TWSE_HOLIDAYS_2026: set[date] = {
    date(2026, 1, 1),
    date(2026, 2, 16),
    date(2026, 2, 17),
    date(2026, 2, 18),
    date(2026, 2, 19),
    date(2026, 2, 20),
    date(2026, 2, 27),
    date(2026, 4, 3),
    date(2026, 4, 6),
    date(2026, 5, 1),
    date(2026, 6, 19),
    date(2026, 9, 25),
    date(2026, 10, 9),
    date(2026, 10, 26),
}


def is_twse_trading_day(d: date) -> bool:
    if d.weekday() >= 5:
        return False
    return d not in TWSE_HOLIDAYS_2026


def get_market_clock_snapshot(now: datetime | None = None) -> Dict[str, object]:
    now_tpe = (now or datetime.now(tz=TAIPEI_TZ)).astimezone(TAIPEI_TZ)
    today = now_tpe.date()
    cur_t = now_tpe.time()

    trading_day = is_twse_trading_day(today)
    if not trading_day:
        tw_session = "MARKET_CLOSED"
        tw_session_label = "台股休市日（週末或國定假日）"
        strategy_mode = "HOLIDAY_GLOBAL_WATCH"
    elif time(8, 0) <= cur_t < time(9, 0):
        tw_session = "PRE_MARKET"
        tw_session_label = "台股盤前準備（08:00–09:00）"
        strategy_mode = "PRE_MARKET_GAP_ANALYSIS"
    elif time(9, 0) <= cur_t <= time(13, 30):
        tw_session = "REGULAR_TRADING"
        tw_session_label = "台股盤中交易中（09:00–13:30）"
        strategy_mode = "INTRADAY_MOMENTUM_BREADTH"
    elif time(13, 30) < cur_t <= time(17, 30):
        tw_session = "POST_MARKET_SETTLEMENT"
        tw_session_label = "台股盤後結算與籌碼更新（13:30–17:30）"
        strategy_mode = "POST_CLOSE_FLOW_RECONCILIATION"
    else:
        tw_session = "OVERNIGHT_GLOBAL"
        tw_session_label = "台股休市｜國際與美股觀測時段"
        strategy_mode = "US_ADR_SOX_CROSS_MARKET"

    # Next exact top-of-hour schedule in Asia/Taipei
    next_hour = (now_tpe.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1))
    seconds_until_next = max(0, int((next_hour - now_tpe).total_seconds()))

    # US Regular Market approximate check in UTC (Winter EST: 14:30-21:00 UTC; Summer EDT: 13:30-20:00 UTC)
    now_utc = now_tpe.astimezone(timezone.utc)
    is_us_weekday = now_utc.weekday() < 5
    # Dec is Standard Time (EST = UTC-5 -> 14:30 to 21:00 UTC)
    is_dst = 3 < now_utc.month < 11
    us_open_utc = time(13, 30) if is_dst else time(14, 30)
    us_close_utc = time(20, 0) if is_dst else time(21, 0)
    if is_us_weekday and us_open_utc <= now_utc.time() <= us_close_utc:
        us_session = "REGULAR_TRADING"
        us_session_label = "美股正規交易中"
    else:
        us_session = "CLOSED_OR_EXTENDED"
        us_session_label = "美股盤前／盤後或休市"

    return {
        "timezone": "Asia/Taipei",
        "current_time_iso": now_tpe.isoformat(),
        "current_time_display": now_tpe.strftime("%Y-%m-%d %H:%M:%S"),
        "is_twse_trading_day": trading_day,
        "twse_session_code": tw_session,
        "twse_session_label": tw_session_label,
        "active_hourly_strategy": strategy_mode,
        "us_session_code": us_session,
        "us_session_label": us_session_label,
        "next_hourly_run_iso": next_hour.isoformat(),
        "next_hourly_run_display": next_hour.strftime("%H:%M:%S"),
        "seconds_until_next_hourly": seconds_until_next,
        "next_run_is_noon_benchmark": next_hour.hour == 12,
    }
