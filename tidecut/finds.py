"""Finds log: finds and marked spots uploaded from phones.

Finds belong to the signed-in account (guest or Apple; see accounts.py), so
they follow the user to a new phone. Each account only ever sees its own here; a find
its owner marks as shared also shows to Pro members at nearby beaches (community.py).

Uploads are idempotent: the phone picks each find's UUID, so if a sync is
interrupted and retried, it overwrites the same row instead of duplicating it.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator

from .config import Settings
from .db import Database, utcnow
from .insights import update_find_conditions
from .photos import PhotoStore

log = logging.getLogger("tidecut.finds")

DEVICE_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")
UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
PHOTO_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/heic": "heic"}


class FindIn(BaseModel):
    kind: Literal["find", "spot"]
    found_at: str
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    accuracy_m: float | None = Field(default=None, ge=0, le=100_000)
    beach_id: str | None = Field(default=None, max_length=100)
    depth_in: float | None = Field(default=None, ge=0, le=200)
    detector_reading: str | None = Field(default=None, max_length=200)
    notes: str | None = Field(default=None, max_length=5000)
    # Community (community.py): what it was, and whether the owner shares it. Spots never are.
    category: Literal["coin", "jewelry", "relic", "other"] | None = None
    title: str | None = Field(default=None, max_length=80)
    shared: bool = False
    updated_at: str

    @field_validator("found_at", "updated_at")
    @classmethod
    def _iso(cls, v: str) -> str:
        try:
            dt = datetime.fromisoformat(v.replace("Z", "+00:00"))
        except ValueError:
            raise ValueError("must be an ISO-8601 timestamp") from None
        if dt.tzinfo is None:
            raise ValueError("must include a time zone (e.g. end in Z)")
        return v


def _when(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def _looks_like(content_type: str, data: bytes) -> bool:
    if content_type == "image/jpeg":
        return data[:3] == b"\xff\xd8\xff"
    if content_type == "image/png":
        return data[:8] == b"\x89PNG\r\n\x1a\n"
    if content_type == "image/heic":
        return data[4:8] == b"ftyp" and data[8:12] in (b"heic", b"heix", b"mif1", b"msf1", b"hevc")
    return False


def _row_out(r: dict) -> dict:
    out = {k: r[k] for k in ("id", "kind", "found_at", "latitude", "longitude", "accuracy_m", "beach_id",
                             "depth_in", "detector_reading", "notes", "updated_at", "received_at")}
    out["has_photo"] = bool(r["photo_file"])
    out["category"] = r.get("category")
    out["title"] = r.get("title")
    out["shared"] = bool(r.get("shared"))
    try:
        out["conditions"] = json.loads(r["conditions"]) if r.get("conditions") else None
    except ValueError:
        out["conditions"] = None
    return out


def create_finds_router(db: Database, settings: Settings, require_user, photos: PhotoStore,
                        scoring_cfg: dict | None = None, medians: dict | None = None) -> APIRouter:
    router = APIRouter(prefix="/finds", tags=["finds"])
    max_bytes = int(settings.max_photo_mb * 1024 * 1024)

    current = Depends(require_user)

    def check_id(find_id: str) -> str:
        if not UUID_RE.match(find_id):
            raise HTTPException(400, "find id must be a UUID")
        return find_id.lower()

    def get_row(dev: str, find_id: str) -> dict | None:
        with db.connect() as conn:
            row = conn.execute("SELECT * FROM finds WHERE user_id=? AND id=?", (dev, find_id)).fetchone()
            return dict(row) if row else None

    @router.put("/{find_id}")
    def put_find(find_id: str, find: FindIn, user: dict = current):
        """Create or update a find. An older copy never overwrites a newer one."""
        dev, fid = user["id"], check_id(find_id)
        existing = get_row(dev, fid)
        if existing and _when(existing["updated_at"]) > _when(find.updated_at):
            log.info("[%s] find %s: ignored older update", dev[:8], fid)
            return _row_out(existing)
        with db.connect() as conn:
            conn.execute(
                """INSERT INTO finds (user_id, id, kind, found_at, latitude, longitude, accuracy_m, beach_id,
                                      depth_in, detector_reading, notes, category, title, shared,
                                      updated_at, received_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT(user_id, id) DO UPDATE SET kind=excluded.kind, found_at=excluded.found_at,
                     latitude=excluded.latitude, longitude=excluded.longitude, accuracy_m=excluded.accuracy_m,
                     beach_id=excluded.beach_id, depth_in=excluded.depth_in,
                     detector_reading=excluded.detector_reading, notes=excluded.notes,
                     category=excluded.category, title=excluded.title, shared=excluded.shared,
                     updated_at=excluded.updated_at, received_at=excluded.received_at""",
                (dev, fid, find.kind, find.found_at, find.latitude, find.longitude, find.accuracy_m,
                 find.beach_id, find.depth_in, find.detector_reading, find.notes, find.category,
                 (find.title or "").strip() or None, int(find.shared and find.kind == "find"),
                 find.updated_at, utcnow()),
            )
            moved = existing and (existing["found_at"] != find.found_at or existing["beach_id"] != find.beach_id)
            if moved:
                conn.execute("UPDATE finds SET conditions=NULL WHERE user_id=? AND id=?", (dev, fid))
        log.info("[%s] %s %s saved", dev[:8], find.kind, fid)
        if scoring_cfg and (not existing or moved or not existing.get("conditions")):
            update_find_conditions(db, dev, fid, scoring_cfg, medians)
        return _row_out(get_row(dev, fid))

    @router.put("/{find_id}/photo")
    async def put_photo(find_id: str, request: Request, user: dict = current):
        """Upload the photo as the raw request body (Content-Type image/jpeg, image/png or image/heic)."""
        dev, fid = user["id"], check_id(find_id)
        ctype = (request.headers.get("content-type") or "").split(";")[0].strip().lower()
        if ctype not in PHOTO_TYPES:
            raise HTTPException(415, f"photo must be one of: {', '.join(PHOTO_TYPES)}")
        if not get_row(dev, fid):
            raise HTTPException(404, "upload the find before its photo")
        declared = request.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > max_bytes:
            raise HTTPException(413, f"photo is larger than {settings.max_photo_mb:g} MB")

        chunks, size = [], 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > max_bytes:
                raise HTTPException(413, f"photo is larger than {settings.max_photo_mb:g} MB")
            chunks.append(chunk)
        data = b"".join(chunks)
        if not data:
            raise HTTPException(400, "photo is empty")
        if not _looks_like(ctype, data):
            raise HTTPException(415, f"file content is not a valid {ctype}")

        name = f"{fid}.{PHOTO_TYPES[ctype]}"
        try:
            photos.put(dev, name, data, ctype)
        except Exception as e:  # storage down or misconfigured: the phone keeps the photo and retries
            log.error("[%s] couldn't store photo for %s: %s", dev[:8], fid, e)
            raise HTTPException(503, "Photo storage isn't available right now. The photo will upload later.") from None

        old = get_row(dev, fid)["photo_file"]
        if old and old != name:
            photos.delete(dev, old)
        with db.connect() as conn:
            conn.execute("UPDATE finds SET photo_file=?, photo_type=? WHERE user_id=? AND id=?",
                         (name, ctype, dev, fid))
        log.info("[%s] photo for %s saved (%d KB)", dev[:8], fid, size // 1024)
        return {"id": fid, "has_photo": True, "bytes": size}

    @router.get("")
    def list_finds(user: dict = current):
        dev = user["id"]
        with db.connect() as conn:
            rows = conn.execute("SELECT * FROM finds WHERE user_id=? ORDER BY found_at DESC", (dev,))
            return [_row_out(dict(r)) for r in rows]

    @router.get("/{find_id}/photo")
    def get_photo(find_id: str, user: dict = current):
        dev, fid = user["id"], check_id(find_id)
        row = get_row(dev, fid)
        try:
            data = photos.get(dev, row["photo_file"]) if row and row["photo_file"] else None
        except Exception as e:
            log.error("[%s] couldn't read photo for %s: %s", dev[:8], fid, e)
            raise HTTPException(503, "Photo storage isn't available right now. Try again shortly.") from None
        if data is None:
            raise HTTPException(404, "no photo for this find")
        return Response(content=data, media_type=row["photo_type"], headers={"Cache-Control": "private, max-age=86400"})

    @router.delete("/{find_id}", status_code=204)
    def delete_find(find_id: str, user: dict = current):
        """Delete a find and its photo. Deleting one that's already gone is fine."""
        dev, fid = user["id"], check_id(find_id)
        row = get_row(dev, fid)
        if row:
            if row["photo_file"]:
                photos.delete(dev, row["photo_file"])
            with db.connect() as conn:
                conn.execute("DELETE FROM finds WHERE user_id=? AND id=?", (dev, fid))
            log.info("[%s] find %s deleted", dev[:8], fid)
        return Response(status_code=204)

    return router
