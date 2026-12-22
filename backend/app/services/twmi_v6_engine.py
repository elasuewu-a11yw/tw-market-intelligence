from __future__ import annotations

"""
TWMI-v6 (FToken-OrthoGraph-ASACI) Unified Production Quantitative Engine
========================================================================
Grounded in 2020-2026 peer-reviewed financial ML & TWSE microstructure research:
  1. Strict Timezone-Causal Alignment (`US_date < TW_date`, ZERO `.bfill()`).
  2. Lou, Polk & Skouras (2019) Overnight vs. Intraday return tug-of-war + CLV.
  3. Corsi (2009) + Garman-Klass + Patton & Sheppard (2015) HAR-RS asymmetric volatility,
     paired with Brini (2026) Log-HAR QLIKE-moment-calibrated ensemble volatility.
  4. GrifFinNet / FinGAT dual-topology graph diffusion (Supply-chain + ETF co-holding).
  5. Hsu & Chen (2025) High-Dividend ETF ex-dividend window + 2025-07-01 FSC reform damping.
  6. Asset-Class Stratification (1x equities/ETFs, 00679B US Treasury duration/FX, 00631L 2x).
  7. Gu, Kelly & Xiu (2020) Cross-Sectional Rank Normalization `[-1, +1]` + Huber-Ridge +
     CatBoost-style Depth-2 Oblivious Symmetric Trees on residuals.
  8. Orthogonal Excess-Return Alpha (`Ortho-Alpha`) + Concave volatility scaling
     (resolving Taiwan's negative-slope SML low-volatility anomaly).
  9. Shu, Yu & Mulvey (2024/2025) Causal L0 Statistical Jump Model (JM) 3-state regime filter.
 10. Lin & Lin (NTU 2025) ASACI Asymmetric Multi-Armed Bandit Conformal Intervals +
     Campbell & Thompson (2008) dynamic OOS MSE shrinkage + Meta-Labeling / FinAbstain gate.
 11. Bailey & López de Prado CPCV PBO, Deflated Sharpe Ratio (DSR), RankIC & QLIKE metrics.
 12. Optional TWSE dual-track chip features (Foreign/Trust Institutional flows + retail margin
     vs. institutional SBL short balances) automatically enabled when >= 60 historical dates exist.
"""

import bisect
import itertools
import json
import math
from dataclasses import dataclass
from typing import Dict, List, Optional, Sequence, Tuple

import numpy as np
import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import (
    CorporateActionORM,
    DailyBarORM,
    EtfProfileORM,
    InstitutionalFlowORM,
    InstrumentORM,
    MarginShortORM,
)

TWMI_V6_MODEL_VERSION = "twmi-v6.0-ftoken-asaci"
TWMI_V6_FEATURE_VERSION = "ftoken-orthograph-v6.0"

JM_STATE_LABELS_ZH: Dict[int, str] = {
    0: "平穩多頭",
    1: "震盪過渡",
    2: "高壓警戒",
}

JM_STATE_CODES: Dict[int, str] = {
    0: "BULL_CALM",
    1: "TRANSITION",
    2: "HIGH_STRESS",
}

HIGH_DIV_ETFS = frozenset({"0056", "00878", "00919"})
MKT_CAP_ETFS = frozenset({"0050", "006208", "00981A", "009816"})
LEV_ETFS = frozenset({"00631L"})
BOND_ETFS = frozenset({"00679B"})
SEMI_BELLWETHERS = frozenset({"2330", "2454", "2303", "2379", "2344"})
AI_SUPPLY_CHAIN = frozenset({"2317", "2382", "3231", "2308"})
FIN_CYCLICALS = frozenset({"2881", "2891", "2603", "2002"})


def _norm_cdf_vec(x: np.ndarray) -> np.ndarray:
    sign = np.where(x >= 0, 1.0, -1.0)
    z = np.abs(x) / math.sqrt(2.0)
    t = 1.0 / (1.0 + 0.3275911 * z)
    y = 1.0 - (
        ((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t
        + 0.254829592
    ) * t * np.exp(-z * z)
    return 0.5 * (1.0 + sign * y)


def crps_quantile_approx(
    actual: np.ndarray, p10: np.ndarray, p50: np.ndarray, p90: np.ndarray
) -> float:
    def _pinball(y: np.ndarray, qhat: np.ndarray, tau: float) -> np.ndarray:
        u = y - qhat
        return np.where(u >= 0, tau * u, (tau - 1.0) * u)

    if len(actual) == 0:
        return 0.0
    return float(
        np.mean(
            (_pinball(actual, p10, 0.10) + _pinball(actual, p50, 0.50) + _pinball(actual, p90, 0.90))
            / 3.0
        )
    )


def get_asset_tier(symbol: str) -> str:
    if symbol in BOND_ETFS:
        return "BOND"
    if symbol in LEV_ETFS:
        return "LEV_ETF"
    if symbol in HIGH_DIV_ETFS:
        return "HIGH_DIV_ETF"
    if symbol in MKT_CAP_ETFS:
        return "MKT_ETF"
    if symbol in SEMI_BELLWETHERS:
        return "SEMI"
    if symbol in AI_SUPPLY_CHAIN:
        return "AI_HW"
    return "FIN_CYC"


def get_asset_tier_label_zh(tier: str) -> str:
    return {
        "BOND": "美債久期 ETF",
        "LEV_ETF": "槓桿型 ETF (正2)",
        "HIGH_DIV_ETF": "高股息 ETF",
        "MKT_ETF": "市值型 ETF",
        "SEMI": "半導體權值",
        "AI_HW": "AI 供應鏈",
        "FIN_CYC": "金融與傳產",
    }.get(tier, "台股個股")


def huber_ridge_fit(
    X: np.ndarray,
    y: np.ndarray,
    l2: float = 100.0,
    delta_mult: float = 1.35,
    n_iter: int = 6,
    sample_weights: Optional[np.ndarray] = None,
) -> np.ndarray:
    """IRLS Huber-Loss Ridge Regression (unpenalized intercept at index 0)."""
    n, p = X.shape
    if n == 0:
        return np.zeros(p + 1, dtype=float)
    Xb = np.column_stack([np.ones(n), X])
    reg = np.eye(p + 1, dtype=float) * l2
    reg[0, 0] = 1e-4
    base_w = np.ones(n, dtype=float) if sample_weights is None else sample_weights.copy()
    w = base_w.copy()
    beta = np.zeros(p + 1, dtype=float)
    for _ in range(n_iter):
        Xw = Xb * w[:, None]
        A = Xw.T @ Xb + reg
        b = Xw.T @ y
        try:
            beta = np.linalg.solve(A, b)
        except np.linalg.LinAlgError:
            beta = np.linalg.lstsq(A, b, rcond=None)[0]
        res = y - Xb @ beta
        mad = float(np.median(np.abs(res - np.median(res)))) * 1.4826
        delta = max(1e-4, delta_mult * mad)
        abs_r = np.abs(res)
        huber_w = np.where(abs_r <= delta, 1.0, delta / np.maximum(abs_r, 1e-8))
        w = base_w * huber_w
    return beta


def huber_stumps_fit(
    X: np.ndarray,
    res: np.ndarray,
    n_rounds: int = 12,
    lr: float = 0.05,
    min_leaf: int = 100,
    sample_weights: Optional[np.ndarray] = None,
) -> List[Tuple[int, float, float, float]]:
    """Lightweight pure-NumPy BLAS-vectorized Huber gradient-boosted decision stumps."""
    n, p = X.shape
    if n < min_leaf * 2 or p == 0:
        return []
    w = (
        np.ones(n, dtype=float)
        if sample_weights is None
        else sample_weights / max(float(np.mean(sample_weights)), 1e-8)
    )
    qs = (0.20, 0.35, 0.50, 0.65, 0.80)
    q_mat = np.quantile(X, qs, axis=0)  # shape (5, p)
    flat_meta: List[Tuple[int, float]] = []
    mask_cols: List[np.ndarray] = []
    for j in range(p):
        col = X[:, j]
        for qi in range(len(qs)):
            thr = float(q_mat[qi, j])
            flat_meta.append((j, thr))
            mask_cols.append((col <= thr).astype(float))
    L_mat = np.column_stack(mask_cols)  # shape (n, p * 5)
    base_w = float(np.sum(w))
    wl_vec = w @ L_mat
    wr_vec = base_w - wl_vec
    valid_mask = (wl_vec >= min_leaf) & (wr_vec >= min_leaf)
    if not np.any(valid_mask):
        return []

    cur = res.copy()
    trees: List[Tuple[int, float, float, float]] = []
    for _ in range(n_rounds):
        mad = float(np.median(np.abs(cur - np.median(cur)))) * 1.4826
        delta = max(1e-4, 1.35 * mad)
        grad = np.clip(cur, -delta, delta)
        wg = w * grad
        base_sum = float(np.sum(wg))
        base_score = (base_sum * base_sum) / max(base_w, 1e-8)

        gl_vec = wg @ L_mat
        gr_vec = base_sum - gl_vec
        gains = np.where(
            valid_mask,
            (gl_vec * gl_vec) / (wl_vec + 20.0) + (gr_vec * gr_vec) / (wr_vec + 20.0) - base_score,
            -1.0,
        )
        best_k = int(np.argmax(gains))
        if float(gains[best_k]) <= 0.0:
            break
        j, thr = flat_meta[best_k]
        wl = float(wl_vec[best_k])
        wr = float(wr_vec[best_k])
        gl = float(gl_vec[best_k])
        gr = float(gr_vec[best_k])
        vl = lr * gl / (wl + 20.0)
        vr = lr * gr / (wr + 20.0)
        cur -= np.where(L_mat[:, best_k] > 0.5, vl, vr)
        trees.append((j, thr, vl, vr))
    return trees


def huber_stumps_predict(trees: List[Tuple[int, float, float, float]], X: np.ndarray) -> np.ndarray:
    out = np.zeros(len(X), dtype=float)
    for j, thr, vl, vr in trees:
        out += np.where(X[:, j] <= thr, vl, vr)
    return out


def fit_oblivious_gbdt_huber(
    X: np.ndarray,
    y: np.ndarray,
    n_trees: int = 12,
    depth: int = 2,
    lr: float = 0.045,
    l2_leaf: float = 85.0,
    sample_weights: Optional[np.ndarray] = None,
) -> List[Tuple[List[Tuple[int, float]], np.ndarray]]:
    """CatBoost-style symmetric oblivious decision trees under Huber loss (BLAS-vectorized)."""
    n, p = X.shape
    if n < 120 or p == 0:
        return []
    w = (
        np.ones(n, dtype=float)
        if sample_weights is None
        else sample_weights / max(float(np.mean(sample_weights)), 1e-8)
    )
    cur = y.copy()
    qs = (0.25, 0.50, 0.75)
    q_mat = np.quantile(X, qs, axis=0)  # shape (3, p)
    flat_j_list: List[int] = []
    flat_thr_list: List[float] = []
    r_cols: List[np.ndarray] = []
    for j in range(p):
        col = X[:, j]
        for qi in range(len(qs)):
            thr = float(q_mat[qi, j])
            flat_j_list.append(j)
            flat_thr_list.append(thr)
            r_cols.append((col > thr).astype(float))
    R_mat = np.column_stack(r_cols)  # shape (n, K)
    flat_j = np.array(flat_j_list, dtype=np.int32)
    total_w = float(np.sum(w))
    w1_lvl0 = w @ R_mat
    w0_lvl0 = total_w - w1_lvl0
    valid_lvl0 = (w0_lvl0 > 25.0) & (w1_lvl0 > 25.0)

    models: List[Tuple[List[Tuple[int, float]], np.ndarray]] = []

    for _ in range(n_trees):
        mad = float(np.median(np.abs(cur - np.median(cur)))) * 1.4826
        delta = max(1e-4, 1.35 * mad)
        grad = np.clip(cur, -delta, delta)
        wg = w * grad
        total_wg = float(np.sum(wg))
        splits: List[Tuple[int, float]] = []
        leaf_idx = np.zeros(n, dtype=np.int32)
        used_feats: set[int] = set()

        for d_lvl in range(depth):
            if d_lvl == 0:
                if not np.any(valid_lvl0):
                    break
                g1 = wg @ R_mat
                g0 = total_wg - g1
                gains0 = np.where(
                    valid_lvl0,
                    (g0 * g0) / (w0_lvl0 + l2_leaf) + (g1 * g1) / (w1_lvl0 + l2_leaf),
                    -1.0,
                )
                bk = int(np.argmax(gains0))
                if float(gains0[bk]) < 0.0:
                    break
                j_b, thr_b = int(flat_j[bk]), flat_thr_list[bk]
                used_feats.add(j_b)
                splits.append((j_b, thr_b))
                leaf_idx = (R_mat[:, bk] > 0.5).astype(np.int32)
            elif d_lvl == 1:
                m0 = (leaf_idx == 0).astype(float)
                m1 = 1.0 - m0
                w_b0 = float(np.dot(w, m0))
                w_b1 = total_w - w_b0
                g_b0 = float(np.dot(wg, m0))
                g_b1 = total_wg - g_b0
                w2 = (w * m0) @ R_mat
                w0_4 = w_b0 - w2
                w3 = (w * m1) @ R_mat
                w1_4 = w_b1 - w3
                n_ne = (
                    (w0_4 > 25.0).astype(np.int32)
                    + (w1_4 > 25.0).astype(np.int32)
                    + (w2 > 25.0).astype(np.int32)
                    + (w3 > 25.0).astype(np.int32)
                )
                not_used = ~np.isin(flat_j, list(used_feats))
                valid1 = (n_ne >= 2) & not_used
                if not np.any(valid1):
                    break
                g2 = (wg * m0) @ R_mat
                g0_4 = g_b0 - g2
                g3 = (wg * m1) @ R_mat
                g1_4 = g_b1 - g3
                gains1 = np.where(
                    valid1,
                    (g0_4 * g0_4) / (w0_4 + l2_leaf)
                    + (g1_4 * g1_4) / (w1_4 + l2_leaf)
                    + (g2 * g2) / (w2 + l2_leaf)
                    + (g3 * g3) / (w3 + l2_leaf),
                    -1.0,
                )
                bk = int(np.argmax(gains1))
                if float(gains1[bk]) < 0.0:
                    break
                j_b, thr_b = int(flat_j[bk]), flat_thr_list[bk]
                used_feats.add(j_b)
                splits.append((j_b, thr_b))
                leaf_idx = leaf_idx + ((R_mat[:, bk] > 0.5).astype(np.int32) << 1)
            else:
                best_gain = -1.0
                best_k_gen = -1
                n_cur_buckets = 1 << (d_lvl + 1)
                for k_i in range(len(flat_thr_list)):
                    if int(flat_j[k_i]) in used_feats:
                        continue
                    cand_idx = leaf_idx + ((R_mat[:, k_i] > 0.5).astype(np.int32) << d_lvl)
                    w_sum = np.bincount(cand_idx, weights=w, minlength=n_cur_buckets)
                    if np.sum(w_sum > 25.0) < max(2, n_cur_buckets // 2):
                        continue
                    g_sum = np.bincount(cand_idx, weights=wg, minlength=n_cur_buckets)
                    gain = float(np.sum((g_sum * g_sum) / (w_sum + l2_leaf)))
                    if gain > best_gain:
                        best_gain = gain
                        best_k_gen = k_i
                if best_k_gen < 0:
                    break
                j_b, thr_b = int(flat_j[best_k_gen]), flat_thr_list[best_k_gen]
                used_feats.add(j_b)
                splits.append((j_b, thr_b))
                leaf_idx = leaf_idx + ((R_mat[:, best_k_gen] > 0.5).astype(np.int32) << d_lvl)

        if not splits:
            break
        actual_buckets = 1 << len(splits)
        w_sum = np.bincount(leaf_idx, weights=w, minlength=actual_buckets)
        g_sum = np.bincount(leaf_idx, weights=wg, minlength=actual_buckets)
        leaf_vals = lr * (g_sum / (w_sum + l2_leaf))
        cur -= leaf_vals[leaf_idx]
        models.append((splits, leaf_vals))
    return models


def predict_oblivious_gbdt(
    models: List[Tuple[List[Tuple[int, float]], np.ndarray]], X: np.ndarray
) -> np.ndarray:
    n = len(X)
    out = np.zeros(n, dtype=float)
    for splits, leaf_vals in models:
        leaf_idx = np.zeros(n, dtype=np.int32)
        for d_lvl, (j, thr) in enumerate(splits):
            leaf_idx += ((X[:, j] > thr).astype(np.int32) << d_lvl)
        out += leaf_vals[leaf_idx]
    return out


class ASACICalibrator:
    """
    NTU Lin & Lin (2025) Asymmetric Adaptive Conformal Inference:
    Separate lower/upper miscoverage trackers with multi-armed Hedge bandit over step sizes.
    """

    GAMMAS = np.array([0.008, 0.022, 0.048, 0.085], dtype=float)

    def __init__(self, target_half_alpha: float = 0.08) -> None:
        self.target = target_half_alpha
        k = len(self.GAMMAS)
        self.alphas_l = np.full(k, target_half_alpha, dtype=float)
        self.alphas_u = np.full(k, target_half_alpha, dtype=float)
        self.weights_l = np.ones(k, dtype=float) / k
        self.weights_u = np.ones(k, dtype=float) / k

    def get_alphas(self) -> Tuple[float, float]:
        al = float(np.clip(np.dot(self.weights_l, self.alphas_l), 0.02, 0.24))
        au = float(np.clip(np.dot(self.weights_u, self.alphas_u), 0.02, 0.24))
        return al, au

    def update(
        self, std_res: float, q_lo_cands: np.ndarray, q_hi_cands: np.ndarray
    ) -> None:
        u_l = std_res - q_lo_cands
        loss_l = np.where(u_l >= 0, self.target * u_l, (self.target - 1.0) * u_l)
        u_u = std_res - q_hi_cands
        tau_u = 1.0 - self.target
        loss_u = np.where(u_u >= 0, tau_u * u_u, (tau_u - 1.0) * u_u)

        eta = 0.18
        wl = self.weights_l * np.exp(-eta * np.clip(loss_l, 0.0, 4.0))
        wu = self.weights_u * np.exp(-eta * np.clip(loss_u, 0.0, 4.0))
        self.weights_l = 0.96 * (wl / max(float(np.sum(wl)), 1e-12)) + 0.04 / len(self.GAMMAS)
        self.weights_u = 0.96 * (wu / max(float(np.sum(wu)), 1e-12)) + 0.04 / len(self.GAMMAS)

        err_l = (std_res < q_lo_cands).astype(float)
        err_u = (std_res > q_hi_cands).astype(float)
        self.alphas_l = np.clip(self.alphas_l + self.GAMMAS * (self.target - err_l), 0.02, 0.24)
        self.alphas_u = np.clip(self.alphas_u + self.GAMMAS * (self.target - err_u), 0.02, 0.24)


def infer_causal_jump_model_regimes(
    mkt_df: pd.DataFrame, jump_lambda: float = 5.5
) -> Dict[str, Tuple[int, float]]:
    """Causal L0-penalized Viterbi Statistical Jump Model (Shu, Yu & Mulvey 2024/2025)."""
    d = mkt_df.sort_values("trade_date").reset_index(drop=True)
    dates = d["trade_date"].astype(str).tolist()
    n = len(d)
    if n == 0:
        return {}
    r20 = d["mkt_eq_20d"].to_numpy(dtype=float)
    vol5 = np.log(np.maximum(d["mkt_vol_5d"].to_numpy(dtype=float), 1e-4))
    breadth = d["mkt_breadth_ma20"].to_numpy(dtype=float)
    asym = d["mkt_asym"].to_numpy(dtype=float)

    z_mat = np.zeros((n, 4), dtype=float)
    for t in range(n):
        s0 = max(0, t - 120)
        if t - s0 >= 15:
            for ci, arr in enumerate((r20, vol5, breadth, asym)):
                win = arr[s0 : t + 1]
                sd = max(float(np.std(win)), 1e-4)
                z_mat[t, ci] = float(np.clip((arr[t] - float(np.mean(win))) / sd, -3.0, 3.0))

    centroids = np.array(
        [
            [+0.90, -0.55, +0.85, -0.45],  # 0: Calm Bull
            [0.00, 0.00, 0.00, 0.00],  # 1: Transition
            [-1.05, +1.05, -0.90, +0.80],  # 2: High Stress
        ],
        dtype=float,
    )
    V = np.zeros(3, dtype=float)
    pen_mat = jump_lambda * (1.0 - np.eye(3))
    out: Dict[str, Tuple[int, float]] = {}
    for t in range(n):
        emit = np.sum((centroids - z_mat[t]) ** 2, axis=1)
        if t == 0:
            V = emit.copy()
        else:
            V = emit + np.min(V[:, None] + pen_mat, axis=0)
            V -= np.min(V)
        state_t = int(np.argmin(V))
        probs = np.exp(-0.5 * V)
        probs /= np.sum(probs)
        out[dates[t]] = (state_t, float(probs[2] + 0.35 * probs[1]))
    return out


def build_twmi_v6_panel(db: Session) -> pd.DataFrame:
    """
    Build strictly timezone-causal point-in-time TWSE panel directly from SQLAlchemy DB.
    Automatically enables dual-track TWSE chip features when sufficient history exists (>= 60 dates).
    """
    insts = db.scalars(select(InstrumentORM).where(InstrumentORM.is_active.is_(True))).all()
    bars = db.scalars(select(DailyBarORM).order_by(DailyBarORM.symbol.asc(), DailyBarORM.trade_date.asc())).all()
    by_sym_rows: Dict[str, List[Dict[str, object]]] = {}
    for b in bars:
        by_sym_rows.setdefault(b.symbol, []).append(
            {
                "trade_date": b.trade_date,
                "split_adj_open": b.split_adj_open,
                "split_adj_high": b.split_adj_high,
                "split_adj_low": b.split_adj_low,
                "split_adj_close": b.split_adj_close,
                "tr_adj_close": b.tr_adj_close,
                "volume": b.volume or 0.0,
            }
        )
    by_sym: Dict[str, pd.DataFrame] = {s: pd.DataFrame(v) for s, v in by_sym_rows.items() if v}

    tw_syms = sorted(
        [
            i.symbol
            for i in insts
            if not i.category.startswith("GLOBAL")
            and not i.symbol.startswith("^")
            and i.symbol in by_sym
            and len(by_sym[i.symbol]) >= 80
        ]
    )
    if not tw_syms:
        return pd.DataFrame()

    all_tw_dates = sorted({str(d) for s in tw_syms for d in by_sym[s]["trade_date"].tolist()})

    def _causal_lookup(sym: str, strict_prev_day: bool) -> Dict[str, Tuple[float, float, float]]:
        if sym not in by_sym:
            return {d: (0.0, 0.0, 0.0) for d in all_tw_dates}
        dfm = by_sym[sym].sort_values("trade_date")
        md = dfm["trade_date"].astype(str).tolist()
        mv = dfm["tr_adj_close"].astype(float).tolist()
        out: Dict[str, Tuple[float, float, float]] = {}
        for d in all_tw_dates:
            pos = (bisect.bisect_left(md, d) - 1) if strict_prev_day else (bisect.bisect_right(md, d) - 1)
            if pos >= 0 and mv[pos] > 0:
                lv = mv[pos]
                r1 = math.log(mv[pos] / mv[pos - 1]) if (pos >= 1 and mv[pos - 1] > 0) else 0.0
                r5 = math.log(mv[pos] / mv[pos - 5]) if (pos >= 5 and mv[pos - 5] > 0) else 0.0
                out[d] = (lv, r1, r5)
            else:
                out[d] = (0.0, 0.0, 0.0)
        return out

    # US & NY close strictly < TW calendar date (ZERO timezone lookahead!)
    sox_lu = _causal_lookup("^SOX", strict_prev_day=True)
    tsm_lu = _causal_lookup("TSM", strict_prev_day=True)
    vix_lu = _causal_lookup("^VIX", strict_prev_day=True)
    tnx_lu = _causal_lookup("^TNX", strict_prev_day=True)
    twd_lu = _causal_lookup("TWD=X", strict_prev_day=True)
    twii_lu = _causal_lookup("^TWII", strict_prev_day=False)

    # TSM ADR vs 2330 cointegration Error-Correction Term (ECT)
    c2330_map = (
        dict(zip(by_sym["2330"]["trade_date"].astype(str), by_sym["2330"]["split_adj_close"].astype(float)))
        if "2330" in by_sym
        else {}
    )
    ect_by_date: Dict[str, float] = {}
    sp_hist: List[float] = []
    for d in all_tw_dates:
        tsm_lv, fx_lv, c2330 = tsm_lu[d][0], twd_lu[d][0], c2330_map.get(d, 0.0)
        if tsm_lv > 0 and fx_lv > 0 and c2330 > 0:
            sp = math.log(((tsm_lv * fx_lv) / 5.0) / c2330)
            sp_hist.append(sp)
            if len(sp_hist) >= 20:
                win = np.array(sp_hist[-60:])
                ect_by_date[d] = float(np.clip((sp - float(np.mean(win))) / max(float(np.std(win)), 1e-4), -3.0, 3.0))
            else:
                ect_by_date[d] = 0.0
        else:
            ect_by_date[d] = 0.0

    # Load optional institutional & dual-track margin/SBL chip maps
    inst_flows = db.scalars(select(InstitutionalFlowORM)).all()
    inst_map: Dict[Tuple[str, str], Tuple[float, float]] = {}
    for fl in inst_flows:
        inst_map[(fl.symbol, fl.trade_date)] = (float(fl.foreign_net_shares or 0.0), float(fl.trust_net_shares or 0.0))

    try:
        margin_rows = db.scalars(select(MarginShortORM)).all()
    except Exception:
        db.rollback()
        margin_rows = []
    margin_map: Dict[Tuple[str, str], Tuple[float, float]] = {}
    for mr in margin_rows:
        sbl_chg = float(mr.sbl_change_lots) if getattr(mr, "sbl_change_lots", None) is not None else 0.0
        margin_map[(mr.symbol, mr.trade_date)] = (float(mr.margin_change_lots or 0.0), sbl_chg)

    corp_divs = db.scalars(
        select(CorporateActionORM).where(CorporateActionORM.action_type == "DIVIDEND")
    ).all()
    div_dates_by_sym: Dict[str, List[str]] = {}
    for cd in corp_divs:
        div_dates_by_sym.setdefault(cd.symbol, []).append(cd.action_date)
    for k in div_dates_by_sym:
        div_dates_by_sym[k] = sorted(set(div_dates_by_sym[k]))

    etf_profiles = db.scalars(select(EtfProfileORM)).all()
    date_pos_map = {d: i for i, d in enumerate(all_tw_dates)}

    rows_list: List[pd.DataFrame] = []
    for sym in tw_syms:
        d = by_sym[sym].sort_values("trade_date").reset_index(drop=True)
        n = len(d)
        dates = d["trade_date"].astype(str).tolist()
        tier = get_asset_tier(sym)

        op = np.maximum(d["split_adj_open"].to_numpy(dtype=float), 1e-6)
        hi = np.maximum(d["split_adj_high"].to_numpy(dtype=float), 1e-6)
        lo = np.maximum(d["split_adj_low"].to_numpy(dtype=float), 1e-6)
        cl = np.maximum(d["split_adj_close"].to_numpy(dtype=float), 1e-6)
        tr = np.maximum(d["tr_adj_close"].to_numpy(dtype=float), 1e-6)
        vol = np.maximum(d["volume"].to_numpy(dtype=float), 0.0)

        r_cc = np.zeros(n)
        r_cc[1:] = np.log(tr[1:] / tr[:-1])
        r_on = np.zeros(n)
        r_on[1:] = np.log(op[1:] / cl[:-1])
        r_id = np.log(cl / op)

        hl_span = np.maximum(hi - lo, 1e-6)
        clv = ((cl - lo) - (hi - cl)) / hl_span

        u_hl = np.log(hi / lo)
        u_co = np.log(cl / op)
        gk_var = np.maximum(0.5 * (u_hl ** 2) - (2.0 * math.log(2.0) - 1.0) * (u_co ** 2) + (r_on ** 2), 1e-8)
        gk_vol_1d = np.sqrt(gk_var)

        rs_neg_sq = np.where(r_cc < 0, r_cc ** 2, 0.0)
        rs_pos_sq = np.where(r_cc > 0, r_cc ** 2, 0.0)

        s_rcc = pd.Series(r_cc)
        s_ron = pd.Series(r_on)
        s_rid = pd.Series(r_id)
        s_clv = pd.Series(clv)
        s_gk = pd.Series(gk_vol_1d)
        s_neg = pd.Series(rs_neg_sq)
        s_pos = pd.Series(rs_pos_sq)
        s_cl = pd.Series(cl)
        s_vol = pd.Series(np.log1p(vol))

        ret_5d = s_rcc.rolling(5, min_periods=1).sum().to_numpy()
        ret_20d = s_rcc.rolling(20, min_periods=1).sum().to_numpy()
        ret_60d = s_rcc.rolling(60, min_periods=1).sum().to_numpy()
        on_5d = s_ron.rolling(5, min_periods=1).sum().to_numpy()
        id_5d = s_rid.rolling(5, min_periods=1).sum().to_numpy()
        clv_5d = s_clv.rolling(5, min_periods=1).mean().to_numpy()

        har_v1 = gk_vol_1d
        har_v5 = s_gk.rolling(5, min_periods=1).mean().to_numpy()
        har_v22 = s_gk.rolling(22, min_periods=1).mean().to_numpy()
        ewma_cc = pd.Series(r_cc ** 2).ewm(alpha=0.06, adjust=False).mean().pow(0.5).clip(lower=0.0035).to_numpy()

        rs_neg_5 = np.sqrt(np.maximum(s_neg.rolling(5, min_periods=1).mean().to_numpy(), 1e-10))
        rs_pos_5 = np.sqrt(np.maximum(s_pos.rolling(5, min_periods=1).mean().to_numpy(), 1e-10))
        semivol_asym = (rs_neg_5 - rs_pos_5) / np.maximum(har_v5, 1e-4)

        ma5 = s_cl.rolling(5, min_periods=1).mean().to_numpy()
        ma20 = s_cl.rolling(20, min_periods=1).mean().to_numpy()
        ma60 = s_cl.rolling(60, min_periods=1).mean().to_numpy()
        ma_bull = np.where(ma5 >= ma20, 1.0, -1.0)
        ma_align = np.where((cl > ma20) & (ma20 >= ma60), 1.0, np.where((cl < ma20) & (ma20 <= ma60), -1.0, 0.0))
        dist_ma20 = np.clip((cl / np.maximum(ma20, 1e-6) - 1.0) / np.maximum(har_v22 * math.sqrt(20.0), 1e-3), -3.5, 3.5)
        dist_ma60 = np.clip((cl / np.maximum(ma60, 1e-6) - 1.0) / np.maximum(har_v22 * math.sqrt(60.0), 1e-3), -3.5, 3.5)

        vol_mu = s_vol.rolling(20, min_periods=2).mean().fillna(0.0).to_numpy()
        vol_sd = s_vol.rolling(20, min_periods=2).std().fillna(1.0).to_numpy()
        vol_z = np.clip((s_vol.to_numpy() - vol_mu) / np.maximum(vol_sd, 0.1), -3.0, 3.0)
        signed_vol_5d = pd.Series(np.sign(r_cc) * np.exp(vol_z * 0.25)).rolling(5, min_periods=1).mean().to_numpy()

        sox_1d = np.array([sox_lu[dt][1] for dt in dates])
        sox_5d = np.array([sox_lu[dt][2] for dt in dates])
        twii_5d = np.array([twii_lu[dt][2] for dt in dates])
        vix_5d = np.array([vix_lu[dt][2] for dt in dates])
        tnx_5d = np.array([tnx_lu[dt][2] for dt in dates])
        twd_5d = np.array([twd_lu[dt][2] for dt in dates])
        ect_z = np.array([ect_by_date[dt] for dt in dates])

        # Ex-dividend known-future window damped post 2025-07-01 FSC equalization reform
        ex_div_p = np.zeros(n, dtype=float)
        d_list = div_dates_by_sym.get(sym, [])
        if d_list:
            for ii, dt in enumerate(dates):
                cur_p = date_pos_map.get(dt, -1)
                if cur_p < 0:
                    continue
                reg_m = 1.0 if dt < "2025-07-01" else 0.45
                type_m = 1.0 if tier == "HIGH_DIV_ETF" else (0.35 if tier not in ("BOND", "MKT_ETF") else 0.15)
                for div_dt in d_list:
                    dp = bisect.bisect_left(all_tw_dates, div_dt)
                    if dp >= len(all_tw_dates):
                        continue
                    gap = dp - cur_p
                    if 1 <= gap <= 10:
                        ex_div_p[ii] = reg_m * type_m * math.exp(-((gap - 4.5) ** 2) / 12.0)
                    elif -10 <= gap <= 0:
                        ex_div_p[ii] = -type_m * math.exp(-abs(gap) / 5.0)

        # Dual-track TWSE chip features normalized by trailing volume (causal 5D sum)
        f_net = np.array([inst_map.get((sym, dt), (0.0, 0.0))[0] for dt in dates], dtype=float)
        t_net = np.array([inst_map.get((sym, dt), (0.0, 0.0))[1] for dt in dates], dtype=float)
        m_chg = np.array([margin_map.get((sym, dt), (0.0, 0.0))[0] for dt in dates], dtype=float)
        sbl_chg = np.array([margin_map.get((sym, dt), (0.0, 0.0))[1] for dt in dates], dtype=float)
        vol_denom = np.maximum(pd.Series(vol).rolling(20, min_periods=1).mean().to_numpy(), 1000.0)
        chip_foreign_5d = np.clip(pd.Series(f_net).rolling(5, min_periods=1).sum().to_numpy() / (vol_denom * 5.0), -2.0, 2.0)
        chip_trust_5d = np.clip(pd.Series(t_net).rolling(5, min_periods=1).sum().to_numpy() / (vol_denom * 5.0), -2.0, 2.0)
        # Retail margin build-up vs institutional SBL short pressure (kept strictly separate!)
        chip_margin_5d = np.clip(pd.Series(m_chg * 1000.0).rolling(5, min_periods=1).sum().to_numpy() / (vol_denom * 5.0), -2.0, 2.0)
        chip_sbl_5d = np.clip(pd.Series(sbl_chg * 1000.0).rolling(5, min_periods=1).sum().to_numpy() / (vol_denom * 5.0), -2.0, 2.0)

        df_s = pd.DataFrame(
            {
                "symbol": sym,
                "tier": tier,
                "trade_date": dates,
                "t_idx": np.arange(n),
                "close": cl,
                "tr": tr,
                "ewma_cc": ewma_cc,
                "har_v1": har_v1,
                "har_v5": har_v5,
                "har_v22": har_v22,
                "semivol_asym": semivol_asym,
                "ret_1d": r_cc,
                "ret_5d": ret_5d,
                "ret_20d": ret_20d,
                "ret_60d": ret_60d,
                "on_5d": on_5d,
                "id_5d": id_5d,
                "tug_5d": id_5d - on_5d,
                "clv_5d": clv_5d,
                "ma_bull": ma_bull,
                "ma_align": ma_align,
                "dist_ma20": dist_ma20,
                "dist_ma60": dist_ma60,
                "signed_vol_5d": signed_vol_5d,
                "sox_1d": sox_1d,
                "sox_5d": sox_5d,
                "twii_5d": twii_5d,
                "vix_5d": vix_5d,
                "tnx_5d": tnx_5d,
                "twd_5d": twd_5d,
                "ect_z": ect_z,
                "unabs_sox_1d": sox_1d - r_cc,
                "unabs_sox_5d": 0.7 * sox_5d - ret_5d,
                "ex_div_pressure": ex_div_p,
                "chip_foreign_5d": chip_foreign_5d,
                "chip_trust_5d": chip_trust_5d,
                "chip_margin_5d": chip_margin_5d,
                "chip_sbl_5d": chip_sbl_5d,
            }
        )
        for h in (1, 3, 5, 10, 20):
            fwd_pct = np.full(n, np.nan)
            fwd_pct[: n - h] = (tr[h:] / tr[: n - h] - 1.0) * 100.0
            scale_h = np.maximum(har_v22 * math.sqrt(h) * 100.0, 0.25)
            df_s[f"y_pct_{h}"] = fwd_pct
            df_s[f"scale_{h}"] = scale_h
            df_s[f"y_std_{h}"] = fwd_pct / scale_h
        rows_list.append(df_s)

    panel = pd.concat(rows_list, ignore_index=True)

    # GrifFinNet Dual-Topology Graph Diffusion (Supply-Chain + ETF Co-Holding)
    eq_syms = sorted(list((SEMI_BELLWETHERS | AI_SUPPLY_CHAIN | FIN_CYCLICALS | HIGH_DIV_ETFS | MKT_CAP_ETFS) & set(panel["symbol"].unique())))
    sym_to_i = {s: i for i, s in enumerate(eq_syms)}
    m_eq = len(eq_syms)
    A_sc = np.zeros((m_eq, m_eq), dtype=float)
    A_etf = np.zeros((m_eq, m_eq), dtype=float)
    for cl_set in (SEMI_BELLWETHERS, AI_SUPPLY_CHAIN, HIGH_DIV_ETFS, MKT_CAP_ETFS, {"2881", "2891"}, {"2603", "2002"}):
        members = [s for s in cl_set if s in sym_to_i]
        for s1 in members:
            for s2 in members:
                if s1 != s2:
                    A_sc[sym_to_i[s1], sym_to_i[s2]] += 1.0
    if "2330" in sym_to_i:
        i2330 = sym_to_i["2330"]
        for ts, wt in [("0050", 2.5), ("006208", 2.5), ("00981A", 1.5), ("2454", 1.4), ("2317", 1.4), ("2382", 1.3), ("3231", 1.2), ("2308", 1.3), ("2303", 1.1)]:
            if ts in sym_to_i:
                A_sc[sym_to_i[ts], i2330] += wt

    etf_hold_vecs: Dict[str, Dict[str, float]] = {}
    for ep in etf_profiles:
        try:
            items = json.loads(ep.top10_holdings_json or "[]")
        except Exception:
            items = []
        for it in items:
            csym = str(it.get("symbol", ""))
            w_pct = float(it.get("weight_pct", 0.0) or 0.0) / 100.0
            if csym in sym_to_i and w_pct > 0:
                etf_hold_vecs.setdefault(ep.symbol, {})[csym] = w_pct
                if ep.symbol in sym_to_i:
                    A_etf[sym_to_i[ep.symbol], sym_to_i[csym]] += w_pct * 3.0
                    A_etf[sym_to_i[csym], sym_to_i[ep.symbol]] += w_pct * 1.5
    for hmap in etf_hold_vecs.values():
        ms = list(hmap.keys())
        for s1 in ms:
            for s2 in ms:
                if s1 != s2:
                    A_etf[sym_to_i[s1], sym_to_i[s2]] += math.sqrt(hmap[s1] * hmap[s2]) * 2.0

    def _row_norm(M: np.ndarray) -> np.ndarray:
        rs = np.sum(M, axis=1, keepdims=True)
        return np.where(rs > 1e-8, M / np.maximum(rs, 1e-8), 0.0)

    A_dual = 0.60 * _row_norm(A_sc) + 0.40 * _row_norm(A_etf)
    panel["z_ret_1d"] = np.clip(panel["ret_1d"] / np.maximum(panel["har_v22"], 1e-3), -3.5, 3.5)
    panel["z_ret_5d"] = np.clip(panel["ret_5d"] / np.maximum(panel["har_v22"] * math.sqrt(5.0), 1e-3), -3.5, 3.5)
    peer_5d = np.zeros(len(panel), dtype=float)
    catchup_5d = np.zeros(len(panel), dtype=float)
    lead_2330 = np.zeros(len(panel), dtype=float)
    for _, dgrp in panel.groupby("trade_date"):
        z5_v = np.zeros(m_eq, dtype=float)
        z1_v = np.zeros(m_eq, dtype=float)
        pres = np.zeros(m_eq, dtype=float)
        for ir, sym, z5, z1 in zip(dgrp.index, dgrp["symbol"], dgrp["z_ret_5d"], dgrp["z_ret_1d"]):
            if sym in sym_to_i:
                ii = sym_to_i[sym]
                z5_v[ii] = float(z5)
                z1_v[ii] = float(z1)
                pres[ii] = 1.0
        Ae = _row_norm(A_dual * pres[None, :])
        diff_z5 = Ae @ z5_v
        z1_2330 = z1_v[sym_to_i["2330"]] if "2330" in sym_to_i else 0.0
        for ir, sym, z5, z1 in zip(dgrp.index, dgrp["symbol"], dgrp["z_ret_5d"], dgrp["z_ret_1d"]):
            if sym in sym_to_i:
                ii = sym_to_i[sym]
                p5 = float(diff_z5[ii])
                peer_5d[ir] = p5
                catchup_5d[ir] = float(np.clip(p5 - float(z5), -3.0, 3.0))
                lead_2330[ir] = float(np.clip(z1_2330 - 0.7 * float(z1), -3.0, 3.0))
            elif sym == "00631L" and "0050" in sym_to_i:
                i50 = sym_to_i["0050"]
                peer_5d[ir] = float(diff_z5[i50])
                catchup_5d[ir] = float(diff_z5[i50] - z5_v[i50])
                lead_2330[ir] = float(z1_2330 - 0.7 * z1_v[i50])
    panel["graph_peer_5d"] = peer_5d
    panel["graph_catchup_5d"] = catchup_5d
    panel["bellwether_lead_1d"] = lead_2330

    # Market breadth & cross-sectional [-1, +1] ranks (GKX 2020)
    grp = panel.groupby("trade_date")
    panel["mkt_eq_5d"] = grp["ret_5d"].transform("mean")
    panel["mkt_eq_20d"] = grp["ret_20d"].transform("mean")
    panel["mkt_breadth_ma20"] = grp["dist_ma20"].transform(lambda s: float(np.mean(s > 0.0)))
    panel["mkt_vol_22d"] = grp["har_v22"].transform("mean")

    rank_cols = [
        "ret_1d", "ret_5d", "ret_20d", "ret_60d",
        "on_5d", "id_5d", "tug_5d", "clv_5d",
        "dist_ma20", "semivol_asym", "signed_vol_5d", "unabs_sox_5d",
        "graph_peer_5d", "graph_catchup_5d", "bellwether_lead_1d",
        "chip_foreign_5d", "chip_trust_5d", "chip_margin_5d", "chip_sbl_5d",
    ]
    for c in rank_cols:
        panel[f"rk_{c}"] = grp[c].transform(
            lambda s: (s.rank(method="average") - 1.0) / max(len(s) - 1.0, 1.0) * 2.0 - 1.0 if len(s) > 1 else 0.0
        )

    # Low-volatility SML anomaly rank on 1x equities (+1 lowest vol, -1 highest vol)
    eq_m = ~panel["symbol"].isin(BOND_ETFS | LEV_ETFS)
    panel["rk_low_vol"] = 0.0
    if np.any(eq_m):
        lv_rk = panel.loc[eq_m].groupby("trade_date")["har_v5"].transform(
            lambda s: -((s.rank(method="average") - 1.0) / max(len(s) - 1.0, 1.0) * 2.0 - 1.0) if len(s) > 1 else 0.0
        )
        panel.loc[eq_m, "rk_low_vol"] = lv_rk

    # Causal L0 Statistical Jump Model (JM) on 1x equities
    eq_daily = (
        panel.loc[eq_m]
        .groupby("trade_date")
        .agg(
            mkt_eq_20d=("ret_20d", "mean"),
            mkt_vol_5d=("har_v5", "mean"),
            mkt_breadth_ma20=("dist_ma20", lambda s: float(np.mean(s > 0.0))),
            mkt_asym=("semivol_asym", "mean"),
        )
        .reset_index()
    )
    jm_map = infer_causal_jump_model_regimes(eq_daily, jump_lambda=5.5)
    panel["jm_state"] = [jm_map.get(d, (1, 0.35))[0] for d in panel["trade_date"]]
    panel["jm_stress_p"] = [jm_map.get(d, (1, 0.35))[1] for d in panel["trade_date"]]
    panel["jm_bull_flag"] = np.where(panel["jm_state"] == 0, 1.0, np.where(panel["jm_state"] == 2, -1.0, 0.0))

    return panel


@dataclass
class TwmiV6LiveOutput:
    symbol: str
    horizon: str
    horizon_days: int
    as_of_date: str
    expected_return_pct: float
    low_ret_pct: float
    high_ret_pct: float
    prob_up_pct: float
    prob_flat_pct: float
    prob_down_pct: float
    direction: str
    jm_state: int
    jm_state_code: str
    jm_state_zh: str
    jm_stress_prob: float
    sigma_qlike_pct: float
    meta_abstained: bool
    branch_disagreement: float
    reason_tags_zh: List[str]
    model_version: str = TWMI_V6_MODEL_VERSION


def run_twmi_v6_horizon(
    panel: pd.DataFrame,
    h: int,
    friction_pct: float = 0.28,
    min_train_dates: int = 160,
    include_live_latest: bool = True,
    refit_step: int = 10,
    live_window: int | None = None,
    compute_summary: bool = True,
) -> Tuple[pd.DataFrame, Dict[str, TwmiV6LiveOutput], Dict[str, object]]:
    """
    Execute strictly purged walk-forward TWMI-v6 (FToken-OrthoGraph-ASACI) across `panel` for horizon `h`.
    Returns:
      - oos_df: matured OOS records with pred, lo, hi, p_up, p_flat, p_down, meta_sig, sigma_v6, jm_state
      - live_latest: {symbol: TwmiV6LiveOutput} for the most recent date `t_last`
      - summary_stats: RankIC, ICIR, QLIKE, CRPS, CPCV PBO, DSR, stratified tier metrics, chip_active flag
    """
    if panel.empty:
        return pd.DataFrame(), {}, {"status": "EMPTY"}

    df = panel[panel["t_idx"] >= 60].copy()
    if df.empty:
        return pd.DataFrame(), {}, {"status": "INSUFFICIENT_HISTORY"}

    all_dates = sorted(df["trade_date"].unique().tolist())
    date_to_idx = {d: i for i, d in enumerate(all_dates)}
    df["d_idx"] = df["trade_date"].map(date_to_idx)
    # Each symbol's own latest bar (a single symbol with a fresh intraday bar must not
    # hide every other symbol's live forecast).
    sym_last_idx: Dict[str, int] = {str(k): int(v) for k, v in df.groupby("symbol")["d_idx"].max().items()}

    # Automatically activate TWSE dual-track chip features when >= 60 trading dates carry non-zero flows
    n_chip_dates = int(df.loc[df["chip_foreign_5d"].abs() > 1e-6, "trade_date"].nunique())
    chip_active = n_chip_dates >= 60

    mkt_scale_h = df.groupby("trade_date")[f"scale_{h}"].transform("median")
    df[f"concave_scale_{h}"] = (df[f"scale_{h}"] ** 0.75) * (mkt_scale_h ** 0.25)

    eq_m = ~df["symbol"].isin(BOND_ETFS | LEV_ETFS)
    mkt_fwd_map = df.loc[eq_m].groupby("trade_date")[f"y_pct_{h}"].mean().to_dict()
    df["y_excess_pct"] = df[f"y_pct_{h}"] - df["trade_date"].map(mkt_fwd_map)
    df["y_excess_std"] = df["y_excess_pct"] / np.maximum(mkt_scale_h, 0.25)

    df["mkt_eq_5d_z"] = np.clip(df["mkt_eq_5d"] / np.maximum(df["mkt_vol_22d"] * math.sqrt(5.0), 1e-3), -3.5, 3.5)
    df["mkt_eq_20d_z"] = np.clip(df["mkt_eq_20d"] / np.maximum(df["mkt_vol_22d"] * math.sqrt(20.0), 1e-3), -3.5, 3.5)
    df["sox_1d_z"] = np.clip(df["sox_1d"] / 0.018, -3.5, 3.5)
    df["sox_5d_z"] = np.clip(df["sox_5d"] / 0.040, -3.5, 3.5)
    df["unabs_sox_1d_z"] = np.clip(df["unabs_sox_1d"] / 0.020, -3.5, 3.5)
    df["vix_5d_z"] = np.clip(df["vix_5d"] / 0.120, -3.5, 3.5)
    df["tnx_5d_z"] = np.clip(df["tnx_5d"] / 0.038, -3.5, 3.5)
    df["twd_5d_z"] = np.clip(df["twd_5d"] / 0.008, -3.5, 3.5)
    df["breadth_c"] = (df["mkt_breadth_ma20"] - 0.5) * 2.0

    # Remove sign-flipping ect_z (2025 +0.094 vs 2026 -0.155) while keeping 2025/2026 stable vix_5d_z & chips
    b1_cols = [
        "rk_ret_1d", "rk_ret_5d", "rk_ret_20d", "rk_ret_60d",
        "rk_on_5d", "rk_id_5d", "rk_tug_5d", "rk_clv_5d",
        "rk_dist_ma20", "rk_semivol_asym", "rk_signed_vol_5d", "rk_unabs_sox_5d",
        "ma_bull", "ma_align", "dist_ma20", "dist_ma60",
        "breadth_c", "mkt_eq_5d_z", "mkt_eq_20d_z",
        "sox_1d_z", "sox_5d_z", "unabs_sox_1d_z", "vix_5d_z",
    ]
    b2_cols = [
        "rk_graph_peer_5d", "rk_graph_catchup_5d", "rk_bellwether_lead_1d",
        "ex_div_pressure", "rk_low_vol", "rk_id_5d", "rk_tug_5d", "rk_clv_5d",
        "rk_dist_ma20", "rk_semivol_asym", "jm_bull_flag",
        "ma_align", "breadth_c", "vix_5d_z",
    ]
    cs_cols = [
        "rk_low_vol", "rk_ret_1d", "rk_ret_5d", "rk_ret_20d", "rk_ret_60d",
        "rk_id_5d", "rk_tug_5d", "rk_clv_5d", "rk_dist_ma20", "rk_semivol_asym",
        "rk_signed_vol_5d", "rk_graph_peer_5d", "rk_graph_catchup_5d",
        "rk_bellwether_lead_1d", "ex_div_pressure",
    ]
    if chip_active:
        b2_cols = b2_cols + ["rk_chip_foreign_5d", "rk_chip_trust_5d", "rk_chip_margin_5d", "rk_chip_sbl_5d"]
        cs_cols = cs_cols + ["rk_chip_foreign_5d", "rk_chip_trust_5d", "rk_chip_margin_5d", "rk_chip_sbl_5d"]

    df["har_v1_pct"] = df["har_v1"] * math.sqrt(h) * 100.0
    df["har_v5_pct"] = df["har_v5"] * math.sqrt(h) * 100.0
    df["har_v22_pct"] = df["har_v22"] * math.sqrt(h) * 100.0
    df["ewma_pct"] = np.maximum(df["ewma_cc"] * math.sqrt(h) * 100.0, 0.20)
    df["log_v1"] = np.log(np.maximum(df["har_v1_pct"], 0.15))
    df["log_v5"] = np.log(np.maximum(df["har_v5_pct"], 0.15))
    df["log_v22"] = np.log(np.maximum(df["har_v22_pct"], 0.15))
    df["log_ewma"] = np.log(df["ewma_pct"])
    log_har_cols = ["log_v1", "log_v5", "log_v22", "log_ewma", "semivol_asym"]

    start_d_idx = min_train_dates + h
    end_d_idx = (len(all_dates) - 1) if include_live_latest else (len(all_dates) - 1 - h)
    if start_d_idx >= len(all_dates) - 1:
        start_d_idx = max(h + 25, len(all_dates) - 2)
    if live_window is not None:
        # Live fast path: only replay a short trailing window (enough to warm up the
        # calibrators) instead of the full multi-hundred-day walk-forward history.
        start_d_idx = max(start_d_idx, end_d_idx - int(live_window))

    target_ha = 0.095 if h <= 1 else (0.080 if h <= 5 else 0.052)
    asaci_map: Dict[str, ASACICalibrator] = {}
    pending_asaci: Dict[Tuple[str, int], Tuple[float, np.ndarray, np.ndarray]] = {}
    matured_done: set[Tuple[str, int]] = set()
    hist_sym: Dict[str, List[Tuple[int, float, float, float, float, float, float]]] = {}
    hist_pool: List[Tuple[int, float, float, float, float, float, float]] = []

    beta_b1 = np.zeros(len(b1_cols) + 1)
    stumps_b1: List[Tuple[int, float, float, float]] = []
    beta_sym_b1: Dict[str, np.ndarray] = {}
    beta_b2 = np.zeros(len(b2_cols) + 1)
    obliv_b2: List[Tuple[List[Tuple[int, float]], np.ndarray]] = []
    beta_cs = np.zeros(len(cs_cols) + 1)
    obliv_cs: List[Tuple[List[Tuple[int, float]], np.ndarray]] = []
    bond_drift_z = 0.0
    beta_loghar = np.array([0.0, 0.12, 0.30, 0.38, 0.20, 0.08])
    qlike_mult = 1.0

    kappa_cap = 0.60 if h <= 1 else (0.50 if h <= 5 else 0.25)
    ct_kappa = min(0.35, kappa_cap)
    platt_a, platt_b = 0.75, 0.0
    last_fit = -999

    oos_rows: List[Dict[str, object]] = []
    live_latest: Dict[str, TwmiV6LiveOutput] = {}
    h_label = f"{h}D"
    all_syms_list = [str(s) for s in df["symbol"].unique()]
    by_d_idx: Dict[int, pd.DataFrame] = {int(k): g for k, g in df.groupby("d_idx", sort=False)}

    for d_idx in range(start_d_idx, end_d_idx + 1):
        mat_idx = d_idx - h
        for sym in all_syms_list:
            key = (sym, mat_idx)
            if key in pending_asaci and key not in matured_done:
                sr_m, ql_c, qh_c = pending_asaci[key]
                cal = asaci_map.setdefault(str(sym), ASACICalibrator(target_half_alpha=target_ha))
                cal.update(sr_m, ql_c, qh_c)
                matured_done.add(key)

        if (d_idx - last_fit) >= refit_step or d_idx == end_d_idx:
            train_df = df[(df["d_idx"] <= d_idx - h) & (df[f"y_pct_{h}"].notna())]
            if len(train_df) >= 200:
                last_fit = d_idx
                y_std_tr = np.clip(train_df[f"y_std_{h}"].to_numpy(dtype=float), -4.0, 4.0)
                age = (d_idx - h) - train_df["d_idx"].to_numpy(dtype=float)
                half_life = 110.0 if h <= 5 else 160.0
                tw = np.exp(-math.log(2.0) * age / half_life)

                X1 = train_df[b1_cols].to_numpy(dtype=float)
                l2_1 = 350.0 if h <= 1 else (500.0 if h <= 5 else 700.0)
                beta_b1 = huber_ridge_fit(X1, y_std_tr, l2=l2_1, delta_mult=1.35, sample_weights=tw)
                Xb1 = np.column_stack([np.ones(len(X1)), X1])
                lin1 = Xb1 @ beta_b1
                stumps_b1 = huber_stumps_fit(X1, y_std_tr - lin1, n_rounds=12, lr=0.05, min_leaf=100, sample_weights=tw)
                full1 = lin1 + huber_stumps_predict(stumps_b1, X1)

                for sym, sgrp in train_df.groupby("symbol"):
                    if len(sgrp) >= 80:
                        Xs = sgrp[b1_cols].to_numpy(dtype=float)
                        ys = np.clip(sgrp[f"y_std_{h}"].to_numpy(dtype=float), -4.0, 4.0)
                        idx_m = (train_df["symbol"] == sym).to_numpy()
                        age_s = (d_idx - h) - sgrp["d_idx"].to_numpy(dtype=float)
                        tw_s = np.exp(-math.log(2.0) * age_s / half_life)
                        beta_sym_b1[str(sym)] = huber_ridge_fit(Xs, ys - full1[idx_m], l2=600.0, delta_mult=1.35, sample_weights=tw_s)

                tr_eq = train_df[train_df["symbol"] != "00679B"]
                if len(tr_eq) >= 180:
                    X2 = tr_eq[b2_cols].to_numpy(dtype=float)
                    y2 = np.clip(tr_eq[f"y_std_{h}"].to_numpy(dtype=float), -4.0, 4.0)
                    tw2 = np.exp(-math.log(2.0) * ((d_idx - h) - tr_eq["d_idx"].to_numpy(dtype=float)) / half_life)
                    beta_b2 = huber_ridge_fit(X2, y2, l2=l2_1 * (len(b2_cols) / 15.0) * 0.85, delta_mult=1.35, sample_weights=tw2)
                    lin2 = np.column_stack([np.ones(len(X2)), X2]) @ beta_b2
                    obliv_b2 = fit_oblivious_gbdt_huber(X2, y2 - lin2, n_trees=12, depth=2, lr=0.05, l2_leaf=85.0, sample_weights=tw2)

                tr_eq1 = train_df[(~train_df["symbol"].isin(BOND_ETFS | LEV_ETFS)) & train_df["y_excess_std"].notna()]
                if len(tr_eq1) >= 200:
                    Xcs = tr_eq1[cs_cols].to_numpy(dtype=float)
                    ycs = np.clip(tr_eq1["y_excess_std"].to_numpy(dtype=float), -2.5, 2.5)
                    tw_cs = np.exp(-math.log(2.0) * ((d_idx - h) - tr_eq1["d_idx"].to_numpy(dtype=float)) / half_life)
                    beta_cs = huber_ridge_fit(Xcs, ycs, l2=450.0, delta_mult=1.35, sample_weights=tw_cs)
                    lin_cs = np.column_stack([np.ones(len(Xcs)), Xcs]) @ beta_cs
                    obliv_cs = fit_oblivious_gbdt_huber(Xcs, ycs - lin_cs, n_trees=10, depth=2, lr=0.045, l2_leaf=95.0, sample_weights=tw_cs)

                tbond = train_df[train_df["symbol"] == "00679B"]
                if len(tbond) >= 40:
                    wb = np.exp(-math.log(2.0) * ((d_idx - h) - tbond["d_idx"].to_numpy(dtype=float)) / 90.0)
                    yb = np.clip(tbond[f"y_std_{h}"].to_numpy(dtype=float), -3.0, 3.0)
                    bond_drift_z = 0.45 * float(np.sum(wb * yb) / np.sum(wb))

                X_lh = train_df[log_har_cols].to_numpy(dtype=float)
                rv_tr = np.maximum(train_df[f"y_pct_{h}"].to_numpy(dtype=float) ** 2, 0.04)
                beta_loghar = huber_ridge_fit(X_lh, 0.5 * np.log(rv_tr), l2=110.0, delta_mult=1.5, sample_weights=tw)
                raw_sig_tr = np.exp(np.clip(np.column_stack([np.ones(len(X_lh)), X_lh]) @ beta_loghar, -1.5, 3.8))
                ratios_tr = np.clip(rv_tr / np.maximum(raw_sig_tr ** 2, 0.04), 0.05, 12.0)
                qlike_mult = math.sqrt(max(0.35, float(np.sum(tw * ratios_tr) / np.sum(tw))))

                mat_pool = [item for item in hist_pool if item[0] + h <= d_idx][-2500:]
                if len(mat_pool) >= 220:
                    raw_p = np.array([m[6] for m in mat_pool])
                    act_p = np.array([m[5] for m in mat_pool])
                    denom = float(np.dot(raw_p, raw_p))
                    if denom > 1e-6:
                        opt_k = float(np.dot(raw_p, act_p) / denom)
                        ct_kappa = float(np.clip(0.5 * ct_kappa + 0.5 * np.clip(opt_k, 0.12, kappa_cap), 0.12, kappa_cap))
                    za = np.array([m[4] for m in mat_pool])
                    ya = (act_p > 0).astype(float)
                    a, b = 0.7, 0.0
                    for _ in range(6):
                        logits = np.clip(a * za + b, -5.0, 5.0)
                        p = 1.0 / (1.0 + np.exp(-logits))
                        w_lr = np.maximum(p * (1.0 - p), 1e-4)
                        g_a = float(np.sum((p - ya) * za)) + 8.0 * (a - 0.5)
                        g_b = float(np.sum(p - ya)) + 8.0 * b
                        a = float(np.clip(a - g_a / (float(np.sum(w_lr * za * za)) + 8.0), 0.08, 1.8))
                        b = float(np.clip(b - g_b / (float(np.sum(w_lr)) + 8.0), -0.30, 0.30))
                    platt_a, platt_b = a, b

        cur_df = by_d_idx.get(d_idx)
        if cur_df is None or cur_df.empty:
            continue

        X1_cur = cur_df[b1_cols].to_numpy(dtype=float)
        Xb1_cur = np.column_stack([np.ones(len(X1_cur)), X1_cur])
        z1_base = Xb1_cur @ beta_b1 + huber_stumps_predict(stumps_b1, X1_cur)
        X2_cur = cur_df[b2_cols].to_numpy(dtype=float)
        z2_base = (np.column_stack([np.ones(len(X2_cur)), X2_cur]) @ beta_b2) + (
            predict_oblivious_gbdt(obliv_b2, X2_cur) if obliv_b2 else np.zeros(len(X2_cur))
        )
        Xcs_cur = cur_df[cs_cols].to_numpy(dtype=float)
        zcs_raw = (np.column_stack([np.ones(len(Xcs_cur)), Xcs_cur]) @ beta_cs) + (
            predict_oblivious_gbdt(obliv_cs, Xcs_cur) if obliv_cs else np.zeros(len(Xcs_cur))
        )
        eq_cur_mask = (~cur_df["symbol"].isin(BOND_ETFS | LEV_ETFS)).to_numpy()
        if np.any(eq_cur_mask):
            zcs_raw = zcs_raw - float(np.mean(zcs_raw[eq_cur_mask]))

        log_sig_cur = np.column_stack([np.ones(len(cur_df)), cur_df[log_har_cols].to_numpy(dtype=float)]) @ beta_loghar

        mat_p = [m for m in hist_pool if m[0] + h <= d_idx][-1800:]
        has_pool_q = len(mat_p) >= 120
        if has_pool_q:
            p_d = np.array([m[0] for m in mat_p], dtype=float)
            p_r = np.array([m[1] for m in mat_p], dtype=float)
            wp = np.exp(-math.log(2.0) * ((d_idx - h) - p_d) / (65.0 + 2.0 * h))
            p_ord = np.argsort(p_r)
            p_sv = p_r[p_ord]
            p_cdf = np.cumsum(wp[p_ord]) / max(float(np.sum(wp)), 1e-12)

        syms_c = cur_df["symbol"].astype(str).tolist()
        tiers_c = cur_df["tier"].astype(str).tolist()
        dts_c = cur_df["trade_date"].astype(str).tolist()
        scale_c = cur_df[f"scale_{h}"].to_numpy(dtype=float)
        cscale_c = cur_df[f"concave_scale_{h}"].to_numpy(dtype=float)
        ewma_c = cur_df["ewma_pct"].to_numpy(dtype=float)
        semiv_c = cur_df["semivol_asym"].to_numpy(dtype=float)
        hv1_c = cur_df["har_v1_pct"].to_numpy(dtype=float)
        hv5_c = cur_df["har_v5_pct"].to_numpy(dtype=float)
        hv22_c = cur_df["har_v22_pct"].to_numpy(dtype=float)
        tnx_c = cur_df["tnx_5d_z"].to_numpy(dtype=float)
        twd_c = cur_df["twd_5d_z"].to_numpy(dtype=float)
        dma20_c = cur_df["dist_ma20"].to_numpy(dtype=float)
        jms_c = cur_df["jm_state"].to_numpy(dtype=np.int32)
        jmsp_c = cur_df["jm_stress_p"].to_numpy(dtype=float)
        clv_c = cur_df["clv_5d"].to_numpy(dtype=float)
        gcatch_c = cur_df["graph_catchup_5d"].to_numpy(dtype=float)
        exdiv_c = cur_df["ex_div_pressure"].to_numpy(dtype=float)
        ctrust_c = cur_df["chip_trust_5d"].to_numpy(dtype=float)
        csbl_c = cur_df["chip_sbl_5d"].to_numpy(dtype=float)
        close_c = cur_df["close"].to_numpy(dtype=float)
        mabull_c = cur_df["ma_bull"].to_numpy(dtype=float)
        ypct_c = cur_df[f"y_pct_{h}"].to_numpy(dtype=float)

        for row_i in range(len(syms_c)):
            sym = syms_c[row_i]
            tier = tiers_c[row_i]
            dt_str = dts_c[row_i]
            scale_base = float(scale_c[row_i])
            concave_scale = float(cscale_c[row_i])
            ewma_sigma_h = float(ewma_c[row_i])
            semiv_val = float(semiv_c[row_i])

            asym_boost = 1.0 + 0.12 * float(min(1.0, max(-0.4, semiv_val)))
            har_blend = 0.15 * float(hv1_c[row_i]) + 0.35 * float(hv5_c[row_i]) + 0.50 * float(hv22_c[row_i])
            sigma_har = max(0.25, (0.60 * har_blend + 0.40 * ewma_sigma_h) * asym_boost)
            sig_qlike = math.exp(float(min(3.8, max(-1.5, float(log_sig_cur[row_i]))))) * qlike_mult
            sigma_v6 = max(0.25, 0.50 * sig_qlike + 0.50 * sigma_har)

            z_b1_i = float(z1_base[row_i])
            if sym in beta_sym_b1:
                z_b1_i += 0.35 * float(Xb1_cur[row_i] @ beta_sym_b1[sym])
            z_b2_i = float(z2_base[row_i])
            z_cs_i = float(zcs_raw[row_i])

            if sym == "00679B":
                z_bond = bond_drift_z - 0.20 * float(tnx_c[row_i]) + 0.15 * float(twd_c[row_i]) - 0.14 * float(dma20_c[row_i])
                z_raw = float(min(1.15, max(-1.15, 0.45 * z_b1_i + 0.55 * z_bond)))
                raw_pred_pct = z_raw * scale_base
                disagree = abs(z_b1_i - z_bond)
            elif sym == "00631L":
                z_raw = float(min(1.25, max(-1.25, 0.75 * z_b1_i + 0.25 * z_b2_i)))
                raw_pred_pct = z_raw * scale_base
                disagree = abs(z_b1_i - z_b2_i)
            else:
                z_raw = float(min(1.25, max(-1.25, 0.76 * z_b1_i + 0.24 * z_b2_i + 0.18 * z_cs_i)))
                raw_pred_pct = z_raw * concave_scale
                disagree = abs(z_b1_i - z_b2_i)

            pred_v6 = ct_kappa * raw_pred_pct

            mat_sym = [m for m in hist_sym.get(sym, []) if m[0] + h <= d_idx][-180:]
            has_sym_q = len(mat_sym) >= 25
            if has_sym_q:
                s_d = np.array([m[0] for m in mat_sym], dtype=float)
                s_r = np.array([m[1] for m in mat_sym], dtype=float)
                ws = np.exp(-math.log(2.0) * ((d_idx - h) - s_d) / (60.0 + 2.0 * h))
                s_ord = np.argsort(s_r)
                s_sv = s_r[s_ord]
                s_cdf = np.cumsum(ws[s_ord]) / max(float(np.sum(ws)), 1e-12)
                n_eff = len(mat_sym) / float(h)
                lam_eb = n_eff / (n_eff + 12.0)

            def _lookup_eb(qp: float) -> float:
                qc = min(0.995, max(0.005, float(qp)))
                qp_v = (
                    float(p_sv[min(int(np.searchsorted(p_cdf, qc)), len(p_sv) - 1)])
                    if has_pool_q
                    else (-1.2816 if qp < 0.5 else 1.2816)
                )
                if has_sym_q:
                    qs_v = float(s_sv[min(int(np.searchsorted(s_cdf, qc)), len(s_sv) - 1)])
                    return lam_eb * qs_v + (1.0 - lam_eb) * qp_v
                return qp_v

            cal = asaci_map.setdefault(sym, ASACICalibrator(target_half_alpha=target_ha))
            al, au = cal.get_alphas()
            q_lo = min(_lookup_eb(al), -0.55)
            q_hi = max(_lookup_eb(1.0 - au), 0.55)
            lo_v6 = pred_v6 + q_lo * sigma_v6
            hi_v6 = pred_v6 + q_hi * sigma_v6

            # Consistent 3-state calibrated probabilities summing to 100.0%
            logit_v = min(4.5, max(-4.5, platt_a * z_raw + platt_b))
            p_up_dec = 1.0 / (1.0 + math.exp(-logit_v))
            tau_pct = max(0.35 if h <= 3 else 0.55, 0.35 * sigma_v6)
            flat_share = min(0.32, max(0.08, 0.24 * math.exp(-0.6 * abs(pred_v6) / max(tau_pct, 0.25))))
            p_up_pct = round(min(88.0, max(4.0, p_up_dec * (1.0 - flat_share) * 100.0)), 1)
            p_down_pct = round(min(92.0 - p_up_pct, max(4.0, (1.0 - p_up_dec) * (1.0 - flat_share) * 100.0)), 1)
            p_flat_pct = round(100.0 - p_up_pct - p_down_pct, 1)

            jm_state = int(jms_c[row_i])
            jm_stress = float(jmsp_c[row_i])
            branch_clash = 1.0 if (z_b1_i * z_b2_i < -0.015) else 0.0
            gate_mult = 0.95 + 0.12 * jm_stress + 0.16 * branch_clash
            edge_thresh = max(friction_pct * 0.75 * gate_mult, 0.08 * sigma_v6 * gate_mult)
            meta_sig = 0.0
            if abs(raw_pred_pct) >= edge_thresh and abs(p_up_dec - 0.50) >= 0.025 * gate_mult:
                meta_sig = 1.0 if pred_v6 > 0 else -1.0

            dir_str = "UP" if meta_sig > 0 else ("DOWN" if meta_sig < 0 else "FLAT")

            # Build plain-Chinese tags explaining the v6 signals
            tags_zh: List[str] = [f"狀態：{JM_STATE_LABELS_ZH.get(jm_state, '震盪過渡')}"]
            if branch_clash > 0.5:
                tags_zh.append("模型分歧偏高，提高觀望門檻")
            elif meta_sig == 0.0:
                tags_zh.append("預期幅度低於交易成本，建議觀望")
            if float(clv_c[row_i]) > 0.25:
                tags_zh.append("尾盤實質承接偏強")
            elif float(clv_c[row_i]) < -0.25:
                tags_zh.append("盤中開高走低賣壓較重")
            if float(gcatch_c[row_i]) > 0.5:
                tags_zh.append("供應鏈/ETF同業強勢補漲訊號")
            if float(exdiv_c[row_i]) > 0.25:
                tags_zh.append("除息前資金流入窗口")
            elif float(exdiv_c[row_i]) < -0.25:
                tags_zh.append("除息後調節壓力窗口")
            if semiv_val > 0.25:
                tags_zh.append("下跌波動升溫，ASACI自動放寬下緣")
            if chip_active:
                if float(ctrust_c[row_i]) > 0.05:
                    tags_zh.append("投信連續偏多買超")
                if float(csbl_c[row_i]) > 0.05:
                    tags_zh.append("法人借券賣出增加")

            if d_idx == sym_last_idx.get(sym, -1) and d_idx >= len(all_dates) - 4:
                live_latest[sym] = TwmiV6LiveOutput(
                    symbol=sym,
                    horizon=h_label,
                    horizon_days=h,
                    as_of_date=dt_str,
                    expected_return_pct=round(pred_v6, 2),
                    low_ret_pct=round(lo_v6, 2),
                    high_ret_pct=round(hi_v6, 2),
                    prob_up_pct=p_up_pct,
                    prob_flat_pct=p_flat_pct,
                    prob_down_pct=p_down_pct,
                    direction=dir_str,
                    jm_state=jm_state,
                    jm_state_code=JM_STATE_CODES.get(jm_state, "TRANSITION"),
                    jm_state_zh=JM_STATE_LABELS_ZH.get(jm_state, "震盪過渡"),
                    jm_stress_prob=round(jm_stress, 3),
                    sigma_qlike_pct=round(sigma_v6, 2),
                    meta_abstained=(meta_sig == 0.0),
                    branch_disagreement=round(disagree, 3),
                    reason_tags_zh=tags_zh[:4],
                )

            actual_val = float(ypct_c[row_i])
            if not math.isnan(actual_val):
                actual_pct = actual_val
                q_lo_cands = np.array([min(_lookup_eb(float(ak)), -0.50) for ak in cal.alphas_l])
                q_hi_cands = np.array([max(_lookup_eb(1.0 - float(uk)), 0.50) for uk in cal.alphas_u])
                std_res = (actual_pct - pred_v6) / max(sigma_v6, 0.25)
                pending_asaci[(sym, d_idx)] = (std_res, q_lo_cands, q_hi_cands)

                rec_tup = (d_idx, std_res, z_b1_i, z_b2_i, z_raw, actual_pct, raw_pred_pct)
                hist_sym.setdefault(sym, []).append(rec_tup)
                hist_pool.append(rec_tup)

                oos_rows.append(
                    {
                        "symbol": sym,
                        "tier": tier,
                        "date": dt_str,
                        "base_price": round(float(close_c[row_i]), 2),
                        "actual": round(actual_pct, 4),
                        "pred": round(pred_v6, 4),
                        "lo": round(lo_v6, 4),
                        "hi": round(hi_v6, 4),
                        "p_up": p_up_pct,
                        "p_flat": p_flat_pct,
                        "p_down": p_down_pct,
                        "p_up_dec": round(p_up_dec, 4),
                        "meta_sig": meta_sig,
                        "direction": dir_str,
                        "sigma_v6": round(sigma_v6, 4),
                        "jm_state": jm_state,
                        "tau_pct": round(tau_pct, 2),
                        "ma_bull": float(mabull_c[row_i]),
                    }
                )

    oos_df = pd.DataFrame(oos_rows)
    if not compute_summary:
        return oos_df, live_latest, {"status": "LIVE_FAST", "chip_active": chip_active}
    summary_stats = compute_v6_governance_summary(oos_df, h=h, friction_pct=friction_pct, chip_active=chip_active)
    _LAST_FULL_GOV_STATS[f"{h}D"] = summary_stats
    return oos_df, live_latest, summary_stats


def compute_v6_governance_summary(
    oos_df: pd.DataFrame, h: int, friction_pct: float = 0.28, chip_active: bool = False
) -> Dict[str, object]:
    """Compute RankIC, ICIR, QLIKE, CRPS, CPCV PBO, DSR, and stratified tier metrics."""
    if oos_df.empty:
        return {"status": "EMPTY", "chip_active": chip_active}

    act = oos_df["actual"].to_numpy(dtype=float)
    pred = oos_df["pred"].to_numpy(dtype=float)
    lo = oos_df["lo"].to_numpy(dtype=float)
    hi = oos_df["hi"].to_numpy(dtype=float)
    sig_v6 = np.maximum(oos_df["sigma_v6"].to_numpy(dtype=float), 0.25)
    p_up_dec = oos_df["p_up_dec"].to_numpy(dtype=float)
    ms = oos_df["meta_sig"].to_numpy(dtype=float)

    sig_mask = np.abs(act) > 0.05
    hit_all = float(np.mean(np.sign(pred[sig_mask]) == np.sign(act[sig_mask]))) * 100.0 if np.any(sig_mask) else 50.0
    active_m = np.abs(ms) > 0
    hit_meta = (
        float(np.mean(np.sign(ms[active_m & sig_mask]) == np.sign(act[active_m & sig_mask]))) * 100.0
        if np.any(active_m & sig_mask)
        else 50.0
    )
    err = pred - act
    mae = float(np.mean(np.abs(err)))
    rmse = math.sqrt(float(np.mean(err ** 2)))
    brier = float(np.mean((p_up_dec - (act > 0).astype(float)) ** 2))
    cov80 = float(np.mean((act >= lo) & (act <= hi))) * 100.0
    avg_width = float(np.mean(hi - lo))
    crps = crps_quantile_approx(act, lo, pred, hi)

    rv = np.maximum(act ** 2, 0.04)
    vh = np.maximum(sig_v6 ** 2, 0.04)
    ratio = rv / vh
    qlike = float(np.mean(ratio - np.log(ratio) - 1.0))

    # Cross-sectional Spearman RankIC on 1x equities
    eq_sub = oos_df[~oos_df["symbol"].isin(BOND_ETFS | LEV_ETFS)]
    ics: List[float] = []
    for _, grp in eq_sub.groupby("date"):
        if len(grp) >= 8:
            pr = grp["pred"].rank().to_numpy(dtype=float)
            ar = grp["actual"].rank().to_numpy(dtype=float)
            if np.std(pr) > 1e-6 and np.std(ar) > 1e-6:
                ics.append(float(np.corrcoef(pr, ar)[0, 1]))
    mean_ic = float(np.mean(ics)) if ics else 0.0
    icir = (mean_ic / max(float(np.std(ics)), 1e-6)) * math.sqrt(252.0 / max(1, h)) if len(ics) >= 10 else 0.0

    # Net-of-cost return, DSR & CPCV PBO
    net_all = float(np.mean(ms * act - np.abs(ms) * friction_pct))
    net_active = float(np.mean(ms[active_m] * act[active_m] - friction_pct)) if np.any(active_m) else 0.0

    tmp = oos_df.copy()
    tmp["net_v6"] = ms * act - np.abs(ms) * friction_pct
    tmp["net_raw"] = np.sign(pred) * act - friction_pct
    tmp["net_ma"] = np.sign(tmp["ma_bull"].to_numpy(dtype=float)) * act - friction_pct
    daily = tmp.groupby("date")[["net_v6", "net_raw", "net_ma"]].mean().sort_index()
    r = daily["net_v6"].to_numpy(dtype=float) / float(max(1, h))
    T = len(r)
    sr_ann, dsr_prob, pbo = 0.0, 0.5, 0.5
    if T >= 30:
        mu = float(np.mean(r))
        sd = max(float(np.std(r, ddof=1)), 1e-6)
        sr_d = mu / sd
        sr_ann = sr_d * math.sqrt(252.0)
        zr = (r - mu) / sd
        skew, kurt = float(np.mean(zr ** 3)), float(np.mean(zr ** 4))
        t_eff = max(20.0, T / float(max(1, h)))
        sr0 = math.sqrt(1.0 / t_eff) * ((1.0 - 0.5772) * 1.15 + 0.5772 * 1.55)
        sr_std = math.sqrt(max(1e-6, (1.0 - skew * sr_d + ((kurt - 1.0) / 4.0) * (sr_d ** 2)) / max(t_eff - 1.0, 1.0)))
        dsr_prob = float(_norm_cdf_vec(np.array([(sr_d - sr0) / sr_std]))[0])

        # CPCV S=6 purged block PBO
        S = 6
        bs = T // S
        mat = daily[["net_v6", "net_raw", "net_ma"]].to_numpy(dtype=float)
        bsrs = []
        for si in range(S):
            st, ed = si * bs, (si + 1) * bs - max(0, h - 1)
            if ed - st >= 6:
                subm = mat[st:ed]
                bsrs.append(np.mean(subm, axis=0) / np.maximum(np.std(subm, axis=0), 1e-5))
        if len(bsrs) == S:
            arr_b = np.array(bsrs)
            under, total = 0, 0
            for is_b in itertools.combinations(range(S), S // 2):
                oos_b = [b for b in range(S) if b not in is_b]
                best_is = int(np.argmax(np.mean(arr_b[list(is_b)], axis=0)))
                oos_p = np.mean(arr_b[oos_b], axis=0)
                if oos_p[best_is] < float(np.median(oos_p)):
                    under += 1
                total += 1
            pbo = under / max(1, total)

    # Stratified sub-universe breakdown
    tier_defs = [
        ("BELLWETHER", "權值與市值 ETF (2330/0050/006208)", oos_df["symbol"].isin({"2330", "0050", "006208"})),
        ("AI_SEMI", "半導體與 AI 供應鏈", oos_df["tier"].isin({"SEMI", "AI_HW"}) & (oos_df["symbol"] != "2330")),
        ("HIGH_DIV", "高股息 ETF", oos_df["tier"] == "HIGH_DIV_ETF"),
        ("FIN_CYC", "金融與傳產", oos_df["tier"] == "FIN_CYC"),
        ("BOND", "美債久期 ETF (00679B)", oos_df["tier"] == "BOND"),
    ]
    stratified: List[Dict[str, object]] = []
    for code, label_zh, mask in tier_defs:
        sub = oos_df[mask]
        if len(sub) < 10:
            continue
        sa = sub["actual"].to_numpy(dtype=float)
        sp = sub["pred"].to_numpy(dtype=float)
        ss = np.abs(sa) > 0.05
        sm = sub["meta_sig"].to_numpy(dtype=float)
        am = np.abs(sm) > 0
        stratified.append(
            {
                "tier_code": code,
                "label_zh": label_zh,
                "n": int(len(sub)),
                "hit_rate_pct": round(float(np.mean(np.sign(sp[ss]) == np.sign(sa[ss]))) * 100.0, 1) if np.any(ss) else 50.0,
                "meta_hit_rate_pct": round(float(np.mean(np.sign(sm[am & ss]) == np.sign(sa[am & ss]))) * 100.0, 1) if np.any(am & ss) else 50.0,
                "coverage_80_pct": round(float(np.mean((sa >= sub["lo"].to_numpy(dtype=float)) & (sa <= sub["hi"].to_numpy(dtype=float)))) * 100.0, 1),
                "net_return_pct": round(float(np.mean(sm * sa - np.abs(sm) * friction_pct)), 3),
            }
        )

    return {
        "status": "OK",
        "model_version": TWMI_V6_MODEL_VERSION,
        "horizon": f"{h}D",
        "n_oos": int(len(oos_df)),
        "hit_rate_pct": round(hit_all, 2),
        "meta_hit_rate_pct": round(hit_meta, 2),
        "meta_active_rate_pct": round(float(np.mean(active_m)) * 100.0, 1),
        "mae_pct": round(mae, 3),
        "rmse_pct": round(rmse, 3),
        "brier": round(brier, 4),
        "coverage_80_pct": round(cov80, 2),
        "avg_width_pct": round(avg_width, 2),
        "crps": round(crps, 3),
        "qlike": round(qlike, 3),
        "rank_ic": round(mean_ic, 4),
        "icir": round(icir, 2),
        "net_return_pct": round(net_all, 3),
        "net_active_return_pct": round(net_active, 3),
        "net_sharpe_ann": round(sr_ann, 2),
        "dsr_prob": round(dsr_prob, 3),
        "cpcv_pbo": round(pbo, 3),
        "chip_active": chip_active,
        "stratified_tiers": stratified,
    }


# Governance stats from the most recent FULL walk-forward (verification refresh); reused by the live path.
_LAST_FULL_GOV_STATS: Dict[str, Dict[str, object]] = {}
# Live result cache keyed on the data fingerprint, so repeated hourly runs on unchanged data cost ~0 CPU.
_LIVE_CACHE: Dict[str, object] = {"key": None, "live": {}, "gov": {}}

# Live fast path settings: replay ~120 trading days with 2-3 refits per horizon instead of ~32.
LIVE_WINDOW_DAYS = 120
LIVE_REFIT_STEP = 60


def compute_twmi_v6_live_cache(db: Session) -> Tuple[Dict[Tuple[str, str], TwmiV6LiveOutput], Dict[str, Dict[str, object]]]:
    """
    Run TWMI-v6 across 1D/3D/5D/10D/20D for snapshot publication.

    Cloud-safe design (Render 0.1 vCPU + serverless Postgres):
      0. Check ultra-fast SQL fingerprint (`MAX(trade_date), COUNT(*)`) first (~2ms) before building the panel.
      1. Load the panel from the DB, then COMMIT & release idle pool sockets immediately so Neon
         never holds an idle SSL socket during pure NumPy math.
      2. Replay only a short trailing window with sparse refits (BLAS-vectorized trees).
    """
    try:
        from sqlalchemy import func as _func

        max_dt, cnt_bars = db.execute(
            select(_func.max(DailyBarORM.trade_date), _func.count(DailyBarORM.trade_date))
        ).one()
        fast_fp = f"{max_dt}|{cnt_bars}"
        if cnt_bars and _LIVE_CACHE.get("fast_fp") == fast_fp and _LIVE_CACHE.get("live"):
            return dict(_LIVE_CACHE["live"]), dict(_LIVE_CACHE["gov"])  # type: ignore[arg-type]
    except Exception:
        fast_fp = None

    panel = build_twmi_v6_panel(db)
    try:
        db.commit()
    except Exception:
        try:
            db.rollback()
        except Exception:
            pass
    try:
        from app.db.database import release_idle_db_connections

        release_idle_db_connections()
    except Exception:
        pass
    if panel.empty:
        return {}, {}

    last_date = str(panel["trade_date"].max())
    cache_key = f"{last_date}|{len(panel)}|{float(panel['close'].iloc[-1]):.4f}"
    if _LIVE_CACHE.get("key") == cache_key and _LIVE_CACHE.get("live"):
        _LIVE_CACHE["fast_fp"] = fast_fp
        return dict(_LIVE_CACHE["live"]), dict(_LIVE_CACHE["gov"])  # type: ignore[arg-type]

    live_map: Dict[Tuple[str, str], TwmiV6LiveOutput] = {}
    gov_stats: Dict[str, Dict[str, object]] = {}
    for h in (1, 3, 5, 10, 20):
        h_code = f"{h}D"
        _, latest, stats = run_twmi_v6_horizon(
            panel,
            h=h,
            include_live_latest=True,
            refit_step=LIVE_REFIT_STEP,
            live_window=LIVE_WINDOW_DAYS + h,
            compute_summary=False,
        )
        gov_stats[h_code] = _LAST_FULL_GOV_STATS.get(h_code, stats)
        for sym, out in latest.items():
            live_map[(sym, h_code)] = out
    _LIVE_CACHE.update({"key": cache_key, "fast_fp": fast_fp, "live": dict(live_map), "gov": dict(gov_stats)})
    return live_map, gov_stats
