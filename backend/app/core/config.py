from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Dict


@dataclass(frozen=True)
class Settings:
    app_name: str = "TW Market Intelligence"
    app_subtitle: str = "AI 台股金融情報與智慧趨勢預測研究平台"
    app_version: str = "1.0.0"
    current_stage: str = "P12"
    primary_timezone: str = "Asia/Taipei"
    cors_origins: tuple[str, ...] = (
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
    )


settings = Settings()

ENV_SLOTS: tuple[tuple[str, str, str], ...] = (
    ("TWMI_DATABASE_URL", "Neon / Supabase PostgreSQL", "雲端永久資料庫（跨部署永久保留公開預測帳本與歷史日K）"),
    ("GEMINI_API_KEY", "Google Gemini API", "AI 語意情報推論與研究助理 (Mode B/C)"),
    ("OPENAI_API_KEY", "OpenAI API", "AI 語意情報推論備援供應商 (Mode B/C)"),
    ("FINMIND_TOKEN", "FinMind API Token", "台股歷史籌碼與借券速率上限提升 (600 req/hr)"),
    ("FRED_API_KEY", "St. Louis Fed FRED API", "美國總經指標 (CPI/PCE/殖利率曲線) 官方直連"),
    ("SHIOAJI_API_KEY", "永豐金 Shioaji API", "券商級台股與期權即時串流行情 (選配)"),
    ("FUGLE_API_KEY", "富果 Fugle Market API", "台股 REST/WebSocket 即時行情備援 (選配)"),
)


def get_env_slot_status() -> list[Dict[str, object]]:
    """Inspect only boolean presence of API keys. Never expose raw secret values."""
    results: list[Dict[str, object]] = []
    for env_key, provider, purpose in ENV_SLOTS:
        val = os.environ.get(env_key, "").strip()
        results.append(
            {
                "slot": env_key,
                "provider": provider,
                "purpose": purpose,
                "configured": bool(val),
            }
        )
    return results


def get_active_cost_mode() -> Dict[str, str]:
    has_llm = bool(
        os.environ.get("GEMINI_API_KEY", "").strip()
        or os.environ.get("OPENAI_API_KEY", "").strip()
    )
    if has_llm:
        return {
            "mode_code": "MODE_B_SMART_RESEARCH",
            "mode_label": "Mode B｜低成本智慧 AI 研究模式",
            "estimated_monthly_cost_usd": "$0.00 - $4.50",
            "nlp_engine": "Cloud LLM Batch + Deterministic Fallback",
        }
    return {
        "mode_code": "MODE_A_ZERO_KEY",
        "mode_label": "Mode A｜$0 零金鑰自主量化與規則模式",
        "estimated_monthly_cost_usd": "$0.00",
        "nlp_engine": "Deterministic Financial Lexicon & Event Rule Engine",
    }
