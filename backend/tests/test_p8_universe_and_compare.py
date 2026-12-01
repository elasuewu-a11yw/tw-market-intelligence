from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.db.database import SessionLocal
from app.db.models import (
    ActionSignalORM,
    DailyBarORM,
    FactorSnapshotORM,
    InstrumentORM,
    PredictionSnapshotORM,
    QuoteSnapshotORM,
    TechnicalSnapshotORM,
    WalkForwardBacktestORM,
)
from app.main import app
from app.services import universe_engine

client = TestClient(app)


def test_core_benchmark_deletion_is_blocked() -> None:
    """Core 20 tickers (e.g. 0050, 2330) must never be deletable via custom removal API."""
    res = client.delete("/api/v1/instruments/0050")
    assert res.status_code == 400
    assert res.json()["detail"]["code"] == "CORE_BENCHMARK_PROTECTED"


def test_under_30_days_ipo_sufficiency_gate_blocks_unsupported_predictions(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    Section 03 mandatory rule:
    Newly added stock with < 30 historical bars MUST NOT generate unsupported forecasts!
    """
    test_sym = "9998"

    def fake_ingest_short(db, symbol: str, yahoo_sym: str, period: str = "2y") -> int:
        db.execute(delete(DailyBarORM).where(DailyBarORM.symbol == symbol))
        for i in range(12):  # Only 12 bars (< 30 minimum gate!)
            db.add(
                DailyBarORM(
                    symbol=symbol,
                    trade_date=f"2026-11-{10 + i:02d}",
                    raw_open=50.0,
                    raw_high=51.0,
                    raw_low=49.5,
                    raw_close=50.5,
                    split_adj_open=50.0,
                    split_adj_high=51.0,
                    split_adj_low=49.5,
                    split_adj_close=50.5,
                    tr_adj_close=50.5,
                    volume=1_000_000.0,
                    source_name="Pytest Short IPO Fixture",
                    fetched_at_iso="2026-12-01T12:00:00+08:00",
                )
            )
        db.commit()
        return 12

    monkeypatch.setattr(universe_engine, "_load_tw_market_catalog", lambda: [{"symbol": test_sym, "name_zh": "新掛牌測試股", "market": "TWSE", "close_price": 50.5}])
    monkeypatch.setattr(universe_engine, "ingest_yahoo_daily_and_actions", fake_ingest_short)
    monkeypatch.setattr(universe_engine, "ingest_intraday_60m", lambda db, s, y: 0)
    monkeypatch.setattr(universe_engine, "ingest_twse_live_quotes_and_etf_nav", lambda db: 0)

    try:
        res = client.post("/api/v1/instruments/onboard", json={"symbol": test_sym})
        assert res.status_code == 200
        data = res.json()
        assert data["sufficiency_gate"] == "INSUFFICIENT_UNDER_30D"
        assert data["predictions_generated"] == 0

        # Cleanup custom test symbol cleanly
        del_res = client.delete(f"/api/v1/instruments/{test_sym}")
        assert del_res.status_code == 200
    finally:
        with SessionLocal() as db:
            for tbl in (
                DailyBarORM,
                QuoteSnapshotORM,
                PredictionSnapshotORM,
                FactorSnapshotORM,
                TechnicalSnapshotORM,
                ActionSignalORM,
                WalkForwardBacktestORM,
                InstrumentORM,
            ):
                db.execute(delete(tbl).where(tbl.symbol == test_sym))
            db.commit()


def test_full_history_custom_stock_onboarding_and_comparison(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """
    Verify onboarding a valid TPEx/TWSE stock with >= 240 bars computes 8 factors,
    multi-horizon predictions, and works seamlessly in /market/compare, then cleans up.
    """
    test_sym = "6488"  # 環球晶 (TPEx OTC flagship semiconductor)

    def fake_ingest_full(db, symbol: str, yahoo_sym: str, period: str = "2y") -> int:
        if not yahoo_sym.endswith(".TWO"):
            return 0
        db.execute(delete(DailyBarORM).where(DailyBarORM.symbol == symbol))
        for i in range(260):
            m = (i // 22) + 1
            d = (i % 22) + 1
            yr = 2025 if m <= 12 else 2026
            mm = m if m <= 12 else m - 12
            p = round(420.0 + i * 0.35 + ((i % 5) - 2) * 2.5, 2)
            db.add(
                DailyBarORM(
                    symbol=symbol,
                    trade_date=f"{yr}-{mm:02d}-{d:02d}",
                    raw_open=p - 1.0,
                    raw_high=p + 3.0,
                    raw_low=p - 3.0,
                    raw_close=p,
                    split_adj_open=p - 1.0,
                    split_adj_high=p + 3.0,
                    split_adj_low=p - 3.0,
                    split_adj_close=p,
                    tr_adj_close=p,
                    volume=2_500_000.0,
                    source_name="Pytest TPEx Fixture",
                    fetched_at_iso="2026-12-01T12:00:00+08:00",
                )
            )
        db.commit()
        return 260

    monkeypatch.setattr(
        universe_engine,
        "_load_tw_market_catalog",
        lambda: [{"symbol": test_sym, "name_zh": "環球晶", "market": "TPEX", "close_price": 510.0}],
    )
    monkeypatch.setattr(universe_engine, "ingest_yahoo_daily_and_actions", fake_ingest_full)
    monkeypatch.setattr(universe_engine, "ingest_intraday_60m", lambda db, s, y: 0)
    monkeypatch.setattr(universe_engine, "ingest_twse_live_quotes_and_etf_nav", lambda db: 0)

    try:
        res = client.post("/api/v1/instruments/onboard", json={"symbol": test_sym})
        assert res.status_code == 200
        payload = res.json()
        assert payload["sufficiency_gate"] == "FULL_HISTORY_OK"
        assert payload["predictions_generated"] >= 7
        assert payload["instrument"]["market"] == "TPEX"

        # Compare 0050, 2330, and newly added 6488
        cmp_res = client.get(f"/api/v1/market/compare?symbols=0050,2330,{test_sym}")
        assert cmp_res.status_code == 200
        cmp_json = cmp_res.json()
        assert cmp_json["symbols"] == ["0050", "2330", test_sym]
        assert len(cmp_json["items"]) == 3
        assert len(cmp_json["curves"]) > 20
        item_6488 = next(x for x in cmp_json["items"] if x["symbol"] == test_sym)
        assert item_6488["composite_factor_score"] is not None
        assert item_6488["action_signal"] is not None

        # Remove custom stock
        del_res = client.delete(f"/api/v1/instruments/{test_sym}")
        assert del_res.status_code == 200
    finally:
        with SessionLocal() as db:
            for tbl in (
                DailyBarORM,
                QuoteSnapshotORM,
                PredictionSnapshotORM,
                FactorSnapshotORM,
                TechnicalSnapshotORM,
                ActionSignalORM,
                WalkForwardBacktestORM,
                InstrumentORM,
            ):
                db.execute(delete(tbl).where(tbl.symbol == test_sym))
            db.commit()
