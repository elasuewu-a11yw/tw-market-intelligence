from __future__ import annotations

from fastapi.testclient import TestClient
from app.main import app
from app.services.global_risk_engine import apply_dynamic_global_weights

client = TestClient(app)


def test_dynamic_global_weights_always_sum_to_exact_100() -> None:
    base = (18.0, 18.0, 16.0, 15.0, 11.0, 10.0, 6.0, 6.0)
    for boost in (0.0, 2.5, 6.8, 12.0, 18.0):
        shifted = apply_dynamic_global_weights(base, boost)
        assert len(shifted) == 8
        assert round(sum(shifted), 4) == 100.0
        if boost >= 2.0:
            assert shifted[0] > base[0]
            assert shifted[5] > base[5]
            assert shifted[7] > base[7]


def test_global_situation_radar_and_ablation_study() -> None:
    r = client.get("/api/v1/global/situation-radar")
    assert r.status_code == 200
    d = r.json()
    assert 0.0 <= d["global_risk_index"] <= 100.0
    assert -100.0 <= d["global_direction_bias"] <= 100.0
    assert 1.0 <= d["vol_expansion_mult"] <= 1.35
    assert len(d["pillars"]) == 5
    assert isinstance(d["ablation_studies"], list)
    assert len(d["ablation_studies"]) == 2

    # Also embedded in /market/overview
    r_ov = client.get("/api/v1/market/overview")
    assert r_ov.status_code == 200
    assert "global_situation" in r_ov.json()


def test_longterm_dividend_fill_dca_and_etf_overlap() -> None:
    r_div = client.get("/api/v1/longterm/dividend-fill")
    assert r_div.status_code == 200
    d_div = r_div.json()
    assert isinstance(d_div["leaderboard"], list)
    assert len(d_div["leaderboard"]) >= 10

    r_dca = client.post(
        "/api/v1/longterm/dca-backtest",
        json={"symbol": "0050", "monthly_ntd": 10000, "pay_day": 6, "months": 12},
    )
    assert r_dca.status_code == 200
    d_dca = r_dca.json()
    assert d_dca["symbol"] == "0050"
    if d_dca["status"] == "OK":
        assert d_dca["executions_count"] >= 3
        assert d_dca["total_return_value_ntd"] >= d_dca["price_only_value_ntd"]
        assert len(d_dca["curve"]) == d_dca["executions_count"]

    r_ovl = client.get("/api/v1/longterm/etf-overlap?sym_a=0050&sym_b=006208&capital_ntd=1000000&years=10")
    assert r_ovl.status_code == 200
    d_ovl = r_ovl.json()
    assert d_ovl["status"] == "OK"
    assert d_ovl["top10_overlap_weight_pct"] > 70.0
    assert d_ovl["cheaper_symbol"] == "0050"
    assert d_ovl["fee_difference_ntd"] > 0


def test_public_data_sources_health_live_audit_and_admin_telemetry() -> None:
    r_st = client.get("/api/v1/system/data-sources-health")
    assert r_st.status_code == 200
    d_st = r_st.json()
    assert d_st["overall_status"] in ("OPERATIONAL", "DEGRADED_FALLBACK_ACTIVE")
    assert len(d_st["sources"]) == 5

    r_rev = client.get("/api/v1/verification/live-audit-review")
    assert r_rev.status_code == 200
    d_rev = r_rev.json()
    assert d_rev["record_origin"] == "LIVE_FORMAL_LEDGER"
    assert isinstance(d_rev["calibration_bins"], list)

    r_tel = client.get("/api/v1/admin/telemetry")
    assert r_tel.status_code == 200
    d_tel = r_tel.json()
    assert d_tel["total_requests"] >= 1
    assert "avg_latency_ms" in d_tel
    assert "usage_and_feedback" in d_tel


def test_v3_overview_hub_ledger_integrity_attribution_brief_pk_shock_and_feedback() -> None:
    r_ov = client.get("/api/v1/market/overview")
    assert r_ov.status_code == 200
    d_ov = r_ov.json()
    assert "macro_hub" in d_ov and isinstance(d_ov["macro_hub"], dict)
    assert "^TWII" in d_ov["macro_hub"]
    assert "sector_heatmap" in d_ov and isinstance(d_ov["sector_heatmap"], list)
    assert len(d_ov["sector_heatmap"]) >= 4

    r_int = client.get("/api/v1/verification/ledger-integrity")
    assert r_int.status_code == 200
    d_int = r_int.json()
    assert d_int["chain_verified"] is True
    assert len(d_int["chain_root_sha256"]) == 64

    r_attr = client.get("/api/v1/stock/2330/attribution")
    assert r_attr.status_code == 200
    d_attr = r_attr.json()
    assert d_attr["symbol"] == "2330"
    assert isinstance(d_attr["reasons"], list) and len(d_attr["reasons"]) >= 1

    r_mb = client.get("/api/v1/market/morning-brief?symbols=0050,2330,00878")
    assert r_mb.status_code == 200
    d_mb = r_mb.json()
    assert len(d_mb["watchlist_brief"]) == 3
    assert isinstance(d_mb["anomalies"], list)

    r_pk = client.get("/api/v1/longterm/pk-and-timemachine?sym_a=0050&sym_b=2330&months=12&lump_sum_ntd=100000")
    assert r_pk.status_code == 200
    d_pk = r_pk.json()
    assert d_pk["a"]["symbol"] == "0050"
    assert d_pk["b"]["symbol"] == "2330"

    r_sh = client.post(
        "/api/v1/portfolio/shock-simulator",
        json={
            "scenario_code": "TARIFF_CHIP_RESTRICTION",
            "positions": [
                {"symbol": "0050", "shares": 1000, "avgCost": 90.0},
                {"symbol": "2330", "shares": 200, "avgCost": 950.0},
            ],
        },
    )
    assert r_sh.status_code == 200
    d_sh = r_sh.json()
    assert d_sh["scenario_code"] == "TARIFF_CHIP_RESTRICTION"
    assert len(d_sh["positions"]) == 2

    r_fb = client.post(
        "/api/v1/feedback",
        json={"category": "FEATURE", "page_path": "/", "message": "v3 極光玻璃介面很清晰"},
    )
    assert r_fb.status_code == 200
    assert r_fb.json()["status"].lower() == "ok"

