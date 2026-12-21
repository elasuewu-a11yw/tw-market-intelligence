export type UIStateCode =
  | "NORMAL"
  | "LOADING"
  | "INSUFFICIENT_DATA"
  | "NO_DATA"
  | "DELAYED"
  | "STALE"
  | "PARTIAL_SUCCESS"
  | "UPDATE_FAILED"
  | "RATE_LIMITED"
  | "MODEL_UNTRAINED"
  | "MARKET_CLOSED"
  | "PREDICTION_PENDING";

export interface ActionSignalData {
  code: "BUY" | "ACCUMULATE" | "HOLD" | "REDUCE" | "SELL";
  label_zh: string;
  conviction_score: number;
  confidence_pct: number;
  target_price_5d: number | null;
  defense_support: number | null;
  watch_resistance: number | null;
  reasons: string[];
  risk_trigger_note: string;
}

export interface InstrumentItem {
  symbol: string;
  name_zh: string;
  market: string;
  category: string;
  archetype_code: string;
  archetype_label: string;
  sector_zh: string;
  yahoo_symbol: string;
  twse_mis_key: string | null;
  is_initial_20: boolean;
  is_core_benchmark: boolean;
  is_custom?: boolean;
  listing_date: string;
  dividend_policy: string;
  corporate_action_note: string | null;
  data_sufficiency_note: string | null;
  price?: number | null;
  prev_close?: number | null;
  change_val?: number | null;
  change_pct?: number | null;
  volume?: number | null;
  etf_inav?: number | null;
  etf_premium_discount_pct?: number | null;
  pe_ratio?: number | null;
  pb_ratio?: number | null;
  dividend_yield_pct?: number | null;
  source_name?: string | null;
  is_realtime?: boolean;
  delay_seconds?: number | null;
  market_time_iso?: string | null;
  quality_state?: UIStateCode;
  holders?: number | null;
  whale_400_pct?: number | null;
  composite_factor_score?: number | null;
  market_regime?: string | null;
  pred_1d_pct?: number | null;
  pred_5d_pct?: number | null;
  pred_20d_pct?: number | null;
  pred_5d_direction?: string | null;
  pred_5d_prob_up?: number | null;
  pred_5d_prob_flat?: number | null;
  pred_5d_prob_down?: number | null;
  pred_5d_target?: number | null;
  pred_5d_confidence?: number | null;
  pred_5d_public_id?: string | null;
  action_signal?: ActionSignalData | null;
  sparkline?: number[];
}

export interface MarketClock {
  timezone: string;
  current_time_iso: string;
  current_time_display: string;
  is_twse_trading_day: boolean;
  twse_session_code: string;
  twse_session_label: string;
  active_hourly_strategy: string;
  us_session_code: string;
  us_session_label: string;
  next_hourly_run_iso: string;
  next_hourly_run_display: string;
  seconds_until_next_hourly: number;
  next_run_is_noon_benchmark: boolean;
}

export interface SystemStatusResponse {
  app: {
    name: string;
    subtitle: string;
    version: string;
    current_stage: string;
    stage_summary: string;
  };
  build_info?: {
    release_version: string;
    contract_version: string;
    build_id: string;
    deployed_at_iso: string;
    sw_cache_version: string;
    swr_schema_version: string;
  };
  clock: MarketClock;
  storage?: {
    engine: string;
    is_persistent_cloud_db: boolean;
    label_zh: string;
  };
  cost_mode: {
    mode_code: string;
    mode_label: string;
    estimated_monthly_cost_usd: string;
    nlp_engine: string;
  };
  db_stats?: {
    daily_bars: number;
    quote_snapshots: number;
    lineage_logs: number;
    intelligence_events?: number;
    catalyst_events?: number;
    factor_snapshots?: number;
    prediction_snapshots?: number;
    walk_forward_pairs?: number;
    scheduler_runs?: number;
  };
  scheduler?: SchedulerTelemetry;
  env_slots: Array<{
    slot: string;
    provider: string;
    purpose: string;
    configured: boolean;
  }>;
  pipeline_readiness: Record<
    string,
    {
      state: UIStateCode;
      target_stage: string;
      note: string;
    }
  >;
  universe_counts: {
    initial_candidates: number;
    custom_candidates?: number;
    etf_count: number;
    equity_count: number;
    macro_anchors: number;
    core_benchmark: string;
  };
}

export interface GlobalSituationPillar {
  key: string;
  name_zh: string;
  name_en: string;
  risk_score: number;
  direction_bias: number;
  detail_zh: string;
}

export interface GlobalSituationSnapshot {
  as_of_iso: string;
  regime_code: "CALM_TAILWIND" | "NORMAL_LINKAGE" | "MACRO_VIGILANCE" | "GEOPOLITICAL_STRESS";
  regime_label_zh: string;
  regime_label_en: string;
  global_risk_index: number;
  global_direction_bias: number;
  dynamic_global_weight_boost_pct: number;
  vol_expansion_mult: number;
  downside_skew_z: number;
  unpriced_overnight_gap_pct: number;
  tsm_adr_premium_pct: number;
  vix_level: number;
  vix_5d_change_pct: number;
  fx_twd_5d_pct: number;
  oil_5d_pct: number;
  us10y_5d_pct: number;
  headline_zh: string;
  headline_en: string;
  pillars: GlobalSituationPillar[];
  geopolitical_headlines: Array<{
    id: number;
    title: string;
    impact_direction: string;
    category_zh: string;
    published_at_iso: string;
    source_name: string;
  }>;
  imminent_catalysts: Array<{
    event_date: string;
    days_until: number;
    title: string;
    expected_volatility: string;
    event_type: string;
  }>;
}

export interface GlobalSituationRadarResponse extends GlobalSituationSnapshot {
  ablation_studies: Array<{
    symbol: string;
    horizon: string;
    sample_count: number;
    status: string;
    domestic_only?: {
      mae_pct: number;
      dir_hit_rate_pct: number;
      interval_coverage_pct: number;
    };
    global_risk_augmented?: {
      mae_pct: number;
      dir_hit_rate_pct: number;
      interval_coverage_pct: number;
    };
    mae_delta_pct?: number;
    coverage_gain_pct?: number;
  }>;
}

export interface MacroHubQuoteItem {
  symbol: string;
  name_zh: string;
  price: number | null;
  change_val: number | null;
  change_pct: number | null;
  market_time_iso: string | null;
  is_realtime: boolean;
  sparkline: Array<{ date: string; close: number }>;
}

export interface SectorHeatmapItem {
  sector_zh: string;
  stock_count: number;
  avg_change_pct: number | null;
  avg_pred_5d_pct: number | null;
  leader_symbol: string;
  leader_name_zh: string;
}

export interface LedgerIntegrityResponse {
  chain_verified: boolean;
  snapshot_count: number;
  hashed_chain_length: number;
  genesis_public_id: string | null;
  tip_public_id: string | null;
  tip_published_at_iso?: string | null;
  chain_root_sha256: string;
  computed_at_iso: string;
  formula: string;
}

export interface MarketOverviewResponse {
  clock: MarketClock;
  global_situation?: GlobalSituationSnapshot | null;
  macro_hub?: Record<string, MacroHubQuoteItem>;
  sector_heatmap?: SectorHeatmapItem[];
  storage?: {
    engine: string;
    is_persistent_cloud_db: boolean;
    label_zh: string;
  };
  last_pipeline_success_iso?: string | null;
  breadth_meta?: {
    tracked_count: number;
    core_universe_count: number;
    total_universe_count: number;
    basis_zh: string;
  };
  metrics: {
    up_count: number;
    down_count: number;
    flat_count: number;
    up_ratio_pct: number | null;
    data_freshness_pct: number;
    avg_etf_premium_pct: number;
    total_daily_bars: number;
    tsm_adr_premium_pct?: number | null;
    sox_change_pct?: number | null;
    vix_level?: number | null;
  };
  top_intelligence?: Array<{
    id: number;
    title: string;
    impact_direction: string;
    importance_score: number;
    primary_symbol?: string;
    affected_symbols: string[];
    source_name?: string;
    source_url?: string;
    source_url_type?: string;
    source_url_label_zh?: string;
    published_at_iso: string;
  }>;
  quotes: InstrumentItem[];
}

export interface GlobalOverviewResponse {
  clock: MarketClock;
  storage?: {
    engine: string;
    is_persistent_cloud_db: boolean;
    label_zh: string;
  };
  live_adr_premium_pct: number | null;
  quotes: InstrumentItem[];
  adr_spread_curve: Array<{
    date: string;
    symbol_ret_pct: number;
    benchmark_ret_pct: number;
    implied_twd: number;
    spot_2330: number;
  }>;
  sox_0050_curve: Array<{
    date: string;
    symbol_ret_pct: number;
    benchmark_ret_pct: number;
  }>;
}

export interface IntelligenceEventItem {
  id: number;
  layer: string;
  category_zh: string;
  evidence_tier: string;
  title: string;
  summary: string;
  source_name: string;
  source_url: string;
  source_url_type?: string;
  source_url_label_zh?: string;
  published_at_iso: string;
  fetched_at_iso: string;
  primary_symbol?: string;
  related_symbols?: string[];
  affected_symbols: string[];
  related_sectors: string[];
  impact_direction: "BULLISH" | "BEARISH" | "NEUTRAL";
  impact_magnitude: number;
  impact_horizon: string;
  credibility_score: number;
  priced_in_status: string;
  importance_score: number;
  cluster_size: number;
  analysis_engine: string;
}

export interface CatalystEventItem {
  id: number;
  event_date: string;
  event_type: string;
  title: string;
  affected_symbols: string[];
  expected_volatility: string;
  direction_note: string;
  source_name: string;
}

export interface IntelligenceFeedResponse {
  stats: {
    total_clusters: number;
    bullish_count: number;
    bearish_count: number;
    neutral_count: number;
    verified_fact_count: number;
    deduplicated_reposts_filtered: number;
  };
  events: IntelligenceEventItem[];
  catalysts: CatalystEventItem[];
}

export interface ChartBarPoint {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  raw_close: number;
  tr_close: number;
  volume: number;
  ma5: number | null;
  ma20: number | null;
  ma60: number | null;
  ma120: number | null;
  ma240: number | null;
  hv20: number | null;
}

export interface FactorItem {
  factor_key: string;
  factor_name_zh: string;
  score: number;
  weight_pct: number;
  completeness_pct: number;
  confidence_pct: number;
  freshness_minutes: number;
  impact_horizon: string;
  contribution: number;
  rationale: string;
}

export interface EvidenceStanceInfo {
  stance_zh: string;
  evidence_grade: string;
  note_zh: string;
}

export interface SnapshotVerificationDetail {
  snapshot_id: number;
  target_date: string;
  actual_price: number;
  actual_return_pct: number;
  actual_direction: string;
  abs_error_pct: number;
  is_direction_hit: boolean;
  is_within_interval: boolean;
  brier_score: number;
  price_basis?: string;
  reconcile_source?: string;
  attribution_note: string;
  verified_at_iso?: string;
}

export interface HorizonForecastItem {
  id: number;
  public_id?: string;
  parent_snapshot_id?: number | null;
  batch_run_id: string;
  symbol: string;
  horizon: string;
  trading_days_ahead: number;
  is_applicable: boolean;
  as_of_iso: string;
  data_cutoff_iso?: string;
  published_at_iso?: string;
  target_time_iso: string;
  base_price: number;
  quote_source?: string;
  price_basis?: string;
  direction: "UP" | "FLAT" | "DOWN";
  expected_return_pct: number;
  center_price: number;
  interval_low: number;
  interval_high: number;
  bull_price: number;
  bear_price: number;
  flat_threshold_pct: number;
  prob_up_pct: number;
  prob_flat_pct: number;
  prob_down_pct: number;
  probability_tier: string;
  confidence_pct: number;
  composite_factor_score: number;
  baselines: Record<string, number>;
  scenarios: {
    bull?: { label_zh: string; expected_return_pct: number; target_price: number; condition_summary: string };
    base?: { label_zh: string; expected_return_pct: number; target_price: number; condition_summary: string };
    bear?: { label_zh: string; expected_return_pct: number; target_price: number; condition_summary: string };
  };
  primary_drivers: string[];
  key_risks: string[];
  invalidation_triggers: string[];
  factors?: FactorItem[];
  model_version: string;
  feature_version: string;
  is_noon_benchmark: boolean;
  carried_forward_reason?: string | null;
  verification_status: string;
  status_code?: "PENDING_MATURITY" | "AWAITING_DATA" | "RECONCILED" | "UNRECONCILABLE";
  status_label_zh?: string;
  evidence_stance?: EvidenceStanceInfo;
  verification?: SnapshotVerificationDetail | null;
}

export interface ForecastDiffSummary {
  has_previous: boolean;
  has_material_change: boolean;
  same_target_date?: boolean;
  comparison_mode: string;
  base_price_delta_pct?: number;
  expected_return_delta_pct?: number;
  interval_width_before_pct?: number;
  interval_width_after_pct?: number;
  headline_zh: string;
  bullets: string[];
  current: HorizonForecastItem;
  previous: HorizonForecastItem | null;
}

export interface PriceAnchorsBundle {
  latest_quote: {
    price: number | null;
    as_of_iso: string;
    fetched_at_iso: string;
    source: string;
    basis_zh: string;
    quality_state: UIStateCode;
    delay_seconds: number;
  } | null;
  last_closed_bar: {
    price: number | null;
    raw_close: number;
    tr_adj_close: number;
    trade_date: string;
    fetched_at_iso: string;
    source: string;
    basis_zh: string;
  } | null;
  model_base_price: {
    price: number | null;
    as_of_iso: string;
    data_cutoff_iso: string;
    source: string;
    basis_zh: string;
    snapshot_public_id: string;
    horizon: string;
  } | null;
  anchor_diff_note_zh: string;
}

export interface TimeAnchorsBundle {
  timezone: string;
  quote_time_tpe: string | null;
  data_cutoff_tpe: string | null;
  published_at_tpe: string | null;
  target_time_5d_tpe: string | null;
  last_success_update_tpe: string | null;
  next_scheduled_run_tpe: string;
  twse_session_label: string;
  twse_session_code: string;
}

export interface TechnicalSummary {
  bar_count: number;
  as_of_date: string;
  latest_price: number;
  mas: Record<string, number | null>;
  ema12: number | null;
  ema26: number | null;
  rsi14: number | null;
  macd: { dif: number | null; dea: number | null; hist: number | null };
  kd: { k: number | null; d: number | null };
  bollinger: {
    upper: number | null;
    mid: number | null;
    lower: number | null;
    pct_b: number | null;
    bandwidth_pct: number | null;
  };
  atr14: number | null;
  hv20_pct: number | null;
  vwap20: number | null;
  obv_slope_pct: number | null;
  support_1: number | null;
  support_2: number | null;
  resistance_1: number | null;
  resistance_2: number | null;
  rs_vs_twii_20d_pct: number | null;
  rs_vs_sector_20d_pct: number | null;
  trend_strength: number;
  breakout_signal: string;
  divergence_signal: string;
  reversal_signal: string;
  weekly_trend: string;
  market_regime: string;
  insufficient: string[];
}

export interface MarketChartResponse {
  instrument: InstrumentItem;
  timeframe: string;
  visible_bars?: number;
  total_history_bars: number;
  insufficient_indicators: string[];
  latest_mas: Record<string, number | null>;
  hv20_annualized_pct: number | null;
  price_anchors?: PriceAnchorsBundle;
  time_anchors?: TimeAnchorsBundle;
  technical?: TechnicalSummary | null;
  factors?: {
    as_of_iso: string;
    composite_score: number;
    signal_conflict_index: number;
    top_driver_summary: string;
    model_status_note: string;
    items: FactorItem[];
  } | null;
  forecasts?: HorizonForecastItem[];
  previous_forecasts?: HorizonForecastItem[];
  forecast_diff_5d?: ForecastDiffSummary | null;
  action_signal?: ActionSignalData | null;
  quote: {
    price: number;
    prev_close: number | null;
    change_val: number | null;
    change_pct: number | null;
    open_price: number | null;
    high_price: number | null;
    low_price: number | null;
    volume: number | null;
    etf_inav: number | null;
    etf_premium_discount_pct: number | null;
    pe_ratio: number | null;
    pb_ratio: number | null;
    dividend_yield_pct: number | null;
    source_name: string;
    is_realtime: boolean;
    delay_seconds: number;
    market_time_iso: string;
    quality_state: UIStateCode;
  } | null;
  tdcc: {
    data_date: string;
    total_holders: number;
    whale_400_pct: number;
    whale_1000_pct: number;
    retail_under_10_pct: number;
  } | null;
  corporate_actions: Array<{
    date: string;
    type: string;
    split_ratio: string | null;
    cash_dividend: number | null;
  }>;
  institutional_flows: Array<{
    date: string;
    foreign_lots: number;
    trust_lots: number;
    dealer_lots: number;
    total_lots: number;
  }>;
  relative_curve: Array<{
    date: string;
    symbol_ret_pct: number;
    benchmark_ret_pct: number;
    hv20: number | null;
  }>;
  series: ChartBarPoint[];
}

export interface LineageLogItem {
  id: number;
  job_name: string;
  source_name: string;
  symbol_scope: string;
  record_count: number;
  quality_state: UIStateCode;
  is_realtime: boolean;
  delay_seconds: number;
  latency_ms: number;
  event_at_iso: string | null;
  fetched_at_iso: string;
  error_detail: string | null;
}

export interface UIStateCatalogItem {
  code: UIStateCode;
  label_zh: string;
  severity: "success" | "info" | "warning" | "neutral" | "error";
  description: string;
}

export interface ContractsCatalogResponse {
  count: number;
  states: UIStateCatalogItem[];
  horizons: string[];
  eight_factors: Array<{
    id: string;
    name_zh: string;
    default_weight_pct: number;
  }>;
}

export interface SchedulerTelemetry {
  scheduler_running: boolean;
  lock_active: boolean;
  active_jobs: Array<{
    id: string;
    next_run_iso: string | null;
  }>;
  backup_count: number;
  latest_backup: string | null;
}

export interface SchedulerStepLog {
  step: number;
  name: string;
  status: string;
  ms: number;
  retries?: number;
  error?: string;
}

export interface SchedulerRunItem {
  id: number;
  run_id: string;
  job_type: string;
  trigger_source: string;
  session_strategy: string;
  started_at_iso: string;
  finished_at_iso: string | null;
  duration_ms: number;
  status: string;
  retry_count: number;
  snapshots_written: number;
  carried_forward_count: number;
  estimated_cost_usd: number;
  steps: SchedulerStepLog[];
  error_summary: string | null;
}

export interface SchedulerRunsResponse {
  clock: MarketClock;
  storage?: {
    engine: string;
    is_persistent_cloud_db: boolean;
    label_zh: string;
  };
  telemetry: SchedulerTelemetry;
  count: number;
  runs: SchedulerRunItem[];
}

export interface CatalogSearchItem {
  symbol: string;
  name_zh: string;
  market: string;
  close_price: number | null;
  already_added: boolean;
}

export interface OnboardSymbolResponse {
  symbol: string;
  already_existed: boolean;
  bar_count: number;
  sufficiency_gate: "FULL_HISTORY_OK" | "COLD_START_UNDER_240D" | "INSUFFICIENT_UNDER_30D";
  predictions_generated: number;
  instrument: InstrumentItem;
}

export interface ComparisonStockItem {
  symbol: string;
  name_zh: string;
  market: string;
  category: string;
  sector_zh: string;
  archetype_label: string;
  is_custom: boolean;
  price: number | null;
  change_pct: number | null;
  composite_factor_score: number | null;
  factor_scores: Record<string, number>;
  pred_1d_pct: number | null;
  pred_5d_pct: number | null;
  pred_5d_target: number | null;
  pred_5d_prob_up: number | null;
  pred_20d_pct: number | null;
  hv20_pct: number | null;
  rsi14: number | null;
  market_regime: string | null;
  oos_5d_hit_rate_pct: number | null;
  ret_60d_pct: number;
  action_signal: ActionSignalData | null;
}

export interface MarketComparisonResponse {
  symbols: string[];
  comparison_meta?: {
    common_base_date: string | null;
    data_as_of_date: string | null;
    trading_days_count: number;
    period_label_zh: string;
    return_basis_code: string;
    return_basis_zh: string;
  };
  items: ComparisonStockItem[];
  curves: Array<Record<string, string | number>>;
}

export interface SnapshotVersionStep {
  step_code: string;
  step_label_zh: string;
  is_selected_snapshot?: boolean;
  id?: number;
  public_id: string;
  data_cutoff_iso?: string;
  as_of_iso: string;
  target_time_iso: string;
  base_price: number;
  center_price: number;
  expected_return_pct: number;
  interval_low: number;
  interval_high: number;
  direction: string;
  status_code?: string;
  status_label_zh?: string;
  actual_price?: number | null;
  actual_return_pct?: number | null;
  is_within_interval?: boolean | null;
  note_zh: string;
}

export interface PublicSnapshotResponse {
  record_origin: "LIVE_FORMAL_LEDGER" | "HISTORICAL_OOS_RECONSTRUCTED";
  record_origin_label_zh: string;
  snapshot: HorizonForecastItem;
  version_chain: SnapshotVersionStep[];
  verification: SnapshotVerificationDetail | null;
  history_bars: Array<{ date: string; close: number; tr_close: number }>;
  oos_reference: Record<string, unknown>;
}

export interface FeaturedReplayCard {
  record_origin: "LIVE_FORMAL_LEDGER" | "HISTORICAL_OOS_RECONSTRUCTED";
  badge_zh: string;
  public_id: string;
  symbol: string;
  horizon: string;
  as_of_iso: string;
  target_time_iso: string;
  base_price: number;
  center_price: number;
  expected_return_pct: number;
  interval_low?: number;
  interval_high?: number;
  actual_price?: number | null;
  actual_return_pct?: number | null;
  is_within_interval?: boolean | null;
  summary_zh: string;
}

export interface LiveHorizonScoreItem {
  horizon: string;
  reconciled_count: number;
  pending_count: number;
  direction_hit_rate_pct: number | null;
  interval_coverage_pct: number | null;
  mean_abs_error_pct: number | null;
  mean_brier_score: number | null;
}

export interface LivePublicScorecard {
  record_origin: "LIVE_FORMAL_LEDGER";
  badge_zh: string;
  total_live_snapshots: number;
  reconciled_count: number;
  pending_maturity_count: number;
  awaiting_data_count: number;
  unreconcilable_count?: number;
  intraday_reconciled_count?: number;
  intraday_pending_count?: number;
  direction_hit_count: number;
  direction_hit_rate_pct: number | null;
  active_non_flat_count: number;
  active_direction_hit_rate_pct: number | null;
  interval_hit_count: number;
  interval_coverage_pct: number | null;
  mean_abs_error_pct: number | null;
  mean_brier_score: number | null;
  first_verified_at_iso: string | null;
  latest_verified_at_iso: string | null;
  by_horizon: LiveHorizonScoreItem[];
}

export interface FeaturedReplaysResponse {
  live_scorecard?: LivePublicScorecard | null;
  live_reconciled_0050: FeaturedReplayCard | null;
  live_active_0050_5d: FeaturedReplayCard | null;
  reconstructed_0050_5d: FeaturedReplayCard;
}

export interface LedgerResponse {
  total_snapshots: number;
  status_counts: {
    PENDING_MATURITY: number;
    AWAITING_DATA: number;
    RECONCILED: number;
    UNRECONCILABLE: number;
  };
  items: HorizonForecastItem[];
}

export interface PortableBundleResponse {
  bundle_version: string;
  exported_at_iso: string;
  custom_symbols: string[];
  ledger_stats: {
    prediction_snapshots: number;
    reconciled_verifications: number;
  };
  cloud_independence_note: string;
}

export interface WatchlistSnapshotDiff {
  has_baseline: boolean;
  has_material_change: boolean;
  comparison_mode: string;
  mode_label_zh: string;
  status_label_zh: string;
  same_target_date: boolean;
  curr_public_id: string;
  prev_public_id: string | null;
  curr_as_of_iso?: string;
  prev_as_of_iso?: string;
  curr_target_time: string;
  prev_target_time: string | null;
  curr_base_price?: number;
  prev_base_price?: number;
  curr_center_price?: number;
  prev_center_price?: number;
  curr_interval?: [number, number];
  prev_interval?: [number, number];
  base_price_delta_pct: number;
  expected_return_delta_pct: number;
  interval_width_delta_pct: number;
  direction_changed: boolean;
  curr_direction?: string;
  prev_direction?: string;
  carried_forward_reason?: string | null;
  summary_zh: string;
}

export interface WatchlistAlertItem {
  dedupe_key: string;
  alert_type: "MAJOR_EVENT" | "DIRECTION_FLIP" | "INTERVAL_EXPANSION" | "INVALIDATION_TRIGGERED";
  alert_type_zh: string;
  severity: "HIGH" | "MEDIUM" | "LOW";
  symbol: string;
  name_zh: string;
  horizon: string;
  changed_at_iso: string;
  headline_zh: string;
  detail_zh: string;
  curr_snapshot_url: string;
  prev_snapshot_url?: string | null;
  source_url?: string | null;
}

export interface WatchlistChangesResponse {
  clock: MarketClock;
  storage?: {
    engine: string;
    is_persistent_cloud_db: boolean;
    label_zh: string;
  };
  horizon: string;
  since_iso: string | null;
  watchlist_count: number;
  material_change_count: number;
  summary_zh: string;
  items: Array<{
    symbol: string;
    name_zh: string;
    horizon: string;
    latest_price: number;
    change_pct: number | null;
    quote_time_iso: string;
    invalidation_triggers: string[];
    since_last_batch: WatchlistSnapshotDiff;
    since_last_visit: WatchlistSnapshotDiff;
    related_event: {
      id: number;
      title: string;
      published_at_iso: string;
      source_name: string;
      source_url: string;
    } | null;
  }>;
  morning_brief_events: Array<{
    id: number;
    title: string;
    primary_symbol: string;
    matched_watchlist_symbol: string;
    impact_direction: string;
    importance_score: number;
    published_at_iso: string;
    source_name: string;
    source_url: string;
  }>;
  alerts: WatchlistAlertItem[];
}

export interface EtfProfileSide {
  symbol: string;
  name_zh: string;
  issuer_zh: string;
  tracking_index_zh: string;
  constituents_as_of_date: string;
  management_fee_pct: number;
  custodian_fee_pct: number;
  total_expense_ratio_pct: number;
  dividend_freq_zh: string;
  top10_concentration_pct: number;
  price: number | null;
  etf_inav: number | null;
  etf_premium_discount_pct: number | null;
  tr_ret_60d_pct: number | null;
  tr_ret_1y_pct: number | null;
  top10_holdings: Array<{ symbol: string; name_zh: string; weight_pct: number }>;
}

export interface EtfCompareResponse {
  common_period: {
    start_date_60d: string | null;
    end_date: string | null;
    common_trading_days: number;
    return_basis_zh: string;
  };
  constituents_date_mismatch: boolean;
  constituents_date_note_zh: string;
  overlap_summary: {
    top10_overlap_weight_pct: number;
    shared_top10_count: number;
    expense_diff_bps: number;
    spread_60d_pp?: number | null;
    spread_1y_pp?: number | null;
    spread_summary_zh?: string;
  };
  etf_a: EtfProfileSide;
  etf_b: EtfProfileSide;
  holdings_comparison: Array<{
    symbol: string;
    name_zh: string;
    weight_a_pct: number;
    weight_b_pct: number;
    diff_pct: number;
  }>;
  curves: Array<Record<string, string | number>>;
  supported_etfs: string[];
}

export interface EventPropagationResponse {
  focus_symbol: string;
  focus_price: number | null;
  focus_change_pct: number | null;
  etf_exposures: Array<{
    symbol: string;
    name_zh: string;
    weight_pct: number;
    constituents_as_of_date: string;
    relation_type: string;
    relation_label_zh: string;
  }>;
  timeline: Array<{
    id: number;
    title: string;
    summary: string;
    category_zh: string;
    evidence_tier: string;
    source_name: string;
    source_url: string;
    source_url_type: string;
    published_at_iso: string;
    impact_direction: string;
    importance_score: number;
    relation_links: Array<{
      symbol: string;
      relation_type: "DIRECT" | "ETF_EXPOSURE" | "INDUSTRY_PEER" | "HISTORICAL_RESONANCE";
      relation_label_zh: string;
      weight_pct?: number;
      constituents_as_of_date?: string;
      detail_zh: string;
    }>;
    observed_market: {
      layer_label_zh: string;
      quotes: Array<{ symbol: string; price: number; change_pct: number | null; market_time_iso: string }>;
    };
    model_output_change: {
      layer_label_zh: string;
      focus_snapshot: {
        symbol: string;
        public_id: string;
        as_of_iso: string;
        base_price: number;
        center_price: number;
        expected_return_pct: number;
        delta_return_pct: number;
      } | null;
      etf_0050_snapshot: {
        symbol: string;
        public_id: string;
        as_of_iso: string;
        base_price: number;
        center_price: number;
        expected_return_pct: number;
        delta_return_pct: number;
      } | null;
    };
    inference: {
      layer_label_zh: string;
      note_zh: string;
    };
  }>;
}

export interface ModelArenaEntry {
  code: string;
  label: string;
  family: "CHAMPION" | "BASELINE" | "CHALLENGER";
  n: number;
  hit_rate_pct: number;
  mae_pct: number;
  mse: number;
  rmse_pct: number;
  brier_raw: number;
  brier_cal: number;
  coverage_pct: number;
  skill_vs_rw_pct: number;
}

export interface ModelGateCheck {
  code: string;
  passed: boolean;
  detail: string;
}

export interface ModelDecisionItem {
  dm_stat: number;
  dm_p_value: number;
  eligible: boolean;
  checks: ModelGateCheck[];
}

export interface ModelFeatureImportance {
  feature: string;
  name_zh: string;
  ridge_pct: number;
  gbm_pct: number;
  combined_pct: number;
}

export interface ModelResearchResponse {
  horizon: string;
  supported_horizons: string[];
  governance: {
    horizon: string;
    champion_code: string;
    champion_label: string;
    since_iso: string;
    previous_code: string | null;
    can_rollback?: boolean;
    history: Array<{
      at: string;
      action: string;
      from: string;
      to: string;
      run_id?: string;
      reason: string;
    }>;
  };
  latest_run: {
    run_id: string;
    computed_at_iso: string;
    symbols_count: number;
    oos_points: number;
    champion_before: string;
    decision: "PROMOTED" | "RETAINED";
    promoted_code: string | null;
    best_challenger: string;
    models: ModelArenaEntry[];
    decisions: Record<string, ModelDecisionItem>;
    regime_breakdown: Record<
      string,
      {
        n: number;
        models: Record<string, { hit_rate_pct: number; mae_pct: number }>;
      }
    >;
    promotion_rules: Array<{ code: string; desc: string }>;
    feature_importance: ModelFeatureImportance[];
    curves: {
      rolling_mae: Array<{
        date: string;
        champion: number;
        challenger: number;
        rw: number;
      }>;
      calibration: {
        champion_raw: Array<{ bin: string; pred: number; obs: number; n: number }>;
        champion_iso: Array<{ bin: string; pred: number; obs: number; n: number }>;
        challenger_iso: Array<{ bin: string; pred: number; obs: number; n: number }>;
      };
    };
  } | null;
  experiment_ledger: Array<{
    id: number;
    run_id: string;
    horizon: string;
    computed_at_iso: string;
    symbols_count: number;
    oos_points: number;
    champion_before: string;
    best_challenger: string | null;
    decision: string;
    promoted_code: string | null;
    failed_gates: string[];
  }>;
}

export interface AssistantMetricCard {
  title: string;
  value: string;
  sub: string;
  tone: "bull" | "bear" | "neutral";
}

export interface AssistantSourceCitation {
  index: number;
  label: string;
  href: string;
  external?: boolean;
}

export interface AssistantAskResponse {
  intent: string;
  engine_mode: string;
  as_of_time: string;
  headline: string;
  answer: string;
  onboard_symbol?: string | null;
  metric_cards: AssistantMetricCard[];
  bullet_points: string[];
  citations: string[];
  source_citations?: AssistantSourceCitation[];
  links: Array<{ label: string; href: string }>;
  follow_ups: string[];
}

export interface SystemVersionResponse {
  status: string;
  release_version: string;
  contract_version: string;
  build_id: string;
  deployed_at_iso: string;
  sw_cache_version: string;
  swr_schema_version: string;
  storage_engine: string;
  is_persistent_cloud_db: boolean;
}

export interface CloudSyncPushResponse {
  sync_code: string;
  sync_secret?: string;
  pairing_expires_at_iso?: string;
  pairing_ttl_seconds?: number;
  authorized_devices_count?: number;
  watchlist: string[];
  updated_at_iso: string;
}

export interface CloudSyncPullResponse {
  sync_code: string;
  sync_secret?: string;
  authorized_devices_count?: number;
  watchlist: string[];
  alert_prefs: Record<string, unknown>;
  last_visited_iso: string | null;
  updated_at_iso: string;
}

export interface PortfolioXRayResponse {
  capital_ntd: number;
  holdings_count: number;
  effective_gross_exposure_pct: number;
  unattributed_etf_basket_pct: number;
  weighted_expense_ratio_pct: number;
  annual_expense_ntd: number;
  forecast_5d: {
    p10_return_pct: number;
    center_return_pct: number;
    p90_return_pct: number;
    p10_pnl_ntd: number;
    center_pnl_ntd: number;
    p90_pnl_ntd: number;
    diversification_risk_reduction_pct: number;
    basis_zh: string;
  };
  diagnostic_alerts_zh: string[];
  holdings: Array<{
    symbol: string;
    name_zh: string;
    category: string;
    sector_zh: string;
    weight_pct: number;
    allocated_ntd: number;
    price: number | null;
    expense_ratio_pct: number;
    factor_score: number | null;
    action_label_zh: string;
    pred_5d_pct: number;
    p10_5d_pct: number;
    p90_5d_pct: number;
  }>;
  top_look_through_constituents: Array<{
    symbol: string;
    name_zh: string;
    sector_zh: string;
    effective_weight_pct: number;
    effective_ntd: number;
    sources: Array<{ via: string; contrib_pct: number }>;
    is_overlaps_multiple: boolean;
  }>;
  sector_breakdown: Array<{
    sector_zh: string;
    weight_pct: number;
  }>;
}

export interface AdminAuthStatusResponse {
  admin_token_required: boolean;
  mode_label_zh: string;
}

export interface HoldingPositionItem {
  symbol: string;
  shares: number;
  avgCost: number;
}

export interface DividendFillItem {
  symbol: string;
  name_zh: string;
  category: string;
  sector_zh: string;
  price: number;
  dividend_freq_zh: string;
  expense_ratio_pct: number | null;
  trailing_12m_cash_div: number | null;
  indicated_yield_pct: number | null;
  ex_div_count_2y: number;
  filled_count_2y: number;
  fill_rate_pct: number | null;
  avg_fill_days: number | null;
  fastest_fill_days: number | null;
  latest_ex_date: string | null;
  latest_cash_div: number | null;
}

export interface DividendFillResponse {
  as_of_iso: string;
  leaderboard: DividendFillItem[];
  recent_ex_dividend_events: Array<{
    symbol: string;
    name_zh: string;
    category: string;
    ex_date: string;
    cash_dividend: number;
    pre_ex_close: number;
    filled: boolean;
    fill_trading_days: number | null;
  }>;
}

export interface DcaBacktestResponse {
  symbol: string;
  status: string;
  monthly_ntd?: number;
  pay_day?: number;
  executions_count: number;
  period_start?: string;
  period_end?: string;
  total_invested_ntd?: number;
  total_fees_ntd?: number;
  accumulated_shares?: number;
  avg_cost_per_share?: number;
  latest_price?: number;
  price_only_value_ntd?: number;
  total_return_value_ntd?: number;
  dividend_reinvest_gain_ntd?: number;
  price_only_return_pct?: number;
  total_return_pct?: number;
  annualized_irr_pct?: number;
  curve: Array<{
    month: string;
    exec_date: string;
    exec_price: number;
    invested_ntd: number;
    price_only_ntd: number;
    total_return_ntd: number;
  }>;
}

export interface EtfOverlapResponse {
  status: string;
  supported_etfs: string[];
  etf_a?: {
    symbol: string;
    name_zh: string;
    expense_ratio_pct: number;
    dividend_freq_zh: string;
    fee_drag_ntd: number;
    final_value_ntd: number;
  };
  etf_b?: {
    symbol: string;
    name_zh: string;
    expense_ratio_pct: number;
    dividend_freq_zh: string;
    fee_drag_ntd: number;
    final_value_ntd: number;
  };
  capital_ntd?: number;
  years?: number;
  assumed_gross_return_pct?: number;
  top10_overlap_weight_pct?: number;
  shared_holdings_count?: number;
  shared_holdings?: Array<{
    symbol: string;
    name_zh: string;
    weight_a_pct: number;
    weight_b_pct: number;
    overlap_pct: number;
  }>;
  fee_difference_ntd?: number;
  cheaper_symbol?: string;
  verdict_zh?: string;
}

export interface DataSourcesHealthResponse {
  as_of_iso: string;
  overall_status: string;
  overall_label_zh: string;
  clock: MarketClock;
  storage: {
    engine: string;
    is_persistent_cloud_db: boolean;
    label_zh: string;
    daily_bars: number;
    quote_snapshots: number;
    prediction_snapshots: number;
    reconciled_verifications: number;
  };
  scheduler_summary: {
    recent_runs: number;
    success_rate_pct: number | null;
    last_success_iso: string | null;
    last_duration_ms: number | null;
  };
  runtime_telemetry: RuntimeTelemetryResponse;
  sources: Array<{
    key: string;
    name_zh: string;
    name_en: string;
    role_zh: string;
    health_code: "HEALTHY" | "DEGRADED" | "WARNING" | "IDLE";
    health_zh: string;
    last_success_iso: string | null;
    runs_sampled: number;
    success_rate_pct: number | null;
    avg_latency_ms: number | null;
    p95_latency_ms: number | null;
    latest_record_count: number;
  }>;
}

export interface LiveAuditReviewResponse {
  record_origin: "LIVE_FORMAL_LEDGER";
  reconciled_count: number;
  calibration_bins: Array<{
    bin: string;
    count: number;
    pred_prob_pct: number;
    observed_freq_pct: number | null;
  }>;
  top_miss_cases: Array<{
    snapshot_id: number;
    public_id: string;
    symbol: string;
    horizon: string;
    as_of_iso: string;
    target_date: string;
    base_price: number;
    predicted_return_pct: number;
    actual_return_pct: number;
    abs_error_pct: number;
    is_direction_hit: boolean;
    is_within_interval: boolean;
    diagnosis_zh: string;
  }>;
}

export interface PriceMoveAttributionResponse {
  symbol: string;
  name_zh: string;
  price: number | null;
  change_pct: number;
  volume_ratio_20d: number | null;
  composite_factor_score: number | null;
  headline_zh: string;
  reasons: Array<{
    tag: string;
    tone: "up" | "down" | "neutral";
    text: string;
    source: string;
  }>;
}

export interface MorningBriefResponse {
  as_of_iso: string;
  greeting_headline_zh: string;
  global_summary_zh: string;
  watchlist_brief: Array<{
    symbol: string;
    name_zh: string;
    price: number | null;
    change_pct: number | null;
    pred_5d_pct: number | null;
    outlook_zh: string;
    factor_score: number | null;
    note_zh: string;
  }>;
  anomalies: Array<{
    symbol: string;
    name_zh: string;
    type_zh: string;
    severity: "HIGH" | "MEDIUM";
    tone: "up" | "down";
    metric_text: string;
    detail_zh: string;
  }>;
}

export interface StockPkEvalItem {
  symbol: string;
  name_zh: string;
  category?: string;
  status: string;
  start_date?: string;
  end_date?: string;
  start_price?: number;
  end_price?: number;
  total_return_pct?: number;
  price_only_return_pct?: number;
  annualized_vol_pct?: number;
  max_drawdown_pct?: number;
  expense_ratio_pct?: number | null;
  dividend_events_count?: number;
  ai_factor_score?: number | null;
  final_value_ntd?: number;
  profit_ntd?: number;
  curve?: Array<{ date: string; ntd: number; ret_pct: number }>;
}

export interface StockPkAndTimemachineResponse {
  months: number;
  lump_sum_ntd: number;
  winner_by_return: string;
  a: StockPkEvalItem;
  b: StockPkEvalItem;
}

export interface PortfolioShockResponse {
  scenario_code: string;
  title_zh: string;
  desc_zh: string;
  available_scenarios: Array<{ code: string; title_zh: string }>;
  unpriced_positions_count?: number;
  portfolio_value_ntd: number;
  estimated_impact_ntd: number;
  estimated_impact_pct: number;
  post_shock_value_ntd: number;
  positions: Array<{
    symbol: string;
    name_zh: string;
    quote_available?: boolean;
    price_source?: string;
    current_value_ntd: number | null;
    shock_pct: number;
    shock_ntd: number | null;
  }>;
}

export interface RuntimeTelemetryResponse {
  process_boot_iso: string;
  total_requests: number;
  http_5xx_count: number;
  http_4xx_count: number;
  error_5xx_rate_pct: number;
  avg_latency_ms: number;
  p95_latency_ms: number;
  recent_issues_count: number;
  recent_issues: Array<{
    timestamp_iso: string;
    method: string;
    path: string;
    status_code: number;
    duration_ms: number;
    issue_type: string;
    detail: string;
  }>;
  usage_and_feedback?: {
    feature_counts: Record<string, number>;
    feedback_count: number;
    recent_feedback: Array<{
      id: number;
      created_at_iso: string;
      category: string;
      page_path: string;
      message: string;
    }>;
  };
}

const ADMIN_TOKEN_STORAGE_KEY = "twmi_admin_token";

export function getStoredAdminToken(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredAdminToken(token: string): void {
  if (typeof window === "undefined") return;
  try {
    if (token.trim()) {
      window.sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}

const SWR_PREFIX = "twmi_swr_v10:";
const ACTIVE_BUILD_ID_KEY = "twmi_active_build_id";
const MEM_CACHE = new Map<string, { ts: number; data: unknown }>();
const INFLIGHT_PREFETCH = new Set<string>();

export function syncBuildIdAndPurgeStaleCaches(remoteBuildId: string): boolean {
  if (typeof window === "undefined" || !remoteBuildId) return false;
  try {
    const prevBuild = window.localStorage.getItem(ACTIVE_BUILD_ID_KEY);
    if (prevBuild && prevBuild !== remoteBuildId) {
      MEM_CACHE.clear();
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith("twmi_swr_")) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        window.localStorage.removeItem(k);
      }
      window.localStorage.setItem(ACTIVE_BUILD_ID_KEY, remoteBuildId);
      if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: "PURGE_RUNTIME_CACHE" });
      }
      return true;
    }
    if (!prevBuild) {
      window.localStorage.setItem(ACTIVE_BUILD_ID_KEY, remoteBuildId);
    }
  } catch {
    // Ignore storage errors
  }
  return false;
}

export async function fetchApi<T>(
  path: string,
  init?: RequestInit & { timeoutMs?: number; retries?: number }
): Promise<T> {
  const isGet = !init?.method || init.method.toUpperCase() === "GET";
  const timeoutMs = init?.timeoutMs ?? 35_000;
  const maxRetries = init?.retries ?? (isGet ? 1 : 0);
  const externalSignal = init?.signal;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort(externalSignal?.reason);
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort(externalSignal.reason);
      } else {
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      controller.abort(new DOMException("Request timeout", "TimeoutError"));
    }, timeoutMs);

    try {
      const mergedHeaders = new Headers(init?.headers ?? undefined);
      if (!isGet && !mergedHeaders.has("X-Admin-Token")) {
        const savedToken = getStoredAdminToken();
        if (savedToken) {
          mergedHeaders.set("X-Admin-Token", savedToken);
        }
      }
      const res = await fetch(`/api/v1${path}`, {
        cache: isGet ? "default" : "no-store",
        ...init,
        headers: mergedHeaders,
        signal: controller.signal,
      });
      if (!res.ok) {
        if (res.status === 401 && typeof window !== "undefined") {
          window.dispatchEvent(new CustomEvent("twmi-admin-auth-required"));
        }
        // Retry once on transient cloud cold-start gateway errors (502/503/504)
        if (attempt < maxRetries && (res.status === 502 || res.status === 503 || res.status === 504)) {
          await new Promise((r) => setTimeout(r, 2000));
          continue;
        }
        throw new Error(`API HTTP ${res.status}`);
      }
      if (typeof window !== "undefined") {
        if (res.headers.get("X-TWMI-Sw-Cached") === "1") {
          window.dispatchEvent(new CustomEvent("twmi-offline-cache-active"));
        }
        const headerBuildId = res.headers.get("X-TWMI-Build-Id");
        if (headerBuildId) {
          syncBuildIdAndPurgeStaleCaches(headerBuildId);
        }
      }
      return (await res.json()) as T;
    } catch (err) {
      const isExternalAborted = Boolean(externalSignal?.aborted);
      if (isExternalAborted) throw err;
      const isRetryable =
        (err as Error).name === "TimeoutError" ||
        (err as Error).name === "TypeError";
      if (attempt < maxRetries && isRetryable) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onExternalAbort);
      }
    }
  }
  throw new Error("Request failed");
}

export function readSwrCache<T>(key: string, maxAgeMs = 12 * 3600 * 1000): T | null {
  const mem = MEM_CACHE.get(key);
  if (mem && Date.now() - mem.ts <= maxAgeMs) {
    return mem.data as T;
  }
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SWR_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts: number; data: T };
    if (!parsed || typeof parsed.ts !== "number") return null;
    if (Date.now() - parsed.ts > maxAgeMs) return null;
    MEM_CACHE.set(key, parsed);
    return parsed.data;
  } catch {
    return null;
  }
}

export function writeSwrCache<T>(key: string, data: T): void {
  const entry = { ts: Date.now(), data };
  MEM_CACHE.set(key, entry);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SWR_PREFIX + key, JSON.stringify(entry));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export interface StockTimelineNode {
  id: string;
  event_date: string;
  origin_tag: "HISTORICAL_FACT" | "PUBLISHED_FORECAST" | "MATURED_OUTCOME";
  origin_label_zh: string;
  category_zh: string;
  title_zh: string;
  detail_zh: string;
  source_name: string;
}

export interface StockTimelineProfileResponse {
  symbol: string;
  name_zh: string;
  asset_type: string;
  archetype_code: string;
  template_note_zh: string;
  profile: {
    week_52_high: number | null;
    week_52_low: number | null;
    week_52_percentile: number | null;
    ret_3m_pct: number | null;
    ret_1y_pct: number | null;
    max_drawdown_1y_pct: number | null;
    annualized_vol_60d_pct: number | null;
    inst_5d_net: number | null;
    tdcc_week_date: string | null;
    shareholder_count: number | null;
    major_400_pct: number | null;
    major_1000_pct: number | null;
  };
  timeline: StockTimelineNode[];
}

export function prefetchSwr<T>(path: string, key: string): void {
  if (typeof window === "undefined") return;
  if (INFLIGHT_PREFETCH.has(key)) return;
  const existing = MEM_CACHE.get(key);
  if (existing && Date.now() - existing.ts < 45_000) return;
  INFLIGHT_PREFETCH.add(key);
  fetchApi<T>(path)
    .then((data) => writeSwrCache(key, data))
    .catch(() => null)
    .finally(() => INFLIGHT_PREFETCH.delete(key));
}
