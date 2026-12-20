import json
import uuid

import pytest
from fastapi.testclient import TestClient

from tidecut.api import create_app
from tidecut.community import REPORT_HIDE_COUNT, author_key
from tidecut.config import Settings

from .auth_helpers import auth_headers

ALICE, BOB, CARL = "user-alice-0001", "user-bob-00002", "user-carl-0003"
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 100


class FakePro:
    def __init__(self, pro=()):
        self.pro = set(pro)

    def is_pro(self, user_id):
        return user_id in self.pro

    def delete_customer(self, user_id):
        return None


@pytest.fixture
def client(tmp_path):
    beaches = tmp_path / "beaches.json"
    beaches.write_text(json.dumps([
        {"id": "vero", "name": "Vero Beach", "latitude": 27.6386, "longitude": -80.3561, "noaa_station": "8722105", "facing": "E"},
        {"id": "palm", "name": "Palm Beach", "latitude": 26.7056, "longitude": -80.0364, "noaa_station": "8722670", "facing": "E"},
    ]))
    settings = Settings(db_path=str(tmp_path / "t.db"), beaches_file=str(beaches), refresh_on_start=False,
                        photos_dir=str(tmp_path / "photos"))
    pro = FakePro({BOB})
    with TestClient(create_app(settings, pro_checker=pro)) as c:
        c.pro = pro
        yield c


def h(c, user):
    return auth_headers(c, user)


def share(c, user=ALICE, lat=27.64, lon=-80.355, shared=True, **over):
    fid = str(uuid.uuid4())
    body = {"kind": "find", "found_at": "2026-12-01T13:37:00Z", "latitude": lat, "longitude": lon,
            "beach_id": "vero", "depth_in": 6, "detector_reading": "VDI 78", "notes": "by the third lifeguard tower",
            "category": "jewelry", "title": "Silver ring", "shared": shared, "updated_at": "2026-12-01T13:38:00Z"}
    body.update(over)
    r = c.put(f"/finds/{fid}", json=body, headers=h(c, user))
    assert r.status_code == 200, r.text
    return fid


def test_owner_sees_share_fields(client):
    share(client)
    mine = client.get("/finds", headers=h(client, ALICE)).json()[0]
    assert mine["shared"] is True and mine["category"] == "jewelry" and mine["title"] == "Silver ring"


def test_summary_is_free_and_counts_nearby_shared_finds(client):
    share(client)
    share(client, title="Dime", category="coin")
    share(client, shared=False)                      # private
    share(client, lat=26.70, lon=-80.03)             # Palm Beach, ~70 mi away
    s = client.get("/community/beaches/vero/summary", headers=h(client, CARL)).json()
    assert s["count"] == 2 and s["hunters"] == 1
    assert s["categories"]["jewelry"] == 1 and s["categories"]["coin"] == 1
    assert s["pro"] is False


def test_feed_needs_pro(client):
    share(client)
    r = client.get("/community/beaches/vero/finds", headers=h(client, CARL))
    assert r.status_code == 403 and r.json()["detail"]["code"] == "pro_required"


def test_feed_never_reveals_where_or_who(client):
    fid = share(client)
    client.put("/community/profile", json={"display_name": "Sandy Sam"}, headers=h(client, ALICE))
    finds = client.get("/community/beaches/vero/finds", headers=h(client, BOB)).json()["finds"]
    assert len(finds) == 1
    f = finds[0]
    assert f["id"] == fid and f["title"] == "Silver ring" and f["author_name"] == "Sandy Sam"
    assert f["found_at"] == "2026-12-01T13:00:00Z"   # to the hour
    text = json.dumps(f)
    for secret in ("27.64", "-80.355", "lifeguard", ALICE):
        assert secret not in text
    assert f["author"] == author_key(ALICE)


def test_spots_are_never_shared(client):
    fid = str(uuid.uuid4())
    client.put(f"/finds/{fid}", json={"kind": "spot", "found_at": "2026-12-01T13:05:00Z", "latitude": 27.64,
                                     "longitude": -80.355, "shared": True, "updated_at": "2026-12-01T13:05:00Z"},
               headers=h(client, ALICE))
    assert client.get("/community/beaches/vero/summary", headers=h(client, BOB)).json()["count"] == 0


def test_unsharing_removes_it(client):
    fid = share(client)
    client.put(f"/finds/{fid}", json={"kind": "find", "found_at": "2026-12-01T13:37:00Z", "latitude": 27.64,
                                     "longitude": -80.355, "shared": False, "updated_at": "2026-12-01T14:00:00Z"},
               headers=h(client, ALICE))
    assert client.get("/community/beaches/vero/finds", headers=h(client, BOB)).json()["finds"] == []


def test_photo_is_pro_only_and_only_when_shared(client):
    fid = share(client)
    client.put(f"/finds/{fid}/photo", content=JPEG, headers={**h(client, ALICE), "Content-Type": "image/jpeg"})
    assert client.get(f"/community/finds/{fid}/photo", headers=h(client, CARL)).status_code == 403
    r = client.get(f"/community/finds/{fid}/photo", headers=h(client, BOB))
    assert r.status_code == 200 and r.content == JPEG
    private = share(client, shared=False)
    assert client.get(f"/community/finds/{private}/photo", headers=h(client, BOB)).status_code == 404


def test_report_hides_for_reporter_then_everyone(client):
    fid = share(client)
    assert client.post(f"/community/finds/{fid}/report", json={"reason": "spam"}, headers=h(client, BOB)).status_code == 204
    assert client.get("/community/beaches/vero/finds", headers=h(client, BOB)).json()["finds"] == []
    client.pro.pro.add("user-dana-0004")
    assert len(client.get("/community/beaches/vero/finds", headers=h(client, "user-dana-0004")).json()["finds"]) == 1
    for i in range(REPORT_HIDE_COUNT - 1):
        client.post(f"/community/finds/{fid}/report", json={}, headers=h(client, f"user-rep-{i:04d}"))
    assert client.get("/community/beaches/vero/finds", headers=h(client, "user-dana-0004")).json()["finds"] == []
    # can't report your own
    other = share(client)
    assert client.post(f"/community/finds/{other}/report", json={}, headers=h(client, ALICE)).status_code == 400


def test_block_hides_a_finder(client):
    share(client)
    share(client, user=CARL, title="Musket ball", category="relic")
    client.post(f"/community/authors/{author_key(ALICE)}/block", headers=h(client, BOB))
    finds = client.get("/community/beaches/vero/finds", headers=h(client, BOB)).json()["finds"]
    assert [f["title"] for f in finds] == ["Musket ball"]
    assert client.get("/community/profile", headers=h(client, BOB)).json()["blocked_count"] == 1
    client.delete("/community/blocks", headers=h(client, BOB))
    assert len(client.get("/community/beaches/vero/finds", headers=h(client, BOB)).json()["finds"]) == 2


def test_profile_name_rules(client):
    assert client.put("/community/profile", json={"display_name": "<script>"}, headers=h(client, ALICE)).status_code == 400
    r = client.put("/community/profile", json={"display_name": "  O'Neil   Jr. "}, headers=h(client, ALICE)).json()
    assert r["display_name"] == "O'Neil Jr."
    assert client.put("/community/profile", json={"display_name": ""}, headers=h(client, ALICE)).json()["display_name"] is None


def test_hot_beaches(client):
    from datetime import datetime, timedelta, timezone
    recent = (datetime.now(timezone.utc) - timedelta(days=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
    share(client, found_at=recent)
    share(client, found_at=recent)
    share(client, lat=26.70, lon=-80.03, found_at=recent, beach_id="palm")
    assert client.get("/community/hot", headers=h(client, CARL)).status_code == 403
    hot = client.get("/community/hot", headers=h(client, BOB)).json()["beaches"]
    assert [(b["beach_id"], b["count"]) for b in hot] == [("vero", 2), ("palm", 1)]


def test_account_deletion_removes_community_data(client):
    share(client)
    client.put("/community/profile", json={"display_name": "Sam"}, headers=h(client, ALICE))
    assert client.delete("/me", headers=h(client, ALICE)).status_code == 200
    assert client.get("/community/beaches/vero/summary", headers=h(client, BOB)).json()["count"] == 0


def _recent(days_ago=1):
    from datetime import datetime, timedelta, timezone
    return (datetime.now(timezone.utc) - timedelta(days=days_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


def test_quiet_beach_shows_the_wider_area(client):
    t = _recent()
    share(client, found_at=t, updated_at=t)                                   # at the beach
    share(client, user=CARL, lat=27.86, lon=-80.45, found_at=t, updated_at=t)  # ~16 mi up the coast
    share(client, user=CARL, lat=27.86, lon=-80.45, found_at=_recent(120), updated_at=t)  # too old
    share(client, user=CARL, lat=28.30, lon=-80.60, found_at=t, updated_at=t)  # ~48 mi: too far
    s = client.get("/community/beaches/vero/summary", headers=h(client, CARL)).json()
    assert (s["scope"], s["radius_mi"], s["days"], s["count"]) == ("area", 25.0, 90, 2)
    feed = client.get("/community/beaches/vero/finds", headers=h(client, BOB)).json()
    assert feed["scope"] == "area"
    miles = sorted((f["miles_away"] is None, f["miles_away"]) for f in feed["finds"])
    assert miles[0][1] in range(14, 19) and miles[1] == (True, None)  # the close one never says how close


def test_busy_beach_stays_local(client):
    t = _recent()
    for _ in range(3):
        share(client, found_at=t, updated_at=t)
    share(client, user=CARL, lat=27.86, lon=-80.45, found_at=t, updated_at=t)
    s = client.get("/community/beaches/vero/summary", headers=h(client, CARL)).json()
    assert (s["scope"], s["count"], s["days"]) == ("beach", 3, 30)
