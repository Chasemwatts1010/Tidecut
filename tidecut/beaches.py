"""Adding any beach in the world, and fetching each beach's forecasts only when they're needed.

- GET  /geocode?q=...          search places by name (OpenStreetMap)
- GET  /beaches/lookup?lat&lon  preview a spot: where its tides come from, estimated facing
- GET  /beaches/discover?south&west&north&east  named beaches on screen, worldwide (OpenStreetMap)

Tides: a NOAA station within station_max_miles where there is one (US coasts), otherwise
Open-Meteo's global tide model (noaa_station = sources.MODEL_TIDES).
- POST /beaches                add a beach (or reuse one already added close by)

Forecast cache: a beach's tides, waves and weather are stored per beach and only
re-downloaded when they are older than the refresh interval, no matter how many
phones open it. Featured beaches, and user beaches someone opened in the last
week, are also kept fresh by the scheduler.
"""

from __future__ import annotations

import asyncio
import hashlib
import logging
import re
from datetime import datetime, timedelta, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator

from .coastline import CoastlineService, CoastlineUnavailable
from .config import Settings, beach_from_row
from .db import Database, utcnow
from .geo import compass, distance_mi
from .discover import BeachFinder, DiscoverUnavailable, too_wide
from .geocode import ATTRIBUTION, Geocoder, GeocoderUnavailable
from .refresh import refresh_beach
from .sources import MODEL_TIDES
from .stations import StationIndex, StationsUnavailable

log = logging.getLogger("tidecut.beaches")

SOURCES = ("tides", "marine", "weather")
# After a failed fetch, wait this long before trying that beach again on demand.
RETRY_AFTER = timedelta(minutes=15)
# How long POST /beaches waits for a new beach's first forecast before answering anyway.
FIRST_FETCH_WAIT_S = 45.0
COASTLINE_ATTRIBUTION = "Coastline data © OpenStreetMap contributors"


def _parse(ts: str | None) -> datetime | None:
    return datetime.fromisoformat(ts.replace("Z", "+00:00")) if ts else None


class ForecastCache:
    """Downloads a beach's forecasts only when they are stale, and only once at a time per beach."""

    def __init__(self, db: Database, settings: Settings, median_for=lambda beach_id: None):
        self.db, self.settings, self.median_for = db, settings, median_for
        self._locks: dict[str, asyncio.Lock] = {}
        self._tasks: set[asyncio.Task] = set()

    def is_fresh(self, beach_id: str, max_age: timedelta | None = None) -> bool:
        """Every source succeeded within max_age, or was tried in the last RETRY_AFTER."""
        max_age = max_age or timedelta(hours=self.settings.refresh_hours)
        now = datetime.now(timezone.utc)
        statuses = self.db.statuses(beach_id)
        for name in SOURCES:
            s = statuses.get(name)
            if not s:
                return False
            ok = (success := _parse(s["last_success"])) and now - success < max_age
            recently_tried = (attempt := _parse(s["last_attempt"])) and now - attempt < RETRY_AFTER
            if not (ok or recently_tried):
                return False
        return True

    def has_data(self, beach_id: str) -> bool:
        return bool(self.db.statuses(beach_id))

    async def ensure(self, row: dict) -> bool:
        """Download the beach's forecasts if they are stale. True if a download ran."""
        if self.is_fresh(row["id"]):
            return False
        lock = self._locks.setdefault(row["id"], asyncio.Lock())
        async with lock:
            if self.is_fresh(row["id"]):  # someone else just fetched it
                return False
            beach = beach_from_row(row, self.median_for(row["id"]))
            async with httpx.AsyncClient(headers={"User-Agent": self.settings.user_agent}) as client:
                await refresh_beach(client, self.db, beach, self.settings)
            return True

    def ensure_in_background(self, row: dict) -> None:
        if self.is_fresh(row["id"]) or self._locks.get(row["id"], asyncio.Lock()).locked():
            return
        task = asyncio.create_task(self.ensure(row))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def due_for_scheduled_refresh(self, rows: list[dict]) -> list[dict]:
        """Rows the scheduler should refresh: not refreshed (by anyone) in the last half interval."""
        half = timedelta(hours=self.settings.refresh_hours / 2)
        return [r for r in rows if not self.is_fresh(r["id"], max_age=half)]


MODEL_NAME = "Global tide model"
MODEL_WARNING = ("Tides here come from a global ocean model, not a local tide station, so times can be "
                 "off by up to half an hour, more in bays and estuaries.")


def model_station() -> dict:
    return {"id": MODEL_TIDES, "name": MODEL_NAME, "distance_mi": None, "far": False,
            "source": "model", "warning": MODEL_WARNING}


def station_info(row: dict, stations: StationIndex, settings: Settings) -> dict | None:
    if row["noaa_station"] == MODEL_TIDES:
        return model_station()
    st = stations.get(row["noaa_station"])
    dist = row.get("station_distance_mi")
    if dist is None and st:
        dist = distance_mi(row["latitude"], row["longitude"], st.latitude, st.longitude)
    if not st and dist is None:
        return {"id": row["noaa_station"], "name": row.get("station_name"), "distance_mi": None, "far": False}
    info = (st.as_dict(dist, settings.station_warn_miles) if st else
            {"id": row["noaa_station"], "name": row.get("station_name"),
             "distance_mi": round(dist, 1), "far": dist > settings.station_warn_miles})
    info["warning"] = station_warning(dist, settings) if dist is not None else None
    return info


def station_warning(dist: float, settings: Settings) -> str | None:
    if dist <= settings.station_warn_miles:
        return None
    return (f"The nearest NOAA tide station is {dist:.0f} miles away, so tide times and heights "
            "at this beach may be less accurate.")


def beach_summary(row: dict, stations: StationIndex, settings: Settings) -> dict:
    return {
        "id": row["id"], "name": row["name"], "latitude": row["latitude"], "longitude": row["longitude"],
        "noaa_station": row["noaa_station"], "facing_deg": row["facing_deg"],
        "facing_compass": compass(row["facing_deg"]), "facing_source": row.get("facing_source") or "config",
        "kind": row.get("kind") or "featured", "station": station_info(row, stations, settings),
        # The beach's IANA time zone, for showing its times on its own clock. None until known.
        "timezone": row.get("timezone"),
    }


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:40] or "beach"


def make_beach_id(name: str, lat: float, lon: float, station: str, taken) -> str:
    digest = hashlib.sha1(f"{lat:.5f},{lon:.5f},{station}".encode()).hexdigest()
    for n in (6, 10, 40):
        candidate = f"{_slug(name)}-{digest[:n]}"
        if not taken(candidate):
            return candidate
    raise RuntimeError("couldn't make a unique beach id")


class NewBeach(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    noaa_station: str | None = Field(default=None, max_length=20)
    facing_deg: float | None = Field(default=None, ge=0, lt=360,
                                     description="Set by the user; omit to estimate from the coastline")

    @field_validator("name")
    @classmethod
    def _strip(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("name is empty")
        return v


def create_beaches_router(db: Database, settings: Settings, stations: StationIndex, cache: ForecastCache,
                          geocoder: Geocoder, coastline: CoastlineService, require_user,
                          pro=None, finder: BeachFinder | None = None) -> APIRouter:
    router = APIRouter(tags=["beaches"])

    async def nearest_stations(lat: float, lon: float):
        try:
            await stations.ensure()
        except StationsUnavailable:
            # Without NOAA's list the global model still covers the spot.
            log.warning("NOAA station list unavailable; using model tides")
            return []
        return stations.nearest(lat, lon, 3)

    def same_beach(lat: float, lon: float, station_id: str | None) -> tuple[dict, float] | None:
        best = None
        for row in db.beaches_near(lat, lon, settings.same_beach_miles / 60 + 0.01):
            if station_id is not None and row["noaa_station"] != station_id:
                continue
            d = distance_mi(lat, lon, row["latitude"], row["longitude"])
            if d <= settings.same_beach_miles and (best is None or d < best[1]):
                best = (row, d)
        return best

    @router.get("/geocode")
    async def geocode(q: str = Query(min_length=2, max_length=100)):
        """Search places and beaches by name, anywhere in the world."""
        try:
            results = await geocoder.search(q)
        except GeocoderUnavailable:
            raise HTTPException(503, "Search isn't available right now. Try again, or tap the map.") from None
        return {"results": results, "attribution": ATTRIBUTION}

    @router.get("/beaches/discover")
    async def discover(south: float = Query(ge=-90, le=90), west: float = Query(ge=-180, le=180),
                       north: float = Query(ge=-90, le=90), east: float = Query(ge=-180, le=180)):
        """Named beaches in the part of the map on screen. Zoomed out too far: none, and zoom_in."""
        if too_wide(south, west, north, east):
            return {"beaches": [], "zoom_in": True, "attribution": ATTRIBUTION}
        if finder is None:
            raise HTTPException(503, "Beach pins aren't available right now.")
        try:
            found = await finder.find(south, west, north, east)
        except DiscoverUnavailable:
            raise HTTPException(503, "Beach pins aren't available right now. Tap the coast to add a spot.") from None
        inside = [b for b in found if south <= b["latitude"] <= north and west <= b["longitude"] <= east]
        return {"beaches": inside, "zoom_in": False, "attribution": ATTRIBUTION}

    @router.get("/beaches/lookup")
    async def lookup(lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180)):
        """What adding a beach here would look like: where its tides come from, facing, nearby beach."""
        near = await nearest_stations(lat, lon)
        noaa = bool(near) and near[0][1] <= settings.station_max_miles
        facing, note, coast_found = None, None, False
        try:
            est = await coastline.estimate(lat, lon)
        except CoastlineUnavailable:
            est, note = None, "Coastline data isn't available right now. Point the arrow out to sea."
            coast_found = True  # can't tell; let them add it and set the direction themselves
        if est:
            coast_found = True
            facing = est.as_dict()
            if est.confidence < 0.6:
                note = "The coastline bends a lot here. Check that the arrow points out to sea."
        elif note is None:
            note = "No coastline found close to this spot. Point the arrow out to sea."
        covered = noaa or coast_found
        existing = same_beach(lat, lon, None)
        return {
            "latitude": lat, "longitude": lon,
            "in_coverage": covered,
            "tide_source": "noaa" if noaa else "model",
            "coverage_message": None if covered else (
                "No ocean coastline found near this spot. Move the pin to the water's edge."),
            "stations": [s.as_dict(d, settings.station_warn_miles) for s, d in near] if noaa else [model_station()],
            "station_warning": (station_warning(near[0][1], settings) if noaa else MODEL_WARNING),
            "facing": facing if covered else None,
            "facing_note": note,
            "existing": ({"id": existing[0]["id"], "name": existing[0]["name"],
                          "distance_mi": round(existing[1], 2)} if existing else None),
            "attribution": COASTLINE_ATTRIBUTION,
        }

    @router.post("/beaches")
    async def add_beach(body: NewBeach, user: dict = Depends(require_user)):
        """Add a beach. If one with the same tide station is already this close, return it instead."""
        x_device_id = user["id"]  # the account adding it
        near = await nearest_stations(body.latitude, body.longitude)
        if body.noaa_station == MODEL_TIDES:
            st, dist = None, float("inf")
        elif body.noaa_station:
            st = stations.get(body.noaa_station)
            if not st:
                raise HTTPException(422, f"unknown NOAA station {body.noaa_station!r}")
            dist = distance_mi(body.latitude, body.longitude, st.latitude, st.longitude)
        elif near:
            st, dist = near[0]
        else:
            st, dist = None, float("inf")
        if st and dist > settings.station_max_miles:
            if body.noaa_station:  # they picked a station, and it's too far away to use
                raise HTTPException(422, f"That tide station is more than {settings.station_max_miles:.0f} miles "
                                         "from this spot. Pick a closer one.")
            st = None
        est = None
        if not st:
            # No NOAA station close enough: the global tide model, which needs open water.
            dist = None
            try:
                est = await coastline.estimate(body.latitude, body.longitude)
                if est is None:
                    raise HTTPException(422, "No ocean coastline found near this spot. "
                                             "Move the pin to the water's edge.")
            except CoastlineUnavailable:
                est = None
        station_id = st.id if st else MODEL_TIDES

        existing = same_beach(body.latitude, body.longitude, station_id)
        if existing:
            row = existing[0]
            db.touch_beach(row["id"], utcnow())
            await _first_fetch(row)
            return {"created": False, "beach": beach_summary(db.get_beach(row["id"]), stations, settings)}

        since = (datetime.now(timezone.utc) - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
        # An abuse guard on new forecast work, not a plan limit: Pro gets a much higher ceiling.
        daily = settings.new_beaches_per_day
        if pro is not None and pro.is_pro(x_device_id):
            daily = settings.new_beaches_per_day_pro
        if db.beaches_created_since(x_device_id, since) >= daily:
            raise HTTPException(429, "You've added a lot of beaches today. Try again tomorrow.")

        if body.facing_deg is not None:
            facing, facing_source = body.facing_deg, "user"
        else:
            if est is None:
                try:
                    est = await coastline.estimate(body.latitude, body.longitude)
                except CoastlineUnavailable:
                    est = None
            if not est:
                raise HTTPException(422, "Couldn't work out which way this beach faces. "
                                         "Set the direction with the arrow.")
            facing, facing_source = round(est.deg) % 360, "coastline"

        row = {
            "id": make_beach_id(body.name, body.latitude, body.longitude, station_id,
                                lambda i: db.get_beach(i) is not None),
            "name": body.name, "latitude": body.latitude, "longitude": body.longitude,
            "noaa_station": station_id, "facing_deg": float(facing), "facing_source": facing_source,
            "station_name": st.name if st else MODEL_NAME,
            "station_distance_mi": round(dist, 2) if dist is not None else None,
            "created_by": x_device_id, "created_at": utcnow(),
        }
        db.add_user_beach(row)
        log.info("[%s] beach added: %s (tides %s, %s, faces %s)", x_device_id[:8], row["id"], station_id,
                 f"{dist:.1f} mi" if dist is not None else "model", compass(facing))
        await _first_fetch(row)
        return {"created": True, "beach": beach_summary(db.get_beach(row["id"]), stations, settings)}

    async def _first_fetch(row: dict) -> None:
        """Get forecasts before answering, so the beach opens with data (but don't wait forever)."""
        try:
            await asyncio.wait_for(asyncio.shield(cache.ensure(row)), FIRST_FETCH_WAIT_S)
        except asyncio.TimeoutError:
            log.warning("[%s] first forecast is slow; it will finish in the background", row["id"])

    return router
