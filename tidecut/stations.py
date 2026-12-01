"""NOAA tide prediction stations: download the list, store it, find the nearest ones.

NOAA's metadata API lists about 3,500 stations with tide predictions (reference
stations with their own harmonic constants, and subordinate stations predicted
from a nearby reference). The list rarely changes, so it is kept in SQLite and
re-downloaded once a week.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import httpx

from .db import Database, utcnow
from .geo import distance_mi

log = logging.getLogger("tidecut.stations")

STATIONS_URL = "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations.json"
MAX_AGE = timedelta(days=7)


@dataclass(frozen=True)
class Station:
    id: str
    name: str
    state: str
    latitude: float
    longitude: float
    reference: bool  # True: harmonic station; False: subordinate (offsets from a reference)

    def as_dict(self, distance: float | None = None, warn_miles: float | None = None) -> dict:
        d = {"id": self.id, "name": self.name, "state": self.state or None,
             "latitude": self.latitude, "longitude": self.longitude}
        if distance is not None:
            d["distance_mi"] = round(distance, 1)
            if warn_miles is not None:
                d["far"] = distance > warn_miles
        return d


def parse_stations(data: dict) -> list[Station]:
    out = []
    for s in data.get("stations") or []:
        try:
            out.append(Station(id=str(s["id"]).strip(), name=str(s.get("name") or s["id"]).strip(),
                               state=(s.get("state") or "").strip(),
                               latitude=float(s["lat"]), longitude=float(s["lng"]),
                               reference=s.get("type") == "R"))
        except (KeyError, TypeError, ValueError):
            log.warning("skipping malformed NOAA station %r", s)
    return out


class StationIndex:
    """The station list, loaded from SQLite and refreshed from NOAA when it is a week old."""

    def __init__(self, db: Database, timeout: float = 30.0):
        self.db, self.timeout = db, timeout
        self._stations: list[Station] = []
        self._by_id: dict[str, Station] = {}
        self._lock = asyncio.Lock()
        self._load_from_db()

    def _load_from_db(self) -> None:
        rows = self.db.load_stations()
        self._stations = [Station(r["id"], r["name"], r["state"], r["latitude"], r["longitude"],
                                  bool(r["reference"])) for r in rows]
        self._by_id = {s.id: s for s in self._stations}

    @property
    def loaded(self) -> bool:
        return bool(self._stations)

    def get(self, station_id: str) -> Station | None:
        return self._by_id.get(station_id)

    async def ensure(self, client: httpx.AsyncClient | None = None) -> None:
        """Download the list if we have none, or it is more than a week old.

        If the download fails but an older list exists, keep using it.
        """
        fetched = self.db.stations_fetched_at()
        fresh = fetched and datetime.now(timezone.utc) - _parse(fetched) < MAX_AGE
        if self.loaded and fresh:
            return
        async with self._lock:
            fetched = self.db.stations_fetched_at()
            if self.loaded and fetched and datetime.now(timezone.utc) - _parse(fetched) < MAX_AGE:
                return
            try:
                own = client is None
                client = client or httpx.AsyncClient(headers={"User-Agent": "tidecut/0.1"})
                try:
                    res = await client.get(STATIONS_URL, params={"type": "tidepredictions"}, timeout=self.timeout)
                    res.raise_for_status()
                    stations = parse_stations(res.json())
                finally:
                    if own:
                        await client.aclose()
                if not stations:
                    raise ValueError("NOAA returned no stations")
            except (httpx.HTTPError, ValueError) as e:
                if self.loaded:
                    log.warning("couldn't update the NOAA station list (%s); using the saved one", e)
                    return
                raise StationsUnavailable(f"couldn't download NOAA's station list: {e}") from e
            self.db.save_stations(stations, utcnow())
            self._load_from_db()
            log.info("NOAA station list updated: %d stations", len(stations))

    def nearest(self, lat: float, lon: float, n: int = 3) -> list[tuple[Station, float]]:
        """The n nearest stations with their distance in miles, nearest first."""
        scored = sorted(((distance_mi(lat, lon, s.latitude, s.longitude), s) for s in self._stations),
                        key=lambda t: t[0])
        return [(s, d) for d, s in scored[:n]]


class StationsUnavailable(Exception):
    pass


def _parse(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))
