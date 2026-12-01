from __future__ import annotations

import json
import math
from datetime import datetime
from typing import Dict, List, Optional, Sequence
import numpy as np
import pandas as pd
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ
from app.core.registry import list_instruments
from app.db.models import (
    DailyBarORM,
    PredictionSnapshotORM,
    PredictionVerificationORM,
    WalkForwardBacktestORM,
)
from app.services.prediction_engine import MODEL_VERSION, _norm_cdf

EVAL_HORIZONS: tuple[tuple[str, int], ...] = (
    ("1D", 1),
    ("3D", 3),
    ("5D", 5),
    ("10D", 10),
    ("20D", 20),
)

WINDOWS_MAP = {
    "7D": 7,
    "30D": 30,
    "90D": 90,
    "180D": 180,
    "ALL": 9999,
}


def _classify_3state(ret_pct: float, tau_pct: float) -> str:
    if ret_pct > tau_pct:
        return "UP"
    if ret_pct < -tau_pct:
        return "DOWN"
    return "FLAT"


def _multiclass_brier_and_logloss(
    p_up: float, p_flat: float, p_down: float, actual_cls: str
) -> tuple[float, float]:
    """
    3-class Brier score sum_{c} (p_c - y_c)^2 in [0, 2] and negative log-likelihood.
    """
    probs = np.array([p_up, p_flat, p_down], dtype=float) / 100.0
    probs = np.clip(probs, 1e-5, 1.0 - 1e-5)
    probs = probs / np.sum(probs)

    idx_map = {"UP": 0, "FLAT": 1, "DOWN": 2}
    y = np.zeros(3, dtype=float)
    t_idx = idx_map.get(actual_cls, 1)
    y[t_idx] = 1.0

    brier = float(np.sum((probs - y) ** 2))
    logloss = float(-math.log(probs[t_idx]))
    return round(brier, 4), round(logloss, 4)


def reconcile_matured_predictions(db: Session) -> int:
    """
    Reconcile any live PredictionSnapshotORM rows whose target_date now has actual closed bar data.
    Strictly enforces trade_date >= target_date and trade_date > as_of_date for >=1D horizons
    to prevent premature or look-ahead reconciliation!
    """
    now_iso = datetime.now(tz=TAIPEI_TZ).isoformat()
    pending = db.scalars(
        select(PredictionSnapshotORM).where(
            PredictionSnapshotORM.verification_status == "PREDICTION_PENDING"
        )
    ).all()

    reconciled = 0
    for snap in pending:
        tgt_date = snap.target_time_iso[:10]
        as_of_date = snap.as_of_iso[:10]
        if snap.trading_days_ahead >= 1 and tgt_date <= as_of_date:
            continue

        # Find base bar on or just before as_of_date and target bar on or after tgt_date
        base_bar = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == snap.symbol, DailyBarORM.trade_date <= as_of_date)
            .order_by(DailyBarORM.trade_date.desc())
            .limit(1)
        ).first()

        actual_bar = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == snap.symbol, DailyBarORM.trade_date >= tgt_date)
            .order_by(DailyBarORM.trade_date.asc())
            .limit(1)
        ).first()

        if not actual_bar or (snap.trading_days_ahead >= 1 and actual_bar.trade_date <= as_of_date):
            continue

        if base_bar and base_bar.tr_adj_close > 0:
            actual_ret_pct = round(
                ((actual_bar.tr_adj_close / base_bar.tr_adj_close) - 1.0) * 100.0, 2
            )
            actual_equiv_price = round(snap.base_price * (1.0 + actual_ret_pct / 100.0), 2)
        else:
            actual_equiv_price = actual_bar.split_adj_close
            actual_ret_pct = round(((actual_equiv_price / snap.base_price) - 1.0) * 100.0, 2)

        actual_dir = _classify_3state(actual_ret_pct, snap.flat_threshold_pct)
        abs_err = round(abs(snap.expected_return_pct - actual_ret_pct), 2)
        dir_hit = (snap.direction == actual_dir) or (
            snap.expected_return_pct * actual_ret_pct > 0
        )
        in_interval = snap.interval_low <= actual_equiv_price <= snap.interval_high
        brier, lloss = _multiclass_brier_and_logloss(
            snap.prob_up_pct, snap.prob_flat_pct, snap.prob_down_pct, actual_dir
        )

        if dir_hit and in_interval:
            note = "方向與 P10–P90 信賴區間雙重命中"
        elif in_interval:
            note = "實際價格落於預測信賴區間內，惟短期方向受盤整噪音干擾"
        else:
            note = "實際波動超出 P10–P90 預測區間（外生跳空或波動率突增）"

        existing_v = db.get(PredictionVerificationORM, snap.id)
        if existing_v is None:
            db.add(
                PredictionVerificationORM(
                    snapshot_id=snap.id,
                    symbol=snap.symbol,
                    horizon=snap.horizon,
                    as_of_iso=snap.as_of_iso,
                    target_date=actual_bar.trade_date,
                    base_price=snap.base_price,
                    predicted_center=snap.center_price,
                    predicted_return_pct=snap.expected_return_pct,
                    predicted_direction=snap.direction,
                    actual_price=actual_equiv_price,
                    actual_return_pct=actual_ret_pct,
                    actual_direction=actual_dir,
                    abs_error_pct=abs_err,
                    is_direction_hit=bool(dir_hit),
                    is_within_interval=bool(in_interval),
                    brier_score=brier,
                    log_loss=lloss,
                    attribution_note=note,
                    verified_at_iso=now_iso,
                )
            )
            snap.verification_status = "VERIFIED"
            reconciled += 1

    db.commit()
    return reconciled


def aggregate_verification_metrics(
    records: Sequence[Dict[str, object]],
    horizon_days: int,
) -> Dict[str, object]:
    """
    Compute full Section 14 evaluation suite + baseline comparison on a slice of OOS records.
    """
    n = len(records)
    if n == 0:
        return {"sample_count": 0, "effective_sample_count": 0}

    eff_n = max(1, n // max(1, horizon_days))
    classes = ("UP", "FLAT", "DOWN")
    c_idx = {"UP": 0, "FLAT": 1, "DOWN": 2}
    cm = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]  # rows=pred, cols=actual

    abs_errs = []
    sq_errs = []
    rw_abs_errs = []
    rw_sq_errs = []
    briers = []
    base_briers = []
    loglosses = []
    in_band_flags = []
    band_widths = []
    dir_sign_hits = []
    ma_base_hits = []

    for r in records:
        p_cls = str(r["pred_dir"])
        a_cls = str(r["actual_dir"])
        cm[c_idx[p_cls]][c_idx[a_cls]] += 1

        pred_ret = float(r["pred_ret_pct"])
        act_ret = float(r["actual_ret_pct"])
        ma_ret = float(r["ma_base_ret_pct"])

        abs_errs.append(abs(pred_ret - act_ret))
        sq_errs.append((pred_ret - act_ret) ** 2)
        rw_abs_errs.append(abs(0.0 - act_ret))
        rw_sq_errs.append((0.0 - act_ret) ** 2)

        briers.append(float(r["brier"]))
        base_briers.append(float(r["base_brier"]))
        loglosses.append(float(r["logloss"]))
        in_band_flags.append(1.0 if r["in_interval"] else 0.0)
        band_widths.append(float(r["interval_width_pct"]))

        if abs(act_ret) > 0.05:
            dir_sign_hits.append(1.0 if (pred_ret >= 0) == (act_ret >= 0) else 0.0)
            ma_base_hits.append(1.0 if (ma_ret >= 0) == (act_ret >= 0) else 0.0)

    # 3-class Precision, Recall, F1 & Balanced Accuracy
    recalls = []
    precisions = []
    f1s = []
    correct_3 = sum(cm[i][i] for i in range(3))
    acc_3 = (correct_3 / n) * 100.0

    for i in range(3):
        tp = cm[i][i]
        row_sum = sum(cm[i])  # total predicted as i
        col_sum = sum(cm[r_i][i] for r_i in range(3))  # total actual i
        prec = (tp / row_sum) if row_sum > 0 else 0.0
        rec = (tp / col_sum) if col_sum > 0 else 0.0
        f1 = (2 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
        precisions.append(prec)
        if col_sum > 0:
            recalls.append(rec)
        f1s.append(f1)

    bal_acc = (float(np.mean(recalls)) * 100.0) if recalls else acc_3
    macro_prec = float(np.mean(precisions)) * 100.0
    macro_rec = (float(np.mean(recalls)) * 100.0) if recalls else 0.0
    macro_f1 = float(np.mean(f1s)) * 100.0

    # 5-Bin Reliability Calibration Curve for P(UP) vs Observed (Actual > +tau or Actual > 0)
    bins = [(0, 25), (25, 40), (40, 55), (55, 70), (70, 100)]
    cal_curve = []
    for lo, hi in bins:
        sub = [
            r
            for r in records
            if (lo <= float(r["prob_up"]) < hi) or (hi == 100 and float(r["prob_up"]) == 100)
        ]
        if sub:
            mean_p = round(float(np.mean([float(x["prob_up"]) for x in sub])), 1)
            obs_f = round(
                float(np.mean([100.0 if str(x["actual_dir"]) == "UP" else 0.0 for x in sub])),
                1,
            )
            cal_curve.append(
                {
                    "bin": f"{lo}-{hi}%",
                    "pred_prob_pct": mean_p,
                    "observed_freq_pct": obs_f,
                    "count": len(sub),
                }
            )
        else:
            mid = (lo + hi) / 2.0
            cal_curve.append(
                {"bin": f"{lo}-{hi}%", "pred_prob_pct": mid, "observed_freq_pct": None, "count": 0}
            )

    # Market Regime Breakdown
    regimes: Dict[str, List[Dict[str, object]]] = {}
    for r in records:
        regimes.setdefault(str(r["regime"]), []).append(r)

    regime_stats = []
    for reg_name, r_list in regimes.items():
        r_hits = [
            1.0 if (float(x["pred_ret_pct"]) >= 0) == (float(x["actual_ret_pct"]) >= 0) else 0.0
            for x in r_list
            if abs(float(x["actual_ret_pct"])) > 0.05
        ]
        regime_stats.append(
            {
                "regime": reg_name,
                "count": len(r_list),
                "hit_rate_pct": round(float(np.mean(r_hits)) * 100.0, 1) if r_hits else 50.0,
                "mae_pct": round(
                    float(np.mean([abs(float(x["pred_ret_pct"]) - float(x["actual_ret_pct"])) for x in r_list])),
                    2,
                ),
            }
        )

    return {
        "sample_count": n,
        "effective_sample_count": eff_n,
        "dir_hit_rate_pct": round(float(np.mean(dir_sign_hits)) * 100.0, 1) if dir_sign_hits else 50.0,
        "baseline_ma_hit_rate_pct": round(float(np.mean(ma_base_hits)) * 100.0, 1) if ma_base_hits else 50.0,
        "three_class_accuracy_pct": round(acc_3, 1),
        "balanced_accuracy_pct": round(bal_acc, 1),
        "macro_precision_pct": round(macro_prec, 1),
        "macro_recall_pct": round(macro_rec, 1),
        "macro_f1_pct": round(macro_f1, 1),
        "confusion_matrix": cm,
        "mae_pct": round(float(np.mean(abs_errs)), 2),
        "baseline_rw_mae_pct": round(float(np.mean(rw_abs_errs)), 2),
        "rmse_pct": round(math.sqrt(float(np.mean(sq_errs))), 2),
        "baseline_rw_rmse_pct": round(math.sqrt(float(np.mean(rw_sq_errs))), 2),
        "brier_score": round(float(np.mean(briers)), 4),
        "baseline_brier_score": round(float(np.mean(base_briers)), 4),
        "log_loss": round(float(np.mean(loglosses)), 4),
        "interval_coverage_pct": round(float(np.mean(in_band_flags)) * 100.0, 1),
        "mean_interval_width_pct": round(float(np.mean(band_widths)), 2),
        "calibration_curve": cal_curve,
        "regime_breakdown": regime_stats,
    }


def run_purged_walk_forward_for_symbol(
    df_sym: pd.DataFrame,
    sox_map: Dict[str, float],
    twii_map: Dict[str, float],
    sigma_0050_map: Dict[str, float],
    archetype_code: str,
    horizon_days: int,
) -> List[Dict[str, object]]:
    """
    Zero-leakage Purged Walk-Forward evaluator:
    At each evaluation index `t` (predicting `t -> t + h`):
      - Training target pairs `[s, s+h]` MUST satisfy `s + h <= t` (strictly purged of any future overlap!).
      - Point-in-time volatility, MAs, and cross-market returns use ONLY indices `<= t`.
    """
    d = df_sym.sort_values("trade_date").reset_index(drop=True)
    n = len(d)
    h = horizon_days
    min_burn = 65
    if n < min_burn + h + 5:
        return []

    dates = d["trade_date"].tolist()
    closes = d["split_adj_close"].to_numpy(dtype=float)
    tr_closes = d["tr_adj_close"].to_numpy(dtype=float)
    log_r = np.diff(np.log(np.maximum(tr_closes, 1e-6)), prepend=math.log(max(tr_closes[0], 1e-6)))
    log_r[0] = 0.0

    # Align SOX & TWII 5D point-in-time returns
    sox_vals = np.array([sox_map.get(dt, np.nan) for dt in dates], dtype=float)
    twii_vals = np.array([twii_map.get(dt, np.nan) for dt in dates], dtype=float)
    sox_s = pd.Series(sox_vals).ffill().bfill().to_numpy()
    twii_s = pd.Series(twii_vals).ffill().bfill().to_numpy()

    # Rolling EWMA variance (strictly causal up to index t)
    ewma_sigma = np.zeros(n, dtype=float)
    var = float(np.var(log_r[1:21])) if n > 21 else 0.0002
    for i in range(n):
        if i >= 1:
            var = 0.94 * var + 0.06 * float(log_r[i] * log_r[i])
        ewma_sigma[i] = float(np.clip(math.sqrt(max(1e-8, var)), 0.0035, 0.065))

    ma20 = pd.Series(closes).rolling(20, min_periods=20).mean().to_numpy()
    ma60 = pd.Series(closes).rolling(60, min_periods=60).mean().to_numpy()

    csum = np.cumsum(log_r)
    records: List[Dict[str, object]] = []

    for t in range(min_burn, n - h):
        # STRICT PURGE CHECK: training targets [s, s+h] only allowed where s <= t - h!
        max_train_s = t - h
        if max_train_s < 25:
            continue

        s_idx = np.arange(20, max_train_s + 1)
        y_train = csum[s_idx + h] - csum[s_idx]  # completed on or before index t!
        x1_train = csum[s_idx] - csum[s_idx - 5]
        x2_train = csum[s_idx] - csum[s_idx - 20]
        X_train = np.column_stack([np.ones(len(s_idx)), x1_train, x2_train])

        reg = np.diag([0.5, 30.0, 30.0])
        w = np.linalg.solve(X_train.T @ X_train + reg, X_train.T @ y_train)

        # Point-in-time features at `t` (zero future info > t)
        cur_5 = float(csum[t] - csum[t - 5])
        cur_20 = float(csum[t] - csum[t - 20])
        ar_pred_pct = float(w[0] + w[1] * cur_5 + w[2] * cur_20) * 100.0

        sox_5d = ((sox_s[t] / sox_s[t - 5]) - 1.0) * 100.0 if sox_s[t - 5] > 0 else 0.0
        twii_5d = ((twii_s[t] / twii_s[t - 5]) - 1.0) * 100.0 if twii_s[t - 5] > 0 else 0.0
        tw_res = twii_5d - 0.5 * sox_5d

        ma_bull = 1.0 if (not np.isnan(ma20[t]) and not np.isnan(ma60[t]) and closes[t] > ma20[t] >= ma60[t]) else (
            -1.0 if (not np.isnan(ma20[t]) and not np.isnan(ma60[t]) and closes[t] < ma20[t] <= ma60[t]) else 0.0
        )

        sig_d = ewma_sigma[t]
        sigma_h_pct = max(0.25, sig_d * math.sqrt(h) * 100.0)
        min_tau = 0.35 if h <= 3 else 0.55
        tau_pct = round(max(min_tau, 0.35 * sigma_h_pct), 2)

        pit_factor_score = float(np.clip(sox_5d * 4.2 + tw_res * 5.0 + ma_bull * 18.0, -100.0, 100.0))
        factor_alpha_pct = (pit_factor_score / 100.0) * (0.28 * sigma_h_pct)
        pred_ret_pct = 0.55 * factor_alpha_pct + 0.45 * ar_pred_pct

        if archetype_code == "ETF_LEVERAGED_2X":
            s50 = sigma_0050_map.get(dates[t], sig_d / 2.0)
            idx_mu = pred_ret_pct / 200.0
            var_drag = 0.5 * 2.0 * 1.0 * (s50 ** 2) * h + 0.00012 * h
            pred_ret_pct = (((1.0 + idx_mu) ** 2) * math.exp(-var_drag) - 1.0) * 100.0

        pred_ret_pct = round(float(np.clip(pred_ret_pct, -2.0 * sigma_h_pct, 2.0 * sigma_h_pct)), 2)

        p_down = round(float(np.clip(_norm_cdf((-tau_pct - pred_ret_pct) / sigma_h_pct) * 100.0, 2.0, 94.0)), 1)
        p_up = round(float(np.clip((1.0 - _norm_cdf((tau_pct - pred_ret_pct) / sigma_h_pct)) * 100.0, 2.0, 94.0 - p_down)), 1)
        p_flat = round(100.0 - p_up - p_down, 1)

        if p_up >= p_down + 5.0 and pred_ret_pct > 0.12:
            pred_dir = "UP"
        elif p_down >= p_up + 5.0 and pred_ret_pct < -0.12:
            pred_dir = "DOWN"
        else:
            pred_dir = "FLAT"

        low_ret = pred_ret_pct - 1.2816 * sigma_h_pct
        high_ret = pred_ret_pct + 1.2816 * sigma_h_pct

        # Realized out-of-sample truth at t + h
        actual_ret_pct = round(((tr_closes[t + h] / tr_closes[t]) - 1.0) * 100.0, 2)
        actual_dir = _classify_3state(actual_ret_pct, tau_pct)
        in_interval = low_ret <= actual_ret_pct <= high_ret

        brier, lloss = _multiclass_brier_and_logloss(p_up, p_flat, p_down, actual_dir)

        # Historical Base-Rate prior up to t - h (zero leakage!)
        y_train_pct = (np.exp(y_train) - 1.0) * 100.0
        pr_u = max(5.0, float(np.mean(y_train_pct > tau_pct)) * 100.0)
        pr_d = max(5.0, float(np.mean(y_train_pct < -tau_pct)) * 100.0)
        pr_f = max(5.0, 100.0 - pr_u - pr_d)
        base_brier, _ = _multiclass_brier_and_logloss(pr_u, pr_f, pr_d, actual_dir)

        hv_ann = sig_d * math.sqrt(252) * 100.0
        regime = (
            "BULL_TREND"
            if ma_bull > 0
            else ("BEAR_TREND" if ma_bull < 0 else ("HIGH_VOL_CHOP" if hv_ann > 32.0 else "LOW_VOL_CONSOLIDATION"))
        )

        base_p = round(float(closes[t]), 2)
        records.append(
            {
                "as_of_date": dates[t],
                "target_date": dates[t + h],
                "base_price": base_p,
                "pred_center_price": round(base_p * (1.0 + pred_ret_pct / 100.0), 2),
                "actual_equiv_price": round(base_p * (1.0 + actual_ret_pct / 100.0), 2),
                "pred_ret_pct": pred_ret_pct,
                "actual_ret_pct": actual_ret_pct,
                "low_ret_pct": round(low_ret, 2),
                "high_ret_pct": round(high_ret, 2),
                "interval_width_pct": round(high_ret - low_ret, 2),
                "pred_dir": pred_dir,
                "actual_dir": actual_dir,
                "prob_up": p_up,
                "prob_flat": p_flat,
                "prob_down": p_down,
                "in_interval": bool(in_interval),
                "brier": brier,
                "base_brier": base_brier,
                "logloss": lloss,
                "ma_base_ret_pct": round(0.2 * ma_bull * math.sqrt(h), 2),
                "regime": regime,
            }
        )

    return records


def refresh_all_walk_forward_backtests(db: Session) -> Dict[str, int]:
    now_iso = datetime.now(tz=TAIPEI_TZ).isoformat()
    initial_20 = list_instruments(initial_only=True)

    def _load_df(sym: str) -> pd.DataFrame:
        rows = db.scalars(
            select(DailyBarORM)
            .where(DailyBarORM.symbol == sym)
            .order_by(DailyBarORM.trade_date.asc())
        ).all()
        return pd.DataFrame(
            [
                {
                    "trade_date": b.trade_date,
                    "split_adj_close": b.split_adj_close,
                    "tr_adj_close": b.tr_adj_close,
                }
                for b in rows
            ]
        )

    df_sox = _load_df("^SOX")
    df_twii = _load_df("^TWII")
    df_0050 = _load_df("0050")

    sox_map = dict(zip(df_sox["trade_date"], df_sox["tr_adj_close"])) if not df_sox.empty else {}
    twii_map = dict(zip(df_twii["trade_date"], df_twii["tr_adj_close"])) if not df_twii.empty else {}

    sigma_0050_map: Dict[str, float] = {}
    if not df_0050.empty:
        lr50 = np.diff(np.log(np.maximum(df_0050["tr_adj_close"].to_numpy(dtype=float), 1e-6)), prepend=0.0)
        lr50[0] = 0.0
        v50 = 0.0002
        for idx, dt in enumerate(df_0050["trade_date"].tolist()):
            if idx >= 1:
                v50 = 0.94 * v50 + 0.06 * float(lr50[idx] ** 2)
            sigma_0050_map[dt] = math.sqrt(max(1e-8, v50))

    db.execute(delete(WalkForwardBacktestORM))
    saved_pairs = 0
    total_oos_points = 0

    for meta in initial_20:
        sym = str(meta["symbol"])
        arch = str(meta["archetype_code"])
        df_sym = _load_df(sym)
        if df_sym.empty:
            continue

        for h_code, h_days in EVAL_HORIZONS:
            recs = run_purged_walk_forward_for_symbol(
                df_sym, sox_map, twii_map, sigma_0050_map, arch, h_days
            )
            if not recs:
                continue

            window_metrics = {}
            for w_label, w_cnt in WINDOWS_MAP.items():
                sliced = recs[-w_cnt:] if w_cnt < len(recs) else recs
                window_metrics[w_label] = aggregate_verification_metrics(sliced, h_days)

            # Store tail 180 records for fast interactive chart visualization & date replay
            db.add(
                WalkForwardBacktestORM(
                    symbol=sym,
                    horizon=h_code,
                    computed_at_iso=now_iso,
                    model_version=MODEL_VERSION,
                    sample_count=len(recs),
                    effective_sample_count=max(1, len(recs) // h_days),
                    metrics_json=json.dumps(window_metrics, ensure_ascii=False),
                    records_json=json.dumps(recs[-180:], ensure_ascii=False),
                )
            )
            saved_pairs += 1
            total_oos_points += len(recs)

    reconciled_live = reconcile_matured_predictions(db)
    db.commit()
    return {
        "symbol_horizon_pairs": saved_pairs,
        "total_oos_points_evaluated": total_oos_points,
        "live_matured_reconciled": reconciled_live,
    }
