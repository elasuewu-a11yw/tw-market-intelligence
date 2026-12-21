from __future__ import annotations

import json
import pytest
from fastapi.testclient import TestClient

from app.core.security import reset_rate_limiter
from app.db.database import SessionLocal
from app.db.models import DeviceSyncProfileORM, PredictionSnapshotORM
from app.main import app
from sqlalchemy import func, select

client = TestClient(app)


def test_p0_3_4_version_build_id_headers_and_10_unified_states() -> None:
    res = client.get("/api/v1/system/version")
    assert res.status_code == 200
    d = res.json()
    assert d["release_version"] == "3.5.0"
    assert len(d["build_id"]) >= 6
    assert d["sw_cache_version"] == "twmi-pwa-v3.5"
    assert d["swr_schema_version"] == "twmi_swr_v10"
    assert len(d["unified_data_states"]) == 10

    # Every HTTP response carries X-TWMI-Build-Id & X-TWMI-Release headers
    assert res.headers.get("x-twmi-build-id") == d["build_id"]
    assert res.headers.get("x-twmi-release") == "3.5.0"
    assert "frame-ancestors 'none'" in (res.headers.get("content-security-policy") or "")


def test_p0_3_2_never_uses_purchase_cost_as_live_market_price() -> None:
    """
    P0 3.2: When an unquoted symbol has no QuoteSnapshotORM and no DailyBarORM,
    the backend MUST NOT substitute purchase cost (`avgCost = 555.0`) as current market price!
    """
    res = client.post(
        "/api/v1/portfolio/shock-simulator",
        json={
            "scenario_code": "TARIFF_CHIP_RESTRICTION",
            "positions": [
                {"symbol": "0050", "shares": 1000, "avgCost": 88.5},
                {"symbol": "9999UNQUOTED", "shares": 1000, "avgCost": 555.0},
            ],
        },
    )
    assert res.status_code == 200
    d = res.json()
    assert d["unpriced_positions_count"] == 1
    unq = next(p for p in d["positions"] if p["symbol"] == "9999UNQUOTED")
    assert unq["quote_available"] is False
    assert unq["current_value_ntd"] is None
    assert unq["shock_ntd"] is None

    priced = next(p for p in d["positions"] if p["symbol"] == "0050")
    assert priced["quote_available"] is True
    assert priced["current_value_ntd"] is not None
    # Portfolio total strictly equals only the priced 0050 position (never adds 1000 * 555.0 = 555,000!)
    assert d["portfolio_value_ntd"] == priced["current_value_ntd"]


def test_p0_3_5_sync_high_entropy_secret_pairing_expiry_revocation_and_deletion() -> None:
    reset_rate_limiter()

    # 1. Create a profile containing personal holdings -> mints 256-bit sync_secret & stores ONLY PBKDF2 hash
    r_create = client.post(
        "/api/v1/sync/push",
        json={
            "watchlist": ["0050", "2330"],
            "alert_prefs": {
                "holdings_ledger": [{"symbol": "2330", "shares": 500, "avgCost": 950.0}],
            },
        },
    )
    assert r_create.status_code == 200
    dc = r_create.json()
    code = dc["sync_code"]
    owner_secret = dc["sync_secret"]
    assert owner_secret.startswith("twmi_sec_")
    assert len(owner_secret) >= 48
    assert dc["pairing_ttl_seconds"] > 800

    # Verify DB never stores plaintext owner_secret
    with SessionLocal() as db:
        row = db.get(DeviceSyncProfileORM, code)
        assert row is not None
        assert owner_secret not in (row.alert_prefs_json or "")

    # 2. Unauthorized overwrite attempt with ONLY the 6-char code (no secret) MUST fail with 403!
    r_unauth_push = client.post(
        "/api/v1/sync/push",
        json={
            "sync_code": code,
            "watchlist": ["2002"],
            "alert_prefs": {"holdings_ledger": []},
        },
    )
    assert r_unauth_push.status_code == 403
    assert r_unauth_push.json()["detail"]["code"] == "SYNC_SECRET_REQUIRED"

    # 3. Wrong secret overwrite MUST fail with 403!
    r_bad_push = client.post(
        "/api/v1/sync/push",
        headers={"X-Sync-Secret": "twmi_sec_wrong_secret_token"},
        json={"sync_code": code, "watchlist": ["2002"]},
    )
    assert r_bad_push.status_code == 403
    assert r_bad_push.json()["detail"]["code"] == "SYNC_SECRET_INVALID"

    # 4. Second device pairs within 15-minute window -> receives unique delegated device secret
    r_pair = client.get(f"/api/v1/sync/pull/{code}")
    assert r_pair.status_code == 200
    dp = r_pair.json()
    dev_secret = dp["sync_secret"]
    assert dev_secret.startswith("twmi_dev_")
    assert dev_secret != owner_secret
    assert "_sec_meta" not in dp["alert_prefs"]
    assert dp["alert_prefs"]["holdings_ledger"][0]["symbol"] == "2330"

    # 5. Owner revokes delegated devices & closes short-code pairing window immediately
    r_rev = client.post(
        f"/api/v1/sync/revoke-devices/{code}",
        headers={"X-Sync-Secret": owner_secret},
    )
    assert r_rev.status_code == 200

    # Now 6-char short code alone is EXPIRED (403 SYNC_CODE_EXPIRED)!
    r_expired = client.get(f"/api/v1/sync/pull/{code}")
    assert r_expired.status_code == 403
    assert r_expired.json()["detail"]["code"] == "SYNC_CODE_EXPIRED"

    # Revoked Device B token is ALSO rejected (403 SYNC_SECRET_INVALID)!
    r_revoked_dev = client.get(
        f"/api/v1/sync/pull/{code}",
        headers={"X-Sync-Secret": dev_secret},
    )
    assert r_revoked_dev.status_code == 403

    # Owner secret STILL works seamlessly!
    r_owner_ok = client.get(
        f"/api/v1/sync/pull/{code}",
        headers={"X-Sync-Secret": owner_secret},
    )
    assert r_owner_ok.status_code == 200

    # 6. Cloud data deletion requires valid secret
    r_del_unauth = client.delete(f"/api/v1/sync/profile/{code}")
    assert r_del_unauth.status_code == 403

    r_del_ok = client.delete(
        f"/api/v1/sync/profile/{code}",
        headers={"X-Sync-Secret": owner_secret},
    )
    assert r_del_ok.status_code == 200
    assert client.get(f"/api/v1/sync/pull/{code}").status_code == 404
    reset_rate_limiter()


def test_p0_3_5_sync_brute_force_lockout_and_cloud_ledger_admin_lock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    reset_rate_limiter()
    monkeypatch.setenv("TWMI_SYNC_LOCKOUT_FAILURES", "4")
    try:
        for _ in range(4):
            r_miss = client.get("/api/v1/sync/pull/NOPE99")
            assert r_miss.status_code == 404
        # 5th attempt from same IP is locked out by brute-force guard!
        r_locked = client.get("/api/v1/sync/pull/NOPE99")
        assert r_locked.status_code == 429
        assert r_locked.json()["code"] == "SYNC_BRUTE_FORCE_LOCKED"
    finally:
        reset_rate_limiter()

    # Simulate persistent public cloud DB without TWMI_ADMIN_TOKEN -> formal ledger & model rollback locked!
    monkeypatch.delenv("TWMI_ADMIN_TOKEN", raising=False)
    monkeypatch.setenv("TWMI_DATABASE_URL", "postgresql://cloud-sim/neondb")

    r_recomp_blocked = client.post("/api/v1/predictions/recompute")
    assert r_recomp_blocked.status_code == 403
    assert r_recomp_blocked.json()["detail"]["code"] == "CLOUD_ADMIN_LOCK_ACTIVE"

    r_rb_blocked = client.post("/api/v1/models/rollback", json={"horizon": "5D"})
    assert r_rb_blocked.status_code == 403

    # Meanwhile, visitor readonly trial-preview works safely and NEVER writes rows to PredictionSnapshotORM!
    with SessionLocal() as db:
        before_cnt = db.scalar(select(func.count()).select_from(PredictionSnapshotORM)) or 0
    r_trial = client.post("/api/v1/predictions/trial-preview/0050")
    assert r_trial.status_code == 200
    assert r_trial.json()["formal_ledger_modified"] is False
    with SessionLocal() as db:
        after_cnt = db.scalar(select(func.count()).select_from(PredictionSnapshotORM)) or 0
    assert after_cnt == before_cnt
