from __future__ import annotations

import json
import math
import uuid
from datetime import date, datetime, timedelta
from typing import Dict, List, Tuple
import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ, get_market_clock_snapshot, is_twse_trading_day
from app.core.registry import list_tw_research_universe
from app.db.models import (
    DailyBarORM,
    FactorSnapshotORM,
    PredictionSnapshotORM,
    QuoteSnapshotORM,
    TechnicalSnapshotORM,
)
from app.schemas.contracts import (
    HorizonCode,
    HorizonForecastContract,
    ProbabilityTier,
    ScenarioEstimate,
)
from app.services.global_risk_engine import (
    compute_global_situation_snapshot,
    fit_causal_global_lead_lag_ridge,
)
from app.services.twmi_v6_engine import (
    TWMI_V6_FEATURE_VERSION,
    TWMI_V6_MODEL_VERSION,
    compute_twmi_v6_live_cache,
)

MODEL_VERSION = TWMI_V6_MODEL_VERSION
FEATURE_VERSION = TWMI_V6_FEATURE_VERSION

HORIZON_SPECS: tuple[tuple[str, int, float], ...] = (
    ("1H", 0, 0.25),
    ("TODAY_CLOSE", 0, 0.45),
    ("NEXT_OPEN", 1, 0.55),
    ("1D", 1, 1.0),
    ("3D", 3, 3.0),
    ("5D", 5, 5.0),
    ("10D", 10, 10.0),
    ("20D", 20, 20.0),
)


def build_evidence_stance_zh(
    direction: str,
    expected_return_pct: float,
    prob_up_pct: float,
    prob_down_pct: float,
    probability_tier: str,
    oos_beats_baseline: bool | None = None,
    effective_n: int | None = None,
) -> Dict[str, str]:
    """
    VNext P3 Calibrated Evidence-Strength Wording:
    Distinguishes strong/moderate signals from weak advantage ('略偏多', '方向優勢不足')
    and low sample size ('樣本不足').
    """
    if probability_tier != "OOS_CALIBRATED" or (effective_n is not None and effective_n < 15):
        return {
            "stance_zh": "樣本不足（僅供區間觀察）",
            "evidence_grade": "LOW_SAMPLE",
            "note_zh": "有效獨立樣本較少或屬新股冷啟動，建議優先參考波動區間與失效支撐。",
        }

    prob_gap = abs(prob_up_pct - prob_down_pct)
    if direction == "FLAT" or prob_gap < 6.0 or abs(expected_return_pct) < 0.22:
        return {
            "stance_zh": "方向優勢不足（區間整理）",
            "evidence_grade": "INSUFFICIENT_EDGE",
            "note_zh": "多空機率差距小或預估報酬位於盤整門檻內，模型選擇暫不給單邊方向。",
        }

    if oos_beats_baseline is False:
        lbl = "略偏多（歷史勝率未贏均線）" if direction == "UP" else "略偏空（歷史勝率未贏均線）"
        return {
            "stance_zh": lbl,
            "evidence_grade": "WEAK_OOS_EDGE",
            "note_zh": "近期樣本外方向命中率低於簡單均線基準，訊號強度應保守折扣看待。",
        }

    if direction == "UP":
        lbl = "溫和偏多" if prob_gap >= 14.0 else "略偏多"
        return {
            "stance_zh": lbl,
            "evidence_grade": "MODERATE_EDGE" if prob_gap >= 14.0 else "MILD_EDGE",
            "note_zh": "多方機率高於空方，搭配預估高低區間與下方防守價核對風險。",
        }

    lbl = "溫和偏空" if prob_gap >= 14.0 else "略偏空"
    return {
        "stance_zh": lbl,
        "evidence_grade": "MODERATE_EDGE" if prob_gap >= 14.0 else "MILD_EDGE",
        "note_zh": "空方風險高於多方，留意跌破支撐與區間下緣風險。",
    }


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def advance_twse_trading_days(start_d: date, n_days: int) -> date:
    cur = start_d
    steps = max(0, n_days)
    while steps > 0:
        cur = cur + timedelta(days=1)
        if is_twse_trading_day(cur):
            steps -= 1
    while not is_twse_trading_day(cur):
        cur = cur + timedelta(days=1)
    return cur


def _compute_ewma_daily_vol(log_returns: np.ndarray) -> float:
    """RiskMetrics EWMA daily return std (decimal, e.g. 0.015 = 1.5%/day)."""
    if len(log_returns) < 10:
        return 0.014
    lam = 0.94
    var = float(np.var(log_returns[:20])) if len(log_returns) >= 20 else float(np.var(log_returns))
    for r in log_returns[-90:]:
        var = lam * var + (1.0 - lam) * float(r * r)
    return float(np.clip(math.sqrt(max(1e-8, var)), 0.0035, 0.065))


def _fit_empirical_autoreg_slope(log_returns: np.ndarray, horizon_days: int) -> Tuple[float, float, float]:
    """
    Fit simple ridge-regularized momentum -> forward h-day return slope on real historical data
    to ground expected return scaling empirically without look-ahead bias.
    Returns (hist_daily_drift, base_up_rate, ar_signal_pct).
    """
    h = max(1, horizon_days)
    if len(log_returns) < 60 + h:
        return 0.0002, 0.52, 0.0

    hist_drift = float(np.clip(np.mean(log_returns), -0.0025, 0.0025))
    # Rolling h-day forward sums on historical sample
    csum = np.concatenate([[0.0], np.cumsum(log_returns)])
    fwd_h = csum[20 + h :] - csum[20:-h]
    past_5 = csum[20:-h] - csum[15 : -h - 5]
    past_20 = csum[20:-h] - csum[: -h - 20]

    base_up_rate = float(np.mean(fwd_h > 0.0))
    X = np.column_stack([past_5, past_20])
    # Ridge L2 penalty lambda = 25.0 to prevent overfitting noise!
    xtx = X.T @ X + 25.0 * np.eye(2)
    w = np.linalg.solve(xtx, X.T @ fwd_h)

    cur_5 = float(np.sum(log_returns[-5:]))
    cur_20 = float(np.sum(log_returns[-20:]))
    pred_log_r = float(w[0] * cur_5 + w[1] * cur_20)
    return hist_drift, base_up_rate, pred_log_r * 100.0


def _compute_conformal_quantiles_and_pav_probs(
    log_returns: np.ndarray,
    horizon_days: int,
    eff_days: float,
    expected_ret_pct: float,
    sigma_h_pct: float,
    flat_tau_pct: float,
) -> Tuple[float, float, float, float, float, bool]:
    """
    Distribution-Free Locally-Adaptive Split-Conformal Interval & Isotonic PAV Calibrator:
      - Strictly uses matured historical windows up to `len(log_returns) - h` (ZERO future lookahead).
      - Normalizes past forecast residuals by local trailing EWMA volatility so P10/P90 capture
        Taiwan stocks' asymmetric gap skew and fat tails without Gaussian assumptions!
      - Fits Pool-Adjacent-Violators (PAV) isotonic regression on past directional scores vs
        realized UP / DOWN indicators, blended conservatively with smooth Gaussian base prior,
        guaranteeing `p_up + p_flat + p_down == 100.0%`.
    Returns `(q10_z, q90_z, p_up, p_flat, p_down, is_conformal_calibrated)`.
    """
    g_down = _norm_cdf((-flat_tau_pct - expected_ret_pct) / max(0.18, sigma_h_pct))
    g_up = 1.0 - _norm_cdf((flat_tau_pct - expected_ret_pct) / max(0.18, sigma_h_pct))

    h = max(1, horizon_days)
    n_tot = len(log_returns)
    if n_tot < 85 + h:
        p_up = round(float(np.clip(g_up * 100.0, 2.0, 94.0)), 1)
        p_down = round(float(np.clip(g_down * 100.0, 2.0, 94.0 - p_up)), 1)
        p_flat = round(100.0 - p_up - p_down, 1)
        return -1.2816, 1.2816, p_up, p_flat, p_down, False

    from app.services.ml_engine import isotonic_fit, isotonic_predict

    csum = np.concatenate([[0.0], np.cumsum(log_returns)])
    start_t = max(35, n_tot - 260 - h)
    end_t = n_tot - h  # strictly matured before last h bars!

    # Fast rolling EWMA daily variance up to each t
    lam = 0.94
    var_t = float(np.var(log_returns[:start_t])) if start_t >= 10 else 0.0002
    std_resids: List[float] = []
    raw_up_probs: List[float] = []
    raw_dn_probs: List[float] = []
    y_up_list: List[float] = []
    y_dn_list: List[float] = []

    sqrt_eff = math.sqrt(max(0.25, eff_days))
    min_tau = 0.15 if eff_days < 1.0 else (0.35 if eff_days <= 3.0 else 0.55)

    # Fit strictly causal ridge weights on prefix [20, start_t) so conformal residuals
    # match regularized autoregressive dynamics without any look-ahead bias.
    w_ridge = np.array([0.08, 0.03], dtype=float)
    if start_t >= 60 + h:
        pre_fwd = csum[20 + h : start_t] - csum[20 : start_t - h]
        pre_p5 = csum[20 : start_t - h] - csum[15 : start_t - h - 5]
        pre_p20 = csum[20 : start_t - h] - csum[: start_t - h - 20]
        if len(pre_fwd) >= 25:
            X_pre = np.column_stack([pre_p5, pre_p20])
            w_ridge = np.linalg.solve(X_pre.T @ X_pre + 25.0 * np.eye(2), X_pre.T @ pre_fwd)

    for t in range(start_t, end_t):
        r_prev = float(log_returns[t - 1])
        var_t = lam * var_t + (1.0 - lam) * (r_prev * r_prev)
        sig_d_t = float(np.clip(math.sqrt(max(1e-8, var_t)), 0.0035, 0.065))
        sig_h_t = max(0.18, sig_d_t * sqrt_eff * 100.0)

        # Past causal ridge forecast at t (using only returns strictly before t)
        p5 = float(csum[t] - csum[t - 5]) * 100.0
        p20 = float(csum[t] - csum[t - 20]) * 100.0
        drift_t = float(csum[t] / max(1, t)) * eff_days * 100.0
        ar_t = float(w_ridge[0] * p5 + w_ridge[1] * p20)
        if eff_days < 1.0:
            ar_t = ar_t * math.sqrt(eff_days)
        hat_r_t = float(np.clip(0.75 * ar_t + 0.25 * drift_t, -2.0 * sig_h_t, 2.0 * sig_h_t))

        # Realized h-day return (scaled to eff_days for sub-day horizons)
        fwd_log = float(csum[t + h] - csum[t])
        if eff_days < 1.0:
            fwd_log = fwd_log * math.sqrt(eff_days)
        act_r_t = (math.exp(fwd_log) - 1.0) * 100.0

        std_resids.append((act_r_t - hat_r_t) / sig_h_t)

        tau_t = max(min_tau, 0.35 * sig_h_t)
        raw_u = 1.0 - _norm_cdf((tau_t - hat_r_t) / sig_h_t)
        raw_d = _norm_cdf((-tau_t - hat_r_t) / sig_h_t)
        raw_up_probs.append(raw_u)
        raw_dn_probs.append(raw_d)
        y_up_list.append(1.0 if act_r_t > tau_t else 0.0)
        y_dn_list.append(1.0 if act_r_t < -tau_t else 0.0)

    m = len(std_resids)
    if m < 30:
        p_up = round(float(np.clip(g_up * 100.0, 2.0, 94.0)), 1)
        p_down = round(float(np.clip(g_down * 100.0, 2.0, 94.0 - p_up)), 1)
        p_flat = round(100.0 - p_up - p_down, 1)
        return -1.2816, 1.2816, p_up, p_flat, p_down, False

    arr_res = np.sort(np.array(std_resids, dtype=float))
    # Finite-sample conformal quantile indices for 80% coverage (P10 to P90)
    idx_lo = max(0, min(m - 1, int(math.floor(0.10 * (m + 1))) - 1))
    idx_hi = max(0, min(m - 1, int(math.ceil(0.90 * (m + 1))) - 1))
    q10_z = float(np.clip(arr_res[idx_lo], -2.85, -0.75))
    q90_z = float(np.clip(arr_res[idx_hi], 0.75, 2.85))

    # Fit Isotonic PAV probability calibration on matured OOS pairs
    kx_u, ky_u = isotonic_fit(np.array(raw_up_probs), np.array(y_up_list))
    kx_d, ky_d = isotonic_fit(np.array(raw_dn_probs), np.array(y_dn_list))
    pav_u = isotonic_predict(kx_u, ky_u, g_up)
    pav_d = isotonic_predict(kx_d, ky_d, g_down)

    # Blend 70% empirical PAV + 30% smooth parametric base to prevent step jumps
    cal_u = 0.70 * pav_u + 0.30 * g_up
    cal_d = 0.70 * pav_d + 0.30 * g_down
    cal_f = max(0.04, 1.0 - g_up - g_down)

    tot_p = max(1e-6, cal_u + cal_d + cal_f)
    p_up = round(float(np.clip((cal_u / tot_p) * 100.0, 2.0, 94.0)), 1)
    p_down = round(float(np.clip((cal_d / tot_p) * 100.0, 2.0, 94.0 - p_up)), 1)
    p_flat = round(100.0 - p_up - p_down, 1)
    return round(q10_z, 3), round(q90_z, 3), p_up, p_flat, p_down, True


def generate_and_persist_predictions(
    db: Session,
    symbols: List[str] | None = None,
    batch_key: str | None = None,
) -> Dict[str, object]:
    now_tpe = datetime.now(tz=TAIPEI_TZ)
    as_of_iso = now_tpe.isoformat()
    clock = get_market_clock_snapshot(now_tpe)
    is_regular = clock["twse_session_code"] == "REGULAR_TRADING"
    is_noon = now_tpe.hour == 12
    batch_id = batch_key.strip() if batch_key and batch_key.strip() else f"run-{now_tpe.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:6]}"

    all_meta = {
        str(m["symbol"]): m
        for m in list_tw_research_universe()
    }
    target_syms = symbols if symbols else list(all_meta.keys())

    # VNext P2 Idempotency Gate: re-running an explicit batch_key never duplicates published snapshots!
    if batch_key and batch_key.strip():
        existing_in_batch = db.scalars(
            select(PredictionSnapshotORM).where(
                PredictionSnapshotORM.batch_run_id == batch_id,
                PredictionSnapshotORM.symbol.in_(target_syms),
            )
        ).all()
        if existing_in_batch:
            return {
                "batch_run_id": batch_id,
                "symbols_predicted": len({r.symbol for r in existing_in_batch}),
                "snapshots_created": 0,
                "idempotent_reused": len(existing_in_batch),
                "model_version": MODEL_VERSION,
            }

    # Preload 0050 returns, vol & global macro bars for causal cross-border lead-lag & risk regime
    global_sit = compute_global_situation_snapshot(db)
    glb_vol_mult = float(global_sit["vol_expansion_mult"])
    glb_down_skew_z = float(global_sit["downside_skew_z"])
    glb_risk_idx = float(global_sit["global_risk_index"])

    bars_0050 = db.scalars(
        select(DailyBarORM)
        .where(DailyBarORM.symbol == "0050")
        .order_by(DailyBarORM.trade_date.asc())
    ).all()
    sox_bars = db.scalars(
        select(DailyBarORM).where(DailyBarORM.symbol == "^SOX").order_by(DailyBarORM.trade_date.asc())
    ).all()
    vix_bars = db.scalars(
        select(DailyBarORM).where(DailyBarORM.symbol == "^VIX").order_by(DailyBarORM.trade_date.asc())
    ).all()
    fx_bars = db.scalars(
        select(DailyBarORM).where(DailyBarORM.symbol == "TWD=X").order_by(DailyBarORM.trade_date.asc())
    ).all()
    tr_0050 = np.array([b.tr_adj_close for b in bars_0050], dtype=float)
    log_r_0050 = np.diff(np.log(np.maximum(tr_0050, 1e-6))) if len(tr_0050) > 2 else np.array([0.0])
    sigma_0050 = _compute_ewma_daily_vol(log_r_0050)

    # Precompute unified TWMI-v6 (FToken-OrthoGraph-ASACI) once per batch (~1.5s CPU for entire universe)
    v6_live_map, v6_gov_stats = compute_twmi_v6_live_cache(db)

    created_count = 0
    executed_iso = datetime.now(tz=TAIPEI_TZ).isoformat()

    for sym in target_syms:
        meta = all_meta.get(sym)
        if not meta:
            continue
        arch = str(meta["archetype_code"])
        snap = db.get(QuoteSnapshotORM, sym)
        fsnap = db.get(FactorSnapshotORM, sym)
        tsnap = db.get(TechnicalSnapshotORM, sym)
        bars = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.asc())
        ).all()

        # Strict Data Sufficiency Gate (Section 03): never fabricate forecasts when history < 30 bars
        if len(bars) < 30:
            continue

        if snap and snap.price and snap.price > 0:
            base_price = round(float(snap.price), 2)
            quote_src_label = f"{snap.source_name} ({snap.market_time_iso})"
            price_basis_code = "LIVE_QUOTE_PRICE"
            cutoff_iso = snap.market_time_iso or as_of_iso
        else:
            base_price = round(float(bars[-1].split_adj_close), 2)
            quote_src_label = f"{bars[-1].source_name} ({bars[-1].trade_date} 日K收盤)"
            price_basis_code = "SPLIT_ADJ_CLOSE"
            cutoff_iso = f"{bars[-1].trade_date} 13:30"

        if base_price <= 0:
            continue

        tr_arr = np.array([b.tr_adj_close for b in bars], dtype=float)
        log_r = np.diff(np.log(np.maximum(tr_arr, 1e-6))) if len(tr_arr) > 2 else log_r_0050
        n_bars = len(bars)

        daily_sigma = _compute_ewma_daily_vol(log_r)
        if n_bars < 240:
            # Cold-start shrinkage toward 0050 benchmark volatility (e.g., 009816 with 206 bars)
            daily_sigma = 0.65 * daily_sigma + 0.35 * sigma_0050
            prob_tier = ProbabilityTier.MODEL_UNCALIBRATED
        else:
            prob_tier = ProbabilityTier.OOS_CALIBRATED

        comp_score = float(fsnap.composite_score) if fsnap else 0.0
        factors_list = json.loads(fsnap.factors_json) if fsnap else []

        # Extract top drivers & risks from actual factors
        sorted_pos = sorted(factors_list, key=lambda x: x.get("contribution", 0.0), reverse=True)
        sorted_neg = sorted(factors_list, key=lambda x: x.get("contribution", 0.0))

        drivers = [
            f"{f['factor_name_zh']} ({f['score']:+.0f})：{f['rationale']}"
            for f in sorted_pos[:2]
            if f.get("score", 0) >= 0
        ] or [f"綜合多因子中性均衡 (Score {comp_score:+.1f})"]

        risks = [
            f"{f['factor_name_zh']} ({f['score']:+.0f})：{f['rationale']}"
            for f in sorted_neg[:2]
            if f.get("score", 0) < 10
        ] or ["留意國際科技股與外資期現貨突發波動"]

        s1 = tsnap.support_1 if tsnap and tsnap.support_1 else round(base_price * 0.97, 2)
        r1 = tsnap.resistance_1 if tsnap and tsnap.resistance_1 else round(base_price * 1.03, 2)

        # Check prior formal prediction batch for carry-forward gate (Section 6.2)
        prev_batch_id = db.scalar(
            select(PredictionSnapshotORM.batch_run_id)
            .where(PredictionSnapshotORM.symbol == sym)
            .order_by(PredictionSnapshotORM.id.desc())
            .limit(1)
        )
        prev_by_h: Dict[str, PredictionSnapshotORM] = {}
        if prev_batch_id:
            for pr in db.scalars(
                select(PredictionSnapshotORM).where(
                    PredictionSnapshotORM.symbol == sym,
                    PredictionSnapshotORM.batch_run_id == prev_batch_id,
                )
            ).all():
                prev_by_h[pr.horizon] = pr

        for h_code, days_ahead, eff_days in HORIZON_SPECS:
            hist_drift, base_up_rate, ar_ret_pct = _fit_empirical_autoreg_slope(
                log_r, max(1, days_ahead)
            )
            glb_exo_ret_pct, learned_sox_sens = fit_causal_global_lead_lag_ridge(
                bars, sox_bars, vix_bars, fx_bars, max(1, days_ahead)
            )

            # Horizon target timestamp (respecting TWSE trading calendar & non-trading hours!)
            today_d = now_tpe.date()
            if h_code == "1H":
                if is_regular:
                    tgt_dt = (now_tpe + timedelta(hours=1)).strftime("%Y-%m-%d %H:%M")
                else:
                    nxt_d = advance_twse_trading_days(today_d, 0 if is_twse_trading_day(today_d) and now_tpe.hour < 9 else 1)
                    tgt_dt = f"{nxt_d.isoformat()} 10:00 (下一有效交易首小時)"
            elif h_code == "TODAY_CLOSE":
                nxt_d = today_d if (is_twse_trading_day(today_d) and now_tpe.hour < 14) else advance_twse_trading_days(today_d, 1)
                tgt_dt = f"{nxt_d.isoformat()} 13:30"
            elif h_code == "NEXT_OPEN":
                nxt_d = advance_twse_trading_days(today_d, 0 if (is_twse_trading_day(today_d) and now_tpe.hour < 9) else 1)
                tgt_dt = f"{nxt_d.isoformat()} 09:00"
            else:
                nxt_d = advance_twse_trading_days(today_d, days_ahead)
                tgt_dt = f"{nxt_d.isoformat()} 13:30"

            # Horizon volatility (%) with forward Global Macro & Geopolitical Stress Expansion!
            arch_vol_sens = 1.12 if ("SEMI" in arch or "AI_" in arch or "LEVERAGED" in arch) else (
                0.85 if "HIGH_DIVIDEND" in arch else 1.0
            )
            eff_glb_mult = 1.0 + (glb_vol_mult - 1.0) * arch_vol_sens
            sigma_h_pct = daily_sigma * math.sqrt(eff_days) * 100.0 * eff_glb_mult
            sigma_h_pct = max(0.18, sigma_h_pct)

            # 6 Baseline Model Outputs (%)
            b1_rw = 0.0
            b2_drift = round(hist_drift * eff_days * 100.0, 3)
            mom_5d = float(np.sum(log_r[-5:])) * 100.0 if len(log_r) >= 5 else 0.0
            b3_mom = round(np.clip(mom_5d * 0.12 * math.sqrt(eff_days), -6.0, 6.0), 3)
            ma20_v = (tsnap.bb_mid if tsnap else None) or base_price
            ma60_v = json.loads(tsnap.indicators_json).get("mas", {}).get("MA60") if tsnap else None
            b4_macross = round((0.18 if (ma60_v and ma20_v >= ma60_v) else -0.12) * math.sqrt(eff_days), 3)

            baselines = {
                "B1_RANDOM_WALK_PCT": b1_rw,
                "B2_HIST_DRIFT_PCT": b2_drift,
                "B3_MOMENTUM_PCT": b3_mom,
                "B4_MA_CROSS_PCT": b4_macross,
                "B5_HIST_UP_RATE_PCT": round(base_up_rate * 100.0, 1),
                "B6_EWMA_SIGMA_PCT": round(sigma_h_pct, 2),
                "GLOBAL_RISK_INDEX": glb_risk_idx,
                "GLOBAL_LEAD_RIDGE_PCT": round(glb_exo_ret_pct, 3),
                "LEARNED_SOX_SENS": learned_sox_sens,
            }

            # Regime-Adaptive & Horizon-Aware Blending (Phase 03 Accuracy Upgrade)
            regime_code = (
                getattr(tsnap, "market_regime", None) if tsnap else None
            ) or "CONSOLIDATION"
            factor_alpha_pct = (comp_score / 100.0) * (0.34 * sigma_h_pct)
            if abs(glb_exo_ret_pct) > 1e-6:
                ar_global_mix = 0.68 * glb_exo_ret_pct + 0.32 * ar_ret_pct if eff_days <= 1.0 else (
                    0.58 * glb_exo_ret_pct + 0.42 * ar_ret_pct
                )
            else:
                ar_global_mix = ar_ret_pct

            if eff_days <= 1.0:
                w_fac, w_ar, w_dft = 0.42, 0.44, 0.14
            elif eff_days <= 3.0:
                w_fac, w_ar, w_dft = 0.48, 0.36, 0.16
            else:
                w_fac, w_ar, w_dft = 0.58, 0.24, 0.18

            regime_damp = 0.80 if regime_code == "HIGH_VOL_CHOP" else (
                0.90 if regime_code == "LOW_VOL_CONSOLIDATION" else 1.0
            )
            expected_ret_pct = regime_damp * (
                w_fac * factor_alpha_pct + w_ar * ar_global_mix + w_dft * b2_drift
            )
            active_model_ver = MODEL_VERSION

            # P9 Governance Hook: if a challenger won & was promoted for this horizon, blend OOS-validated ML signal
            if h_code in ("1D", "5D", "20D"):
                from app.services.ml_engine import get_promoted_champion, live_ml_expected_return_pct

                prom_code = get_promoted_champion(db, h_code)
                if prom_code:
                    ml_ret = live_ml_expected_return_pct(db, sym, max(1, days_ahead), prom_code)
                    if ml_ret is not None:
                        expected_ret_pct = 0.55 * ml_ret + 0.45 * factor_alpha_pct
                        active_model_ver = f"{MODEL_VERSION}+{prom_code.lower()}"

            # Section 08 Leveraged 2X ETF exact variance-decay adjustment!
            if arch == "ETF_LEVERAGED_2X":
                idx_mu = expected_ret_pct / 200.0  # underlying index decimal return
                var_drag = 0.5 * 2.0 * (2.0 - 1.0) * (sigma_0050 ** 2) * eff_days
                roll_cost = 0.00012 * eff_days
                lev_ret = ((1.0 + idx_mu) ** 2) * math.exp(-var_drag - roll_cost) - 1.0
                expected_ret_pct = lev_ret * 100.0

            expected_ret_pct = round(float(np.clip(expected_ret_pct, -2.2 * sigma_h_pct, 2.2 * sigma_h_pct)), 2)

            # Carry-forward gate: if market closed / no material price (<0.05%) or factor (<0.8) change, carry forward prior estimate honestly
            carried_reason = None
            prev_row = prev_by_h.get(h_code)
            if prev_row and prev_row.base_price > 0:
                price_diff_pct = abs((base_price / prev_row.base_price) - 1.0) * 100.0
                fac_diff = abs(comp_score - prev_row.composite_factor_score)
                if price_diff_pct < 0.05 and fac_diff < 0.8:
                    expected_ret_pct = prev_row.expected_return_pct
                    carried_reason = "無顯著新增價格(<0.05%)或因子變動(<0.8)，依規範沿用前次模型推論"

            # Volatility-scaled Flat Threshold (%)
            min_tau = 0.15 if eff_days < 1.0 else (0.35 if eff_days <= 3.0 else 0.55)
            flat_tau_pct = round(max(min_tau, 0.35 * sigma_h_pct), 2)

            v6_out = v6_live_map.get((sym, h_code))
            if v6_out is not None:
                # Unified TWMI-v6 (FToken-OrthoGraph-ASACI) overrides point, asymmetric ASACI cone & calibrated probs
                expected_ret_pct = float(v6_out.expected_return_pct)
                p_up = float(v6_out.prob_up_pct)
                p_flat = float(v6_out.prob_flat_pct)
                p_down = float(v6_out.prob_down_pct)
                direction = str(v6_out.direction)
                low_ret_raw = float(v6_out.low_ret_pct)
                high_ret_raw = float(v6_out.high_ret_pct)
                sigma_h_pct = max(0.20, float(v6_out.sigma_qlike_pct))
                q10_z = round((low_ret_raw - expected_ret_pct) / sigma_h_pct, 3)
                q90_z = round((high_ret_raw - expected_ret_pct) / sigma_h_pct, 3)
                is_conformal = True
                active_model_ver = TWMI_V6_MODEL_VERSION
                baselines["B6_EWMA_SIGMA_PCT"] = round(sigma_h_pct, 2)
                baselines["CONFORMAL_Q10_Z"] = q10_z
                baselines["CONFORMAL_Q90_Z"] = q90_z
                baselines["JM_STATE"] = v6_out.jm_state
                baselines["JM_STATE_CODE"] = v6_out.jm_state_code
                baselines["JM_STATE_ZH"] = v6_out.jm_state_zh
                baselines["JM_STRESS_PROB"] = v6_out.jm_stress_prob
                baselines["META_ABSTAINED"] = v6_out.meta_abstained
                baselines["BRANCH_DISAGREEMENT"] = v6_out.branch_disagreement
                baselines["V6_REASON_TAGS_ZH"] = v6_out.reason_tags_zh
                if h_code in v6_gov_stats:
                    st_h = v6_gov_stats[h_code]
                    baselines["V6_RANK_IC"] = st_h.get("rank_ic")
                    baselines["V6_QLIKE"] = st_h.get("qlike")
                    baselines["V6_CPCV_PBO"] = st_h.get("cpcv_pbo")
                    baselines["V6_DSR_PROB"] = st_h.get("dsr_prob")
                center_p = round(base_price * (1.0 + expected_ret_pct / 100.0), 2)
                low_p = round(max(0.01, base_price * (1.0 + low_ret_raw / 100.0)), 2)
                high_p = round(max(center_p, base_price * (1.0 + high_ret_raw / 100.0)), 2)
                center_p = round(float(np.clip(center_p, low_p, high_p)), 2)
            else:
                # Fallback for intraday sub-day horizons (1H, TODAY_CLOSE, NEXT_OPEN) or cold-start symbols
                q10_z, q90_z, p_up, p_flat, p_down, is_conformal = _compute_conformal_quantiles_and_pav_probs(
                    log_returns=log_r,
                    horizon_days=max(1, days_ahead),
                    eff_days=eff_days,
                    expected_ret_pct=expected_ret_pct,
                    sigma_h_pct=sigma_h_pct,
                    flat_tau_pct=flat_tau_pct,
                )
                baselines["CONFORMAL_Q10_Z"] = q10_z
                baselines["CONFORMAL_Q90_Z"] = q90_z

                if p_up >= p_down + 5.0 and expected_ret_pct > 0.12:
                    direction = "UP"
                elif p_down >= p_up + 5.0 and expected_ret_pct < -0.12:
                    direction = "DOWN"
                else:
                    direction = "FLAT"

                center_p = round(base_price * (1.0 + expected_ret_pct / 100.0), 2)
                low_ret_raw = expected_ret_pct + (q10_z + glb_down_skew_z) * sigma_h_pct
                high_ret_raw = expected_ret_pct + q90_z * sigma_h_pct
                low_p = round(max(0.01, base_price * (1.0 + low_ret_raw / 100.0)), 2)
                high_p = round(max(center_p, base_price * (1.0 + high_ret_raw / 100.0)), 2)
                center_p = round(float(np.clip(center_p, low_p, high_p)), 2)

            # VNext P0 Guarantee: displayed expected_return_pct & scenario returns MUST recompute
            # identically from (target_price / base_price - 1) * 100!
            expected_ret_pct = round(((center_p / base_price) - 1.0) * 100.0, 2)
            low_ret_pct = round(((low_p / base_price) - 1.0) * 100.0, 2)
            high_ret_pct = round(((high_p / base_price) - 1.0) * 100.0, 2)

            conflict_pen = (fsnap.signal_conflict_index if fsnap else 25.0) * 0.25
            sample_pen = 14.0 if n_bars < 240 else 0.0
            horizon_pen = math.log1p(eff_days) * 4.5
            global_stress_pen = max(0.0, (glb_risk_idx - 50.0) * 0.18)
            conf_pct = round(
                float(np.clip(82.0 - conflict_pen - sample_pen - horizon_pen - global_stress_pen, 30.0, 88.0)),
                1,
            )

            bull_scen = ScenarioEstimate(
                label_zh="樂觀情境 (P90)",
                expected_return_pct=high_ret_pct,
                target_price=high_p,
                condition_summary=f"突破近期壓力 {r1} 且外資與國際費半同步轉強",
            )
            base_scen = ScenarioEstimate(
                label_zh="基準情境 (P50)",
                expected_return_pct=expected_ret_pct,
                target_price=center_p,
                condition_summary=f"依正交八因子 ({comp_score:+.1f}) 與歷史波動收斂推估",
            )
            bear_scen = ScenarioEstimate(
                label_zh="悲觀情境 (P10)",
                expected_return_pct=low_ret_pct,
                target_price=low_p,
                condition_summary=f"跌破支撐 {s1} 或國際風險指標 VIX 急升",
            )

            invalidation = [
                f"收盤跌破關鍵支撐 {s1}" if direction != "DOWN" else f"放量站回關鍵壓力 {r1}",
                "重大突發重訊或 FOMC 利率路徑超預期轉向",
            ]

            pub_iso = datetime.now(tz=TAIPEI_TZ).isoformat()

            # Validate against strict Pydantic contract (probabilities == 100%, bounds valid!)
            validated = HorizonForecastContract(
                symbol=sym,
                horizon=HorizonCode(h_code),
                as_of_iso=as_of_iso,
                executed_at_iso=executed_iso,
                published_at_iso=pub_iso,
                target_time_iso=tgt_dt,
                base_price=base_price,
                direction=direction,
                expected_return_pct=expected_ret_pct,
                center_price=center_p,
                interval_low=low_p,
                interval_high=high_p,
                flat_threshold_pct=flat_tau_pct,
                prob_up_pct=p_up,
                prob_flat_pct=p_flat,
                prob_down_pct=p_down,
                probability_tier=prob_tier,
                confidence_pct=conf_pct,
                bull_scenario=bull_scen,
                base_scenario=base_scen,
                bear_scenario=bear_scen,
                primary_drivers=drivers,
                key_risks=risks,
                invalidation_triggers=invalidation,
                model_version=active_model_ver,
                feature_version=FEATURE_VERSION,
                is_noon_benchmark=is_noon,
                carried_forward_reason=carried_reason,
            )

            pub_id = f"snap-{sym}-{h_code}-{now_tpe.strftime('%Y%m%dT%H%M%S')}-{uuid.uuid4().hex[:4]}"
            applicable_flag = h_code != "1H" or is_regular
            init_status = "PREDICTION_PENDING" if applicable_flag else "UNRECONCILABLE"

            db.add(
                PredictionSnapshotORM(
                    public_id=pub_id,
                    parent_snapshot_id=prev_row.id if prev_row else None,
                    batch_run_id=batch_id,
                    symbol=sym,
                    horizon=validated.horizon.value,
                    as_of_iso=validated.as_of_iso,
                    data_cutoff_iso=cutoff_iso,
                    executed_at_iso=validated.executed_at_iso,
                    published_at_iso=validated.published_at_iso,
                    target_time_iso=validated.target_time_iso,
                    trading_days_ahead=days_ahead,
                    is_applicable=applicable_flag,
                    base_price=validated.base_price,
                    quote_source=quote_src_label,
                    price_basis=price_basis_code,
                    direction=validated.direction,
                    expected_return_pct=validated.expected_return_pct,
                    center_price=validated.center_price,
                    interval_low=validated.interval_low,
                    interval_high=validated.interval_high,
                    bull_price=bull_scen.target_price,
                    bear_price=bear_scen.target_price,
                    flat_threshold_pct=validated.flat_threshold_pct,
                    prob_up_pct=validated.prob_up_pct,
                    prob_flat_pct=validated.prob_flat_pct,
                    prob_down_pct=validated.prob_down_pct,
                    probability_tier=validated.probability_tier.value,
                    confidence_pct=validated.confidence_pct,
                    composite_factor_score=comp_score,
                    factors_snapshot_json=fsnap.factors_json if fsnap else "[]",
                    baselines_json=json.dumps(baselines),
                    scenarios_json=json.dumps(
                        {
                            "bull": bull_scen.model_dump(),
                            "base": base_scen.model_dump(),
                            "bear": bear_scen.model_dump(),
                        },
                        ensure_ascii=False,
                    ),
                    primary_drivers_json=json.dumps(drivers, ensure_ascii=False),
                    key_risks_json=json.dumps(risks, ensure_ascii=False),
                    invalidation_triggers_json=json.dumps(invalidation, ensure_ascii=False),
                    model_version=active_model_ver,
                    feature_version=FEATURE_VERSION,
                    is_noon_benchmark=is_noon,
                    carried_forward_reason=carried_reason,
                    verification_status=init_status,
                )
            )
            created_count += 1

    db.commit()
    return {
        "batch_run_id": batch_id,
        "symbols_predicted": len(target_syms),
        "snapshots_created": created_count,
        "model_version": MODEL_VERSION,
    }
