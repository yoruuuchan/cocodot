# SPDX-License-Identifier: AGPL-3.0-only
import pytest
from fastapi.testclient import TestClient
from urbex.app import create_app
from urbex.config import DEFAULT_APP_ORIGINS, Settings

PASSWORD = "test-password-only"
API = "/api/v1"


@pytest.fixture
def settings(tmp_path):
    return Settings(
        _env_file=None,
        data_dir=tmp_path / "library",
        frontend_dist=tmp_path / "frontend-dist",
        public_demo=False,
        site_password=PASSWORD,
        session_secret="test-secret-is-only-for-automated-tests",
        cookie_secure=False,
        web_origin="",
        allowed_app_origins=DEFAULT_APP_ORIGINS,
        amap_js_key="",
        amap_js_security_code="",
        amap_web_service_key="",
        amap_web_service_private_key="",
        resend_api_key="",
        resend_from="",
        feedback_to="",
        ai_base_url="",
        ai_api_key="",
        ai_model="",
        duplicate_radius_meters=250,
        backup_max_mib=16,
    )


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings)) as session:
        session.post(f"{API}/auth/login", json={"password": PASSWORD}).raise_for_status()
        yield session


def new_place(client, name="测试地点", *, lng=106.5678, lat=29.5502, system="WGS84", **kwargs):
    response = client.post(
        f"{API}/places",
        json={
            "name": name,
            "coordinate": {"lng": lng, "lat": lat, "coordinateSystem": system},
            **kwargs,
        },
    )
    return response.raise_for_status().json()
