import json
import uuid

import pytest
from fastapi.testclient import TestClient

from tidecut.api import create_app

from .auth_helpers import auth_headers
from tidecut.config import Settings

DEV = "device-aaaa-1111"
OTHER = "device-bbbb-2222"
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 100
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 100


@pytest.fixture
def client(tmp_path):
    beaches = tmp_path / "beaches.json"
    beaches.write_text(json.dumps([{"id": "vero", "name": "Vero", "latitude": 27.6, "longitude": -80.3,
                                    "noaa_station": "8722105", "facing": "E"}]))
    settings = Settings(db_path=str(tmp_path / "t.db"), beaches_file=str(beaches), refresh_on_start=False,
                        photos_dir=str(tmp_path / "photos"), max_photo_mb=0.001)  # ~1 KB limit for tests
    with TestClient(create_app(settings)) as c:
        c.photos = tmp_path / "photos"
        yield c


def find(**over):
    body = {"kind": "find", "found_at": "2026-12-01T13:05:00Z", "latitude": 27.6386, "longitude": -80.3561,
            "accuracy_m": 5, "beach_id": "vero", "depth_in": 6, "detector_reading": "VDI 78",
            "notes": "Silver ring", "updated_at": "2026-12-01T13:06:00Z"}
    body.update(over)
    return body


def put(client, fid, body, dev=DEV):
    return client.put(f"/finds/{fid}", json=body, headers=auth_headers(client, dev))


def test_put_and_list(client):
    fid = str(uuid.uuid4())
    r = put(client, fid, find())
    assert r.status_code == 200 and r.json()["has_photo"] is False
    listed = client.get("/finds", headers=auth_headers(client, DEV)).json()
    assert [f["id"] for f in listed] == [fid]
    assert listed[0]["detector_reading"] == "VDI 78"


def test_retried_upload_does_not_duplicate(client):
    fid = str(uuid.uuid4())
    put(client, fid, find())
    put(client, fid, find())
    assert len(client.get("/finds", headers=auth_headers(client, DEV)).json()) == 1


def test_older_update_never_overwrites_newer(client):
    fid = str(uuid.uuid4())
    put(client, fid, find(notes="new", updated_at="2026-12-01T14:00:00Z"))
    r = put(client, fid, find(notes="stale", updated_at="2026-12-01T13:00:00Z"))
    assert r.json()["notes"] == "new"
    r = put(client, fid, find(notes="newer", updated_at="2026-12-01T15:00:00Z"))
    assert r.json()["notes"] == "newer"
    # same instant written with milliseconds (as phones send it) is not "older"
    r = put(client, fid, find(notes="ms", updated_at="2026-12-01T15:00:00.500Z"))
    assert r.json()["notes"] == "ms"


def test_spot_needs_only_location(client):
    body = {"kind": "spot", "found_at": "2026-12-01T13:05:00Z", "latitude": 27.6, "longitude": -80.3,
            "updated_at": "2026-12-01T13:05:00Z"}
    assert put(client, str(uuid.uuid4()), body).status_code == 200


def test_finds_are_private_to_each_account(client):
    put(client, str(uuid.uuid4()), find())
    assert client.get("/finds", headers=auth_headers(client, OTHER)).json() == []


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer nope"}, {"Authorization": "tc_no_bearer"},
                                     {"X-Device-Id": "device-aaaa-1111"}])  # device IDs no longer sign you in
def test_sign_in_required(client, headers):
    assert client.get("/finds", headers=headers).status_code == 401


@pytest.mark.parametrize("over", [
    {"latitude": 91}, {"longitude": -181}, {"kind": "treasure"}, {"depth_in": -1},
    {"found_at": "yesterday"}, {"found_at": "2026-12-01T13:05:00"},  # no time zone
    {"notes": "x" * 5001},
])
def test_invalid_find_rejected(client, over):
    assert put(client, str(uuid.uuid4()), find(**over)).status_code == 422


def test_find_id_must_be_uuid(client):
    assert put(client, "not-a-uuid", find()).status_code == 400


def test_photo_upload_and_download(client):
    fid = str(uuid.uuid4())
    put(client, fid, find())
    r = client.put(f"/finds/{fid}/photo", content=JPEG, headers={**auth_headers(client, DEV), "Content-Type": "image/jpeg"})
    assert r.status_code == 200 and r.json()["bytes"] == len(JPEG)
    assert client.get("/finds", headers=auth_headers(client, DEV)).json()[0]["has_photo"] is True
    got = client.get(f"/finds/{fid}/photo", headers=auth_headers(client, DEV))
    assert got.content == JPEG and got.headers["content-type"] == "image/jpeg"
    # other devices can't fetch it
    assert client.get(f"/finds/{fid}/photo", headers=auth_headers(client, OTHER)).status_code == 404


def test_replacing_photo_with_other_type_removes_old_file(client):
    fid = str(uuid.uuid4())
    put(client, fid, find())
    client.put(f"/finds/{fid}/photo", content=JPEG, headers={**auth_headers(client, DEV), "Content-Type": "image/jpeg"})
    client.put(f"/finds/{fid}/photo", content=PNG, headers={**auth_headers(client, DEV), "Content-Type": "image/png"})
    assert sorted(p.name for p in (client.photos / DEV).iterdir()) == [f"{fid}.png"]


def test_photo_before_find_is_404(client):
    r = client.put(f"/finds/{uuid.uuid4()}/photo", content=JPEG,
                   headers={**auth_headers(client, DEV), "Content-Type": "image/jpeg"})
    assert r.status_code == 404


@pytest.mark.parametrize("ctype,data,status", [
    ("image/gif", b"GIF89a", 415),                   # type not allowed
    ("image/jpeg", PNG, 415),                         # content doesn't match the type
    ("image/jpeg", b"", 400),                         # empty
    ("image/jpeg", b"\xff\xd8\xff" + b"0" * 2000, 413),  # over the (test) size limit
])
def test_bad_photos_rejected(client, ctype, data, status):
    fid = str(uuid.uuid4())
    put(client, fid, find())
    r = client.put(f"/finds/{fid}/photo", content=data, headers={**auth_headers(client, DEV), "Content-Type": ctype})
    assert r.status_code == status
    assert not (client.photos / DEV).exists() or not any((client.photos / DEV).iterdir())


def test_delete_removes_find_and_photo_and_is_idempotent(client):
    fid = str(uuid.uuid4())
    put(client, fid, find())
    client.put(f"/finds/{fid}/photo", content=JPEG, headers={**auth_headers(client, DEV), "Content-Type": "image/jpeg"})
    assert client.delete(f"/finds/{fid}", headers=auth_headers(client, DEV)).status_code == 204
    assert client.get("/finds", headers=auth_headers(client, DEV)).json() == []
    assert not any((client.photos / DEV).iterdir())
    assert client.delete(f"/finds/{fid}", headers=auth_headers(client, DEV)).status_code == 204


def test_other_account_cannot_delete(client):
    fid = str(uuid.uuid4())
    put(client, fid, find())
    client.delete(f"/finds/{fid}", headers=auth_headers(client, OTHER))
    assert len(client.get("/finds", headers=auth_headers(client, DEV)).json()) == 1
