from __future__ import annotations

from typing import Optional
from sqlalchemy import Boolean, Float, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from app.db.database import Base


class InstrumentORM(Base):
    __tablename__ = "instruments"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    name_zh: Mapped[str] = mapped_column(String(64), nullable=False)
    market: Mapped[str] = mapped_column(String(16), nullable=False)
    category: Mapped[str] = mapped_column(String(24), nullable=False)
    archetype_code: Mapped[str] = mapped_column(String(40), nullable=False)
    archetype_label: Mapped[str] = mapped_column(String(64), nullable=False)
    sector_zh: Mapped[str] = mapped_column(String(32), nullable=False)
    yahoo_symbol: Mapped[str] = mapped_column(String(24), nullable=False)
    twse_mis_key: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    is_initial_20: Mapped[bool] = mapped_column(Boolean, default=False)
    is_core_benchmark: Mapped[bool] = mapped_column(Boolean, default=False)
    listing_date: Mapped[str] = mapped_column(String(16), nullable=False)
    dividend_policy: Mapped[str] = mapped_column(String(64), nullable=False)
    corporate_action_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    data_sufficiency_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class CorporateActionORM(Base):
    __tablename__ = "corporate_actions"
    __table_args__ = (
        UniqueConstraint("symbol", "action_date", "action_type", name="uq_corp_action"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    symbol: Mapped[str] = mapped_column(String(24), index=True, nullable=False)
    action_date: Mapped[str] = mapped_column(String(10), index=True, nullable=False)
    action_type: Mapped[str] = mapped_column(String(16), nullable=False)  # SPLIT | DIVIDEND
    split_numerator: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    split_denominator: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    cash_dividend: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    source_name: Mapped[str] = mapped_column(String(40), nullable=False)
    fetched_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)


class DailyBarORM(Base):
    __tablename__ = "daily_bars"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    trade_date: Mapped[str] = mapped_column(String(10), primary_key=True)  # YYYY-MM-DD
    raw_open: Mapped[float] = mapped_column(Float, nullable=False)
    raw_high: Mapped[float] = mapped_column(Float, nullable=False)
    raw_low: Mapped[float] = mapped_column(Float, nullable=False)
    raw_close: Mapped[float] = mapped_column(Float, nullable=False)
    split_adj_open: Mapped[float] = mapped_column(Float, nullable=False)
    split_adj_high: Mapped[float] = mapped_column(Float, nullable=False)
    split_adj_low: Mapped[float] = mapped_column(Float, nullable=False)
    split_adj_close: Mapped[float] = mapped_column(Float, nullable=False)
    tr_adj_close: Mapped[float] = mapped_column(Float, nullable=False)
    volume: Mapped[float] = mapped_column(Float, default=0.0)
    source_name: Mapped[str] = mapped_column(String(40), nullable=False)
    quality_state: Mapped[str] = mapped_column(String(24), default="NORMAL")
    fetched_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)


class IntradayBarORM(Base):
    __tablename__ = "intraday_bars"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    bar_time_iso: Mapped[str] = mapped_column(String(32), primary_key=True)
    interval: Mapped[str] = mapped_column(String(8), primary_key=True, default="60m")
    open: Mapped[float] = mapped_column(Float, nullable=False)
    high: Mapped[float] = mapped_column(Float, nullable=False)
    low: Mapped[float] = mapped_column(Float, nullable=False)
    close: Mapped[float] = mapped_column(Float, nullable=False)
    volume: Mapped[float] = mapped_column(Float, default=0.0)
    source_name: Mapped[str] = mapped_column(String(40), nullable=False)
    fetched_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)


class QuoteSnapshotORM(Base):
    __tablename__ = "quote_snapshots"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    price: Mapped[float] = mapped_column(Float, nullable=False)
    prev_close: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    change_val: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    change_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    open_price: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    high_price: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    low_price: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    volume: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    etf_inav: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    etf_premium_discount_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    etf_units: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    etf_unit_change: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    pe_ratio: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    pb_ratio: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    dividend_yield_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    source_name: Mapped[str] = mapped_column(String(120), nullable=False)
    is_realtime: Mapped[bool] = mapped_column(Boolean, default=False)
    delay_seconds: Mapped[int] = mapped_column(Integer, default=0)
    market_time_iso: Mapped[str] = mapped_column(String(64), nullable=False)
    fetched_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    quality_state: Mapped[str] = mapped_column(String(24), default="NORMAL")


class InstitutionalFlowORM(Base):
    __tablename__ = "institutional_flows"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    trade_date: Mapped[str] = mapped_column(String(10), primary_key=True)
    foreign_net_shares: Mapped[float] = mapped_column(Float, default=0.0)
    trust_net_shares: Mapped[float] = mapped_column(Float, default=0.0)
    dealer_net_shares: Mapped[float] = mapped_column(Float, default=0.0)
    total_net_shares: Mapped[float] = mapped_column(Float, default=0.0)
    source_name: Mapped[str] = mapped_column(String(40), nullable=False)
    published_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    fetched_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)


class TdccHoldingORM(Base):
    __tablename__ = "tdcc_holdings"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    data_date: Mapped[str] = mapped_column(String(10), primary_key=True)
    total_holders: Mapped[int] = mapped_column(Integer, default=0)
    whale_400_pct: Mapped[float] = mapped_column(Float, default=0.0)
    whale_1000_pct: Mapped[float] = mapped_column(Float, default=0.0)
    retail_under_10_pct: Mapped[float] = mapped_column(Float, default=0.0)
    source_name: Mapped[str] = mapped_column(String(40), nullable=False)
    fetched_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)


class DataLineageLogORM(Base):
    __tablename__ = "data_lineage_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    job_name: Mapped[str] = mapped_column(String(120), index=True, nullable=False)
    source_name: Mapped[str] = mapped_column(String(120), nullable=False)
    endpoint: Mapped[str] = mapped_column(Text, nullable=False)
    symbol_scope: Mapped[str] = mapped_column(String(120), nullable=False)
    published_at_iso: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    event_at_iso: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    fetched_at_iso: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    data_version: Mapped[str] = mapped_column(String(16), default="v1")
    record_count: Mapped[int] = mapped_column(Integer, default=0)
    quality_state: Mapped[str] = mapped_column(String(24), default="NORMAL")
    is_realtime: Mapped[bool] = mapped_column(Boolean, default=False)
    delay_seconds: Mapped[int] = mapped_column(Integer, default=0)
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    error_detail: Mapped[Optional[str]] = mapped_column(Text, nullable=True)



class IntelligenceEventORM(Base):
    __tablename__ = "intelligence_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    cluster_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    layer: Mapped[str] = mapped_column(String(24), index=True, nullable=False)  # GLOBAL_MACRO | SECTOR | TICKER
    category_zh: Mapped[str] = mapped_column(String(48), nullable=False)
    evidence_tier: Mapped[str] = mapped_column(String(24), nullable=False)  # VERIFIED_FACT | MEDIA_REPORT | MARKET_OPINION
    title: Mapped[str] = mapped_column(Text, nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False)
    source_name: Mapped[str] = mapped_column(String(160), nullable=False)
    source_url: Mapped[str] = mapped_column(Text, nullable=False)
    published_at_iso: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    event_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    fetched_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    primary_symbol: Mapped[Optional[str]] = mapped_column(String(24), index=True, nullable=True)
    source_url_type: Mapped[str] = mapped_column(String(24), default="MEDIA_ENTRY")
    affected_symbols_csv: Mapped[str] = mapped_column(Text, default="")
    related_sectors_csv: Mapped[str] = mapped_column(Text, default="")
    impact_direction: Mapped[str] = mapped_column(String(16), nullable=False)  # BULLISH | BEARISH | NEUTRAL
    impact_magnitude: Mapped[int] = mapped_column(Integer, default=2)  # 1..5
    impact_horizon: Mapped[str] = mapped_column(String(24), default="1D-5D")
    credibility_score: Mapped[int] = mapped_column(Integer, default=75)  # 0..100
    priced_in_status: Mapped[str] = mapped_column(String(32), default="INCREMENTAL_CATALYST")
    importance_score: Mapped[float] = mapped_column(Float, default=50.0, index=True)
    cluster_size: Mapped[int] = mapped_column(Integer, default=1)
    analysis_engine: Mapped[str] = mapped_column(String(64), default="MODE_A_LEXICON_GRAPH")


class CatalystCalendarORM(Base):
    __tablename__ = "catalyst_calendar"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    event_key: Mapped[str] = mapped_column(String(160), unique=True, index=True, nullable=False)
    event_date: Mapped[str] = mapped_column(String(10), index=True, nullable=False)  # YYYY-MM-DD
    event_type: Mapped[str] = mapped_column(String(32), nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    affected_symbols_csv: Mapped[str] = mapped_column(Text, default="")
    expected_volatility: Mapped[str] = mapped_column(String(16), default="MEDIUM")  # HIGH | MEDIUM | LOW
    direction_note: Mapped[str] = mapped_column(Text, default="")
    source_name: Mapped[str] = mapped_column(String(120), nullable=False)
    fetched_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)



class TechnicalSnapshotORM(Base):
    __tablename__ = "technical_snapshots"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    as_of_date: Mapped[str] = mapped_column(String(16), nullable=False)
    computed_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    bar_count: Mapped[int] = mapped_column(Integer, default=0)
    market_regime: Mapped[str] = mapped_column(String(32), nullable=False)
    trend_strength: Mapped[float] = mapped_column(Float, default=50.0)
    rsi14: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    macd_dif: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    macd_dea: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    macd_hist: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    kd_k: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    kd_d: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    bb_upper: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    bb_mid: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    bb_lower: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    atr14: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    hv20_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    vwap20: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    obv_slope_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    support_1: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    support_2: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    resistance_1: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    resistance_2: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    rs_vs_twii_20d_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    rs_vs_sector_20d_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    breakout_signal: Mapped[str] = mapped_column(String(32), default="RANGE_BOUND")
    divergence_signal: Mapped[str] = mapped_column(String(32), default="NONE")
    reversal_signal: Mapped[str] = mapped_column(String(32), default="NONE")
    weekly_trend: Mapped[str] = mapped_column(String(24), default="NEUTRAL")
    insufficient_csv: Mapped[str] = mapped_column(Text, default="")
    indicators_json: Mapped[str] = mapped_column(Text, default="{}")


class FactorSnapshotORM(Base):
    __tablename__ = "factor_snapshots"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    as_of_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    archetype_code: Mapped[str] = mapped_column(String(40), nullable=False)
    composite_score: Mapped[float] = mapped_column(Float, nullable=False)  # -100..+100
    signal_conflict_index: Mapped[float] = mapped_column(Float, default=0.0)
    top_driver_summary: Mapped[str] = mapped_column(Text, default="")
    model_status_note: Mapped[str] = mapped_column(String(128), default="RULE_HYPOTHESIS_ORTHOGONAL_V1")
    factors_json: Mapped[str] = mapped_column(Text, nullable=False)


class PredictionSnapshotORM(Base):
    """
    Append-only immutable formal prediction ledger (Section 14).
    Rows are NEVER updated or overwritten once published; maturity verification reads from here.
    """
    __tablename__ = "prediction_snapshots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    public_id: Mapped[Optional[str]] = mapped_column(String(96), unique=True, index=True, nullable=True)
    parent_snapshot_id: Mapped[Optional[int]] = mapped_column(Integer, index=True, nullable=True)
    batch_run_id: Mapped[str] = mapped_column(String(80), index=True, nullable=False)
    symbol: Mapped[str] = mapped_column(String(24), index=True, nullable=False)
    horizon: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    as_of_iso: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    data_cutoff_iso: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    executed_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    published_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    target_time_iso: Mapped[str] = mapped_column(String(80), index=True, nullable=False)
    trading_days_ahead: Mapped[int] = mapped_column(Integer, default=1)
    is_applicable: Mapped[bool] = mapped_column(Boolean, default=True)
    base_price: Mapped[float] = mapped_column(Float, nullable=False)
    quote_source: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    price_basis: Mapped[Optional[str]] = mapped_column(String(64), default="LIVE_OR_SPLIT_ADJ")
    direction: Mapped[str] = mapped_column(String(16), nullable=False)  # UP | FLAT | DOWN
    expected_return_pct: Mapped[float] = mapped_column(Float, nullable=False)
    center_price: Mapped[float] = mapped_column(Float, nullable=False)
    interval_low: Mapped[float] = mapped_column(Float, nullable=False)
    interval_high: Mapped[float] = mapped_column(Float, nullable=False)
    bull_price: Mapped[float] = mapped_column(Float, nullable=False)
    bear_price: Mapped[float] = mapped_column(Float, nullable=False)
    flat_threshold_pct: Mapped[float] = mapped_column(Float, nullable=False)
    prob_up_pct: Mapped[float] = mapped_column(Float, nullable=False)
    prob_flat_pct: Mapped[float] = mapped_column(Float, nullable=False)
    prob_down_pct: Mapped[float] = mapped_column(Float, nullable=False)
    probability_tier: Mapped[str] = mapped_column(String(32), nullable=False)
    confidence_pct: Mapped[float] = mapped_column(Float, nullable=False)
    composite_factor_score: Mapped[float] = mapped_column(Float, default=0.0)
    factors_snapshot_json: Mapped[str] = mapped_column(Text, default="[]")
    baselines_json: Mapped[str] = mapped_column(Text, default="{}")
    scenarios_json: Mapped[str] = mapped_column(Text, default="{}")
    primary_drivers_json: Mapped[str] = mapped_column(Text, default="[]")
    key_risks_json: Mapped[str] = mapped_column(Text, default="[]")
    invalidation_triggers_json: Mapped[str] = mapped_column(Text, default="[]")
    model_version: Mapped[str] = mapped_column(String(120), nullable=False)
    feature_version: Mapped[str] = mapped_column(String(120), nullable=False)
    is_noon_benchmark: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    carried_forward_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    verification_status: Mapped[str] = mapped_column(String(32), default="PREDICTION_PENDING")



class ActionSignalORM(Base):
    __tablename__ = "action_signals"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    as_of_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    signal_code: Mapped[str] = mapped_column(String(24), nullable=False)  # BUY | ACCUMULATE | HOLD | REDUCE | SELL
    signal_label_zh: Mapped[str] = mapped_column(String(24), nullable=False)
    conviction_score: Mapped[float] = mapped_column(Float, nullable=False)  # -100..+100
    confidence_pct: Mapped[float] = mapped_column(Float, default=60.0)
    target_price_5d: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    defense_support: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    watch_resistance: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    reasons_json: Mapped[str] = mapped_column(Text, default="[]")
    risk_trigger_note: Mapped[str] = mapped_column(Text, default="")


class PredictionVerificationORM(Base):
    """
    One-to-one maturity verification record for PredictionSnapshotORM (live forward ledger).
    """
    __tablename__ = "prediction_verifications"

    snapshot_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    symbol: Mapped[str] = mapped_column(String(24), index=True, nullable=False)
    horizon: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    as_of_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    target_date: Mapped[str] = mapped_column(String(16), index=True, nullable=False)
    base_price: Mapped[float] = mapped_column(Float, nullable=False)
    predicted_center: Mapped[float] = mapped_column(Float, nullable=False)
    predicted_return_pct: Mapped[float] = mapped_column(Float, nullable=False)
    predicted_direction: Mapped[str] = mapped_column(String(16), nullable=False)
    actual_price: Mapped[float] = mapped_column(Float, nullable=False)
    actual_return_pct: Mapped[float] = mapped_column(Float, nullable=False)
    actual_direction: Mapped[str] = mapped_column(String(16), nullable=False)
    abs_error_pct: Mapped[float] = mapped_column(Float, nullable=False)
    is_direction_hit: Mapped[bool] = mapped_column(Boolean, nullable=False)
    is_within_interval: Mapped[bool] = mapped_column(Boolean, nullable=False)
    brier_score: Mapped[float] = mapped_column(Float, nullable=False)
    log_loss: Mapped[float] = mapped_column(Float, nullable=False)
    price_basis: Mapped[str] = mapped_column(String(32), default="TR_ADJ_EQUIV")
    reconcile_source: Mapped[str] = mapped_column(Text, default="Yahoo Finance v8 (3-Track Verified)")
    audit_note_json: Mapped[str] = mapped_column(Text, default="{}")
    attribution_note: Mapped[str] = mapped_column(Text, default="")
    verified_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)


class WalkForwardBacktestORM(Base):
    """
    Cached Purged Walk-Forward out-of-sample evaluation summary & series per (symbol, horizon).
    Strictly separated from live forward PredictionSnapshotORM!
    """
    __tablename__ = "walk_forward_backtests"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    horizon: Mapped[str] = mapped_column(String(16), primary_key=True)
    computed_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    model_version: Mapped[str] = mapped_column(String(40), nullable=False)
    sample_count: Mapped[int] = mapped_column(Integer, default=0)
    effective_sample_count: Mapped[int] = mapped_column(Integer, default=0)
    metrics_json: Mapped[str] = mapped_column(Text, nullable=False)
    records_json: Mapped[str] = mapped_column(Text, nullable=False)



class SchedulerJobRunORM(Base):
    __tablename__ = "scheduler_job_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(String(48), unique=True, index=True, nullable=False)
    job_type: Mapped[str] = mapped_column(String(32), index=True, nullable=False)  # HOURLY_14STEP | INTRADAY_QUOTE | MANUAL_TRIGGER
    trigger_source: Mapped[str] = mapped_column(String(24), default="APSCHEDULER")
    session_strategy: Mapped[str] = mapped_column(String(40), nullable=False)
    started_at_iso: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    finished_at_iso: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(24), nullable=False)  # SUCCESS | PARTIAL_SUCCESS | FAILED | SKIPPED_LOCKED | SKIPPED_CLOSED
    retry_count: Mapped[int] = mapped_column(Integer, default=0)
    snapshots_written: Mapped[int] = mapped_column(Integer, default=0)
    carried_forward_count: Mapped[int] = mapped_column(Integer, default=0)
    estimated_cost_usd: Mapped[float] = mapped_column(Float, default=0.0)
    steps_json: Mapped[str] = mapped_column(Text, default="[]")
    error_summary: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class ModelContestRunORM(Base):
    """
    P9 champion-vs-challenger Purged Walk-Forward contest result per horizon.
    Append-only research log: every experiment (promoted OR rejected) is preserved.
    """
    __tablename__ = "model_contest_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(String(48), index=True, nullable=False)
    horizon: Mapped[str] = mapped_column(String(8), index=True, nullable=False)
    computed_at_iso: Mapped[str] = mapped_column(String(40), index=True, nullable=False)
    symbols_count: Mapped[int] = mapped_column(Integer, default=0)
    oos_points: Mapped[int] = mapped_column(Integer, default=0)
    champion_before: Mapped[str] = mapped_column(String(32), nullable=False)
    decision: Mapped[str] = mapped_column(String(16), nullable=False)  # PROMOTED | RETAINED
    promoted_code: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    summary_json: Mapped[str] = mapped_column(Text, default="{}")
    feature_importance_json: Mapped[str] = mapped_column(Text, default="[]")
    curves_json: Mapped[str] = mapped_column(Text, default="{}")
    per_symbol_json: Mapped[str] = mapped_column(Text, default="[]")


class ModelGovernanceORM(Base):
    """Current production champion per horizon, with full promotion / rollback history."""
    __tablename__ = "model_governance"

    horizon: Mapped[str] = mapped_column(String(8), primary_key=True)
    champion_code: Mapped[str] = mapped_column(String(32), nullable=False)
    champion_label: Mapped[str] = mapped_column(String(64), nullable=False)
    since_iso: Mapped[str] = mapped_column(String(40), nullable=False)
    previous_code: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    history_json: Mapped[str] = mapped_column(Text, default="[]")


class MonthlyRevenueORM(Base):
    """Taiwan listed company monthly revenue disclosure (mandatory by 10th of each month)."""
    __tablename__ = "monthly_revenues"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    revenue_ym: Mapped[str] = mapped_column(String(10), primary_key=True)  # YYYY-MM
    revenue_ntd_k: Mapped[float] = mapped_column(Float, default=0.0)
    mom_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    yoy_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    cum_yoy_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    source_name: Mapped[str] = mapped_column(String(48), default="TWSE OpenAPI t187ap05_L")
    fetched_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)


class MarginShortORM(Base):
    """Taiwan stock & ETF dual-track positioning: retail margin/short vs institutional SBL short."""
    __tablename__ = "margin_short_balances"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    trade_date: Mapped[str] = mapped_column(String(10), primary_key=True)
    margin_balance_lots: Mapped[float] = mapped_column(Float, default=0.0)
    margin_change_lots: Mapped[float] = mapped_column(Float, default=0.0)
    short_balance_lots: Mapped[float] = mapped_column(Float, default=0.0)
    short_change_lots: Mapped[float] = mapped_column(Float, default=0.0)
    short_margin_ratio_pct: Mapped[float] = mapped_column(Float, default=0.0)
    sbl_balance_lots: Mapped[Optional[float]] = mapped_column(Float, nullable=True, default=None)
    sbl_change_lots: Mapped[Optional[float]] = mapped_column(Float, nullable=True, default=None)
    source_name: Mapped[str] = mapped_column(String(48), default="TWSE OpenAPI MI_MARGN")
    fetched_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)


class EtfProfileORM(Base):
    """Persistent, dynamically refreshable ETF fee structure & constituent weights."""
    __tablename__ = "etf_profiles"

    symbol: Mapped[str] = mapped_column(String(24), primary_key=True)
    name_zh: Mapped[str] = mapped_column(String(64), nullable=False)
    issuer_zh: Mapped[str] = mapped_column(String(48), nullable=False)
    tracking_index_zh: Mapped[str] = mapped_column(String(120), nullable=False)
    constituents_as_of_date: Mapped[str] = mapped_column(String(16), nullable=False)
    management_fee_pct: Mapped[float] = mapped_column(Float, default=0.15)
    custodian_fee_pct: Mapped[float] = mapped_column(Float, default=0.035)
    total_expense_ratio_pct: Mapped[float] = mapped_column(Float, default=0.185)
    dividend_freq_zh: Mapped[str] = mapped_column(String(48), default="半年配")
    top10_holdings_json: Mapped[str] = mapped_column(Text, default="[]")
    source_name: Mapped[str] = mapped_column(String(64), default="TWSE / Issuer PCF Verified")
    updated_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)


class DeviceSyncProfileORM(Base):
    """Zero-account 6-code cross-device watchlist & alert preference sync stored in Neon Postgres."""
    __tablename__ = "device_sync_profiles"

    sync_code: Mapped[str] = mapped_column(String(12), primary_key=True)
    watchlist_json: Mapped[str] = mapped_column(Text, default="[]")
    alert_prefs_json: Mapped[str] = mapped_column(Text, default="{}")
    last_visited_iso: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    updated_at_iso: Mapped[str] = mapped_column(String(40), nullable=False)


