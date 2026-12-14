from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_assistant_source_citations_and_quant_screener_intent() -> None:
    # 1. Single stock diagnosis includes Perplexity-style structured source_citations linking to snapshot/verification
    r_diag = client.post(
        "/api/v1/assistant/ask",
        json={"question": "2330 台積電現在建議買入還是觀望？防守支撐在哪？"},
    )
    assert r_diag.status_code == 200
    d_diag = r_diag.json()
    assert d_diag["intent"] == "SINGLE_STOCK_DIAGNOSIS"
    assert "source_citations" in d_diag
    assert len(d_diag["source_citations"]) >= 2
    hrefs = [c["href"] for c in d_diag["source_citations"]]
    assert any(h.startswith("/snapshot/") or h.startswith("/verification") for h in hrefs)

    # 2. Natural-language quantitative screener intent (QUANT_SCREENER)
    r_scr = client.post(
        "/api/v1/assistant/ask",
        json={"question": "篩選目前偏多且八因子分數領先的台股與低費率 ETF"},
    )
    assert r_scr.status_code == 200
    d_scr = r_scr.json()
    assert d_scr["intent"] == "QUANT_SCREENER"
    assert len(d_scr["metric_cards"]) >= 3
    assert len(d_scr["bullet_points"]) >= 3
    assert len(d_scr["source_citations"]) >= 1

    # 3. Low-volatility / ETF screener variation
    r_etf = client.post(
        "/api/v1/assistant/ask",
        json={"question": "篩選低費率ETF並列出內扣費用率"},
    )
    assert r_etf.status_code == 200
    assert r_etf.json()["intent"] == "QUANT_SCREENER"


def test_zero_account_6code_cross_device_sync_roundtrip() -> None:
    # 1. Push without sync_code -> generates a clean 6-char uppercase code
    r_push1 = client.post(
        "/api/v1/sync/push",
        json={
            "watchlist": ["0050", "2330", "006208", "2454"],
            "alert_prefs": {
                "frequency": "HOURLY",
                "minSeverity": "HIGH",
                "timeWindow": "MARKET_HOURS",
                "mutedKeys": ["k1"],
                "browserNotifyEnabled": True,
                "maliciousExtraKey": "ignored",
            },
            "last_visited_iso": "2026-12-07T10:00:00Z",
        },
    )
    assert r_push1.status_code == 200
    d_push1 = r_push1.json()
    code = d_push1["sync_code"]
    assert len(code) == 6
    assert code.isalnum() and code.isupper()
    assert d_push1["watchlist"] == ["0050", "2330", "006208", "2454"]

    # 2. Pull from another device using that 6-char code
    r_pull1 = client.get(f"/api/v1/sync/pull/{code.lower()}")
    assert r_pull1.status_code == 200
    d_pull1 = r_pull1.json()
    assert d_pull1["sync_code"] == code
    assert d_pull1["watchlist"] == ["0050", "2330", "006208", "2454"]
    assert d_pull1["alert_prefs"]["minSeverity"] == "HIGH"
    assert d_pull1["alert_prefs"]["browserNotifyEnabled"] is True
    assert "maliciousExtraKey" not in d_pull1["alert_prefs"]

    # 3. Update existing sync_code with modified watchlist
    r_push2 = client.post(
        "/api/v1/sync/push",
        json={
            "sync_code": code,
            "watchlist": ["0050", "00981A"],
            "alert_prefs": {"minSeverity": "MEDIUM"},
        },
    )
    assert r_push2.status_code == 200
    assert r_push2.json()["sync_code"] == code

    r_pull2 = client.get(f"/api/v1/sync/pull/{code}")
    assert r_pull2.status_code == 200
    assert r_pull2.json()["watchlist"] == ["0050", "00981A"]

    # 4. Unknown valid-format 6-char code returns 404, invalid format returns 400
    r_404 = client.get("/api/v1/sync/pull/ZZZZ99")
    assert r_404.status_code == 404
    r_400 = client.get("/api/v1/sync/pull/ab")
    assert r_400.status_code == 400


def test_self_healing_quotes_and_forecasts_never_return_empty_when_bars_exist() -> None:
    from sqlalchemy import delete
    from app.db.database import SessionLocal
    from app.db.models import PredictionSnapshotORM, QuoteSnapshotORM
    from app.services.market_ingestion import log_lineage

    # 1. Verify >380-char TWSE MIS batch URL logs cleanly without VARCHAR(255) overflow
    with SessionLocal() as db:
        long_url = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=" + "|".join(
            [f"tse_{1000 + i}.tw" for i in range(30)]
        )
        assert len(long_url) > 380
        log_lineage(
            db,
            job_name="mis_batch_quotes_test",
            source_name="TWSE MIS Batch Snapshot",
            endpoint=long_url,
            symbol_scope="30_SYMBOLS",
            record_count=30,
        )
        db.commit()

        # Simulate Neon cold state where DailyBarORM exists but QuoteSnapshotORM & 0050 predictions are empty
        db.execute(delete(QuoteSnapshotORM).where(QuoteSnapshotORM.symbol == "0050"))
        db.execute(delete(PredictionSnapshotORM).where(PredictionSnapshotORM.symbol == "0050"))
        db.commit()

    # 2. Requesting /market/chart/0050?refresh=1 must self-heal quote + 5D forecast in <1s and disable CDN caching
    r_chart = client.get("/api/v1/market/chart/0050?timeframe=6M&lite=1&refresh=1")
    assert r_chart.status_code == 200
    assert "no-store" in r_chart.headers.get("cache-control", "")
    d_chart = r_chart.json()
    assert d_chart["quote"] is not None
    assert d_chart["quote"]["price"] > 0
    assert len(d_chart["forecasts"]) >= 3
    assert any(f["horizon"] == "5D" for f in d_chart["forecasts"])

    # 3. Requesting /market/overview?refresh=1 must return >= 15 tracked quotes
    r_ov = client.get("/api/v1/market/overview?refresh=1")
    assert r_ov.status_code == 200
    d_ov = r_ov.json()
    assert d_ov["breadth_meta"]["tracked_count"] >= 15


def test_monotonic_quote_timestamp_guard_never_reverts_to_older_daily_bar(monkeypatch) -> None:
    from app.db.database import SessionLocal
    from app.db.models import QuoteSnapshotORM
    from app.services import market_ingestion

    with SessionLocal() as db:
        snap = db.get(QuoteSnapshotORM, "0050")
        assert snap is not None
        orig_price = snap.price
        orig_time = snap.market_time_iso
        orig_src = snap.source_name
        try:
            snap.price = 99.88
            snap.market_time_iso = "2099-12-31 13:25:00"
            snap.source_name = "TWSE MIS Snapshot"
            db.commit()

            # Simulate transient outage of BOTH TWSE MIS and Yahoo Intraday 5m stream
            monkeypatch.setattr(
                market_ingestion,
                "_http_get_text",
                lambda *args, **kwargs: (_ for _ in ()).throw(TimeoutError("simulated outage")),
            )
            market_ingestion.ingest_twse_live_quotes_and_etf_nav(db)

            after = db.get(QuoteSnapshotORM, "0050")
            assert after is not None
            assert after.market_time_iso == "2099-12-31 13:25:00"
            assert after.price == 99.88
        finally:
            restore = db.get(QuoteSnapshotORM, "0050")
            if restore is not None:
                restore.price = orig_price
                restore.market_time_iso = orig_time
                restore.source_name = orig_src
                db.commit()


def test_portfolio_look_through_xray_and_covariance_5d_var() -> None:
    res = client.post(
        "/api/v1/portfolio/xray",
        json={
            "capital_ntd": 1_000_000,
            "allocations": [
                {"symbol": "0050", "weight_pct": 40},
                {"symbol": "006208", "weight_pct": 20},
                {"symbol": "2330", "weight_pct": 20},
                {"symbol": "00878", "weight_pct": 20},
            ],
        },
    )
    assert res.status_code == 200
    d = res.json()
    assert d["holdings_count"] == 4
    assert d["weighted_expense_ratio_pct"] > 0
    # 0050 (40% * 57.2% = 22.88%) + 006208 (20% * 57.0% = 11.4%) + 2330 direct (20%) => > 54% TSMC exposure!
    tsmc = next(c for c in d["top_look_through_constituents"] if c["symbol"] == "2330")
    assert tsmc["effective_weight_pct"] > 50.0
    assert tsmc["is_overlaps_multiple"] is True
    fc = d["forecast_5d"]
    assert fc["p10_return_pct"] <= fc["center_return_pct"] <= fc["p90_return_pct"]
    assert fc["diversification_risk_reduction_pct"] >= 0.0
    assert any("高度集中" in msg for msg in d["diagnostic_alerts_zh"])


def test_admin_auth_status_never_leaks_secret(monkeypatch) -> None:
    monkeypatch.delenv("TWMI_ADMIN_TOKEN", raising=False)
    r1 = client.get("/api/v1/admin/auth-status")
    assert r1.status_code == 200
    assert r1.json()["admin_token_required"] is False

    monkeypatch.setenv("TWMI_ADMIN_TOKEN", "top-secret-xyz-888")
    r2 = client.get("/api/v1/admin/auth-status")
    assert r2.status_code == 200
    assert r2.json()["admin_token_required"] is True
    assert "top-secret-xyz-888" not in r2.text


def test_public_live_scorecard_strictly_live_ledger() -> None:
    r_sc = client.get("/api/v1/verification/public-scorecard")
    assert r_sc.status_code == 200
    sc = r_sc.json()
    assert sc["record_origin"] == "LIVE_FORMAL_LEDGER"
    assert isinstance(sc["reconciled_count"], int)
    assert len(sc["by_horizon"]) == 5
    if sc["reconciled_count"] == 0:
        assert sc["direction_hit_rate_pct"] is None
        assert sc["interval_coverage_pct"] is None
    else:
        assert 0.0 <= sc["direction_hit_rate_pct"] <= 100.0
        assert 0.0 <= sc["interval_coverage_pct"] <= 100.0

    r_rep = client.get("/api/v1/predictions/featured-replays")
    assert r_rep.status_code == 200
    assert r_rep.json()["live_scorecard"]["record_origin"] == "LIVE_FORMAL_LEDGER"




