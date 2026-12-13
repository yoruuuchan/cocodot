# SPDX-License-Identifier: AGPL-3.0-only
import json
from datetime import UTC, datetime, timedelta
from io import BytesIO
from zipfile import ZipFile

from conftest import API, new_place

ORIGIN = {"lng": 106.57, "lat": 29.54, "coordinateSystem": "WGS84"}


def selected(client, **filters):
    response = client.get(f"{API}/places", params=filters).raise_for_status().json()
    return {place["name"] for place in response["items"]}


def test_area_radius_update_and_category_filters_compose(client):
    here = new_place(
        client,
        "近且新",
        lng=106.57,
        lat=29.54,
        city="重庆市",
        district="南岸区",
        category="建筑",
        additionalCategories=["建筑", "摄影点", "摄影点"],
    )
    old = new_place(
        client,
        "近但旧",
        lng=106.5701,
        lat=29.5401,
        city="重庆市",
        district="南岸区",
        category="摄影点",
    )
    new_place(
        client, "远", lng=106.84, lat=29.80, city="重庆市", district="南岸区", category="摄影点"
    )
    new_place(
        client,
        "同名行政区",
        lng=106.5702,
        lat=29.5402,
        city="别的城市",
        district="南岸区",
        category="摄影点",
    )
    assert here["additionalCategories"] == ["摄影点"]
    with client.app.state.store.connect(write=True) as db:
        db.execute(
            "UPDATE places SET updated_at = ? WHERE id = ?",
            (
                (datetime.now(UTC) - timedelta(days=45)).isoformat(),
                old["id"],
            ),
        )
    assert selected(client, category="摄影点", city="重庆市", district="南岸区") == {
        "近且新",
        "近但旧",
        "远",
    }
    assert selected(
        client,
        category="摄影点",
        city="重庆市",
        district="南岸区",
        updatedWithinDays=30,
        centerLng=106.57,
        centerLat=29.54,
        centerCoordinateSystem="WGS84",
        radiusMeters=1000,
    ) == {"近且新"}
    assert client.get(f"{API}/places", params={"radiusMeters": 10}).status_code == 422
    filters = client.get(f"{API}/places/filters").raise_for_status().json()
    assert {"city": "重庆市", "district": "南岸区"} in filters["areas"]
    changed = client.patch(f"{API}/places/{here['id']}", json={"category": "摄影点"}).json()
    assert changed["additionalCategories"] == []


def test_saved_collections_and_departures_use_private_records(client):
    first = new_place(client, "第一处")
    second = new_place(client, "第二处")
    added = (
        client.post(
            f"{API}/collections",
            json={
                "name": "散步",
                "placeIds": [first["id"], first["id"], second["id"]],
            },
        )
        .raise_for_status()
        .json()
    )
    path = f"{API}/collections/{added['id']}"
    assert added["placeIds"] == [first["id"], second["id"]]
    assert selected(client, collectionId=added["id"]) == {"第一处", "第二处"}
    client.delete(f"{API}/places/{second['id']}").raise_for_status()
    assert selected(client, collectionId=added["id"]) == {"第一处"}
    assert client.get(f"{API}/collections").json()[0]["placeIds"] == added["placeIds"]
    assert (
        client.put(path, json={"name": "改名", "placeIds": [first["id"]]}).json()["name"] == "改名"
    )
    assert (
        client.put(
            path,
            json={
                "name": "无效",
                "placeIds": ["00000000-0000-4000-8000-000000000999"],
            },
        ).status_code
        == 422
    )
    assert client.delete(path).status_code == 204
    assert client.get(f"{API}/places/{first['id']}").status_code == 200

    point = (
        client.post(
            f"{API}/departure-points",
            json={
                "name": "集合处",
                "coordinate": {**ORIGIN, "coordinateSystem": "GCJ02"},
            },
        )
        .raise_for_status()
        .json()
    )
    assert point["coordinate"]["coordinateSystem"] == "WGS84"
    assert abs(point["coordinate"]["lng"] - ORIGIN["lng"]) > 0.0001
    point_path = f"{API}/departure-points/{point['id']}"
    assert (
        client.put(point_path, json={"name": "换名字", "coordinate": ORIGIN}).json()["name"]
        == "换名字"
    )
    assert client.get(f"{API}/departure-points").json()[0]["coordinate"] == ORIGIN
    assert client.delete(point_path).status_code == 204


def test_geojson_round_trip_and_atomic_validation(client):
    original = new_place(client, "原有", tags=["步行"], additionalCategories=["夜景"])
    path = f"{API}/geojson"
    export = client.get(path).raise_for_status()
    assert export.headers["content-type"] == "application/geo+json"
    first = export.json()["features"][0]
    assert first["id"] == original["id"]
    assert first["geometry"]["coordinates"] == [
        original["coordinate"]["lng"],
        original["coordinate"]["lat"],
    ]
    assert first["properties"]["additionalCategories"] == ["夜景"]
    remote = {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [108.9, 34.25, 420]},
        "properties": {"title": "外部收藏", "tags": ["外地"], "unknownField": "ignored"},
    }
    collection = {"type": "FeatureCollection", "features": [first, remote]}
    report = client.post(path, json=collection).raise_for_status().json()
    assert report == {"created": 1, "skipped": 1}
    assert client.post(path, json=remote).raise_for_status().json() == {"created": 0, "skipped": 1}
    broken_batch = {
        "type": "FeatureCollection",
        "features": [
            {**remote, "properties": {"name": "本批回滚"}},
            {**remote, "geometry": {"type": "Point", "coordinates": [224, 34.25]}},
        ],
    }
    assert client.post(path, json=broken_batch).status_code == 422
    assert selected(client) == {"原有", "外部收藏"}


def test_geojson_preserves_distinct_ids_at_the_same_location(client):
    path = f"{API}/geojson"
    original = {
        "type": "Feature",
        "id": "70a6d182-defb-4ffe-a573-0ddafd041f66",
        "geometry": {"type": "Point", "coordinates": [106.53, 29.55]},
        "properties": {"name": "同一点", "note": "白天记录"},
    }
    second = {
        **original,
        "id": "70a6d182-defb-4ffe-a573-0ddafd041f67",
        "properties": {"name": "同一点", "note": "夜间记录"},
    }
    unsigned = {
        "type": "Feature",
        "id": 17,
        "geometry": {"type": "Point", "coordinates": [106.54, 29.55]},
        "properties": None,
    }
    batch = {"type": "FeatureCollection", "features": [original, second, unsigned]}
    report = client.post(path, json=batch).raise_for_status().json()
    assert report == {"created": 3, "skipped": 0}
    exported = client.get(path).raise_for_status().json()
    notes = {feature["id"]: feature["properties"]["note"] for feature in exported["features"]}
    assert notes[original["id"]] == "白天记录"
    assert notes[second["id"]] == "夜间记录"

    batch["features"].reverse()
    assert client.post(path, json=batch).raise_for_status().json() == {"created": 0, "skipped": 3}


def test_geojson_export_respects_import_size_limit(client, monkeypatch):
    new_place(client, "验证导出文件体积")
    path = f"{API}/geojson"
    size = len(client.get(path).raise_for_status().content)
    monkeypatch.setattr("urbex.library_api.GEOJSON_UPLOAD_BYTES", size)
    assert client.get(path).status_code == 200
    monkeypatch.setattr("urbex.library_api.GEOJSON_UPLOAD_BYTES", size - 1)
    response = client.get(path)
    assert response.status_code == 413
    assert response.json()["error"]["code"] == "PAYLOAD_TOO_LARGE"


def test_library_backup_v4_restores_and_accepts_v2(client):
    item = new_place(client, "有附加分类", additionalCategories=["摄影点"])
    group = client.post(
        f"{API}/collections", json={"name": "合集", "placeIds": [item["id"]]}
    ).json()
    point = client.post(
        f"{API}/departure-points", json={"name": "出发", "coordinate": ORIGIN}
    ).json()
    exported = client.get(f"{API}/backups/export").raise_for_status().content

    def backup(action, data, **params):
        return client.post(
            f"{API}/backups/{action}", params=params, files={"file": ("backup.zip", data)}
        )

    report = backup("validate", exported).raise_for_status().json()
    assert (report["formatVersion"], report["collections"], report["departurePoints"]) == (4, 1, 1)
    client.delete(f"{API}/collections/{group['id']}").raise_for_status()
    client.delete(f"{API}/departure-points/{point['id']}").raise_for_status()
    backup("restore", exported, sha256=report["sha256"]).raise_for_status()
    assert client.get(f"{API}/collections").json() == [group]
    assert client.get(f"{API}/departure-points").json() == [point]
    assert client.get(f"{API}/places/{item['id']}").json()["additionalCategories"] == ["摄影点"]

    prior = BytesIO()
    with ZipFile(BytesIO(exported)) as source, ZipFile(prior, "w") as old:
        manifest = json.loads(source.read("manifest.json"))
        manifest["formatVersion"] = 2
        contents = json.loads(source.read("data.json"))
        del contents["collections"]
        del contents["departurePoints"]
        del contents["pinnedIds"]
        del contents["savedOrderIds"]
        del contents["places"][0]["additionalCategories"]
        old.writestr("manifest.json", json.dumps(manifest))
        old.writestr("data.json", json.dumps(contents))
        old.writestr("images/", b"")
    legacy = backup("validate", prior.getvalue()).raise_for_status().json()
    assert (legacy["formatVersion"], legacy["collections"], legacy["departurePoints"]) == (2, 0, 0)
    backup("restore", prior.getvalue(), sha256=legacy["sha256"]).raise_for_status()
    assert client.get(f"{API}/collections").json() == []
    assert client.get(f"{API}/places/{item['id']}").json()["additionalCategories"] == []
