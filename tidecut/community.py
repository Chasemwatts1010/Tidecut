"""Community finds: what other hunters dug up at a beach, for Tidecut Pro members.

Sharing is opt-in for each find (finds.shared, set from the phone). A shared find shows
at every beach within COMMUNITY_RADIUS_MI of where it was made (last RECENT_DAYS days). While a
beach has fewer than AREA_MIN finds that close, it shows the wider area instead (AREA_RADIUS_MI,
AREA_DAYS), so early hunters see something before their own beach fills up. Each find has:
  - what it was (category and a short title), when (to the hour), depth and detector reading
  - the conditions it came at (dig score, tide height, surf; see insights.py)
  - its photo, if it has one
  - the finder's chosen display name ("A Tidecut hunter" if they never set one)
Never its coordinates, notes, or anything that identifies the account. Marked spots are never
shared.

Anyone signed in sees how many finds were shared near a beach (the teaser on the free plan);
the finds themselves and their photos need Pro, checked with RevenueCat (subscriptions.py).

Safety (App Store guideline 1.2): any account can report a find (it's hidden for them at once,
and for everyone after REPORT_HIDE_COUNT different reports) or block a finder (all their finds
are hidden for the blocker). Reports are logged for review.
"""

from __future__ import annotations

import hashlib
import json
import logging
import math
import re
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from .db import Database, upsert, utcnow
from .photos import PhotoStore

log = logging.getLogger("tidecut.community")

COMMUNITY_RADIUS_MI = 3.0
RECENT_DAYS = 30
AREA_MIN = 3
AREA_RADIUS_MI = 25.0
AREA_DAYS = 90
FEED_LIMIT = 50
REPORT_HIDE_COUNT = 3
DEFAULT_NAME = "A Tidecut hunter"
CATEGORIES = ("coin", "jewelry", "relic", "other")
UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
AUTHOR_RE = re.compile(r"^[0-9a-f]{16}$")
NAME_RE = re.compile(r"^[\w .'\-]{2,24}$", re.UNICODE)
MI_PER_DEG_LAT = 69.0


def author_key(user_id: str) -> str:
    """A stable public ID for a finder, so phones can block them. Not reversible to the account."""
    return hashlib.sha256(f"tidecut-author:{user_id}".encode()).hexdigest()[:16]


def _miles(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 3958.8 * 2 * math.asin(math.sqrt(min(1.0, a)))


def _since(days: int) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%SZ")


def _hour(ts: str) -> str:
    """Round a time down to the hour: enough to compare tides, less to go on than the minute."""
    dt = datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone(timezone.utc)
    return dt.replace(minute=0, second=0, microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


class ProfileIn(BaseModel):
    display_name: str | None = Field(default=None, max_length=24)


class ReportIn(BaseModel):
    reason: Literal["inappropriate", "spam", "location", "other"] = "inappropriate"


def create_community_router(db: Database, require_user, pro, photos: PhotoStore) -> APIRouter:
    router = APIRouter(prefix="/community", tags=["community"])
    current = Depends(require_user)

    def beach_or_404(beach_id: str) -> dict:
        b = db.get_beach(beach_id)
        if not b:
            raise HTTPException(404, f"unknown beach {beach_id!r}")
        return b

    def require_pro(user: dict) -> None:
        if not pro.is_pro(user["id"]):
            raise HTTPException(403, {"code": "pro_required",
                                      "message": "Finds from other hunters are part of Tidecut Pro."})

    def hidden_for(viewer: str) -> tuple[set[tuple[str, str]], set[str]]:
        """Finds this viewer reported, and finders they blocked."""
        with db.connect() as conn:
            reported = {(r["user_id"], r["find_id"]) for r in conn.execute(
                "SELECT user_id, find_id FROM community_reports WHERE reporter_id=?", (viewer,))}
            blocked = {r["blocked_key"] for r in conn.execute(
                "SELECT blocked_key FROM community_blocks WHERE user_id=?", (viewer,))}
        return reported, blocked

    def shared_near(b: dict, since: str | None, viewer: str | None, radius: float = COMMUNITY_RADIUS_MI) -> list[dict]:
        """Shared, visible finds within `radius` miles of beach b, newest first."""
        dlat = radius / MI_PER_DEG_LAT
        dlon = dlat / max(0.2, math.cos(math.radians(b["latitude"])))
        sql = ("SELECT f.*, p.display_name FROM finds f LEFT JOIN community_profiles p ON p.user_id = f.user_id "
               "WHERE f.shared=1 AND f.hidden=0 AND f.kind='find' "
               "AND f.latitude BETWEEN ? AND ? AND f.longitude BETWEEN ? AND ?")
        args: list = [b["latitude"] - dlat, b["latitude"] + dlat, b["longitude"] - dlon, b["longitude"] + dlon]
        if since:
            sql += " AND f.found_at >= ?"
            args.append(since)
        sql += " ORDER BY f.found_at DESC"
        with db.connect() as conn:
            rows = [dict(r) for r in conn.execute(sql, args)]
        for r in rows:
            r["_miles"] = _miles(b["latitude"], b["longitude"], r["latitude"], r["longitude"])
        rows = [r for r in rows if r["_miles"] <= radius]
        if viewer:
            reported, blocked = hidden_for(viewer)
            rows = [r for r in rows if (r["user_id"], r["id"]) not in reported
                    and author_key(r["user_id"]) not in blocked]
        return rows

    def nearby(b: dict, viewer: str) -> tuple[list[dict], dict]:
        """The finds a beach shows, and which window they came from: the beach, or the wider area."""
        rows = shared_near(b, _since(RECENT_DAYS), viewer)
        if len(rows) >= AREA_MIN:
            return rows, {"scope": "beach", "radius_mi": COMMUNITY_RADIUS_MI, "days": RECENT_DAYS}
        wide = shared_near(b, _since(AREA_DAYS), viewer, AREA_RADIUS_MI)
        if len(wide) > len(rows):
            return wide, {"scope": "area", "radius_mi": AREA_RADIUS_MI, "days": AREA_DAYS}
        return rows, {"scope": "beach", "radius_mi": COMMUNITY_RADIUS_MI, "days": RECENT_DAYS}

    def public(r: dict, viewer: str) -> dict:
        try:
            cond = json.loads(r["conditions"]) if r.get("conditions") else None
        except ValueError:
            cond = None
        return {
            "id": r["id"],
            "author": author_key(r["user_id"]),
            "author_name": r.get("display_name") or DEFAULT_NAME,
            "mine": r["user_id"] == viewer,
            "category": r.get("category") if r.get("category") in CATEGORIES else "other",
            "title": r.get("title") or None,
            "found_at": _hour(r["found_at"]),
            "depth_in": r.get("depth_in"),
            "detector_reading": r.get("detector_reading"),
            "has_photo": bool(r.get("photo_file")),
            # Whole miles from the beach, and only beyond the beach radius (never closer detail).
            "miles_away": round(r["_miles"]) if r.get("_miles", 0) > COMMUNITY_RADIUS_MI else None,
            "conditions": {k: cond.get(k) for k in ("score", "tide_ft", "surf_ft", "surf_peak_ft", "hours_from_low")}
            if cond else None,
        }

    @router.get("/beaches/{beach_id}/summary")
    def summary(beach_id: str, user: dict = current):
        """How many finds were shared near this beach lately. Free, so the app can show what Pro unlocks."""
        b = beach_or_404(beach_id)
        rows, window = nearby(b, user["id"])
        cats = {c: 0 for c in CATEGORIES}
        for r in rows:
            cats[r.get("category") if r.get("category") in CATEGORIES else "other"] += 1
        scores = [s for s in (public(r, user["id"])["conditions"] or {} for r in rows)
                  if s.get("score") is not None]
        return {
            "beach_id": beach_id,
            **window,
            "count": len(rows),
            "hunters": len({r["user_id"] for r in rows}),
            "categories": cats,
            "avg_score": round(sum(s["score"] for s in scores) / len(scores), 1) if scores else None,
            "pro": pro.is_pro(user["id"]),
        }

    @router.get("/beaches/{beach_id}/finds")
    def beach_finds(beach_id: str, user: dict = current):
        """Shared finds near this beach, newest first (Pro)."""
        b = beach_or_404(beach_id)
        require_pro(user)
        rows, window = nearby(b, user["id"])
        return {"beach_id": beach_id, **window, "finds": [public(r, user["id"]) for r in rows[:FEED_LIMIT]]}

    @router.get("/hot")
    def hot_beaches(user: dict = current):
        """Featured and saved beaches ranked by finds shared in the last 30 days (Pro)."""
        require_pro(user)
        with db.connect() as conn:
            saved = {r["beach_id"] for r in conn.execute("SELECT beach_id FROM saved_beaches WHERE user_id=?",
                                                         (user["id"],))}
        beaches = db.list_beaches() + [b for b in (db.get_beach(i) for i in saved) if b and b["kind"] != "featured"]
        since = _since(RECENT_DAYS)
        out = []
        for b in beaches:
            rows = shared_near(b, since, user["id"])
            if rows:
                out.append({"beach_id": b["id"], "name": b["name"], "count": len(rows),
                            "last_found_at": _hour(rows[0]["found_at"])})
        out.sort(key=lambda x: (-x["count"], x["name"]))
        return {"days": RECENT_DAYS, "beaches": out[:10]}

    def shared_row(find_id: str) -> dict:
        if not UUID_RE.match(find_id):
            raise HTTPException(400, "find id must be a UUID")
        with db.connect() as conn:
            row = conn.execute("SELECT * FROM finds WHERE id=? AND shared=1 AND hidden=0 AND kind='find'",
                               (find_id.lower(),)).fetchone()
        if not row:
            raise HTTPException(404, "no shared find with that id")
        return dict(row)

    @router.get("/finds/{find_id}/photo")
    def photo(find_id: str, user: dict = current):
        require_pro(user)
        row = shared_row(find_id)
        reported, blocked = hidden_for(user["id"])
        if (row["user_id"], row["id"]) in reported or author_key(row["user_id"]) in blocked:
            raise HTTPException(404, "no shared find with that id")
        try:
            data = photos.get(row["user_id"], row["photo_file"]) if row.get("photo_file") else None
        except Exception as e:
            log.error("couldn't read shared photo %s: %s", find_id, e)
            raise HTTPException(503, "Photo storage isn't available right now. Try again shortly.") from None
        if data is None:
            raise HTTPException(404, "no photo for this find")
        return Response(content=data, media_type=row["photo_type"], headers={"Cache-Control": "private, max-age=86400"})

    @router.post("/finds/{find_id}/report", status_code=204)
    def report(find_id: str, body: ReportIn, user: dict = current):
        """Hide a find for the reporter now; for everyone after REPORT_HIDE_COUNT reports."""
        row = shared_row(find_id)
        if row["user_id"] == user["id"]:
            raise HTTPException(400, "that's your own find")
        with db.connect() as conn:
            conn.execute(upsert("community_reports", ["reporter_id", "user_id", "find_id", "reason", "created_at"],
                                ["reporter_id", "user_id", "find_id"]),
                         (user["id"], row["user_id"], row["id"], body.reason, utcnow()))
            n = conn.execute("SELECT COUNT(*) FROM community_reports WHERE user_id=? AND find_id=?",
                             (row["user_id"], row["id"])).fetchone()[0]
            if n >= REPORT_HIDE_COUNT:
                conn.execute("UPDATE finds SET hidden=1 WHERE user_id=? AND id=?", (row["user_id"], row["id"]))
        log.warning("community find %s reported (%s); %d report(s)%s", row["id"], body.reason, n,
                    ", now hidden for everyone" if n >= REPORT_HIDE_COUNT else "")
        return Response(status_code=204)

    @router.post("/authors/{author}/block", status_code=204)
    def block(author: str, user: dict = current):
        if not AUTHOR_RE.match(author):
            raise HTTPException(400, "unknown finder")
        if author == author_key(user["id"]):
            raise HTTPException(400, "you can't block yourself")
        with db.connect() as conn:
            conn.execute(upsert("community_blocks", ["user_id", "blocked_key", "created_at"], ["user_id", "blocked_key"]),
                         (user["id"], author, utcnow()))
        return Response(status_code=204)

    @router.delete("/blocks", status_code=204)
    def unblock_all(user: dict = current):
        with db.connect() as conn:
            conn.execute("DELETE FROM community_blocks WHERE user_id=?", (user["id"],))
        return Response(status_code=204)

    @router.get("/profile")
    def get_profile(user: dict = current):
        with db.connect() as conn:
            r = conn.execute("SELECT display_name FROM community_profiles WHERE user_id=?", (user["id"],)).fetchone()
            shared = conn.execute("SELECT COUNT(*) FROM finds WHERE user_id=? AND shared=1", (user["id"],)).fetchone()[0]
            blocked = conn.execute("SELECT COUNT(*) FROM community_blocks WHERE user_id=?", (user["id"],)).fetchone()[0]
        return {"display_name": r["display_name"] if r else None, "default_name": DEFAULT_NAME,
                "shared_count": shared, "blocked_count": blocked}

    @router.put("/profile")
    def put_profile(body: ProfileIn, user: dict = current):
        name = " ".join((body.display_name or "").split())
        if name and not NAME_RE.match(name):
            raise HTTPException(400, "Use 2–24 letters, numbers, spaces, dots, dashes or apostrophes.")
        with db.connect() as conn:
            conn.execute(upsert("community_profiles", ["user_id", "display_name", "updated_at"], ["user_id"]),
                         (user["id"], name or None, utcnow()))
        return get_profile(user)

    return router
