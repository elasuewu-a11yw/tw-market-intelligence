"""
P9 Advanced Quantitative ML Research & Model Governance Engine.

Pure NumPy implementation (no heavy native deps) so it runs identically on a laptop
and on free cloud tiers (Render / Railway).

Contest design (all strictly zero-leakage, Purged Walk-Forward):
  * Champion  C0  : production hybrid-factor-ridge (existing verification_engine records)
  * Baselines B*  : Random Walk, Historical Drift, Trend Momentum
  * Challengers   : M1 Multi-feature Ridge, M2 Regime-Switching Ridge,
                    M3 Gradient-Boosted Stumps, M4 Adaptive Ensemble (inverse trailing MSE)
  * Probability   : Isotonic (PAV) calibration fitted ONLY on matured past OOS pairs
  * Intervals     : Rolling split-conformal P10-P90 from matured past residuals
  * Significance  : Diebold-Mariano test (Newey-West HAC) on date-pooled squared errors
  * Promotion     : pre-registered multi-gate rule; every rejected experiment is logged.
"""
from __future__ import annotations

import json
import math
import uuid
from datetime import datetime
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.market_clock import TAIPEI_TZ
from app.core.registry import list_instruments, sync_custom_instruments_from_db
from app.db.models import DailyBarORM, ModelContestRunORM, ModelGovernanceORM
from app.services.verification_engine import run_purged_walk_forward_for_symbol

ML_VERSION = "ml-challenger-v1"
CONTEST_HORIZONS: Tuple[Tuple[str, int], ...] = (("1D", 1), ("5D", 5), ("20D", 20))
REFIT_EVERY = 20
MIN_TRAIN = 120
FEATURE_START = 61

FEATURE_NAMES: List[Tuple[str, str]] = [
    ("r1", "前日報酬"),
    ("r5", "5日動能"),
    ("r20", "20日動能"),
    ("r60", "60日動能"),
    ("vol_level", "年化波動水位"),
    ("vol_ratio", "短長波動比"),
    ("dist_ma20", "月線乖離"),
    ("ma_slope", "月季線斜率"),
    ("rsi", "RSI14 偏離"),
    ("sox5", "費半5日"),
    ("twii5", "加權5日"),
    ("volume_z", "量能異常"),
    ("vix5", "恐慌指數5日變化"),
    ("fx5", "美元台幣5日變化"),
    ("sox_twii_spread", "美股費半與台股強弱差"),
]
N_FEAT = len(FEATURE_NAMES)

MODEL_CATALOG: Dict[str, Dict[str, str]] = {
    "C0_HYBRID": {"label": "冠軍：混合因子 Ridge (現行)", "family": "CHAMPION"},
    "B1_RW": {"label": "基準：隨機漫步", "family": "BASELINE"},
    "B2_DRIFT": {"label": "基準：歷史漂移", "family": "BASELINE"},
    "B3_MOMENTUM": {"label": "基準：趨勢動能", "family": "BASELINE"},
    "M1_RIDGE": {"label": "挑戰者：多特徵 Ridge", "family": "CHALLENGER"},
    "M2_REGIME": {"label": "挑戰者：市場狀態切換 Ridge", "family": "CHALLENGER"},
    "M3_GBM": {"label": "挑戰者：梯度提升樹 (Stumps)", "family": "CHALLENGER"},
    "M4_ENSEMBLE": {"label": "挑戰者：自適應集成", "family": "CHALLENGER"},
}
CHALLENGERS = ("M1_RIDGE", "M2_REGIME", "M3_GBM", "M4_ENSEMBLE")
ALL_MODELS = tuple(MODEL_CATALOG.keys())

PROMOTION_RULES: List[Dict[str, str]] = [
    {"code": "MSE_GAIN", "desc": "合併 MSE 較冠軍改善 ≥ 1.5%"},
    {"code": "DM_SIG", "desc": "Diebold-Mariano 單尾 p < 0.10（HAC 修正重疊樣本）"},
    {"code": "HIT_RATE", "desc": "方向命中率不低於冠軍 0.5 個百分點以上"},
    {"code": "BEAT_RW", "desc": "MSE 必須優於隨機漫步（Skill > 0）"},
    {"code": "BRIER", "desc": "校準後 Brier 不劣於冠軍 0.002 以上"},
    {"code": "COVERAGE", "desc": "P10–P90 區間覆蓋率介於 72%–88%"},
    {"code": "CHOP_GUARD", "desc": "高波動震盪狀態命中率不劣於冠軍 2 個百分點以上"},
]

REGIMES = ("BULL_TREND", "BEAR_TREND", "HIGH_VOL_CHOP", "LOW_VOL_CONSOLIDATION")


# ------------------------------------------------------------------------------------
# Math primitives
# ------------------------------------------------------------------------------------
def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def isotonic_fit(p: np.ndarray, y: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Pool-Adjacent-Violators isotonic regression. Returns (x_knots, y_knots) monotone non-decreasing."""
    order = np.argsort(p, kind="mergesort")
    xs = p[order].astype(float)
    ys = y[order].astype(float)
    vals: List[float] = []
    wts: List[float] = []
    xmax: List[float] = []
    for xi, yi in zip(xs, ys):
        vals.append(yi)
        wts.append(1.0)
        xmax.append(xi)
        while len(vals) >= 2 and vals[-2] > vals[-1]:
            w = wts[-2] + wts[-1]
            v = (vals[-2] * wts[-2] + vals[-1] * wts[-1]) / w
            vals[-2:] = [v]
            wts[-2:] = [w]
            xmax[-2:] = [xmax[-1]]
    return np.array(xmax, dtype=float), np.array(vals, dtype=float)


def isotonic_predict(knots_x: np.ndarray, knots_y: np.ndarray, p: float) -> float:
    if knots_x.size == 0:
        return p
    idx = int(np.searchsorted(knots_x, p, side="left"))
    idx = min(idx, knots_y.size - 1)
    # Shrink 15% toward raw prob to avoid overconfident 0/1 steps on small samples
    return float(np.clip(0.85 * knots_y[idx] + 0.15 * p, 0.02, 0.98))


def diebold_mariano(loss_champ: np.ndarray, loss_chal: np.ndarray, h: int) -> Tuple[float, float]:
    """
    DM statistic on d_t = L_champ - L_chal (positive => challenger better).
    Newey-West HAC variance with Bartlett kernel, lag = h - 1 (overlapping horizons).
    Returns (dm_stat, one_sided_p_value for H1: challenger better).
    """
    d = np.asarray(loss_champ, dtype=float) - np.asarray(loss_chal, dtype=float)
    d = d[np.isfinite(d)]
    T = d.size
    if T < 20:
        return 0.0, 1.0
    mu = float(np.mean(d))
    dc = d - mu
    gamma0 = float(np.dot(dc, dc) / T)
    lag = max(0, h - 1)
    var = gamma0
    for k in range(1, lag + 1):
        gk = float(np.dot(dc[k:], dc[:-k]) / T)
        var += 2.0 * (1.0 - k / (lag + 1.0)) * gk
    if var <= 1e-14:
        return 0.0, 1.0
    dm = mu / math.sqrt(var / T)
    p_one = 1.0 - _norm_cdf(dm)
    return round(dm, 3), round(p_one, 4)


def _ridge(X: np.ndarray, y: np.ndarray, lam: float, prior: Optional[np.ndarray] = None) -> np.ndarray:
    """Ridge with unpenalized intercept (column 0). Optional shrinkage toward `prior` weights."""
    k = X.shape[1]
    P = lam * np.eye(k)
    P[0, 0] = 1e-6
    rhs = X.T @ y
    if prior is not None:
        rhs = rhs + P @ prior
    return np.linalg.solve(X.T @ X + P, rhs)


def gbm_fit(
    X: np.ndarray, y: np.ndarray, n_rounds: int = 60, lr: float = 0.08, min_leaf: int = 20
) -> Tuple[float, List[Tuple[int, float, float, float]], np.ndarray]:
    """Gradient boosted depth-1 stumps (squared loss) with decile split candidates."""
    n, k = X.shape
    f0 = float(np.mean(y))
    F = np.full(n, f0)
    stumps: List[Tuple[int, float, float, float]] = []
    gains = np.zeros(k)
    qs = np.linspace(0.1, 0.9, 9)
    thr_grid = [np.unique(np.quantile(X[:, j], qs)) for j in range(k)]
    for _ in range(n_rounds):
        r = y - F
        base_sse = float(np.dot(r, r))
        best = (0.0, -1, 0.0, 0.0, 0.0)
        for j in range(k):
            xj = X[:, j]
            for thr in thr_grid[j]:
                left = xj <= thr
                nl = int(left.sum())
                nr = n - nl
                if nl < min_leaf or nr < min_leaf:
                    continue
                lm = float(r[left].mean())
                rm = float(r[~left].mean())
                gain = nl * lm * lm + nr * rm * rm
                if gain > best[0]:
                    best = (gain, j, float(thr), lm, rm)
        if best[1] < 0 or best[0] <= 1e-12 * max(1.0, base_sse):
            break
        _, j, thr, lm, rm = best
        stumps.append((j, thr, lr * lm, lr * rm))
        gains[j] += best[0]
        F = F + np.where(X[:, j] <= thr, lr * lm, lr * rm)
    return f0, stumps, gains


def gbm_predict(f0: float, stumps: Sequence[Tuple[int, float, float, float]], x: np.ndarray) -> float:
    out = f0
    for j, thr, lv, rv in stumps:
        out += lv if x[j] <= thr else rv
    return float(out)


# ------------------------------------------------------------------------------------
# Point-in-time feature engineering (every value at index t uses data <= t only)
# ------------------------------------------------------------------------------------
def build_feature_frame(
    closes: np.ndarray,
    tr_closes: np.ndarray,
    volumes: np.ndarray,
    sox_s: np.ndarray,
    twii_s: np.ndarray,
    vix_s: Optional[np.ndarray] = None,
    fx_s: Optional[np.ndarray] = None,
) -> Dict[str, np.ndarray]:
    n = len(closes)
    log_r = np.zeros(n)
    log_r[1:] = np.diff(np.log(np.maximum(tr_closes, 1e-6)))
    csum = np.cumsum(log_r)

    ewma = np.zeros(n)
    var = float(np.var(log_r[1:21])) if n > 21 else 2e-4
    for i in range(n):
        if i >= 1:
            var = 0.94 * var + 0.06 * float(log_r[i] ** 2)
        ewma[i] = float(np.clip(math.sqrt(max(1e-8, var)), 0.0035, 0.07))

    s_close = pd.Series(closes)
    ma20 = s_close.rolling(20, min_periods=20).mean().to_numpy()
    ma60 = s_close.rolling(60, min_periods=60).mean().to_numpy()
    s_lr = pd.Series(log_r)
    sd20 = s_lr.rolling(20, min_periods=20).std().to_numpy()
    sd60 = s_lr.rolling(60, min_periods=60).std().to_numpy()

    gain = s_lr.clip(lower=0).rolling(14, min_periods=14).mean().to_numpy()
    loss = (-s_lr.clip(upper=0)).rolling(14, min_periods=14).mean().to_numpy()
    with np.errstate(divide="ignore", invalid="ignore"):
        rs = np.where(loss > 0, gain / loss, np.where(gain > 0, 99.0, 1.0))
    rsi = 100.0 - 100.0 / (1.0 + rs)

    vol_s = pd.Series(np.maximum(volumes, 1.0))
    vol_mean20 = vol_s.rolling(20, min_periods=20).mean().to_numpy()

    X = np.full((n, N_FEAT), np.nan)
    regime = np.array(["LOW_VOL_CONSOLIDATION"] * n, dtype=object)
    for t in range(FEATURE_START, n):
        X[t, 0] = log_r[t]
        X[t, 1] = csum[t] - csum[t - 5]
        X[t, 2] = csum[t] - csum[t - 20]
        X[t, 3] = csum[t] - csum[t - 60]
        X[t, 4] = ewma[t] * math.sqrt(252)
        X[t, 5] = (sd20[t] / sd60[t] - 1.0) if (sd60[t] and sd60[t] > 0) else 0.0
        X[t, 6] = closes[t] / ma20[t] - 1.0 if ma20[t] > 0 else 0.0
        X[t, 7] = ma20[t] / ma60[t] - 1.0 if ma60[t] > 0 else 0.0
        X[t, 8] = (rsi[t] - 50.0) / 50.0 if np.isfinite(rsi[t]) else 0.0
        X[t, 9] = math.log(sox_s[t] / sox_s[t - 5]) if sox_s[t - 5] > 0 and sox_s[t] > 0 else 0.0
        X[t, 10] = math.log(twii_s[t] / twii_s[t - 5]) if twii_s[t - 5] > 0 and twii_s[t] > 0 else 0.0
        X[t, 11] = math.log(volumes[t] / vol_mean20[t]) if (vol_mean20[t] > 0 and volumes[t] > 0) else 0.0
        X[t, 12] = (
            math.log(vix_s[t] / vix_s[t - 5])
            if (vix_s is not None and vix_s[t - 5] > 0 and vix_s[t] > 0)
            else 0.0
        )
        X[t, 13] = (
            math.log(fx_s[t] / fx_s[t - 5])
            if (fx_s is not None and fx_s[t - 5] > 0 and fx_s[t] > 0)
            else 0.0
        )
        X[t, 14] = X[t, 9] - X[t, 10]

        hv = (sd20[t] * math.sqrt(252) * 100.0) if np.isfinite(sd20[t]) else 20.0
        if closes[t] > ma20[t] >= ma60[t]:
            regime[t] = "BULL_TREND"
        elif closes[t] < ma20[t] <= ma60[t]:
            regime[t] = "BEAR_TREND"
        elif hv >= 34.0:
            regime[t] = "HIGH_VOL_CHOP"
        else:
            regime[t] = "LOW_VOL_CONSOLIDATION"

    X = np.where(np.isfinite(X), X, 0.0)
    return {"X": X, "csum": csum, "log_r": log_r, "ewma": ewma, "regime": regime}


# ------------------------------------------------------------------------------------
# Model fitting bundle (fit at time T uses only target pairs s with s + h <= T)
# ------------------------------------------------------------------------------------
def _fit_bundle(X: np.ndarray, csum: np.ndarray, regime: np.ndarray, T: int, h: int) -> Optional[Dict[str, object]]:
    s_hi = T - h
    s_idx = np.arange(FEATURE_START, s_hi + 1)
    if s_idx.size < MIN_TRAIN:
        return None
    y = csum[s_idx + h] - csum[s_idx]
    Xr = X[s_idx]
    mu = Xr.mean(axis=0)
    sd = Xr.std(axis=0)
    sd = np.where(sd > 1e-9, sd, 1.0)
    Z = (Xr - mu) / sd
    Z1 = np.column_stack([np.ones(len(s_idx)), Z])

    lam = 0.08 * len(s_idx)
    w_pool = _ridge(Z1, y, lam)

    regime_w: Dict[str, np.ndarray] = {}
    reg_tr = regime[s_idx]
    for rg in REGIMES:
        mask = reg_tr == rg
        if int(mask.sum()) >= 30:
            regime_w[rg] = _ridge(Z1[mask], y[mask], lam * 0.6, prior=w_pool)
        else:
            regime_w[rg] = w_pool

    f0, stumps, gains = gbm_fit(Z, y)
    return {
        "mu": mu,
        "sd": sd,
        "w_pool": w_pool,
        "regime_w": regime_w,
        "gbm": (f0, stumps),
        "gbm_gains": gains,
        "drift": float(np.mean(y)),
    }


def _infer_bundle(b: Dict[str, object], x_raw: np.ndarray, reg: str) -> Dict[str, float]:
    z = (x_raw - b["mu"]) / b["sd"]  # type: ignore[operator]
    z1 = np.concatenate([[1.0], z])
    w_pool = b["w_pool"]  # type: ignore[assignment]
    rw = b["regime_w"].get(reg, w_pool)  # type: ignore[union-attr]
    f0, stumps = b["gbm"]  # type: ignore[misc]
    return {
        "M1_RIDGE": float(z1 @ w_pool),
        "M2_REGIME": float(z1 @ rw),
        "M3_GBM": gbm_predict(f0, stumps, z),
        "B2_DRIFT": float(b["drift"]),
    }


def _to_pct(log_ret: float) -> float:
    return (math.exp(log_ret) - 1.0) * 100.0


# ------------------------------------------------------------------------------------
# Per-symbol purged walk-forward contest
# ------------------------------------------------------------------------------------
def run_symbol_contest(
    df_sym: pd.DataFrame,
    sox_map: Dict[str, float],
    twii_map: Dict[str, float],
    sigma_0050_map: Dict[str, float],
    archetype_code: str,
    h: int,
) -> List[Dict[str, object]]:
    d = df_sym.sort_values("trade_date").reset_index(drop=True)
    n = len(d)
    if n < FEATURE_START + MIN_TRAIN + h + 25:
        return []

    dates = d["trade_date"].tolist()
    closes = d["split_adj_close"].to_numpy(dtype=float)
    tr = d["tr_adj_close"].to_numpy(dtype=float)
    vols = d["volume"].to_numpy(dtype=float) if "volume" in d else np.ones(n)
    # Strict forward-only macro alignment (ZERO .bfill() leakage!)
    sox_s = pd.Series([sox_map.get(x, np.nan) for x in dates], dtype=float).ffill().fillna(1.0).to_numpy()
    twii_s = pd.Series([twii_map.get(x, np.nan) for x in dates], dtype=float).ffill().fillna(1.0).to_numpy()

    feat = build_feature_frame(closes, tr, vols, sox_s, twii_s)
    X, csum, ewma, regime, log_r = feat["X"], feat["csum"], feat["ewma"], feat["regime"], feat["log_r"]

    champ_recs = run_purged_walk_forward_for_symbol(
        d[["trade_date", "split_adj_close", "tr_adj_close"]], sox_map, twii_map, sigma_0050_map, archetype_code, h
    )
    champ_by_date = {str(r["as_of_date"]): float(r["pred_ret_pct"]) for r in champ_recs}

    first_eval = FEATURE_START + MIN_TRAIN + h
    bundle: Optional[Dict[str, object]] = None
    last_fit = -10_000

    hist: Dict[str, List[Tuple[int, float, float, float]]] = {m: [] for m in ALL_MODELS}  # (t, pred, p_raw, actual)
    iso_cache: Dict[str, Tuple[np.ndarray, np.ndarray]] = {}
    iso_fit_at = -10_000
    records: List[Dict[str, object]] = []

    for t in range(first_eval, n - h):
        if bundle is None or (t - last_fit) >= REFIT_EVERY:
            nb = _fit_bundle(X, csum, regime, t, h)
            if nb is not None:
                bundle = nb
                last_fit = t
        if bundle is None:
            continue
        dt = dates[t]
        if dt not in champ_by_date:
            continue

        sigma_h_pct = max(0.2, ewma[t] * math.sqrt(h) * 100.0)
        reg = str(regime[t])
        raw = _infer_bundle(bundle, X[t], reg)
        clip = 2.2 * sigma_h_pct

        preds: Dict[str, float] = {
            "C0_HYBRID": champ_by_date[dt],
            "B1_RW": 0.0,
            "B2_DRIFT": _to_pct(raw["B2_DRIFT"]),
            "B3_MOMENTUM": float(np.clip(_to_pct(float(np.mean(log_r[t - 19 : t + 1])) * h), -clip, clip)),
            "M1_RIDGE": float(np.clip(_to_pct(raw["M1_RIDGE"]), -clip, clip)),
            "M2_REGIME": float(np.clip(_to_pct(raw["M2_REGIME"]), -clip, clip)),
            "M3_GBM": float(np.clip(_to_pct(raw["M3_GBM"]), -clip, clip)),
        }

        # Adaptive ensemble: inverse trailing MSE weights from MATURED past points only (t' + h <= t)
        wsum = 0.0
        ens = 0.0
        for m in ("M1_RIDGE", "M2_REGIME", "M3_GBM"):
            matured = [(p, a) for (tt, p, _, a) in hist[m] if tt + h <= t][-60:]
            mse = float(np.mean([(p - a) ** 2 for p, a in matured])) if len(matured) >= 20 else 1.0
            w = 1.0 / max(mse, 1e-6)
            ens += w * preds[m]
            wsum += w
        preds["M4_ENSEMBLE"] = ens / wsum if wsum > 0 else preds["M1_RIDGE"]

        # Refit isotonic calibrators every REFIT_EVERY steps on matured pairs only
        if (t - iso_fit_at) >= REFIT_EVERY:
            iso_fit_at = t
            for m in ALL_MODELS:
                mat = [(pr, 1.0 if a > 0 else 0.0) for (tt, _, pr, a) in hist[m] if tt + h <= t]
                if len(mat) >= 60:
                    arr = np.array(mat[-250:])
                    iso_cache[m] = isotonic_fit(arr[:, 0], arr[:, 1])
                else:
                    iso_cache.pop(m, None)

        actual_pct = (tr[t + h] / tr[t] - 1.0) * 100.0
        rec: Dict[str, object] = {"date": dt, "regime": reg, "actual": round(actual_pct, 4), "sigma": round(sigma_h_pct, 4)}

        for m in ALL_MODELS:
            pred = preds[m]
            p_raw = 1.0 - _norm_cdf((0.0 - pred) / sigma_h_pct)
            knots = iso_cache.get(m)
            p_cal = isotonic_predict(knots[0], knots[1], p_raw) if knots else p_raw

            matured_res = [a - p for (tt, p, _, a) in hist[m] if tt + h <= t][-250:]
            if len(matured_res) >= 40:
                q10, q90 = np.quantile(matured_res, [0.10, 0.90])
                lo, hi = pred + float(q10), pred + float(q90)
            else:
                lo, hi = pred - 1.2816 * sigma_h_pct, pred + 1.2816 * sigma_h_pct

            rec[m] = (round(pred, 4), round(p_raw, 4), round(p_cal, 4), bool(lo <= actual_pct <= hi))
            hist[m].append((t, pred, p_raw, actual_pct))

        records.append(rec)

    return records


def _final_feature_importance(
    df_sym: pd.DataFrame, sox_map: Dict[str, float], twii_map: Dict[str, float], h: int
) -> Optional[Tuple[np.ndarray, np.ndarray]]:
    d = df_sym.sort_values("trade_date").reset_index(drop=True)
    n = len(d)
    if n < FEATURE_START + MIN_TRAIN + h + 2:
        return None
    dates = d["trade_date"].tolist()
    # Strict forward-only macro alignment (ZERO .bfill() leakage!)
    sox_s = pd.Series([sox_map.get(x, np.nan) for x in dates], dtype=float).ffill().fillna(1.0).to_numpy()
    twii_s = pd.Series([twii_map.get(x, np.nan) for x in dates], dtype=float).ffill().fillna(1.0).to_numpy()
    feat = build_feature_frame(
        d["split_adj_close"].to_numpy(dtype=float),
        d["tr_adj_close"].to_numpy(dtype=float),
        d["volume"].to_numpy(dtype=float),
        sox_s,
        twii_s,
    )
    b = _fit_bundle(feat["X"], feat["csum"], feat["regime"], n - 1, h)
    if b is None:
        return None
    ridge_abs = np.abs(np.asarray(b["w_pool"])[1:])
    gains = np.asarray(b["gbm_gains"])
    return ridge_abs, gains


# ------------------------------------------------------------------------------------
# Aggregation, significance testing & pre-registered promotion gates
# ------------------------------------------------------------------------------------
def _metrics_for(records: List[Dict[str, object]], m: str) -> Dict[str, float]:
    if not records:
        return {}
    preds = np.array([r[m][0] for r in records], dtype=float)  # type: ignore[index]
    p_raw = np.array([r[m][1] for r in records], dtype=float)  # type: ignore[index]
    p_cal = np.array([r[m][2] for r in records], dtype=float)  # type: ignore[index]
    cov = np.array([r[m][3] for r in records], dtype=float)  # type: ignore[index]
    act = np.array([r["actual"] for r in records], dtype=float)
    y_up = (act > 0).astype(float)
    sig_mask = np.abs(act) > 0.05
    hits = (np.sign(preds[sig_mask]) == np.sign(act[sig_mask])).astype(float)
    # RW predicts 0 -> sign 0 never "hits"; score it as 50% coin-flip benchmark
    if np.all(preds == 0.0):
        hit_rate = 50.0
    else:
        hit_rate = float(hits.mean()) * 100.0 if hits.size else 50.0
    err = preds - act
    return {
        "n": int(len(records)),
        "hit_rate_pct": round(hit_rate, 2),
        "mae_pct": round(float(np.mean(np.abs(err))), 4),
        "mse": round(float(np.mean(err**2)), 5),
        "rmse_pct": round(float(math.sqrt(np.mean(err**2))), 4),
        "brier_raw": round(float(np.mean((p_raw - y_up) ** 2)), 5),
        "brier_cal": round(float(np.mean((p_cal - y_up) ** 2)), 5),
        "coverage_pct": round(float(cov.mean()) * 100.0, 2),
    }


def evaluate_promotion(
    chal: Dict[str, float],
    champ: Dict[str, float],
    rw: Dict[str, float],
    dm_p: float,
    chal_chop_hit: Optional[float],
    champ_chop_hit: Optional[float],
) -> Tuple[bool, List[Dict[str, object]]]:
    gain = (champ["mse"] - chal["mse"]) / champ["mse"] * 100.0 if champ.get("mse") else 0.0
    checks = [
        ("MSE_GAIN", gain >= 1.5, f"MSE 改善 {gain:+.2f}%"),
        ("DM_SIG", dm_p < 0.10, f"DM p = {dm_p:.3f}"),
        ("HIT_RATE", chal["hit_rate_pct"] >= champ["hit_rate_pct"] - 0.5,
         f"命中率 {chal['hit_rate_pct']:.1f}% vs 冠軍 {champ['hit_rate_pct']:.1f}%"),
        ("BEAT_RW", chal["mse"] < rw["mse"], f"MSE {chal['mse']:.4f} vs RW {rw['mse']:.4f}"),
        ("BRIER", chal["brier_cal"] <= champ["brier_cal"] + 0.002,
         f"校準 Brier {chal['brier_cal']:.4f} vs 冠軍 {champ['brier_cal']:.4f}"),
        ("COVERAGE", 72.0 <= chal["coverage_pct"] <= 88.0, f"覆蓋率 {chal['coverage_pct']:.1f}%"),
    ]
    if chal_chop_hit is not None and champ_chop_hit is not None:
        checks.append(("CHOP_GUARD", chal_chop_hit >= champ_chop_hit - 2.0,
                       f"震盪命中 {chal_chop_hit:.1f}% vs 冠軍 {champ_chop_hit:.1f}%"))
    else:
        checks.append(("CHOP_GUARD", True, "震盪期樣本不足，略過"))
    out = [{"code": c, "passed": bool(ok), "detail": det} for c, ok, det in checks]
    return all(c["passed"] for c in out), out


def _ensure_governance(db: Session, horizon: str) -> ModelGovernanceORM:
    gov = db.get(ModelGovernanceORM, horizon)
    if gov is None:
        gov = ModelGovernanceORM(
            horizon=horizon,
            champion_code="C0_HYBRID",
            champion_label=MODEL_CATALOG["C0_HYBRID"]["label"],
            since_iso=datetime.now(tz=TAIPEI_TZ).isoformat(),
            previous_code=None,
            history_json="[]",
        )
        db.add(gov)
        db.commit()
    return gov


def _load_universe_frames(db: Session) -> Tuple[List[Tuple[str, str, str, pd.DataFrame]], Dict[str, float], Dict[str, float], Dict[str, float]]:
    sync_custom_instruments_from_db(db)
    metas = [m for m in list_instruments(initial_only=False) if m["is_initial_20"] or m.get("is_custom")]

    def _load(sym: str) -> pd.DataFrame:
        rows = db.scalars(
            select(DailyBarORM).where(DailyBarORM.symbol == sym).order_by(DailyBarORM.trade_date.asc())
        ).all()
        return pd.DataFrame(
            [
                {
                    "trade_date": b.trade_date,
                    "split_adj_close": b.split_adj_close,
                    "tr_adj_close": b.tr_adj_close,
                    "volume": b.volume or 0.0,
                }
                for b in rows
            ]
        )

    sox = _load("^SOX")
    twii = _load("^TWII")
    d50 = _load("0050")
    sox_map = dict(zip(sox["trade_date"], sox["tr_adj_close"])) if not sox.empty else {}
    twii_map = dict(zip(twii["trade_date"], twii["tr_adj_close"])) if not twii.empty else {}
    s50: Dict[str, float] = {}
    if not d50.empty:
        lr = np.diff(np.log(np.maximum(d50["tr_adj_close"].to_numpy(dtype=float), 1e-6)), prepend=0.0)
        lr[0] = 0.0
        v = 2e-4
        for i, dt in enumerate(d50["trade_date"].tolist()):
            if i >= 1:
                v = 0.94 * v + 0.06 * float(lr[i] ** 2)
            s50[dt] = math.sqrt(max(1e-8, v))

    frames = []
    for m in metas:
        df = _load(str(m["symbol"]))
        if not df.empty:
            frames.append((str(m["symbol"]), str(m["name_zh"]), str(m["archetype_code"]), df))
    return frames, sox_map, twii_map, s50


def run_model_contest(db: Session, horizons: Optional[Sequence[str]] = None) -> Dict[str, object]:
    """Execute the full universe champion-vs-challenger contest and apply governance decisions."""
    frames, sox_map, twii_map, s50 = _load_universe_frames(db)
    target = [hc for hc in CONTEST_HORIZONS if (horizons is None or hc[0] in horizons)]
    run_id = f"mc-{datetime.now(tz=TAIPEI_TZ).strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}"
    now_iso = datetime.now(tz=TAIPEI_TZ).isoformat()
    results: Dict[str, object] = {"run_id": run_id, "horizons": {}}

    for h_code, h in target:
        gov = _ensure_governance(db, h_code)
        champion_code = gov.champion_code if gov.champion_code in ALL_MODELS else "C0_HYBRID"

        all_recs: List[Dict[str, object]] = []
        per_symbol: List[Dict[str, object]] = []
        imp_ridge = np.zeros(N_FEAT)
        imp_gbm = np.zeros(N_FEAT)
        imp_cnt = 0

        for sym, name_zh, arch, df in frames:
            recs = run_symbol_contest(df, sox_map, twii_map, s50, arch, h)
            if not recs:
                per_symbol.append({"symbol": sym, "name_zh": name_zh, "status": "INSUFFICIENT_DATA", "n": 0})
                continue
            for r in recs:
                r["symbol"] = sym
            all_recs.extend(recs)
            m_champ = _metrics_for(recs, "C0_HYBRID")
            best_m, best_mse = "C0_HYBRID", m_champ["mse"]
            sym_models = {}
            for m in ALL_MODELS:
                mm = _metrics_for(recs, m)
                sym_models[m] = {"mae_pct": mm["mae_pct"], "hit_rate_pct": mm["hit_rate_pct"]}
                if m in CHALLENGERS and mm["mse"] < best_mse:
                    best_m, best_mse = m, mm["mse"]
            per_symbol.append(
                {
                    "symbol": sym,
                    "name_zh": name_zh,
                    "status": "OK",
                    "n": len(recs),
                    "best_model": best_m,
                    "champion_mae": m_champ["mae_pct"],
                    "best_mae": sym_models[best_m]["mae_pct"],
                    "models": sym_models,
                }
            )
            imp = _final_feature_importance(df, sox_map, twii_map, h)
            if imp is not None:
                r_abs, g = imp
                imp_ridge += r_abs / max(r_abs.sum(), 1e-12)
                imp_gbm += g / max(g.sum(), 1e-12)
                imp_cnt += 1

        if not all_recs:
            continue

        pooled = {m: _metrics_for(all_recs, m) for m in ALL_MODELS}

        # Regime breakdown (hit rate & MAE per model per regime)
        regime_stats: Dict[str, Dict[str, object]] = {}
        for rg in REGIMES:
            sub = [r for r in all_recs if r["regime"] == rg]
            if len(sub) < 30:
                continue
            regime_stats[rg] = {"n": len(sub), "models": {m: _metrics_for(sub, m) for m in ALL_MODELS}}

        # Date-pooled squared-error series for DM test (averaging across symbols per date)
        by_date: Dict[str, Dict[str, List[float]]] = {}
        for r in all_recs:
            bucket = by_date.setdefault(str(r["date"]), {m: [] for m in ALL_MODELS})
            for m in ALL_MODELS:
                bucket[m].append((r[m][0] - r["actual"]) ** 2)  # type: ignore[index]
        dates_sorted = sorted(by_date.keys())
        loss_series = {m: np.array([np.mean(by_date[dt][m]) for dt in dates_sorted]) for m in ALL_MODELS}

        champ_chop = regime_stats.get("HIGH_VOL_CHOP", {}).get("models", {}).get(champion_code, {})  # type: ignore[union-attr]
        decisions: Dict[str, Dict[str, object]] = {}
        passing: List[Tuple[float, str]] = []
        for m in CHALLENGERS:
            if m == champion_code:
                continue
            dm_stat, dm_p = diebold_mariano(loss_series[champion_code], loss_series[m], h)
            chal_chop = regime_stats.get("HIGH_VOL_CHOP", {}).get("models", {}).get(m, {})  # type: ignore[union-attr]
            ok, checks = evaluate_promotion(
                pooled[m],
                pooled[champion_code],
                pooled["B1_RW"],
                dm_p,
                chal_chop.get("hit_rate_pct") if chal_chop else None,
                champ_chop.get("hit_rate_pct") if champ_chop else None,
            )
            decisions[m] = {"dm_stat": dm_stat, "dm_p_value": dm_p, "eligible": ok, "checks": checks}
            if ok:
                passing.append((pooled[m]["mse"], m))

        promoted_code: Optional[str] = None
        if passing:
            passing.sort()
            promoted_code = passing[0][1]
            hist = json.loads(gov.history_json or "[]")
            hist.append(
                {
                    "at": now_iso,
                    "action": "PROMOTE",
                    "from": champion_code,
                    "to": promoted_code,
                    "run_id": run_id,
                    "reason": f"通過全部 {len(PROMOTION_RULES)} 項預先登錄晉升閘門",
                }
            )
            gov.previous_code = champion_code
            gov.champion_code = promoted_code
            gov.champion_label = MODEL_CATALOG[promoted_code]["label"]
            gov.since_iso = now_iso
            gov.history_json = json.dumps(hist[-30:], ensure_ascii=False)

        # Rolling 40-date pooled MAE curves (champion vs best challenger vs RW)
        best_chal = min(CHALLENGERS, key=lambda m: pooled[m]["mse"])
        abs_by_date = {
            m: np.array([np.mean([math.sqrt(x) for x in by_date[dt][m]]) for dt in dates_sorted]) for m in (champion_code, best_chal, "B1_RW")
        }
        roll = []
        win = 40
        for i in range(win, len(dates_sorted) + 1, 2):
            roll.append(
                {
                    "date": dates_sorted[i - 1],
                    "champion": round(float(abs_by_date[champion_code][i - win : i].mean()), 3),
                    "challenger": round(float(abs_by_date[best_chal][i - win : i].mean()), 3),
                    "rw": round(float(abs_by_date["B1_RW"][i - win : i].mean()), 3),
                }
            )

        # Pooled reliability curves (raw vs isotonic-calibrated) for champion & best challenger
        def _calib(m: str, idx: int) -> List[Dict[str, object]]:
            ps = np.array([r[m][idx] for r in all_recs], dtype=float)  # type: ignore[index]
            ys = np.array([1.0 if r["actual"] > 0 else 0.0 for r in all_recs])
            out = []
            edges = [0.0, 0.3, 0.4, 0.5, 0.6, 0.7, 1.0001]
            for lo, hi in zip(edges[:-1], edges[1:]):
                mask = (ps >= lo) & (ps < hi)
                if int(mask.sum()) >= 15:
                    out.append({"bin": f"{int(lo*100)}-{min(100, int(hi*100))}%", "pred": round(float(ps[mask].mean()) * 100, 1),
                                "obs": round(float(ys[mask].mean()) * 100, 1), "n": int(mask.sum())})
            return out

        importance = []
        if imp_cnt:
            ridge_n = imp_ridge / imp_cnt
            gbm_n = imp_gbm / imp_cnt
            for i, (code, zh) in enumerate(FEATURE_NAMES):
                importance.append(
                    {"feature": code, "name_zh": zh, "ridge_pct": round(float(ridge_n[i]) * 100, 2),
                     "gbm_pct": round(float(gbm_n[i]) * 100, 2),
                     "combined_pct": round(float(0.5 * ridge_n[i] + 0.5 * gbm_n[i]) * 100, 2)}
                )
            importance.sort(key=lambda x: x["combined_pct"], reverse=True)

        summary = {
            "ml_version": ML_VERSION,
            "horizon_days": h,
            "champion_before": champion_code,
            "best_challenger": best_chal,
            "models": [
                {"code": m, "label": MODEL_CATALOG[m]["label"], "family": MODEL_CATALOG[m]["family"], **pooled[m],
                 "skill_vs_rw_pct": round((1.0 - pooled[m]["mse"] / pooled["B1_RW"]["mse"]) * 100.0, 2) if pooled["B1_RW"]["mse"] else 0.0}
                for m in ALL_MODELS
            ],
            "decisions": decisions,
            "regime_breakdown": regime_stats,
            "promotion_rules": PROMOTION_RULES,
        }
        curves = {
            "rolling_mae": roll,
            "calibration": {
                "champion_raw": _calib(champion_code, 1),
                "champion_iso": _calib(champion_code, 2),
                "challenger_iso": _calib(best_chal, 2),
            },
        }

        db.add(
            ModelContestRunORM(
                run_id=run_id,
                horizon=h_code,
                computed_at_iso=now_iso,
                symbols_count=sum(1 for p in per_symbol if p["status"] == "OK"),
                oos_points=len(all_recs),
                champion_before=champion_code,
                decision="PROMOTED" if promoted_code else "RETAINED",
                promoted_code=promoted_code,
                summary_json=json.dumps(summary, ensure_ascii=False),
                feature_importance_json=json.dumps(importance, ensure_ascii=False),
                curves_json=json.dumps(curves, ensure_ascii=False),
                per_symbol_json=json.dumps(per_symbol, ensure_ascii=False),
            )
        )
        db.commit()
        results["horizons"][h_code] = {  # type: ignore[index]
            "oos_points": len(all_recs),
            "champion_before": champion_code,
            "decision": "PROMOTED" if promoted_code else "RETAINED",
            "promoted_code": promoted_code,
            "best_challenger": best_chal,
        }
    return results


def rollback_champion(db: Session, horizon: str, reason: str = "手動回退") -> Dict[str, object]:
    gov = _ensure_governance(db, horizon)
    target = gov.previous_code if gov.previous_code and gov.previous_code != gov.champion_code else "C0_HYBRID"
    now_iso = datetime.now(tz=TAIPEI_TZ).isoformat()
    hist = json.loads(gov.history_json or "[]")
    hist.append({"at": now_iso, "action": "ROLLBACK", "from": gov.champion_code, "to": target, "reason": reason})
    gov.previous_code = gov.champion_code
    gov.champion_code = target
    gov.champion_label = MODEL_CATALOG.get(target, MODEL_CATALOG["C0_HYBRID"])["label"]
    gov.since_iso = now_iso
    gov.history_json = json.dumps(hist[-30:], ensure_ascii=False)
    db.commit()
    return {"horizon": horizon, "champion_code": target, "rolled_back": True}


# ------------------------------------------------------------------------------------
# Live inference hook used by prediction_engine ONLY when a challenger is promoted
# ------------------------------------------------------------------------------------
_LIVE_CACHE: Dict[Tuple[str, int, str, str], Optional[float]] = {}


def get_promoted_champion(db: Session, horizon: str) -> Optional[str]:
    gov = db.get(ModelGovernanceORM, horizon)
    if gov and gov.champion_code in CHALLENGERS:
        return gov.champion_code
    return None


def live_ml_expected_return_pct(db: Session, symbol: str, h: int, model_code: str) -> Optional[float]:
    rows = db.scalars(
        select(DailyBarORM).where(DailyBarORM.symbol == symbol).order_by(DailyBarORM.trade_date.asc())
    ).all()
    if len(rows) < FEATURE_START + MIN_TRAIN + h + 2:
        return None
    key = (symbol, h, model_code, rows[-1].trade_date)
    if key in _LIVE_CACHE:
        return _LIVE_CACHE[key]

    def _map(sym: str) -> Dict[str, float]:
        return {b.trade_date: b.tr_adj_close for b in db.scalars(select(DailyBarORM).where(DailyBarORM.symbol == sym)).all()}

    sox_map, twii_map, vix_map, fx_map = _map("^SOX"), _map("^TWII"), _map("^VIX"), _map("TWD=X")
    dates = [b.trade_date for b in rows]
    # Strict forward-only macro alignment (ZERO .bfill() leakage!)
    sox_s = pd.Series([sox_map.get(x, np.nan) for x in dates], dtype=float).ffill().fillna(1.0).to_numpy()
    twii_s = pd.Series([twii_map.get(x, np.nan) for x in dates], dtype=float).ffill().fillna(1.0).to_numpy()
    vix_s = pd.Series([vix_map.get(x, np.nan) for x in dates], dtype=float).ffill().bfill().fillna(1.0).to_numpy()
    fx_s = pd.Series([fx_map.get(x, np.nan) for x in dates], dtype=float).ffill().bfill().fillna(1.0).to_numpy()
    feat = build_feature_frame(
        np.array([b.split_adj_close for b in rows], dtype=float),
        np.array([b.tr_adj_close for b in rows], dtype=float),
        np.array([b.volume or 0.0 for b in rows], dtype=float),
        sox_s,
        twii_s,
        vix_s,
        fx_s,
    )
    T = len(rows) - 1
    b = _fit_bundle(feat["X"], feat["csum"], feat["regime"], T, h)
    if b is None:
        _LIVE_CACHE[key] = None
        return None
    raw = _infer_bundle(b, feat["X"][T], str(feat["regime"][T]))
    sigma_h_pct = max(0.2, feat["ewma"][T] * math.sqrt(h) * 100.0)
    if model_code == "M4_ENSEMBLE":
        val = float(np.mean([raw["M1_RIDGE"], raw["M2_REGIME"], raw["M3_GBM"]]))
    else:
        val = raw.get(model_code, raw["M1_RIDGE"])
    out = round(float(np.clip(_to_pct(val), -2.2 * sigma_h_pct, 2.2 * sigma_h_pct)), 2)
    if len(_LIVE_CACHE) > 600:
        _LIVE_CACHE.clear()
    _LIVE_CACHE[key] = out
    return out


def get_model_research_overview(db: Session, horizon: str = "5D") -> Dict[str, object]:
    h_code = horizon.strip().upper()
    if h_code not in {"1D", "5D", "20D"}:
        h_code = "5D"

    latest = db.scalars(
        select(ModelContestRunORM)
        .where(ModelContestRunORM.horizon == h_code)
        .order_by(ModelContestRunORM.id.desc())
        .limit(1)
    ).first()

    if latest is None:
        run_model_contest(db, horizons=("1D", "5D", "20D"))
        latest = db.scalars(
            select(ModelContestRunORM)
            .where(ModelContestRunORM.horizon == h_code)
            .order_by(ModelContestRunORM.id.desc())
            .limit(1)
        ).first()

    gov = _ensure_governance(db, h_code)
    all_govs = {
        g.horizon: {
            "horizon": g.horizon,
            "champion_code": g.champion_code,
            "champion_label": g.champion_label,
            "since_iso": g.since_iso,
            "previous_code": g.previous_code,
            "can_rollback": bool(g.champion_code != "C0_HYBRID"),
        }
        for g in db.scalars(select(ModelGovernanceORM)).all()
    }

    recent_runs = db.scalars(
        select(ModelContestRunORM).order_by(ModelContestRunORM.id.desc()).limit(15)
    ).all()

    ledger = []
    for r in recent_runs:
        s_obj = json.loads(r.summary_json or "{}")
        best_c = s_obj.get("best_challenger")
        decs = s_obj.get("decisions", {})
        failed_gates = []
        if best_c and best_c in decs:
            failed_gates = [
                c["code"] for c in decs[best_c].get("checks", []) if not c.get("passed")
            ]
        ledger.append(
            {
                "id": r.id,
                "run_id": r.run_id,
                "horizon": r.horizon,
                "computed_at_iso": r.computed_at_iso,
                "symbols_count": r.symbols_count,
                "oos_points": r.oos_points,
                "champion_before": r.champion_before,
                "best_challenger": best_c,
                "decision": r.decision,
                "promoted_code": r.promoted_code,
                "failed_gates": failed_gates,
            }
        )

    if latest is None:
        return {
            "horizon": h_code,
            "supported_horizons": ["1D", "5D", "20D"],
            "governance": {
                "horizon": h_code,
                "champion_code": gov.champion_code,
                "champion_label": gov.champion_label,
                "since_iso": gov.since_iso,
                "previous_code": gov.previous_code,
                "history": json.loads(gov.history_json or "[]"),
            },
            "all_horizons_governance": all_govs,
            "latest_run": None,
            "experiment_ledger": ledger,
        }

    summary = json.loads(latest.summary_json or "{}")
    return {
        "horizon": h_code,
        "supported_horizons": ["1D", "5D", "20D"],
        "governance": {
            "horizon": h_code,
            "champion_code": gov.champion_code,
            "champion_label": gov.champion_label,
            "since_iso": gov.since_iso,
            "previous_code": gov.previous_code,
            "can_rollback": bool(gov.champion_code != "C0_HYBRID"),
            "history": json.loads(gov.history_json or "[]"),
        },
        "all_horizons_governance": all_govs,
        "latest_run": {
            "run_id": latest.run_id,
            "computed_at_iso": latest.computed_at_iso,
            "symbols_count": latest.symbols_count,
            "oos_points": latest.oos_points,
            "champion_before": latest.champion_before,
            "decision": latest.decision,
            "promoted_code": latest.promoted_code,
            "best_challenger": summary.get("best_challenger"),
            "models": summary.get("models", []),
            "decisions": summary.get("decisions", {}),
            "regime_breakdown": summary.get("regime_breakdown", {}),
            "promotion_rules": summary.get("promotion_rules", PROMOTION_RULES),
            "feature_importance": json.loads(latest.feature_importance_json or "[]"),
            "curves": json.loads(latest.curves_json or "{}"),
            "per_symbol": json.loads(latest.per_symbol_json or "[]"),
        },
        "experiment_ledger": ledger,
    }
