"""Small geometry helpers: distances, bearings, compass names."""

from __future__ import annotations

import math

EARTH_RADIUS_MI = 3958.8
METERS_PER_MILE = 1609.344

COMPASS_16 = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
              "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]


def distance_mi(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in miles (haversine)."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * EARTH_RADIUS_MI * math.asin(min(1.0, math.sqrt(a)))


def compass(deg: float) -> str:
    """0 → 'N', 112 → 'ESE'."""
    return COMPASS_16[round((deg % 360) / 22.5) % 16]


def local_xy(lat0: float, lon0: float):
    """A function mapping (lat, lon) to meters east/north of (lat0, lon0). Good to a few km."""
    m_per_deg_lat = 110_574.0
    m_per_deg_lon = 111_320.0 * math.cos(math.radians(lat0))

    def project(lat: float, lon: float) -> tuple[float, float]:
        return (lon - lon0) * m_per_deg_lon, (lat - lat0) * m_per_deg_lat
    return project


def bearing_of(east: float, north: float) -> float:
    """Compass bearing (0 = north, 90 = east) of a vector."""
    return math.degrees(math.atan2(east, north)) % 360
