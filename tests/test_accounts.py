"""Accounts: guests, Sign in with Apple (upgrade and merge), synced data, deleting an account.

Apple is simulated: identity tokens are signed with a test RSA key whose public half is
served (via respx) as Apple's key set. Nothing here talks to Apple.
"""

import json
import sqlite3
import time
import uuid

import httpx
import jwt
import pytest
import respx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from fastapi.testclient import TestClient

from tidecut.api import create_app
from tidecut.apple_auth import KEYS_URL, REVOKE_URL, TOKEN_URL, AppleAuth
from tidecut.config import Settings
from tidecut.db import Database

from .test_scanner import GOOD, JPEG, FakeClaude

BUNDLE = "app.tidecut"
RSA_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_RSA_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
EC_KEY = ec.generate_private_key(ec.SECP256R1())
EC_PEM = EC_KEY.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                              serialization.NoEncryption()).decode()
JPEG_FILE = b"\xff\xd8\xff\xe0" + b"\x00" * 100


def jwks(key=RSA_KEY, kid="k1"):
    jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key()))
    return {"keys": [{**jwk, "kid": kid, "alg": "RS256", "use": "sig"}]}


def apple_token(sub="001234.apple-user", key=RSA_KEY, kid="k1", **over):
    now = int(time.time())
    claims = {"iss": "https://appleid.apple.com", "aud": BUNDLE, "sub": sub, "iat": now, "exp": now + 600,
              "email": "hunter@privaterelay.appleid.com", **over}
    return jwt.encode(claims, key, algorithm="RS256", headers={"kid": kid})


class FakePro:
    def __init__(self, pro=()):
        self.pro, self.deleted = set(pro), []

    def is_pro(self, user_id):
        return user_id in self.pro

    def delete_customer(self, user_id):
        self.deleted.append(user_id)
        return True


@pytest.fixture
def apple_keys():
    with respx.mock(assert_all_called=False) as router:
        route = router.get(KEYS_URL).respond(200, json=jwks())
        yield router, route


@pytest.fixture
def make(tmp_path, apple_keys):
    beaches = tmp_path / "beaches.json"
    beaches.write_text(json.dumps([{"id": "vero", "name": "Vero", "latitude": 27.6, "longitude": -80.3,
                                    "noaa_station": "8722105", "facing": "E"}]))

    def build(pro=(), apple=None, **over):
        settings = Settings(db_path=str(tmp_path / "t.db"), beaches_file=str(beaches), refresh_on_start=False,
                            photos_dir=str(tmp_path / "photos"), fetch_on_demand=False, **over)
        fake_pro = FakePro(pro)
        client = TestClient(create_app(settings, pro_checker=fake_pro, scan_client_factory=lambda: FakeClaude(),
                                       apple_auth=apple or AppleAuth(BUNDLE)))
        client.pro, client.photos, client.db_path = fake_pro, tmp_path / "photos", tmp_path / "t.db"
        return client
    return build


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def guest(client, **body):
    r = client.post("/auth/guest", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def sign_in_apple(client, token=None, caller=None, **body):
    return client.post("/auth/apple", json={"identity_token": token or apple_token(), **body},
                       headers=bearer(caller) if caller else {})


def add_find(client, token, find_id=None, photo=False, **over):
    fid = find_id or str(uuid.uuid4())
    body = {"kind": "find", "found_at": "2026-12-01T13:05:00Z", "latitude": 27.6, "longitude": -80.3,
            "updated_at": "2026-12-01T13:06:00Z", **over}
    assert client.put(f"/finds/{fid}", json=body, headers=bearer(token)).status_code == 200
    if photo:
        r = client.put(f"/finds/{fid}/photo", content=JPEG_FILE, headers={**bearer(token), "Content-Type": "image/jpeg"})
        assert r.status_code == 200
    return fid


def save_beaches(client, token, ids, at="2026-12-01T10:00:00Z"):
    body = {"beaches": [{"id": i, "name": i.title(), "latitude": 27.6, "longitude": -80.3} for i in ids],
            "updated_at": at}
    return client.put("/me/beaches", json=body, headers=bearer(token)).json()


def scan(client, token, **extra):
    return client.post("/scan", json={"images": [{"media_type": "image/jpeg", "data": JPEG}], **extra},
                       headers=bearer(token))


def rows(client, sql, *args):
    with client.app.state.accounts.db.connect() as conn:
        return [tuple(r.values()) for r in conn.execute(sql, args).fetchall()]


# ---- guests ----------------------------------------------------------------------------

def test_guest_account_works_right_away(make):
    client = make()
    g = guest(client)
    assert g["token"].startswith("tc_") and g["user"]["kind"] == "guest"
    assert client.get("/me", headers=bearer(g["token"])).json()["id"] == g["user"]["id"]
    # Only a hash of the token is stored.
    stored = [r[0] for r in rows(client, "SELECT token_hash FROM sessions")]
    assert g["token"] not in stored and len(stored[0]) == 64


def test_phone_with_old_device_id_keeps_its_data(make):
    client = make()
    with client.app.state.accounts.db.connect() as conn:  # a find uploaded before accounts existed
        conn.execute("INSERT INTO finds (user_id, id, kind, found_at, latitude, longitude, updated_at, received_at) "
                     "VALUES ('device-aaaa-1111', 'f1', 'find', '2026-11-01T00:00:00Z', 1, 2, "
                     "'2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')")
    g = guest(client, legacy_device_id="device-aaaa-1111")
    assert g["user"]["id"] == "device-aaaa-1111"
    assert [f["id"] for f in client.get("/finds", headers=bearer(g["token"])).json()] == ["f1"]
    # The ID can't be claimed a second time.
    assert guest(client, legacy_device_id="device-aaaa-1111")["user"]["id"] != "device-aaaa-1111"
    assert guest(client, legacy_device_id="bad id!")["user"]["id"] != "bad id!"


def test_too_many_guests_from_one_network(make):
    client = make()
    for _ in range(10):
        guest(client)
    assert client.post("/auth/guest", json={}).status_code == 429


def test_requests_need_a_valid_session(make):
    client = make()
    for path in ("/me", "/finds", "/scan/quota", "/me/beaches", "/me/scans"):
        assert client.get(path).status_code == 401
        assert client.get(path, headers=bearer("tc_made_up")).status_code == 401


def test_sign_out_ends_the_session(make):
    client = make()
    g = guest(client)
    assert client.post("/auth/signout", headers=bearer(g["token"])).status_code == 204
    assert client.get("/me", headers=bearer(g["token"])).status_code == 401


# ---- Sign in with Apple --------------------------------------------------------------------

def test_new_apple_account(make):
    client = make()
    r = sign_in_apple(client).json()
    assert r["user"]["kind"] == "apple" and r["user"]["email"] == "hunter@privaterelay.appleid.com"
    again = sign_in_apple(client).json()  # same Apple ID, e.g. a reinstall: same account
    assert again["user"]["id"] == r["user"]["id"]


def test_guest_upgrades_in_place_keeping_everything(make):
    client = make()
    g = guest(client)
    gid, gt = g["user"]["id"], g["token"]
    fid = add_find(client, gt, photo=True)
    save_beaches(client, gt, ["vero"])
    assert scan(client, gt, scan_id=str(uuid.uuid4())).status_code == 200

    r = sign_in_apple(client, caller=gt).json()
    t = r["token"]
    assert r["user"]["id"] == gid and r["user"]["kind"] == "apple" and r["merged_guest"] is False
    assert [f["id"] for f in client.get("/finds", headers=bearer(t)).json()] == [fid]
    assert client.get(f"/finds/{fid}/photo", headers=bearer(t)).status_code == 200
    assert [b["id"] for b in client.get("/me/beaches", headers=bearer(t)).json()["beaches"]] == ["vero"]
    assert len(client.get("/me/scans", headers=bearer(t)).json()) == 1
    assert client.get("/scan/quota", headers=bearer(t)).json()["used"] == 1
    assert client.get("/me", headers=bearer(gt)).status_code == 401  # the guest session was replaced


def test_guest_on_a_new_phone_merges_into_the_existing_account(make):
    client = make(pro={"guest-phone-2"})
    # Phone 1: an Apple account with a find, two saved beaches and one scan used.
    a = sign_in_apple(client).json()
    at, aid = a["token"], a["user"]["id"]
    add_find(client, at)
    save_beaches(client, at, ["vero", "cocoa"])
    scan(client, at)
    # Phone 2: starts as a guest, adds its own data, then signs in with the same Apple ID.
    g = guest(client, legacy_device_id="guest-phone-2")
    gt = g["token"]
    gfind = add_find(client, gt, photo=True)
    save_beaches(client, gt, ["cocoa", "palm"])
    scan(client, gt)
    scan(client, gt)

    r = sign_in_apple(client, caller=gt).json()
    t = r["token"]
    assert r["user"]["id"] == aid and r["merged_guest"] is True and r["guest_was_pro"] is True
    assert len(client.get("/finds", headers=bearer(t)).json()) == 2
    assert client.get(f"/finds/{gfind}/photo", headers=bearer(t)).status_code == 200
    assert [b["id"] for b in client.get("/me/beaches", headers=bearer(t)).json()["beaches"]] == ["vero", "cocoa", "palm"]
    assert len(client.get("/me/scans", headers=bearer(t)).json()) == 3
    assert client.get("/scan/quota", headers=bearer(t)).json()["used"] == 3  # merging doesn't reset the limit
    assert rows(client, "SELECT COUNT(*) FROM users WHERE id='guest-phone-2'")[0][0] == 0
    assert not (client.photos / "guest-phone-2").exists()


@pytest.mark.parametrize("token, why", [
    (lambda: apple_token(aud="com.someone.else"), "different app"),
    (lambda: apple_token(exp=int(time.time()) - 3600), "expired"),
    (lambda: apple_token(iss="https://evil.example"), "invalid"),
    (lambda: apple_token(key=OTHER_RSA_KEY), "invalid"),
    (lambda: "not.a.jwt.at.all.really", "malformed"),
])
def test_bad_identity_tokens_are_refused(make, token, why):
    client = make()
    r = sign_in_apple(client, token=token())
    assert r.status_code == 401 and why in r.json()["detail"]
    assert rows(client, "SELECT COUNT(*) FROM users")[0][0] == 0


def test_rotated_apple_key_is_fetched_again(make, apple_keys):
    client = make()
    router, route = apple_keys
    assert sign_in_apple(client).status_code == 200
    route.respond(200, json=jwks(key=OTHER_RSA_KEY, kid="k2"))  # Apple rotates its key
    assert sign_in_apple(client, token=apple_token(key=OTHER_RSA_KEY, kid="k2")).status_code == 200
    assert route.call_count == 2


def test_apple_down(make, apple_keys):
    client = make()
    apple_keys[1].respond(503)
    assert sign_in_apple(client).status_code == 503


# ---- synced data ------------------------------------------------------------------------------

def test_saved_beaches_sync_and_an_older_list_never_wins(make):
    client = make()
    t = guest(client)["token"]
    r = save_beaches(client, t, ["vero", "cocoa"], at="2026-12-01T10:00:00Z")
    assert r["accepted"] and [b["id"] for b in r["beaches"]] == ["vero", "cocoa"]
    stale = save_beaches(client, t, ["palm"], at="2026-12-01T09:00:00Z")  # from a phone that was offline
    assert stale["accepted"] is False and [b["id"] for b in stale["beaches"]] == ["vero", "cocoa"]
    body = {"beaches": [{"id": "vero", "name": "Vero", "latitude": 27.6, "longitude": -80.3, "facing_deg": 95}],
            "updated_at": "2026-12-01T11:00:00Z"}
    assert client.put("/me/beaches", json=body, headers=bearer(t)).json()["beaches"][0]["facing_deg"] == 95
    other = guest(client)["token"]
    assert client.get("/me/beaches", headers=bearer(other)).json() == {"beaches": [], "updated_at": None}


def test_scan_history_follows_the_account(make):
    client = make()
    t = guest(client)["token"]
    sid = str(uuid.uuid4())
    r = scan(client, t, scan_id=sid, find_id="find-1", thumb="data:image/jpeg;base64,AAA")
    assert r.json()["scan_id"] == sid
    hist = client.get("/me/scans", headers=bearer(t)).json()
    assert hist[0]["id"] == sid and hist[0]["result"] == {**GOOD, "value_low_usd": None, "value_high_usd": None} and hist[0]["find_id"] == "find-1"
    assert hist[0]["thumb"].startswith("data:image/jpeg")
    # A scan kept on the phone from before accounts can be uploaded (safe to repeat).
    old = {"at": "2026-11-20T10:00:00Z", "context": {"region": "Vero"}, "result": GOOD, "photo_count": 2}
    oid = str(uuid.uuid4())
    for _ in range(2):
        assert client.put(f"/me/scans/{oid}", json=old, headers=bearer(t)).status_code == 200
    assert len(client.get("/me/scans", headers=bearer(t)).json()) == 2
    assert client.delete(f"/me/scans/{oid}", headers=bearer(t)).status_code == 204
    assert len(client.get("/me/scans", headers=bearer(t)).json()) == 1


def test_scan_limit_belongs_to_the_account_not_the_session(make):
    client = make()
    a = sign_in_apple(client).json()
    for _ in range(3):
        assert scan(client, a["token"]).status_code == 200
    # Sign in again (new phone, reinstall): same account, same count.
    again = sign_in_apple(client).json()
    assert scan(client, again["token"]).status_code == 402


# ---- deleting an account ------------------------------------------------------------------------

def test_delete_account_removes_everything(make):
    client = make()
    a = sign_in_apple(client).json()
    t, uid = a["token"], a["user"]["id"]
    add_find(client, t, photo=True)
    save_beaches(client, t, ["vero"])
    scan(client, t)
    with client.app.state.accounts.db.connect() as conn:  # a beach this account added stays for others
        conn.execute("UPDATE beaches SET created_by=? WHERE id='vero'", (uid,))
    other = guest(client)["token"]
    other_find = add_find(client, other)

    r = client.delete("/me", headers=bearer(t))
    assert r.status_code == 200 and r.json()["deleted"] is True
    assert r.json()["revenuecat_deleted"] is True and client.pro.deleted == [uid]
    assert r.json()["apple_revoked"] is None  # no Apple key configured, nothing to revoke
    for table in ("users", "sessions", "finds", "scans", "saved_beaches", "saved_beaches_version", "scan_usage"):
        col = "id" if table == "users" else "user_id"
        assert rows(client, f"SELECT COUNT(*) FROM {table} WHERE {col}=?", uid)[0][0] == 0, table
    assert not (client.photos / uid).exists()
    assert rows(client, "SELECT created_by FROM beaches WHERE id='vero'") == [(None,)]
    assert client.get("/me", headers=bearer(t)).status_code == 401
    # Someone else's data is untouched.
    assert [f["id"] for f in client.get("/finds", headers=bearer(other)).json()] == [other_find]
    # Signing in with the same Apple ID later starts a brand-new, empty account.
    fresh = sign_in_apple(client).json()
    assert fresh["user"]["id"] != uid
    assert client.get("/finds", headers=bearer(fresh["token"])).json() == []


def apple_with_key():
    return AppleAuth(BUNDLE, team_id="TEAM123456", key_id="KEY1234567", private_key=EC_PEM)


def test_apple_sign_in_is_revoked_when_the_account_is_deleted(make, apple_keys):
    router, _ = apple_keys
    token_route = router.post(TOKEN_URL).respond(200, json={"refresh_token": "r.apple.refresh", "id_token": "x"})
    revoke_route = router.post(REVOKE_URL).respond(200)
    client = make(apple=apple_with_key())
    t = sign_in_apple(client, authorization_code="c.one.time.code").json()["token"]
    sent = dict(httpx.QueryParams(token_route.calls[0].request.content.decode()))
    assert sent["grant_type"] == "authorization_code" and sent["code"] == "c.one.time.code"
    assert sent["client_id"] == BUNDLE
    secret = jwt.decode(sent["client_secret"], EC_KEY.public_key(), algorithms=["ES256"], audience="https://appleid.apple.com")
    assert secret["iss"] == "TEAM123456" and secret["sub"] == BUNDLE
    assert jwt.get_unverified_header(sent["client_secret"])["kid"] == "KEY1234567"

    r = client.delete("/me", headers=bearer(t)).json()
    assert r["apple_revoked"] is True
    revoked = dict(httpx.QueryParams(revoke_route.calls[0].request.content.decode()))
    assert revoked["token"] == "r.apple.refresh" and revoked["token_type_hint"] == "refresh_token"


def test_account_is_deleted_even_if_apple_revocation_fails(make, apple_keys):
    router, _ = apple_keys
    router.post(TOKEN_URL).respond(200, json={"refresh_token": "r.apple.refresh"})
    router.post(REVOKE_URL).respond(500)
    client = make(apple=apple_with_key())
    a = sign_in_apple(client, authorization_code="c.code").json()
    r = client.delete("/me", headers=bearer(a["token"])).json()
    assert r["deleted"] is True and r["apple_revoked"] is False
    assert rows(client, "SELECT COUNT(*) FROM users")[0][0] == 0


# ---- old databases -------------------------------------------------------------------------------

@pytest.mark.sqlite_only
def test_old_database_columns_are_renamed(tmp_path):
    path = tmp_path / "old.db"
    with sqlite3.connect(path) as conn:
        conn.execute("""CREATE TABLE finds (device_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL,
            found_at TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL, accuracy_m REAL, beach_id TEXT,
            depth_in REAL, detector_reading TEXT, notes TEXT, photo_file TEXT, photo_type TEXT,
            updated_at TEXT NOT NULL, received_at TEXT NOT NULL, PRIMARY KEY (device_id, id))""")
        conn.execute("CREATE TABLE scan_usage (device_id TEXT NOT NULL, month TEXT NOT NULL, "
                     "used INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (device_id, month))")
        conn.execute("INSERT INTO scan_usage VALUES ('device-aaaa-1111', '2026-12', 2)")
    Database(str(path))
    with sqlite3.connect(path) as conn:
        assert conn.execute("SELECT user_id, used FROM scan_usage").fetchall() == [("device-aaaa-1111", 2)]
        assert "user_id" in [r[1] for r in conn.execute("PRAGMA table_info(finds)")]
