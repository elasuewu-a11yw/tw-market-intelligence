from __future__ import annotations

from enum import Enum
from typing import List, Optional
from pydantic import BaseModel, Field, model_validator


class UIStateCode(str, Enum):
    NORMAL = "NORMAL"
    LOADING = "LOADING"
    INSUFFICIENT_DATA = "INSUFFICIENT_DATA"
    NO_DATA = "NO_DATA"
    DELAYED = "DELAYED"
    STALE = "STALE"
    PARTIAL_SUCCESS = "PARTIAL_SUCCESS"
    UPDATE_FAILED = "UPDATE_FAILED"
    RATE_LIMITED = "RATE_LIMITED"
    MODEL_UNTRAINED = "MODEL_UNTRAINED"
    MARKET_CLOSED = "MARKET_CLOSED"
    PREDICTION_PENDING = "PREDICTION_PENDING"


class ProbabilityTier(str, Enum):
    SUBJECTIVE_RULE = "SUBJECTIVE_RULE"
    MODEL_UNCALIBRATED = "MODEL_UNCALIBRATED"
    OOS_CALIBRATED = "OOS_CALIBRATED"


class HorizonCode(str, Enum):
    H1 = "1H"
    TODAY_CLOSE = "TODAY_CLOSE"
    NEXT_OPEN = "NEXT_OPEN"
    D1 = "1D"
    D3 = "3D"
    D5 = "5D"
    D10 = "10D"
    D20 = "20D"


class DataLineageMeta(BaseModel):
    source_name: str
    published_at_iso: Optional[str] = None
    event_at_iso: Optional[str] = None
    fetched_at_iso: str
    data_version: str = "v1"
    state_code: UIStateCode = UIStateCode.NORMAL
    is_realtime: bool = False
    delay_seconds: Optional[int] = None


class FactorScoreContract(BaseModel):
    factor_key: str
    factor_name_zh: str
    score: float = Field(..., ge=-100.0, le=100.0)
    weight_pct: float = Field(..., ge=0.0, le=100.0)
    completeness_pct: float = Field(..., ge=0.0, le=100.0)
    confidence_pct: float = Field(..., ge=0.0, le=100.0)
    freshness_minutes: int = Field(..., ge=0)
    impact_horizon: str
    contribution: float
    rationale: str


class EightFactorBundleContract(BaseModel):
    symbol: str
    as_of_iso: str
    model_status_note: str
    factors: List[FactorScoreContract] = Field(..., min_length=8, max_length=8)

    @model_validator(mode="after")
    def check_weights_sum_100(self) -> "EightFactorBundleContract":
        total_w = sum(f.weight_pct for f in self.factors)
        if abs(total_w - 100.0) > 1e-3:
            raise ValueError(f"Eight factor weights must sum to 100.0%, got {total_w}")
        return self


class ScenarioEstimate(BaseModel):
    label_zh: str
    expected_return_pct: float
    target_price: float
    condition_summary: str


class HorizonForecastContract(BaseModel):
    symbol: str
    horizon: HorizonCode
    as_of_iso: str
    executed_at_iso: str
    published_at_iso: str
    target_time_iso: str
    base_price: float = Field(..., gt=0)
    direction: str  # UP | FLAT | DOWN | UNCERTAIN
    expected_return_pct: float
    center_price: float = Field(..., gt=0)
    interval_low: float = Field(..., gt=0)
    interval_high: float = Field(..., gt=0)
    flat_threshold_pct: float = Field(..., ge=0)
    prob_up_pct: float = Field(..., ge=0.0, le=100.0)
    prob_flat_pct: float = Field(..., ge=0.0, le=100.0)
    prob_down_pct: float = Field(..., ge=0.0, le=100.0)
    probability_tier: ProbabilityTier
    confidence_pct: float = Field(..., ge=0.0, le=100.0)
    bull_scenario: ScenarioEstimate
    base_scenario: ScenarioEstimate
    bear_scenario: ScenarioEstimate
    primary_drivers: List[str]
    key_risks: List[str]
    invalidation_triggers: List[str]
    model_version: str
    feature_version: str
    is_noon_benchmark: bool = False
    carried_forward_reason: Optional[str] = None

    @model_validator(mode="after")
    def check_probabilities_and_bounds(self) -> "HorizonForecastContract":
        prob_sum = self.prob_up_pct + self.prob_flat_pct + self.prob_down_pct
        if abs(prob_sum - 100.0) > 0.05:
            raise ValueError(f"Up/Flat/Down probabilities must sum to 100%, got {prob_sum}")
        if not (self.interval_low <= self.center_price <= self.interval_high):
            raise ValueError("interval_low <= center_price <= interval_high violated")
        return self


UI_STATES_CATALOG = [
    {
        "code": UIStateCode.NORMAL.value,
        "label_zh": "正常即時／準即時",
        "severity": "success",
        "description": "資料來源驗證通過、時間戳新鮮且模型已完成推論。",
    },
    {
        "code": UIStateCode.LOADING.value,
        "label_zh": "載入與同步中",
        "severity": "info",
        "description": "正在向後端或官方資料源擷取最新結構化快照（骨架載入）。",
    },
    {
        "code": UIStateCode.INSUFFICIENT_DATA.value,
        "label_zh": "歷史樣本不足",
        "severity": "warning",
        "description": "例如 009816 上市未滿 240 個交易日，MA240 誠實標記無法計算而非補入假值。",
    },
    {
        "code": UIStateCode.NO_DATA.value,
        "label_zh": "無資料／管線待接入",
        "severity": "neutral",
        "description": "當前階段尚未接入該資料表或該標的無對應事件紀錄。",
    },
    {
        "code": UIStateCode.DELAYED.value,
        "label_zh": "延遲報價標示",
        "severity": "warning",
        "description": "非即時串流來源，明確揭露實際資料時間與延遲秒數／分鐘數。",
    },
    {
        "code": UIStateCode.STALE.value,
        "label_zh": "資料過期警示",
        "severity": "warning",
        "description": "超過排程預期更新週期仍未取得新快照，顯示最後有效基準時間。",
    },
    {
        "code": UIStateCode.PARTIAL_SUCCESS.value,
        "label_zh": "部分資料源降級",
        "severity": "warning",
        "description": "主來源逾時（如盤中 RWD），已自動切換備援來源或沿用部分前值。",
    },
    {
        "code": UIStateCode.UPDATE_FAILED.value,
        "label_zh": "更新失敗（待重試）",
        "severity": "error",
        "description": "外部端點異常或網路中斷，系統排入指數退避重試佇列並保留原快照。",
    },
    {
        "code": UIStateCode.RATE_LIMITED.value,
        "label_zh": "API 流量保護中",
        "severity": "warning",
        "description": "觸發外部 API 配額保護閾值，暫以本地快取回應避免封鎖。",
    },
    {
        "code": UIStateCode.MODEL_UNTRAINED.value,
        "label_zh": "模型尚未訓練／待部署",
        "severity": "neutral",
        "description": "預測引擎或特定實驗模型尚未完成樣本外驗證部署（如 P1–P4 階段）。",
    },
    {
        "code": UIStateCode.MARKET_CLOSED.value,
        "label_zh": "市場休市狀態",
        "severity": "neutral",
        "description": "台股或國際市場處於非交易時段，鎖定最後收盤價並停止虛假波動。",
    },
    {
        "code": UIStateCode.PREDICTION_PENDING.value,
        "label_zh": "預測尚未到期（待驗證）",
        "severity": "info",
        "description": "正式預測已寫入不可變帳本，等待目標交易日收盤後自動一對一對帳。",
    },
]
