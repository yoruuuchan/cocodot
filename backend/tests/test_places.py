# SPDX-License-Identifier: AGPL-3.0-only
import sqlite3

import pytest
from conftest import API, PASSWORD, new_place
from fastapi.testclient import TestClient
from urbex.app import create_app
from urbex.coordinates import distance_meters, to_amap, to_wgs84
from urbex.models import Wgs84


def test_minimal_place_survives_missing_map_and_failed_enrichment(client, settings):
    point = {"lng": 106.5678, "lat": 29.5502, "coordinateSystem": "WGS84"}
    reverse = client.get(f"{API}/map/reverse-geocode", params=point)
    assert reverse.status_code == 503
    assert reverse.json()["error"]["code"] == "MAP_NOT_CONFIGURED"
    extract = client.post(f"{API}/links/extract", json={"text": "仅有分享文字"}).json()
    assert extract == {"link": None, "fallbackNote": "仅有分享文字"}
    place = new_place(client)
    assert place["coordinate"] == point
    assert place["amapCoordinate"]["coordinateSystem"] == "GCJ02"
    assert place["status"] == "want_to_go" and place["accessStatus"] == "unknown"
    assert place["address"] is None and place["images"] == [] and place["links"] == []

    with TestClient(create_app(settings)) as restarted:
        restarted.post(f"{API}/auth/login", json={"password": PASSWORD}).raise_for_status()
        assert restarted.get(f"{API}/places/{place['id']}").json() == place


def test_amap_pins_are_stored_once_as_wgs84(client, settings):
    original = Wgs84(lng=106.5678, lat=29.5502, coordinate_system="WGS84")
    amap = to_amap(original)
    assert amap.lng != original.lng and amap.lat != original.lat
    place = new_place(client, lng=amap.lng, lat=amap.lat, system="GCJ02")
    assert place["amapCoordinate"]["lng"] == pytest.approx(amap.lng, abs=1e-8)
    assert place["coordinate"]["lat"] == pytest.approx(original.lat, abs=1e-8)
    with sqlite3.connect(settings.data_dir / "places.sqlite3") as connection:
        lng, lat, system = connection.execute(
            "SELECT lng, lat, coordinate_system FROM places"
        ).fetchone()
    assert system == "WGS84"
    assert distance_meters(original, Wgs84(lng=lng, lat=lat, coordinate_system=system)) < 0.1
    london = Wgs84(lng=-0.12, lat=51.5, coordinate_system="WGS84")
    assert to_wgs84(to_amap(london)) == london


@pytest.mark.parametrize(
    "body",
    [
        {"name": "  "},
        {"coordinate": {"lng": 181, "lat": 29.5, "coordinateSystem": "WGS84"}},
        {"coordinate": {"lng": 106, "lat": 29.5}},
        {"coordinate": {"lng": True, "lat": 29.5, "coordinateSystem": "WGS84"}},
        {"links": [{"url": "javascript:alert(1)"}]},
        {"accessInfoDate": "2026-02-29"},
    ],
)
def test_write_validation(client, body):
    place = new_place(client)
    assert (
        client.patch(f"{API}/places/{place['id']}", json=body).json()["error"]["code"]
        == "VALIDATION_ERROR"
    )


def test_partial_edit_empty_patch_and_nullable_fields(client):
    place = new_place(
        client,
        address="沿江步道",
        category="自定义类型",
        tags=["日落", "日落"],
        accessStatus="allowed",
        accessInfoDate="2024-08",
        note="现场备注",
    )
    path = f"{API}/places/{place['id']}"
    assert client.patch(path, json={}).json() == place
    assert client.patch(path, json={"name": None}).status_code == 422
    assert client.patch(path, json={"coordinate": None}).status_code == 422
    edited = (
        client.patch(
            path,
            json={
                "status": "visited",
                "note": None,
                "links": [{"url": "https://example.com/info"}],
                "coordinate": {"lng": 105.2, "lat": 28.5, "coordinateSystem": "WGS84"},
            },
        )
        .raise_for_status()
        .json()
    )
    assert edited["tags"] == ["日落"] and edited["status"] == "visited" and edited["note"] is None
    assert edited["accessInfoDate"] == "2024-08" and edited["coordinate"]["lng"] == 105.2
    reset = client.patch(path, json={"accessStatus": "unknown", "tags": [], "links": []}).json()
    assert reset["accessInfoDate"] is None and reset["links"] == [] and reset["tags"] == []


def test_local_search_and_filters_constrain_the_same_map_list(client):
    a = new_place(
        client, "桥南", tags=["摄影", "夜景"], category="私有类型", note="类似 100% 的备注"
    )
    b = new_place(
        client, "桥北", address="摄影馆路", status="visited", accessStatus="allowed", tags=["步行"]
    )
    c = new_place(
        client,
        "风车",
        transportNote="有夜景",
        category="废墟",
        tags=["摄影"],
        accessStatus="blocked",
    )
    path = f"{API}/places"
    assert {item["id"] for item in client.get(path, params={"q": "摄影"}).json()["items"]} == {
        a["id"],
        b["id"],
        c["id"],
    }
    matches = client.get(
        path,
        params=[
            ("status", "visited"),
            ("status", "want_to_go"),
            ("tag", "摄影"),
            ("accessStatus", "blocked"),
            ("q", "夜景"),
        ],
    ).json()
    assert [item["id"] for item in matches["items"]] == [c["id"]]
    assert [item["id"] for item in client.get(path, params={"q": "%"}).json()["items"]] == [a["id"]]
    filters = client.get(f"{path}/filters").json()
    assert "私有类型" in filters["categories"] and set(filters["tags"]) == {"摄影", "夜景", "步行"}


def test_nearby_and_duplicates_are_sorted_and_only_advisory(client):
    first = new_place(client)
    second = new_place(client, "邻居", lng=106.5686)
    farther = new_place(client, "稍远", lng=106.5728)
    nearby = client.get(f"{API}/places/{first['id']}/nearby").raise_for_status().json()
    assert [item["id"] for item in nearby["items"]] == [second["id"], farther["id"]]
    assert 50 < nearby["items"][0]["distanceMeters"] < 120
    params = first["coordinate"]
    duplicates = client.get(f"{API}/places/duplicates", params=params).raise_for_status().json()
    assert duplicates["radiusMeters"] == 250
    assert [item["id"] for item in duplicates["items"]] == [first["id"], second["id"]]
    smaller = client.get(f"{API}/places/duplicates", params={**params, "radiusMeters": 5}).json()
    assert smaller["radiusMeters"] == 5 and [item["id"] for item in smaller["items"]] == [
        first["id"]
    ]
    assert new_place(client)["id"] != first["id"]


def test_basket_order_and_soft_delete_undo(client):
    first = new_place(client)["id"]
    second = new_place(client, "第二个")["id"]
    client.put(f"{API}/basket/{second}").raise_for_status()
    client.put(f"{API}/basket/{first}").raise_for_status()
    assert client.put(f"{API}/basket/{second}").json()["count"] == 2
    path = f"{API}/places/{second}"
    assert client.delete(path).status_code == 204
    assert client.delete(path).status_code == 204
    assert client.get(path).status_code == 404
    assert [item["id"] for item in client.get(f"{API}/places").json()["items"]] == [first]
    assert client.get(f"{API}/basket").json()["count"] == 1
    client.post(f"{path}/restore").raise_for_status()
    assert [item["id"] for item in client.get(f"{API}/basket").json()["items"]] == [second, first]
    assert client.delete(f"{API}/basket/{second}").json()["count"] == 1
    assert client.delete(f"{API}/basket/{second}").json()["count"] == 1


def test_share_link_parsing_preserves_balanced_urls(client):
    response = client.post(
        f"{API}/links/extract",
        json={
            "text": "看看【分享标题】 https://example.com/article_(one)，第二个 https://example.org"
        },
    )
    assert response.json() == {
        "link": {"url": "https://example.com/article_(one)", "title": "分享标题"},
        "fallbackNote": None,
    }
