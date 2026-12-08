from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_p4_watchlist_changes_and_deduplicated_alerts():
    resp = client.get(
        "/api/v1/watchlist/changes",
        params={"symbols": "0050,006208,2330", "horizon": "5D", "since_iso": "2026-01-01T00:00:00+08:00"},
    )
    assert resp.status_code == 200
    data = resp.json()

    assert data["horizon"] == "5D"
    assert isinstance(data["items"], list)
    assert len(data["items"]) >= 1

    # Verify separation of '距離上一批更新' vs '距離我上次查看'
    first = data["items"][0]
    assert first["since_last_batch"]["mode_label_zh"] == "距離上一批更新"
    assert first["since_last_visit"]["mode_label_zh"] == "距離我上次查看"
    assert "has_material_change" in first["since_last_batch"]
    assert "same_target_date" in first["since_last_batch"]
    assert "status_label_zh" in first["since_last_batch"]

    # Alerts must carry unique dedupe_key values
    alerts = data.get("alerts", [])
    dedupe_keys = [a["dedupe_key"] for a in alerts]
    assert len(dedupe_keys) == len(set(dedupe_keys)), "Alerts must be deduplicated by dedupe_key"

    # Morning brief events list must be present (concise <= 5)
    assert isinstance(data.get("morning_brief_events", []), list)
    assert len(data.get("morning_brief_events", [])) <= 5


def test_p5_etf_same_basis_compare_0050_vs_006208():
    resp = client.get("/api/v1/etf/compare", params={"symbol_a": "0050", "symbol_b": "006208"})
    assert resp.status_code == 200
    data = resp.json()

    assert data["etf_a"]["symbol"] == "0050"
    assert data["etf_b"]["symbol"] == "006208"
    assert "含息總報酬率" in data["common_period"]["return_basis_zh"]

    # 0050 and 006208 track the same FTSE Taiwan 50 index -> high top-10 overlap
    assert data["overlap_summary"]["top10_overlap_weight_pct"] >= 65.0
    assert data["overlap_summary"]["shared_top10_count"] >= 8

    # Constituent disclosure date mismatch note must be explicit
    assert isinstance(data["constituents_date_mismatch"], bool)
    assert len(data["constituents_date_note_zh"]) > 10

    # Curves must start from the exact common base 0.0%
    curves = data.get("curves", [])
    if curves:
        assert curves[0]["0050"] == 0.0
        assert curves[0]["006208"] == 0.0


def test_p5_event_propagation_2330_to_etfs_and_three_layers():
    resp = client.get("/api/v1/events/propagation", params={"symbol": "2330", "limit": 8})
    assert resp.status_code == 200
    data = resp.json()

    assert data["focus_symbol"] == "2330"
    etf_exps = data["etf_exposures"]
    exposed_syms = {e["symbol"] for e in etf_exps}
    assert "0050" in exposed_syms
    assert "006208" in exposed_syms
    for e in etf_exps:
        assert e["relation_type"] == "ETF_EXPOSURE"
        assert e["weight_pct"] > 0
        assert e["constituents_as_of_date"]

    timeline = data["timeline"]
    assert len(timeline) >= 1
    ev = timeline[0]
    # Strictly separated 3 layers
    assert ev["observed_market"]["layer_label_zh"] == "已發生行情"
    assert ev["model_output_change"]["layer_label_zh"] == "模型輸出變化"
    assert "研究推論" in ev["inference"]["layer_label_zh"]

    rel_types = {link["relation_type"] for link in ev["relation_links"]}
    assert "DIRECT" in rel_types
    assert "ETF_EXPOSURE" in rel_types


def test_p6_miss_replay_case_and_strict_live_ledger_isolation():
    # Miss replay case must be accessible via stable public URL and honestly marked
    resp_miss = client.get("/api/v1/predictions/snapshot/replay-0050-5d-miss")
    assert resp_miss.status_code == 200
    miss_data = resp_miss.json()
    snap = miss_data["snapshot"]

    assert snap["public_id"] == "replay-0050-5d-miss"
    assert miss_data["record_origin"] == "HISTORICAL_OOS_RECONSTRUCTED"
    assert miss_data["verification"]["is_within_interval"] is False

    # Standard OOS replay must also be accessible via stable URL and featured-replays
    resp_oos = client.get("/api/v1/predictions/snapshot/replay-0050-5d-oos")
    assert resp_oos.status_code == 200
    assert resp_oos.json()["record_origin"] == "HISTORICAL_OOS_RECONSTRUCTED"

    resp_feat = client.get("/api/v1/predictions/featured-replays")
    assert resp_feat.status_code == 200
    assert resp_feat.json()["reconstructed_0050_5d"]["public_id"] == "replay-0050-5d-oos"

    # Formal live ledger MUST NOT include reconstructed replays
    resp_ledger = client.get("/api/v1/predictions/ledger", params={"symbol": "0050", "limit": 200})
    assert resp_ledger.status_code == 200
    ledger_ids = {item["public_id"] for item in resp_ledger.json()["items"]}
    assert "replay-0050-5d-oos" not in ledger_ids
    assert "replay-0050-5d-miss" not in ledger_ids


def test_speed_pass2_lite_chart_and_edge_cache_headers():
    resp = client.get("/api/v1/market/chart/0050", params={"timeframe": "6M", "lite": 1})
    assert resp.status_code == 200
    cc = resp.headers.get("cache-control", "")
    assert "s-maxage=" in cc
    assert "stale-while-revalidate=" in cc

    data = resp.json()
    assert len(data["series"]) <= max(100, data["visible_bars"] + 60)
    assert data.get("benchmark_taiex", []) == []


def test_postgres_url_normalization_and_storage_telemetry():
    from app.db.database import DEFAULT_DB_URL, normalize_database_url

    assert normalize_database_url("") == DEFAULT_DB_URL
    assert normalize_database_url("  postgres://user:pass@ep-cool.aws.neon.tech/neondb?sslmode=require  ") == (
        "postgresql+psycopg2://user:pass@ep-cool.aws.neon.tech/neondb?sslmode=require"
    )
    assert normalize_database_url("psql 'postgresql://u:p@host.neon.tech/db?sslmode=require'") == (
        "postgresql+psycopg2://u:p@host.neon.tech/db?sslmode=require"
    )

    resp_h = client.get("/api/v1/health")
    assert resp_h.status_code == 200
    storage = resp_h.json()["storage"]
    assert storage["engine"] in ("sqlite", "postgresql")
    assert isinstance(storage["is_persistent_cloud_db"], bool)

