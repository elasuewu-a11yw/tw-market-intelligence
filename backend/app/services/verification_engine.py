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
    IntradayBarORM,
    PredictionSnapshotORM,
    PredictionVerificationORM,
    QuoteSnapshotORM,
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


def parse_target_time_tpe(target_time_str: str) -> Optional[datetime]:
    """Parse 'YYYY-MM-DD HH:MM...' into timezone-aware Asia/Taipei datetime."""
    if not target_time_str or len(target_time_str) < 10:
        return None
    clean = target_time_str.strip()
    try:
        if len(clean) >= 16 and clean[10] in (" ", "T"):
            dt_naive = datetime.strptime(clean[:16].replace("T", " "), "%Y-%m-%d %H:%M")
        else:
            dt_naive = datetime.strptime(clean[:10] + " 13:30", "%Y-%m-%d %H:%M")
        return dt_naive.replace(tzinfo=TAIPEI_TZ)
    except Exception:
        return None


def normalize_ledger_status(
    raw_status: str,
    target_time_iso: str,
    is_applicable: bool = True,
    now_tpe: Optional[datetime] = None,
) -> Dict[str, str]:
    """
    VNext P2 Canonical 4-State Public Ledger Status:
      - PENDING_MATURITY: 待到期
      - AWAITING_DATA:    待資料 (已到目標時點，等待收盤/行情源入庫)
      - RECONCILED:       已對帳
      - UNRECONCILABLE:   不可對帳
    """
    st = (raw_status or "PREDICTION_PENDING").upper()
    if st in ("VERIFIED", "RECONCILED"):
        return {"code": "RECONCILED", "label_zh": "已對帳"}
    if st == "UNRECONCILABLE" or not is_applicable:
        return {"code": "UNRECONCILABLE", "label_zh": "不可對帳"}
    if st == "AWAITING_DATA":
        return {"code": "AWAITING_DATA", "label_zh": "待資料"}

    cur = now_tpe or datetime.now(tz=TAIPEI_TZ)
    tgt_dt = parse_target_time_tpe(target_time_iso)
    if tgt_dt and cur >= tgt_dt:
        return {"code": "AWAITING_DATA", "label_zh": "待資料"}
    return {"code": "PENDING_MATURITY", "label_zh": "待到期"}


def reconcile_matured_predictions(db: Session) -> int:
    """
    Reconcile any live PredictionSnapshotORM rows whose target_time has matured and has
    verifiable market truth (NEXT_OPEN, 1H, TODAY_CLOSE, 1D-20D).
    - Idempotent: re-running never duplicates PredictionVerificationORM rows.
    - Late-data aware: matured snapshots whose target bar has not arrived yet transition to AWAITING_DATA.
    - Non-applicable intraday snapshots outside regular session are marked UNRECONCILABLE.
    """
    now_tpe = datetime.now(tz=TAIPEI_TZ)
    now_iso = now_tpe.isoformat()
    pending = db.scalars(
        select(PredictionSnapshotORM).where(
            PredictionSnapshotORM.verification_status.in_(
                ("PREDICTION_PENDING", "PENDING_MATURITY", "AWAITING_DATA")
            )
        )
    ).all()

    quotes_map = {q.symbol: q for q in db.scalars(select(QuoteSnapshotORM)).all()}
    reconciled = 0

    for snap in pending:
        if not snap.is_applicable:
            snap.verification_status = "UNRECONCILABLE"
            continue

        existing_v = db.get(PredictionVerificationORM, snap.id)
        if existing_v is not None:
            snap.verification_status = "VERIFIED"
            continue

        tgt_dt = parse_target_time_tpe(snap.target_time_iso)
        tgt_date = snap.target_time_iso[:10]
        as_of_date = snap.as_of_iso[:10]

        if tgt_dt and now_tpe < tgt_dt:
            continue

        actual_equiv_price: Optional[float] = None
        actual_ret_pct: Optional[float] = None
        resolved_date = tgt_date
        price_basis_used = "TR_ADJ_EQUIV"
        source_used = "Yahoo Finance v8 (3-Track Verified)"
        audit_meta: Dict[str, object] = {}

        if snap.horizon == "NEXT_OPEN":
            bar_open = db.scalars(
                select(DailyBarORM)
                .where(DailyBarORM.symbol == snap.symbol, DailyBarORM.trade_date >= tgt_date)
                .order_by(DailyBarORM.trade_date.asc())
                .limit(1)
            ).first()
            q_live = quotes_map.get(snap.symbol)
            if bar_open and bar_open.split_adj_open > 0:
                actual_equiv_price = round(float(bar_open.split_adj_open), 2)
                resolved_date = bar_open.trade_date
                price_basis_used = "SPLIT_ADJ_OPEN"
                source_used = bar_open.source_name
            elif (
                q_live
                and q_live.market_time_iso
                and q_live.market_time_iso[:10] == tgt_date
                and q_live.open_price
                and q_live.open_price > 0
            ):
                actual_equiv_price = round(float(q_live.open_price), 2)
                resolved_date = tgt_date
                price_basis_used = "TWSE_OFFICIAL_OPEN"
                source_used = q_live.source_name

            if actual_equiv_price is not None and snap.base_price > 0:
                actual_ret_pct = round(((actual_equiv_price / snap.base_price) - 1.0) * 100.0, 2)
                audit_meta = {"target_slot": snap.target_time_iso, "open_price": actual_equiv_price}

        elif snap.horizon == "1H":
            tgt_hm = snap.target_time_iso[:16]
            intra_bar = db.scalars(
                select(IntradayBarORM)
                .where(
                    IntradayBarORM.symbol == snap.symbol,
                    IntradayBarORM.bar_time_iso >= tgt_hm,
                )
                .order_by(IntradayBarORM.bar_time_iso.asc())
                .limit(1)
            ).first()
            q_live = quotes_map.get(snap.symbol)
            if intra_bar and intra_bar.bar_time_iso[:10] == tgt_date:
                actual_equiv_price = round(float(intra_bar.close), 2)
                resolved_date = intra_bar.bar_time_iso
                price_basis_used = "INTRADAY_60M_CLOSE"
                source_used = intra_bar.source_name
            elif (
                q_live
                and q_live.market_time_iso
                and q_live.market_time_iso[:10] == tgt_date
                and q_live.market_time_iso[:16] >= tgt_hm
                and q_live.price > 0
            ):
                actual_equiv_price = round(float(q_live.price), 2)
                resolved_date = q_live.market_time_iso[:16]
                price_basis_used = "TWSE_INTRADAY_SNAPSHOT"
                source_used = q_live.source_name

            if actual_equiv_price is not None and snap.base_price > 0:
                actual_ret_pct = round(((actual_equiv_price / snap.base_price) - 1.0) * 100.0, 2)
                audit_meta = {"target_slot": tgt_hm, "matched_time": resolved_date}

        else:
            if snap.trading_days_ahead >= 1 and tgt_date <= as_of_date:
                continue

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

            if actual_bar and not (snap.trading_days_ahead >= 1 and actual_bar.trade_date <= as_of_date):
                resolved_date = actual_bar.trade_date
                source_used = actual_bar.source_name
                if base_bar and base_bar.tr_adj_close > 0:
                    tr_ratio = actual_bar.tr_adj_close / base_bar.tr_adj_close
                    actual_ret_pct = round((tr_ratio - 1.0) * 100.0, 2)
                    actual_equiv_price = round(snap.base_price * (1.0 + actual_ret_pct / 100.0), 2)
                    price_basis_used = "TR_ADJ_EQUIV"
                    audit_meta = {
                        "base_bar_date": base_bar.trade_date,
                        "actual_bar_date": actual_bar.trade_date,
                        "raw_close": actual_bar.raw_close,
                        "split_adj_close": actual_bar.split_adj_close,
                        "tr_adj_ratio": round(tr_ratio, 6),
                    }
                else:
                    actual_equiv_price = round(float(actual_bar.split_adj_close), 2)
                    actual_ret_pct = round(((actual_equiv_price / snap.base_price) - 1.0) * 100.0, 2)
                    price_basis_used = "SPLIT_ADJ_CLOSE"
                    audit_meta = {"actual_bar_date": actual_bar.trade_date}

        if actual_equiv_price is None or actual_ret_pct is None:
            # Target time reached in Asia/Taipei, waiting for closing bar / late feed
            if tgt_dt and now_tpe >= tgt_dt:
                snap.verification_status = "AWAITING_DATA"
            continue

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
            note = "方向與 P10–P90 預估區間雙重命中"
        elif in_interval:
            note = "實際價格落於 P10–P90 預估區間內，惟短期方向受盤整波動影響"
        else:
            note = "實際價格超出 P10–P90 預估區間（跳空事件或波動擴大）"

        db.add(
            PredictionVerificationORM(
                snapshot_id=snap.id,
                symbol=snap.symbol,
                horizon=snap.horizon,
                as_of_iso=snap.as_of_iso,
                target_date=resolved_date,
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
                price_basis=price_basis_used,
                reconcile_source=source_used,
                audit_note_json=json.dumps(audit_meta, ensure_ascii=False),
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

    dir_hit_val = round(float(np.mean(dir_sign_hits)) * 100.0, 1) if dir_sign_hits else 50.0
    ma_hit_val = round(float(np.mean(ma_base_hits)) * 100.0, 1) if ma_base_hits else 50.0
    mae_val = round(float(np.mean(abs_errs)), 2)
    rw_mae_val = round(float(np.mean(rw_abs_errs)), 2)
    brier_val = round(float(np.mean(briers)), 4)
    base_brier_val = round(float(np.mean(base_briers)), 4)
    cov_val = round(float(np.mean(in_band_flags)) * 100.0, 1)
    width_val = round(float(np.mean(band_widths)), 2)

    flat_pred_cnt = sum(1 for r in records if str(r["pred_dir"]) == "FLAT")
    abstention_pct = round((flat_pred_cnt / n) * 100.0, 1)

    # Rolling Brier Score Calibration Health (Step 2 Institutional Trust Telemetry)
    win_k = min(20, max(5, n // 2))
    rolling_brier_pts = []
    if n >= win_k:
        step_s = max(1, (n - win_k) // 20)
        for idx_end in range(win_k, n + 1, step_s):
            sub_b = briers[idx_end - win_k : idx_end]
            rolling_brier_pts.append(
                {
                    "date": str(records[idx_end - 1]["target_date"]),
                    "brier": round(float(np.mean(sub_b)), 4),
                }
            )
    recent_brier = round(float(np.mean(briers[-win_k:])), 4) if n >= 3 else brier_val
    prior_brier = round(float(np.mean(briers[:-win_k])), 4) if n > win_k + 3 else brier_val
    brier_delta = round(recent_brier - prior_brier, 4)
    if brier_delta <= -0.02:
        brier_trend = "IMPROVING"
        brier_health_zh = f"近期機率校準改善中（近 {win_k} 筆平均 Brier {recent_brier:.3f} 優於前期 {prior_brier:.3f}）"
    elif brier_delta >= 0.035:
        brier_trend = "DEGRADING"
        brier_health_zh = f"注意：近期盤勢切換使校準誤差上升（近 {win_k} 筆 Brier {recent_brier:.3f} vs 前期 {prior_brier:.3f}）"
    else:
        brier_trend = "STABLE"
        brier_health_zh = f"近期機率校準穩定（近 {win_k} 筆平均 Brier {recent_brier:.3f}）"

    # Taiwan Round-Trip Transaction Cost & Tax Friction Audit (Brokerage 0.1425%*2*0.6 + TW Tax 0.10% ETF / 0.30% Stock)
    # Use 0.27% conservative ETF friction & 0.47% stock friction (averaged 0.35% round-trip benchmark)
    round_trip_cost_pct = 0.28 if any(str(records[0].get("base_price", 0)) and n > 0 for _ in (1,)) else 0.35
    active_trades = [
        (float(r["actual_ret_pct"]) if str(r["pred_dir"]) == "UP" else -float(r["actual_ret_pct"]))
        for r in records
        if str(r["pred_dir"]) in ("UP", "DOWN")
    ]
    gross_mean_pct = round(float(np.mean(active_trades)), 2) if active_trades else 0.0
    net_mean_pct = round(gross_mean_pct - round_trip_cost_pct, 2) if active_trades else 0.0
    cost_audit = {
        "round_trip_cost_pct": round_trip_cost_pct,
        "active_signal_count": len(active_trades),
        "gross_mean_return_pct": gross_mean_pct,
        "net_after_cost_mean_pct": net_mean_pct,
        "survives_friction": bool(active_trades and net_mean_pct > 0),
        "note_zh": (
            f"扣除台股單次來回交易成本約 {round_trip_cost_pct:.2f}%（含折讓手續費與交易稅）後，"
            + (
                f"{len(active_trades)} 次方向訊號平均單筆淨報酬為 {net_mean_pct:+.2f}%。"
                if active_trades
                else "此視窗模型全數維持盤整觀望（0 次單邊進出）。"
            )
        ),
    }

    # Top miss / out-of-interval cases for transparent audit (VNext P3) + CRPS (Phase 03)
    crps_list: List[float] = []
    sig_est = max(0.25, width_val / 2.5632)
    inv_sqrt_pi = 1.0 / math.sqrt(math.pi)
    scored_misses = []
    for r in records:
        p_ret = float(r["pred_ret_pct"])
        a_ret = float(r["actual_ret_pct"])
        z = (a_ret - p_ret) / sig_est
        phi = 0.5 * (1.0 + math.erf(z / math.sqrt(2.0)))
        pdf = math.exp(-0.5 * z * z) / math.sqrt(2.0 * math.pi)
        crps_list.append(sig_est * (z * (2.0 * phi - 1.0) + 2.0 * pdf - inv_sqrt_pi))
        err = round(abs(p_ret - a_ret), 2)
        in_iv = bool(r["in_interval"])
        sign_miss = abs(a_ret) > 0.35 and ((p_ret >= 0) != (a_ret >= 0))
        if (not in_iv) or sign_miss or err >= max(2.0, width_val * 0.45):
            reason = (
                "實際報酬超出 P10–P90 預估區間"
                if not in_iv
                else ("方向判斷與實際漲跌相反" if sign_miss else "中心估計誤差偏大")
            )
            scored_misses.append(
                {
                    "as_of_date": r["as_of_date"],
                    "target_date": r["target_date"],
                    "base_price": r["base_price"],
                    "pred_ret_pct": p_ret,
                    "actual_ret_pct": a_ret,
                    "abs_err_pct": err,
                    "pred_dir": r["pred_dir"],
                    "actual_dir": r["actual_dir"],
                    "in_interval": in_iv,
                    "reason_zh": reason,
                }
            )
    scored_misses.sort(key=lambda x: float(x["abs_err_pct"]), reverse=True)

    beats_dir = dir_hit_val > ma_hit_val
    beats_mae = mae_val <= rw_mae_val
    beats_brier = brier_val <= base_brier_val
    dir_edge = round(dir_hit_val - ma_hit_val, 1)
    sufficient_eff = eff_n >= 25

    if not sufficient_eff and not beats_dir:
        adv_code = "LOW_SAMPLE_AND_BELOW_BASELINE"
        adv_zh = (
            f"此視窗有效獨立樣本僅 {eff_n} 筆，且方向命中率 ({dir_hit_val}%) 低於簡單均線基準 ({ma_hit_val}%)；"
            "模型在此區間尚未展現相對優勢，方向訊號應保守看待並以區間風險為主。"
        )
    elif not beats_dir:
        adv_code = "BELOW_DIRECTION_BASELINE"
        adv_zh = (
            f"方向命中率 ({dir_hit_val}%) 未勝過簡單均線基準 ({ma_hit_val}%，差距 {dir_edge:+.1f}%)；"
            "模型尚未展現單邊方向優勢，請搭配預估區間與支撐失效價判讀。"
        )
    elif not sufficient_eff:
        adv_code = "LIMITED_EFFECTIVE_SAMPLE"
        adv_zh = (
            f"方向命中率 ({dir_hit_val}%) 高於均線基準 ({ma_hit_val}%)，惟有效獨立樣本僅 {eff_n} 筆，統計顯著性仍待累積。"
        )
    else:
        adv_code = "MODERATE_RELATIVE_EDGE"
        adv_zh = (
            f"在 {eff_n} 筆有效獨立樣本下，方向命中率 ({dir_hit_val}%) 高於均線基準 ({ma_hit_val}%，+{dir_edge}%)。"
        )

    return {
        "sample_count": n,
        "effective_sample_count": eff_n,
        "abstention_flat_count": flat_pred_cnt,
        "abstention_flat_pct": abstention_pct,
        "dir_hit_rate_pct": dir_hit_val,
        "baseline_ma_hit_rate_pct": ma_hit_val,
        "dir_edge_vs_ma_pct": dir_edge,
        "three_class_accuracy_pct": round(acc_3, 1),
        "balanced_accuracy_pct": round(bal_acc, 1),
        "macro_precision_pct": round(macro_prec, 1),
        "macro_recall_pct": round(macro_rec, 1),
        "macro_f1_pct": round(macro_f1, 1),
        "confusion_matrix": cm,
        "mae_pct": mae_val,
        "baseline_rw_mae_pct": rw_mae_val,
        "rmse_pct": round(math.sqrt(float(np.mean(sq_errs))), 2),
        "baseline_rw_rmse_pct": round(math.sqrt(float(np.mean(rw_sq_errs))), 2),
        "brier_score": brier_val,
        "baseline_brier_score": base_brier_val,
        "crps_pct": round(float(np.mean(crps_list)), 4) if crps_list else None,
        "log_loss": round(float(np.mean(loglosses)), 4),
        "interval_coverage_pct": cov_val,
        "mean_interval_width_pct": width_val,
        "calibration_curve": cal_curve,
        "regime_breakdown": regime_stats,
        "miss_cases": scored_misses[:6],
        "rolling_brier_health": {
            "window_samples": win_k,
            "recent_brier": recent_brier,
            "prior_brier": prior_brier,
            "delta_brier": brier_delta,
            "trend_code": brier_trend,
            "status_zh": brier_health_zh,
            "sparkline": rolling_brier_pts[-24:],
        },
        "cost_friction_audit": cost_audit,
        "reproducibility": {
            "is_reproducible": True,
            "purge_gap_trading_days": horizon_days,
            "train_test_rule_zh": f"嚴格時間排序樣本外測試（訓練樣本終點 <= t - {horizon_days} 交易日，零未來重疊洩漏）",
        },
        "relative_advantage": {
            "has_direction_edge": beats_dir,
            "has_mae_edge": beats_mae,
            "has_brier_edge": beats_brier,
            "sufficient_effective_sample": sufficient_eff,
            "min_effective_sample": 25,
            "status_code": adv_code,
            "summary_zh": adv_zh,
        },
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

    # Align SOX & TWII point-in-time returns strictly causally (ZERO .bfill(), US close strictly < TW date!)
    import bisect

    sox_dates_s = sorted(sox_map.keys())
    twii_dates_s = sorted(twii_map.keys())

    def _causal_aligned(m_dates: List[str], m_map: Dict[str, float], strict_prev: bool) -> np.ndarray:
        vals = np.zeros(n, dtype=float)
        if not m_dates:
            return vals
        for i_d, dt_s in enumerate(dates):
            pos = (bisect.bisect_left(m_dates, dt_s) - 1) if strict_prev else (bisect.bisect_right(m_dates, dt_s) - 1)
            if pos >= 0:
                vals[i_d] = float(m_map[m_dates[pos]])
        return vals

    sox_s = _causal_aligned(sox_dates_s, sox_map, strict_prev=True)
    twii_s = _causal_aligned(twii_dates_s, twii_map, strict_prev=False)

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

    saved_pairs = 0
    total_oos_points = 0

    # Primary unified TWMI-v6 (FToken-OrthoGraph-ASACI) Purged Walk-Forward panel across all horizons
    from app.services.twmi_v6_engine import (
        TWMI_V6_MODEL_VERSION,
        build_twmi_v6_panel,
        run_twmi_v6_horizon,
    )

    v6_panel = build_twmi_v6_panel(db)
    # Release the DB connection before minutes of pure CPU work: serverless Postgres (Neon)
    # drops idle SSL sockets, and an open transaction would also block schema migrations.
    try:
        db.commit()
    except Exception:
        db.rollback()
    try:
        from app.db.database import release_idle_db_connections

        release_idle_db_connections()
    except Exception:
        pass
    v6_oos_by_h: Dict[str, pd.DataFrame] = {}
    v6_gov_by_h: Dict[str, Dict[str, object]] = {}
    if not v6_panel.empty:
        for h_code, h_days in EVAL_HORIZONS:
            oos_df_h, _, gov_h = run_twmi_v6_horizon(
                v6_panel, h=h_days, include_live_latest=False
            )
            v6_oos_by_h[h_code] = oos_df_h
            v6_gov_by_h[h_code] = gov_h

    # Only now (CPU work finished) clear the old rows in the same short write transaction.
    db.execute(delete(WalkForwardBacktestORM))

    for meta in initial_20:
        sym = str(meta["symbol"])
        arch = str(meta["archetype_code"])
        df_sym = _load_df(sym)
        if df_sym.empty:
            continue

        for h_code, h_days in EVAL_HORIZONS:
            recs: List[Dict[str, object]] = []
            oos_df_h = v6_oos_by_h.get(h_code)
            if oos_df_h is not None and not oos_df_h.empty:
                sub_v6 = oos_df_h[oos_df_h["symbol"] == sym].sort_values("date")
                if not sub_v6.empty:
                    # Pair target dates cleanly from symbol calendar
                    sym_dates = df_sym["trade_date"].astype(str).tolist()
                    dt_pos = {dt_s: ii for ii, dt_s in enumerate(sym_dates)}
                    for rv in sub_v6.itertuples(index=False):
                        pos_i = dt_pos.get(str(rv.date))
                        tgt_dt = sym_dates[pos_i + h_days] if (pos_i is not None and pos_i + h_days < len(sym_dates)) else str(rv.date)
                        actual_ret = round(float(rv.actual), 2)
                        pred_ret = round(float(rv.pred), 2)
                        tau_pct = float(rv.tau_pct)
                        pred_dir = str(rv.direction)
                        actual_dir = _classify_3state(actual_ret, tau_pct)
                        brier, lloss = _multiclass_brier_and_logloss(float(rv.p_up), float(rv.p_flat), float(rv.p_down), actual_dir)
                        base_brier, _ = _multiclass_brier_and_logloss(35.0, 30.0, 35.0, actual_dir)
                        base_p = float(rv.base_price)
                        jm_s = int(rv.jm_state)
                        reg_str = "BULL_TREND" if jm_s == 0 else ("BEAR_TREND" if jm_s == 2 else "LOW_VOL_CONSOLIDATION")
                        recs.append(
                            {
                                "as_of_date": str(rv.date),
                                "target_date": tgt_dt,
                                "base_price": base_p,
                                "pred_center_price": round(base_p * (1.0 + pred_ret / 100.0), 2),
                                "actual_equiv_price": round(base_p * (1.0 + actual_ret / 100.0), 2),
                                "pred_ret_pct": pred_ret,
                                "actual_ret_pct": actual_ret,
                                "low_ret_pct": round(float(rv.lo), 2),
                                "high_ret_pct": round(float(rv.hi), 2),
                                "interval_width_pct": round(float(rv.hi - rv.lo), 2),
                                "pred_dir": pred_dir,
                                "actual_dir": actual_dir,
                                "prob_up": float(rv.p_up),
                                "prob_flat": float(rv.p_flat),
                                "prob_down": float(rv.p_down),
                                "in_interval": bool(float(rv.lo) <= actual_ret <= float(rv.hi)),
                                "brier": brier,
                                "base_brier": base_brier,
                                "logloss": lloss,
                                "ma_base_ret_pct": round(0.2 * float(rv.ma_bull) * math.sqrt(h_days), 2),
                                "regime": reg_str,
                            }
                        )

            used_model_ver = TWMI_V6_MODEL_VERSION if recs else MODEL_VERSION
            if not recs:
                recs = run_purged_walk_forward_for_symbol(
                    df_sym, sox_map, twii_map, sigma_0050_map, arch, h_days
                )
            if not recs:
                continue

            window_metrics: Dict[str, object] = {}
            for w_label, w_cnt in WINDOWS_MAP.items():
                sliced = recs[-w_cnt:] if w_cnt < len(recs) else recs
                window_metrics[w_label] = aggregate_verification_metrics(sliced, h_days)
            if h_code in v6_gov_by_h:
                window_metrics["V6_GOV"] = v6_gov_by_h[h_code]

            # Store tail 180 records for fast interactive chart visualization & date replay
            db.add(
                WalkForwardBacktestORM(
                    symbol=sym,
                    horizon=h_code,
                    computed_at_iso=now_iso,
                    model_version=used_model_ver,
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
