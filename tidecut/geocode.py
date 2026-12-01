"""Search US places by name with OpenStreetMap's Nominatim.

The public Nominatim server allows at most 1 request a second and asks every app
to identify itself and cache results (https://operations.osmfoundation.org/policies/nominatim/).
So searches go through the Tidecut server (never straight from phones), are
spaced at least a second apart, and are cached for a day. For heavy use, point
TIDECUT_GEOCODER_URL at your own Nominatim or a commercial Nominatim-compatible service.
"""

from __future__ import annotations

import asyncio
import logging
import time

import httpx

log = logging.getLogger("tidecut.geocode")

DEFAULT_GEOCODER_URL = "https://nominatim.openstreetmap.org/search"
ATTRIBUTION = "Search data © OpenStreetMap contributors"
MIN_INTERVAL_S = 1.0
CACHE_S = 24 * 3600


def _label(r: dict) -> str:
    """'Cocoa Beach, Brevard County, Florida' from a Nominatim result."""
    a = r.get("address") or {}
    name = r.get("name") or (r.get("display_name") or "").split(",")[0]
    place = a.get("city") or a.get("town") or a.get("village") or a.get("hamlet") or a.get("county")
    parts = [name] + [p for p in (place, a.get("state")) if p and p != name]
    return ", ".join(p for p in parts if p)


def parse_results(data: list) -> list[dict]:
    out = []
    for r in data or []:
        try:
            out.append({
                "name": r.get("name") or (r.get("display_name") or "").split(",")[0],
                "label": _label(r),
                "latitude": float(r["lat"]),
                "longitude": float(r["lon"]),
                "kind": r.get("type") or r.get("addresstype"),
            })
        except (KeyError, TypeError, ValueError):
            continue
    return [r for r in out if r["name"]]


class Geocoder:
    def __init__(self, url: str = DEFAULT_GEOCODER_URL, user_agent: str = "tidecut/0.1",
                 email: str | None = None, timeout: float = 15.0):
        self.url, self.user_agent, self.email, self.timeout = url, user_agent, email, timeout
        self._cache: dict[str, tuple[float, list[dict]]] = {}
        self._lock = asyncio.Lock()
        self._last_call = 0.0

    async def search(self, query: str) -> list[dict]:
        key = " ".join(query.lower().split())
        hit = self._cache.get(key)
        if hit and hit[0] > time.monotonic():
            return hit[1]
        params = {"q": query, "format": "jsonv2", "countrycodes": "us", "limit": 8, "addressdetails": 1}
        if self.email:
            params["email"] = self.email
        async with self._lock:  # one upstream request at a time, at least a second apart
            hit = self._cache.get(key)
            if hit and hit[0] > time.monotonic():
                return hit[1]
            wait = self._last_call + MIN_INTERVAL_S - time.monotonic()
            if wait > 0:
                await asyncio.sleep(wait)
            try:
                async with httpx.AsyncClient(headers={"User-Agent": self.user_agent}, timeout=self.timeout) as c:
                    res = await c.get(self.url, params=params)
                res.raise_for_status()
                results = parse_results(res.json())
            except (httpx.HTTPError, ValueError) as e:
                log.error("place search failed: %s", e)
                raise GeocoderUnavailable(str(e)) from e
            finally:
                self._last_call = time.monotonic()
        if len(self._cache) > 2000:
            self._cache.clear()
        self._cache[key] = (time.monotonic() + CACHE_S, results)
        return results


class GeocoderUnavailable(Exception):
    pass
