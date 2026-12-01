"""Find photos in object storage (S3-compatible, e.g. Cloudflare R2), simulated with moto."""

import json
import uuid

import boto3
import pytest
from fastapi.testclient import TestClient
from moto import mock_aws

from tidecut.api import create_app
from tidecut.config import Settings
from tidecut.photos import LocalPhotoStore, S3PhotoStore, make_photo_store

from .auth_helpers import auth_headers

JPEG = b"\xff\xd8\xff\xe0" + b"\x01" * 200
BUCKET = "tidecut-photos"


@pytest.fixture
def s3():
    with mock_aws():
        client = boto3.client("s3", region_name="us-east-1")
        client.create_bucket(Bucket=BUCKET)
        yield client


@pytest.fixture
def store(s3):
    return S3PhotoStore(BUCKET, client=s3)


def keys(s3):
    return sorted(o["Key"] for o in s3.list_objects_v2(Bucket=BUCKET).get("Contents", []))


def test_put_get_delete(store, s3):
    store.put("user-1", "f1.jpg", JPEG, "image/jpeg")
    assert keys(s3) == ["photos/user-1/f1.jpg"]
    assert s3.head_object(Bucket=BUCKET, Key="photos/user-1/f1.jpg")["ContentType"] == "image/jpeg"
    assert store.get("user-1", "f1.jpg") == JPEG
    assert store.get("user-1", "missing.jpg") is None
    store.delete("user-1", "f1.jpg")
    store.delete("user-1", "f1.jpg")  # already gone: fine
    assert keys(s3) == []


def test_delete_owner_removes_only_that_account_even_past_1000(store, s3):
    for i in range(1005):
        s3.put_object(Bucket=BUCKET, Key=f"photos/user-1/{i}.jpg", Body=b"x")
    store.put("user-10", "keep.jpg", JPEG, "image/jpeg")  # a prefix of the same characters
    store.delete_owner("user-1")
    assert keys(s3) == ["photos/user-10/keep.jpg"]


def test_move_between_accounts(store, s3):
    store.put("guest", "a.jpg", JPEG, "image/jpeg")
    store.put("guest", "b.jpg", JPEG, "image/jpeg")
    store.move("guest", "owner", ["a.jpg", "missing.jpg"])
    assert keys(s3) == ["photos/guest/b.jpg", "photos/owner/a.jpg"]


def test_local_store_is_used_without_a_bucket(tmp_path):
    store = make_photo_store(Settings(photos_dir=str(tmp_path / "p"), s3_bucket=None))
    assert isinstance(store, LocalPhotoStore)
    store.put("u", "a.jpg", JPEG, "image/jpeg")
    assert store.get("u", "a.jpg") == JPEG and not list((tmp_path / "p" / "u").glob("*.part"))
    store.move("u", "v", ["a.jpg"])
    assert store.get("v", "a.jpg") == JPEG and store.get("u", "a.jpg") is None
    store.delete_owner("v")
    assert store.get("v", "a.jpg") is None


def test_bucket_store_from_settings(s3):
    store = make_photo_store(Settings(s3_bucket=BUCKET, s3_endpoint=None, s3_region="us-east-1",
                                      s3_access_key_id="testing", s3_secret_access_key="testing"))
    assert isinstance(store, S3PhotoStore)
    store.put("u", "a.jpg", JPEG, "image/jpeg")
    assert keys(s3) == ["photos/u/a.jpg"]


# ---- through the API -------------------------------------------------------------------------

@pytest.fixture
def client(tmp_path, store):
    beaches = tmp_path / "beaches.json"
    beaches.write_text(json.dumps([{"id": "vero", "name": "Vero", "latitude": 27.6, "longitude": -80.3,
                                    "noaa_station": "8722105", "facing": "E"}]))
    settings = Settings(db_path=str(tmp_path / "t.db"), beaches_file=str(beaches), refresh_on_start=False,
                        photos_dir=str(tmp_path / "should-stay-empty"))
    with TestClient(create_app(settings, photo_store=store)) as c:
        c.local_dir = tmp_path / "should-stay-empty"
        yield c


def add_find_with_photo(client, user):
    h = auth_headers(client, user)
    fid = str(uuid.uuid4())
    body = {"kind": "find", "found_at": "2026-12-01T13:05:00Z", "latitude": 27.6, "longitude": -80.3,
            "updated_at": "2026-12-01T13:06:00Z"}
    assert client.put(f"/finds/{fid}", json=body, headers=h).status_code == 200
    r = client.put(f"/finds/{fid}/photo", content=JPEG, headers={**h, "Content-Type": "image/jpeg"})
    assert r.status_code == 200
    return fid, h


def test_photos_go_to_the_bucket_not_the_disk(client, s3):
    fid, h = add_find_with_photo(client, "user-aaaa-1111")
    assert keys(s3) == [f"photos/user-aaaa-1111/{fid}.jpg"]
    assert not client.local_dir.exists()
    got = client.get(f"/finds/{fid}/photo", headers=h)
    assert got.status_code == 200 and got.content == JPEG and got.headers["content-type"] == "image/jpeg"
    assert client.get(f"/finds/{fid}/photo", headers=auth_headers(client, "user-bbbb-2222")).status_code == 404
    assert client.delete(f"/finds/{fid}", headers=h).status_code == 204
    assert keys(s3) == []


def test_deleting_the_account_empties_its_folder_in_the_bucket(client, s3):
    _, h = add_find_with_photo(client, "user-aaaa-1111")
    other, _ = add_find_with_photo(client, "user-bbbb-2222")
    assert client.delete("/me", headers=h).status_code == 200
    assert keys(s3) == [f"photos/user-bbbb-2222/{other}.jpg"]


def test_merging_a_guest_moves_its_photos_in_the_bucket(client, s3):
    fid, _ = add_find_with_photo(client, "guest-phone-2")
    client.app.state.accounts.merge_guest_into("guest-phone-2", "owner-1111")
    assert keys(s3) == [f"photos/owner-1111/{fid}.jpg"]


class BrokenStore(S3PhotoStore):
    def __init__(self):
        pass

    def put(self, *a):
        raise ConnectionError("bucket unreachable")

    def get(self, *a):
        raise ConnectionError("bucket unreachable")


def test_storage_outage_is_503_so_the_phone_retries(tmp_path):
    settings = Settings(db_path=str(tmp_path / "t.db"), beaches_file=str(tmp_path / "b.json"), refresh_on_start=False)
    (tmp_path / "b.json").write_text("[]")
    with TestClient(create_app(settings, photo_store=BrokenStore())) as client:
        h = auth_headers(client, "user-aaaa-1111")
        fid = str(uuid.uuid4())
        client.put(f"/finds/{fid}", json={"kind": "find", "found_at": "2026-12-01T13:05:00Z", "latitude": 1,
                                          "longitude": 2, "updated_at": "2026-12-01T13:06:00Z"}, headers=h)
        r = client.put(f"/finds/{fid}/photo", content=JPEG, headers={**h, "Content-Type": "image/jpeg"})
        assert r.status_code == 503 and "later" in r.json()["detail"]
