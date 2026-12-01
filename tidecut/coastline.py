"""Estimate which way a beach faces from OpenStreetMap coastline data.

OpenStreetMap draws every coastline (natural=coastline) so that land is on the
LEFT and water on the RIGHT as you walk along it. So the direction a stretch of
coast faces is its walking direction turned 90° clockwise.

For a beach point we take the coastline segments near the closest one, turn each
into a "water side" direction, and average them, weighting longer and closer
segments more. Averaging smooths out small wiggles in the drawn coastline.
"""

from __future__ import annotations

import logging
import math
import time
from dataclasses import dataclass

import httpx

from .geo import bearing_of, compass, local_xy

log = logging.getLogger("tidecut.coastline")

DEFAULT_OVERPASS_URL = "https://overpass-api.de/api/interpreter"
# Segments up to this much farther away than the nearest one still count.
NEAR_BAND_M = 400.0
# How quickly a segment's weight falls off with extra distance.
FALLOFF_M = 150.0
# If the nearest coastline is farther than this, the estimate isn't about this beach.
MAX_COAST_DISTANCE_M = 3000.0

LatLon = tuple[float, float]


@dataclass(frozen=True)
class FacingEstimate:
    deg: float               # compass bearing the beach faces, looking out to sea
    coast_distance_m: float  # from the point to the nearest coastline
    confidence: float        # 0..1; low when nearby coastlines point different ways

    def as_dict(self) -> dict:
        return {"deg": round(self.deg) % 360, "compass": compass(self.deg), "source": "coastline",
                "coast_distance_m": round(self.coast_distance_m),
                "confidence": round(self.confidence, 2)}


def _point_segment_distance(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    dx, dy = bx - ax, by - ay
    length2 = dx * dx + dy * dy
    t = 0.0 if length2 == 0 else max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / length2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def estimate_facing(ways: list[list[LatLon]], lat: float, lon: float) -> FacingEstimate | None:
    """Facing direction for a point, from coastline ways (each a list of (lat, lon) in OSM order)."""
    project = local_xy(lat, lon)
    segments = []
    for way in ways:
        pts = [project(a, b) for a, b in way]
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            if (ax, ay) != (bx, by):
                segments.append((ax, ay, bx, by, _point_segment_distance(0.0, 0.0, ax, ay, bx, by)))
    if not segments:
        return None
    nearest = min(s[4] for s in segments)
    if nearest > MAX_COAST_DISTANCE_M:
        return None

    east = north = total = 0.0
    for ax, ay, bx, by, d in segments:
        if d > nearest + NEAR_BAND_M:
            continue
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy)
        weight = length * math.exp(-(d - nearest) / FALLOFF_M)
        # Water is on the right: (dx, dy) turned 90° clockwise is (dy, -dx).
        east += weight * dy / length
        north += weight * -dx / length
        total += weight
    resultant = math.hypot(east, north)
    if total == 0 or resultant == 0:
        return None
    return FacingEstimate(deg=bearing_of(east, north), coast_distance_m=nearest,
                          confidence=resultant / total)


def overpass_query(lat: float, lon: float, half_deg: float) -> str:
    half_lon = half_deg / max(0.2, math.cos(math.radians(lat)))
    box = f"{lat - half_deg:.5f},{lon - half_lon:.5f},{lat + half_deg:.5f},{lon + half_lon:.5f}"
    # out geom(bbox) clips each way's geometry to the box, which keeps the answer small.
    return f'[out:json][timeout:20];way["natural"="coastline"]({box});out geom({box});'


def parse_ways(data: dict) -> list[list[LatLon]]:
    ways = []
    for el in data.get("elements") or []:
        geom = el.get("geometry") or []
        pts = [(float(g["lat"]), float(g["lon"])) for g in geom if g and "lat" in g and "lon" in g]
        if len(pts) >= 2:
            ways.append(pts)
    return ways


class CoastlineService:
    """Fetches coastline near a point from Overpass and estimates the facing. Results are cached."""

    def __init__(self, url: str = DEFAULT_OVERPASS_URL, user_agent: str = "tidecut/0.1",
                 timeout: float = 25.0, cache_s: float = 7 * 24 * 3600):
        self.url, self.user_agent, self.timeout, self.cache_s = url, user_agent, timeout, cache_s
        self._cache: dict[tuple[float, float], tuple[float, FacingEstimate | None]] = {}

    async def estimate(self, lat: float, lon: float) -> FacingEstimate | None:
        """None if there is no coastline within a few km. Raises CoastlineUnavailable if Overpass fails."""
        key = (round(lat, 4), round(lon, 4))
        hit = self._cache.get(key)
        if hit and hit[0] > time.monotonic():
            return hit[1]
        result = None
        async with httpx.AsyncClient(headers={"User-Agent": self.user_agent}, timeout=self.timeout) as client:
            # Look close first; widen once if the point is a little inland or offshore.
            for half in (0.02, 0.05):
                try:
                    res = await client.post(self.url, data={"data": overpass_query(lat, lon, half)})
                    res.raise_for_status()
                    ways = parse_ways(res.json())
                except (httpx.HTTPError, ValueError) as e:
                    log.error("Overpass request failed: %s", e)
                    raise CoastlineUnavailable(str(e)) from e
                result = estimate_facing(ways, lat, lon)
                if result:
                    break
        if len(self._cache) > 5000:
            self._cache.clear()
        self._cache[key] = (time.monotonic() + self.cache_s, result)
        return result


class CoastlineUnavailable(Exception):
    pass
