"""User accounts: guest accounts, Sign in with Apple, and deleting an account.

- Every phone starts as a **guest**: POST /auth/guest makes an account and returns a
  session token. Nothing to fill in, so the app works right away.
- **Sign in with Apple** (POST /auth/apple) upgrades the guest account in place: same
  account ID, so its finds, saved beaches, scans and Pro status all stay. If that Apple
  ID already has an account (the user signed in on another phone first), the guest's
  data is merged into it instead.
- Requests send "Authorization: Bearer <token>". Only a SHA-256 hash of each token is stored.
- DELETE /me removes everything the account owns, here and at RevenueCat, and revokes
  Sign in with Apple when the server has an Apple key (Apple requires account deletion).

Before accounts, data belonged to a random device ID. A phone that still has one sends
it to POST /auth/guest, and the new guest account takes that ID, so its existing finds,
scan count, and Pro subscription (RevenueCat used the same ID) carry over unchanged.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import secrets
import time
import uuid
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from .apple_auth import AppleAuth, AppleAuthError, AppleUnavailable
from .config import Settings
from .db import Database, upsert, utcnow
from .great_window import AlertPrefs, load_prefs, save_prefs
from .photos import PhotoStore
from .subscriptions import ProChecker

log = logging.getLogger("tidecut.accounts")

LEGACY_DEVICE_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
TOKEN_PREFIX = "tc_"
# Guest accounts one IP address can create per hour (each is a fresh free scan allowance).
GUESTS_PER_IP_PER_HOUR = 10
MAX_THUMB_CHARS = 60_000
MAX_JSON_CHARS = 30_000


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _after(a: str | None, b: str | None) -> bool:
    """Is timestamp a later than b? (None is earliest.)"""
    def p(t):
        return datetime.fromisoformat(t.replace("Z", "+00:00")) if t else datetime.min.replace(tzinfo=timezone.utc)
    return p(a) > p(b)


# ---- request bodies ---------------------------------------------------------------

class GuestIn(BaseModel):
    legacy_device_id: str | None = Field(default=None, max_length=64)


class AppleIn(BaseModel):
    identity_token: str = Field(min_length=20, max_length=10_000)
    authorization_code: str | None = Field(default=None, max_length=2_000)
    # Apple shares the email only the first time; the app passes it along.
    email: str | None = Field(default=None, max_length=320)


class SavedBeachIn(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=100)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    facing_deg: float | None = Field(default=None, ge=0, lt=360)
    storm_alerts: bool = True  # Tidecut Pro: storm alerts for this beach


class SavedBeachesIn(BaseModel):
    beaches: list[SavedBeachIn] = Field(max_length=500)
    updated_at: str  # when the phone's list last changed

    @field_validator("updated_at")
    @classmethod
    def _iso(cls, v: str) -> str:
        if datetime.fromisoformat(v.replace("Z", "+00:00")).tzinfo is None:
            raise ValueError("must include a time zone")
        return v


EXPO_TOKEN_RE = re.compile(r"^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$")


class AlertPrefsIn(BaseModel):
    great_windows: bool = True
    min_score: int = Field(default=8, ge=1, le=10)
    quiet_start: int | None = Field(default=None, ge=0, le=23)
    quiet_end: int | None = Field(default=None, ge=0, le=23)


class PushTokenIn(BaseModel):
    token: str = Field(max_length=250)
    timezone: str | None = Field(default=None, max_length=64)
    language: str | None = Field(default=None, max_length=16)
    units: Literal["ft", "m"] | None = None

    @field_validator("token")
    @classmethod
    def _expo(cls, v: str) -> str:
        if not EXPO_TOKEN_RE.match(v):
            raise ValueError("not an Expo push token")
        return v

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str | None) -> str | None:
        if v is None:
            return v
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError):
            return None  # unknown zone: times are shown in UTC instead
        return v


class ScanIn(BaseModel):
    at: str
    find_id: str | None = Field(default=None, max_length=64)
    context: dict = Field(default_factory=dict)
    result: dict
    thumb: str | None = Field(default=None, max_length=MAX_THUMB_CHARS)
    photo_count: int = Field(default=1, ge=1, le=3)

    @field_validator("context", "result")
    @classmethod
    def _small(cls, v: dict) -> dict:
        if len(json.dumps(v)) > MAX_JSON_CHARS:
            raise ValueError("too large")
        return v


# ---- the account store --------------------------------------------------------------

class Accounts:
    def __init__(self, db: Database, settings: Settings, apple: AppleAuth, pro: ProChecker, photos: PhotoStore):
        self.db, self.settings, self.apple, self.pro, self.photos = db, settings, apple, pro, photos
        self._guest_ips: dict[str, deque] = defaultdict(deque)

    # sessions

    def new_session(self, user_id: str) -> str:
        token = TOKEN_PREFIX + secrets.token_urlsafe(32)
        now = utcnow()
        with self.db.connect() as conn:
            conn.execute("INSERT INTO sessions VALUES (?, ?, ?, ?)", (hash_token(token), user_id, now, now))
            conn.execute("UPDATE users SET last_seen_at=? WHERE id=?", (now, user_id))
        return token

    def user_for_token(self, token: str) -> dict | None:
        with self.db.connect() as conn:
            row = conn.execute(
                "SELECT u.*, s.token_hash, s.last_used_at FROM sessions s JOIN users u ON u.id = s.user_id "
                "WHERE s.token_hash=?", (hash_token(token),)).fetchone()
            if not row:
                return None
            row = dict(row)
            # Record use at most once an hour, to keep writes down.
            if _after(utcnow(), _plus_hours(row["last_used_at"], 1)):
                now = utcnow()
                conn.execute("UPDATE sessions SET last_used_at=? WHERE token_hash=?", (now, row["token_hash"]))
                conn.execute("UPDATE users SET last_seen_at=? WHERE id=?", (now, row["id"]))
        return row

    def require_user(self, authorization: str | None = Header(default=None)) -> dict:
        """FastAPI dependency: the signed-in user, or 401."""
        if not authorization or not authorization.startswith("Bearer "):
            raise HTTPException(401, "Sign-in needed: missing Authorization: Bearer header",
                                headers={"WWW-Authenticate": "Bearer"})
        user = self.user_for_token(authorization[7:].strip())
        if not user:
            raise HTTPException(401, "This sign-in has expired or the account was deleted",
                                headers={"WWW-Authenticate": "Bearer"})
        return user

    def optional_user(self, authorization: str | None = Header(default=None)) -> dict | None:
        if not authorization or not authorization.startswith("Bearer "):
            return None
        return self.user_for_token(authorization[7:].strip())

    # users

    def get(self, user_id: str) -> dict | None:
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
            return dict(row) if row else None

    def create_guest(self, legacy_device_id: str | None) -> dict:
        user_id = None
        if legacy_device_id and LEGACY_DEVICE_RE.match(legacy_device_id) and not self.get(legacy_device_id):
            user_id = legacy_device_id  # keeps this phone's pre-account data and Pro
        user_id = user_id or str(uuid.uuid4())
        with self.db.connect() as conn:
            conn.execute("INSERT INTO users (id, kind, created_at) VALUES (?, 'guest', ?)", (user_id, utcnow()))
        return self.get(user_id)

    def merge_guest_into(self, guest_id: str, target_id: str) -> None:
        """Move a guest's data into another account, then delete the guest."""
        with self.db.connect() as conn:
            moved = [(r["id"], r["photo_file"]) for r in conn.execute(
                "SELECT id, photo_file FROM finds WHERE user_id=? AND id NOT IN (SELECT id FROM finds WHERE user_id=?)",
                (guest_id, target_id))]
            # Move rows the account doesn't already have (the same ID on both is very unlikely).
            for table in ("finds", "scans"):
                conn.execute(f"UPDATE {table} SET user_id=? WHERE user_id=? "
                             f"AND id NOT IN (SELECT id FROM {table} WHERE user_id=?)", (target_id, guest_id, target_id))
            # Saved beaches: the account's own first, then the guest's that it didn't have.
            start = conn.execute("SELECT COALESCE(MAX(position), -1) + 1 FROM saved_beaches WHERE user_id=?",
                                 (target_id,)).fetchone()[0]
            conn.execute(
                """INSERT INTO saved_beaches
                     (user_id, beach_id, position, name, latitude, longitude, facing_deg, storm_alerts)
                   SELECT ?, beach_id, position + ?, name, latitude, longitude, facing_deg, storm_alerts
                   FROM saved_beaches WHERE user_id=? AND 1=1
                   ON CONFLICT (user_id, beach_id) DO NOTHING""", (target_id, start, guest_id))
            conn.execute(upsert("saved_beaches_version", ["user_id", "updated_at"], ["user_id"]), (target_id, utcnow()))
            # Scans used this month count against the merged account too.
            conn.execute(
                """INSERT INTO scan_usage (user_id, month, used) SELECT ?, month, used FROM scan_usage WHERE user_id=?
                   ON CONFLICT(user_id, month) DO UPDATE SET used = scan_usage.used + excluded.used""",
                (target_id, guest_id))
            conn.execute("UPDATE beaches SET created_by=? WHERE created_by=?", (target_id, guest_id))
            # This phone's push token, and the storms it was already alerted about.
            conn.execute("UPDATE push_tokens SET user_id=? WHERE user_id=?", (target_id, guest_id))
            conn.execute("UPDATE storm_alerts SET user_id=? WHERE user_id=?", (target_id, guest_id))
            conn.execute("UPDATE window_alerts SET user_id=? WHERE user_id=? AND NOT EXISTS (SELECT 1 FROM window_alerts w "
                         "WHERE w.user_id=? AND w.beach_id=window_alerts.beach_id AND w.day=window_alerts.day)",
                         (target_id, guest_id, target_id))
            # Alert settings: the account's own, or the guest's if the account never set any.
            conn.execute("UPDATE alert_prefs SET user_id=? WHERE user_id=? AND NOT EXISTS "
                         "(SELECT 1 FROM alert_prefs a WHERE a.user_id=?)", (target_id, guest_id, target_id))
            # Community: the display name (if the account has none) and the finders this phone blocked.
            conn.execute("UPDATE community_profiles SET user_id=? WHERE user_id=? AND NOT EXISTS "
                         "(SELECT 1 FROM community_profiles c WHERE c.user_id=?)", (target_id, guest_id, target_id))
            conn.execute("INSERT INTO community_blocks (user_id, blocked_key, created_at) "
                         "SELECT ?, blocked_key, created_at FROM community_blocks WHERE user_id=? "
                         "ON CONFLICT (user_id, blocked_key) DO NOTHING", (target_id, guest_id))
            conn.execute("UPDATE community_reports SET user_id=? WHERE user_id=?", (target_id, guest_id))
        # Photos of the finds that moved.
        self.photos.move(guest_id, target_id, [photo for _, photo in moved if photo])
        self._delete_local_data(guest_id)
        log.info("guest %s… merged into %s…", guest_id[:8], target_id[:8])

    def _delete_local_data(self, user_id: str) -> None:
        with self.db.connect() as conn:
            for table in ("finds", "scans", "saved_beaches", "saved_beaches_version", "scan_usage", "sessions",
                          "push_tokens", "storm_alerts", "window_alerts", "alert_prefs",
                          "community_profiles", "community_blocks", "community_reports"):
                conn.execute(f"DELETE FROM {table} WHERE user_id=?", (user_id,))
            conn.execute("DELETE FROM community_reports WHERE reporter_id=?", (user_id,))
            conn.execute("UPDATE beaches SET created_by=NULL WHERE created_by=?", (user_id,))
            conn.execute("DELETE FROM users WHERE id=?", (user_id,))
        self.photos.delete_owner(user_id)

    def delete_account(self, user: dict) -> dict:
        """Delete everything this account owns. Returns what happened with Apple and RevenueCat."""
        apple_revoked = self.apple.revoke(user["apple_refresh_token"]) if user.get("apple_refresh_token") else None
        revenuecat = self.pro.delete_customer(user["id"])
        self._delete_local_data(user["id"])
        log.info("account %s… deleted (apple revoked: %s, revenuecat: %s)", user["id"][:8], apple_revoked, revenuecat)
        return {"deleted": True, "apple_revoked": apple_revoked, "revenuecat_deleted": revenuecat}

    def guest_allowed(self, ip: str) -> bool:
        q, now = self._guest_ips[ip], time.monotonic()
        while q and now - q[0] > 3600:
            q.popleft()
        if len(q) >= GUESTS_PER_IP_PER_HOUR:
            return False
        q.append(now)
        return True


def _plus_hours(ts: str, h: float) -> str:
    dt = datetime.fromisoformat(ts.replace("Z", "+00:00")) + timedelta(hours=h)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def public_user(u: dict) -> dict:
    return {"id": u["id"], "kind": u["kind"], "email": u.get("email"), "created_at": u["created_at"]}


def scan_out(r: dict) -> dict:
    return {"id": r["id"], "at": r["created_at"], "find_id": r["find_id"], "context": json.loads(r["context"]),
            "result": json.loads(r["result"]), "thumb": r["thumb"], "photo_count": r["photo_count"]}


def save_scan(db: Database, user_id: str, scan_id: str, s: ScanIn) -> None:
    with db.connect() as conn:
        conn.execute(
            """INSERT INTO scans (user_id, id, created_at, find_id, context, result, thumb, photo_count)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(user_id, id) DO UPDATE SET find_id=excluded.find_id, thumb=excluded.thumb""",
            (user_id, scan_id, s.at, s.find_id, json.dumps(s.context), json.dumps(s.result), s.thumb, s.photo_count))


# ---- HTTP ------------------------------------------------------------------------------

def create_accounts_router(accounts: Accounts) -> APIRouter:
    router = APIRouter(tags=["accounts"])
    db = accounts.db
    current = Depends(accounts.require_user)

    def session_reply(user: dict, **extra) -> dict:
        return {"token": accounts.new_session(user["id"]), "user": public_user(user), **extra}

    @router.post("/auth/guest")
    def guest(body: GuestIn, request: Request):
        """Start as a guest. Pass the phone's old device ID, if it has one, to keep its data."""
        ip = request.client.host if request.client else "?"
        if not accounts.guest_allowed(ip):
            raise HTTPException(429, "Too many new accounts from this network. Try again later.")
        return session_reply(accounts.create_guest(body.legacy_device_id))

    @router.post("/auth/apple")
    def apple(body: AppleIn, caller: dict | None = Depends(accounts.optional_user)):
        """Sign in with Apple. Signed in as a guest? The guest's data is kept (upgraded or merged)."""
        try:
            claims = accounts.apple.verify(body.identity_token)
        except AppleAuthError as e:
            raise HTTPException(401, f"Sign in with Apple failed: {e}") from None
        except AppleUnavailable:
            raise HTTPException(503, "Apple's sign-in service can't be reached. Try again shortly.") from None
        sub = claims["sub"]
        email = claims.get("email") or body.email
        refresh = accounts.apple.exchange_code(body.authorization_code) if body.authorization_code else None

        with db.connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE apple_sub=?", (sub,)).fetchone()
            existing = dict(row) if row else None

        merged, guest_was_pro = False, False
        if existing:
            user = existing
            if caller and caller["id"] != existing["id"] and caller["kind"] == "guest":
                guest_was_pro = accounts.pro.is_pro(caller["id"])
                accounts.merge_guest_into(caller["id"], existing["id"])
                merged = True
            elif caller and caller["id"] != existing["id"]:
                # Signed in to a different Apple account: just switch; that session ends.
                with db.connect() as conn:
                    conn.execute("DELETE FROM sessions WHERE token_hash=?", (caller["token_hash"],))
        elif caller and caller["kind"] == "guest":
            user = caller  # upgrade in place: same ID, nothing to move
        else:
            user = {"id": str(uuid.uuid4())}
            with db.connect() as conn:
                conn.execute("INSERT INTO users (id, kind, created_at) VALUES (?, 'guest', ?)", (user["id"], utcnow()))
        with db.connect() as conn:
            conn.execute("UPDATE users SET kind='apple', apple_sub=?, email=COALESCE(?, email), "
                         "apple_refresh_token=COALESCE(?, apple_refresh_token) WHERE id=?",
                         (sub, email, refresh, user["id"]))
            if caller and caller["id"] == user["id"]:
                conn.execute("DELETE FROM sessions WHERE token_hash=?", (caller["token_hash"],))
        user = accounts.get(user["id"])
        log.info("Apple sign-in: account %s… (%s)", user["id"][:8],
                 "merged guest" if merged else "existing" if existing else "upgraded guest" if caller else "new")
        return session_reply(user, merged_guest=merged, guest_was_pro=guest_was_pro)

    @router.post("/auth/signout", status_code=204)
    def signout(user: dict = current):
        with db.connect() as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash=?", (user["token_hash"],))
        return Response(status_code=204)

    @router.get("/me")
    def me(user: dict = current):
        return public_user(user)

    @router.delete("/me")
    def delete_me(user: dict = current):
        """Delete the account and everything it owns. This can't be undone."""
        return accounts.delete_account(user)

    @router.get("/me/beaches")
    def get_beaches(user: dict = current):
        with db.connect() as conn:
            rows = conn.execute("SELECT * FROM saved_beaches WHERE user_id=? ORDER BY position", (user["id"],))
            beaches = [{"id": r["beach_id"], "name": r["name"], "latitude": r["latitude"],
                        "longitude": r["longitude"], "facing_deg": r["facing_deg"],
                        "storm_alerts": bool(r["storm_alerts"])} for r in rows]
            v = conn.execute("SELECT updated_at FROM saved_beaches_version WHERE user_id=?", (user["id"],)).fetchone()
        return {"beaches": beaches, "updated_at": v["updated_at"] if v else None}

    @router.put("/me/beaches")
    def put_beaches(body: SavedBeachesIn, user: dict = current):
        """Replace the saved-beach list, unless the server's copy changed more recently."""
        current_list = get_beaches(user)
        if _after(current_list["updated_at"], body.updated_at):
            return {**current_list, "accepted": False}
        with db.connect() as conn:
            conn.execute("DELETE FROM saved_beaches WHERE user_id=?", (user["id"],))
            conn.executemany(
                """INSERT INTO saved_beaches
                     (user_id, beach_id, position, name, latitude, longitude, facing_deg, storm_alerts)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, beach_id) DO NOTHING""",
                [(user["id"], b.id, i, b.name, b.latitude, b.longitude, b.facing_deg, int(b.storm_alerts))
                 for i, b in enumerate(body.beaches)])
            conn.execute(upsert("saved_beaches_version", ["user_id", "updated_at"], ["user_id"]), (user["id"], body.updated_at))
        return {**get_beaches(user), "accepted": True}

    @router.get("/me/alert-prefs")
    def get_alert_prefs(user: dict = current):
        """Great-window alert settings (Tidecut Pro): on/off, minimum score, quiet hours."""
        return load_prefs(db, user["id"]).as_dict()

    @router.put("/me/alert-prefs")
    def put_alert_prefs(body: AlertPrefsIn, user: dict = current):
        if (body.quiet_start is None) != (body.quiet_end is None):
            raise HTTPException(422, "set both quiet_start and quiet_end, or neither")
        prefs = AlertPrefs(body.great_windows, body.min_score, body.quiet_start, body.quiet_end)
        save_prefs(db, user["id"], prefs)
        return prefs.as_dict()

    @router.put("/me/push-token")
    def put_push_token(body: PushTokenIn, user: dict = current):
        """Register this phone for storm alerts. A token moves to whichever account signed in last."""
        with db.connect() as conn:
            conn.execute(
                """INSERT INTO push_tokens (token, user_id, timezone, language, units, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?)
                   ON CONFLICT(token) DO UPDATE SET user_id=excluded.user_id, timezone=excluded.timezone,
                     language=excluded.language, units=excluded.units, updated_at=excluded.updated_at""",
                (body.token, user["id"], body.timezone, body.language, body.units, utcnow()))
        return {"registered": True}

    @router.delete("/me/push-token", status_code=204)
    def delete_push_token(body: PushTokenIn, user: dict = current):
        with db.connect() as conn:
            conn.execute("DELETE FROM push_tokens WHERE token=? AND user_id=?", (body.token, user["id"]))
        return Response(status_code=204)

    @router.get("/me/scans")
    def list_scans(user: dict = current):
        with db.connect() as conn:
            rows = conn.execute("SELECT * FROM scans WHERE user_id=? ORDER BY created_at DESC LIMIT 200", (user["id"],))
            return [scan_out(dict(r)) for r in rows]

    @router.put("/me/scans/{scan_id}")
    def put_scan(scan_id: str, body: ScanIn, user: dict = current):
        """Upload a scan result saved on the phone (e.g. from before accounts). Safe to repeat."""
        if not UUID_RE.match(scan_id):
            raise HTTPException(400, "scan id must be a UUID")
        save_scan(db, user["id"], scan_id.lower(), body)
        return {"id": scan_id.lower()}

    @router.delete("/me/scans/{scan_id}", status_code=204)
    def delete_scan(scan_id: str, user: dict = current):
        with db.connect() as conn:
            conn.execute("DELETE FROM scans WHERE user_id=? AND id=?", (user["id"], scan_id.lower()))
        return Response(status_code=204)

    return router
