# SPDX-License-Identifier: AGPL-3.0-only
from conftest import API
from fastapi.testclient import TestClient
from urbex.app import create_app

INDEX = "<!doctype html><title>Frontend test</title>"
DOWNLOAD_INDEX = "<!doctype html><title>CocoDot Android download</title>"
HTML = {"Accept": "text/html"}


def test_frontend_dist_serves_the_spa_and_leaves_api_and_sdk_routes_available(settings):
    dist = settings.frontend_dist
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text(INDEX, encoding="utf-8")
    (dist / "assets" / "app-test.js").write_text("export {};", encoding="utf-8")
    (dist / ".env").write_text("TEST_SECRET=fixture", encoding="utf-8")

    with TestClient(create_app(settings)) as client:
        home = client.get("/")
        assert home.status_code == 200 and home.text == INDEX
        assert home.headers["cache-control"] == "no-cache"
        assert home.headers["X-Frame-Options"] == "DENY"
        assert home.headers["Referrer-Policy"] == "strict-origin-when-cross-origin"
        assert client.get("/settings/appearance", headers=HTML).text == INDEX
        assert client.head("/settings/appearance", headers=HTML).status_code == 200

        asset = client.get("/assets/app-test.js")
        assert asset.text == "export {};" and "javascript" in asset.headers["content-type"]
        assert asset.headers["x-content-type-options"] == "nosniff"
        for path in ("/assets/missing", "/fonts/missing.woff2", "/.env", "/api/unknown"):
            assert client.get(path, headers=HTML).status_code == 404
        assert client.get("/missing", headers={"Accept": "application/json"}).status_code == 404

        assert client.get(f"{API}/health", headers=HTML).json() == {"status": "ok"}
        assert client.get(f"{API}/places", headers=HTML).status_code == 401
        assert client.get("/_AMapService/v3/log/init", headers=HTML).status_code == 401
        assert client.get(f"{API}/airspace/dji-zones", headers=HTML).status_code == 404
        assert client.get("/openapi.json").json()["openapi"].startswith("3.1.")


def test_backend_starts_before_the_frontend_is_built(client):
    assert client.get("/").status_code == 404
    assert client.get(f"{API}/health").json() == {"status": "ok"}


def test_download_urls_serve_the_download_page_and_fresh_manifest(settings):
    dist = settings.frontend_dist
    download = dist / "download"
    download.mkdir(parents=True)
    (dist / "index.html").write_text(INDEX, encoding="utf-8")
    (download / "index.html").write_text(DOWNLOAD_INDEX, encoding="utf-8")
    (download / "release-manifest.json").write_text('{"version": "1.3.0"}', encoding="utf-8")

    with TestClient(create_app(settings)) as client:
        canonical = client.get("/download?wechat=1", headers=HTML)
        assert canonical.url.path == "/download/"
        assert canonical.url.params["wechat"] == "1"
        for page in (canonical, client.get("/download/"), client.get("/download/index.html")):
            assert page.status_code == 200 and page.text == DOWNLOAD_INDEX
            assert page.headers["content-type"].startswith("text/html")
            assert page.headers["cache-control"] == "no-cache"

        manifest = client.get("/download/release-manifest.json", headers=HTML)
        assert manifest.status_code == 200 and manifest.json() == {"version": "1.3.0"}
        assert manifest.headers["content-type"].startswith("application/json")
        assert manifest.headers["cache-control"] == "no-cache"
        revalidated = client.get(
            "/download/release-manifest.json",
            headers={"If-None-Match": manifest.headers["etag"]},
        )
        assert revalidated.status_code == 304
        assert revalidated.headers["cache-control"] == "no-cache"


def test_missing_download_files_do_not_fall_back_to_the_spa(settings):
    dist = settings.frontend_dist
    (dist / "download").mkdir(parents=True)
    (dist / "index.html").write_text(INDEX, encoding="utf-8")

    with TestClient(create_app(settings)) as client:
        for path in ("/download", "/download/", "/download/index.html", "/download/missing"):
            assert client.get(path, headers=HTML).status_code == 404


def test_airspace_endpoint_is_gone_for_signed_in_users(client):
    response = client.get(f"{API}/airspace/dji-zones")
    assert response.status_code == 404 and response.json()["error"]["code"] == "NOT_FOUND"
