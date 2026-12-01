from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.security import reset_rate_limiter
from app.main import app

client = TestClient(app)


def test_http_security_headers_attached() -> None:
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    assert res.headers.get("x-content-type-options") == "nosniff"
    assert res.headers.get("x-frame-options") == "DENY"
    assert "strict-origin" in (res.headers.get("referrer-policy") or "")


def test_optional_admin_token_guard_blocks_unauthorized_mutations(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    reset_rate_limiter()
    monkeypatch.setenv("TWMI_ADMIN_TOKEN", "prod-secret-token-999")

    # Without X-Admin-Token -> 401
    r_unauth = client.post("/api/v1/models/rollback", json={"horizon": "5D"})
    assert r_unauth.status_code == 401
    assert r_unauth.json()["detail"]["code"] == "ADMIN_TOKEN_REQUIRED"

    # Wrong token -> 401
    r_wrong = client.post(
        "/api/v1/models/rollback",
        json={"horizon": "5D"},
        headers={"X-Admin-Token": "wrong-token"},
    )
    assert r_wrong.status_code == 401

    # Correct token -> 200
    r_ok = client.post(
        "/api/v1/models/rollback",
        json={"horizon": "5D", "reason": "P11 資安金鑰驗證"},
        headers={"X-Admin-Token": "prod-secret-token-999"},
    )
    assert r_ok.status_code == 200


def test_sliding_window_rate_limiter_blocks_burst_abuse(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    reset_rate_limiter()
    monkeypatch.setenv("TWMI_MUTATION_RATE_LIMIT_PER_MIN", "3")
    try:
        for _ in range(3):
            ok_res = client.post("/api/v1/assistant/ask", json={"question": "0050 現價？"})
            assert ok_res.status_code == 200

        blocked = client.post("/api/v1/assistant/ask", json={"question": "0050 現價？"})
        assert blocked.status_code == 429
        assert blocked.json()["code"] == "RATE_LIMITED"
    finally:
        reset_rate_limiter()


def test_section22_full_system_acceptance_and_sqlite_backup_drill() -> None:
    res = client.get("/api/v1/system/acceptance")
    assert res.status_code == 200
    data = res.json()
    assert data["version"] == "1.0.0"
    assert data["all_passed"] is True
    assert data["passed_count"] == data["total_checks"]
    assert data["backup_drill"]["verified"] is True
    assert data["backup_drill"]["integrity"].lower() == "ok"
