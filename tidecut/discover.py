"""Named beaches anywhere in the world, for the map.

GET /beaches/discover?south=&west=&north=&east= returns the beaches OpenStreetMap
knows by name (natural=beach) inside the part of the map on screen. The app shows
them as pins; tapping one opens the add-beach screen with the name and spot filled in.

The box is snapped outward to a 0.25° grid so nearby views share one cached
answer, and it must be zoomed in enough (at most MAX_SPAN degrees a side) to keep
each Overpass query small. Answers are cached for a week.
"""

from __future__ import annotations

import logging
import math
import time

import httpx

log = logging.getLogger("tidecut.discover")

GRID = 0.25
MAX_SPAN = 2.0       # degrees of latitude or longitude
MAX_RESULTS = 300


class DiscoverUnavailable(Exception):
    pass


def snap_box(south: float, west: float, north: float, east: float) -> tuple[float, float, float, float]:
    """Round the box outward to the grid, clamped to the world."""
    s = max(-90.0, math.floor(south / GRID) * GRID)
    w = max(-180.0, math.floor(west / GRID) * GRID)
    n = min(90.0, math.ceil(north / GRID) * GRID)
    e = min(180.0, math.ceil(east / GRID) * GRID)
    return s, w, n, e


def too_wide(south: float, west: float, north: float, east: float) -> bool:
    return north - south > MAX_SPAN or east - west > MAX_SPAN or east <= west or north <= south


def beach_query(box: tuple[float, float, float, float]) -> str:
    s, w, n, e = box
    bbox = f"{s:.4f},{w:.4f},{n:.4f},{e:.4f}"
    # out center gives one point per way or relation, which is all a pin needs.
    return f'[out:json][timeout:25];nwr["natural"="beach"]["name"]({bbox});out center {MAX_RESULTS};'


def parse_beaches(data: dict) -> list[dict]:
    out, seen = [], set()
    for el in data.get("elements") or []:
        name = ((el.get("tags") or {}).get("name") or "").strip()
        point = el.get("center") or el
        lat, lon = point.get("lat"), point.get("lon")
        if not name or lat is None or lon is None:
            continue
        key = f"osm:{el.get('type', 'x')}/{el.get('id', '')}"
        if key in seen:
            continue
        seen.add(key)
        out.append({"id": key, "name": name[:120], "latitude": round(float(lat), 5),
                    "longitude": round(float(lon), 5)})
    return out


class BeachFinder:
    def __init__(self, url: str, user_agent: str, timeout: float = 30.0, cache_s: float = 7 * 24 * 3600):
        self.url, self.user_agent, self.timeout, self.cache_s = url, user_agent, timeout, cache_s
        self._cache: dict[tuple[float, float, float, float], tuple[float, list[dict]]] = {}

    async def find(self, south: float, west: float, north: float, east: float) -> list[dict]:
        box = snap_box(south, west, north, east)
        hit = self._cache.get(box)
        if hit and hit[0] > time.monotonic():
            return hit[1]
        try:
            async with httpx.AsyncClient(headers={"User-Agent": self.user_agent}, timeout=self.timeout) as client:
                res = await client.post(self.url, data={"data": beach_query(box)})
                res.raise_for_status()
                beaches = parse_beaches(res.json())
        except (httpx.HTTPError, ValueError) as e:
            log.error("Overpass beach search failed: %s", e)
            raise DiscoverUnavailable(str(e)) from e
        if len(self._cache) > 2000:
            self._cache.clear()
        self._cache[box] = (time.monotonic() + self.cache_s, beaches)
        return beaches
