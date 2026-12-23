"""Tides from the global ocean model, for beaches far from any NOAA station."""

import asyncio
import math
from datetime import datetime, timedelta, timezone

import httpx
import pytest
import respx

from tidecut.config import Beach, Settings
from tidecut.sources import (MARINE_URL, MODEL_TIDES, SourceError, fetch_model_tides, model_tide_rows,
                             tide_extremes, tides_for)

T0 = datetime(2027, 1, 1, tzinfo=timezone.utc)
PERIOD_H = 12.42  # the main lunar tide


def series(hours=72, amp=1.5, wobble=0.0):
    times = [(T0 + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in range(hours)]
    levels = [amp * math.cos(2 * math.pi * h / PERIOD_H) + wobble * math.sin(h * 2.7) for h in range(hours)]
    return times, levels


def test_finds_alternating_highs_and_lows_near_the_true_times():
    times, levels = series()
    ext = tide_extremes(times, levels)
    kinds = [e["type"] for e in ext]
    assert all(a != b for a, b in zip(kinds, kinds[1:]))
    assert len(ext) == pytest.approx(72 / PERIOD_H * 2, abs=1)
    # The first low is at half a period; the fit should land within ten minutes of it.
    first_low = next(e for e in ext if e["type"] == "low")
    true_low = T0 + timedelta(hours=PERIOD_H / 2)
    assert abs((first_low["time"] - true_low).total_seconds()) < 600
    assert first_low["level_m"] == pytest.approx(-1.5, abs=0.02)


def test_small_wiggles_are_not_tides():
    times = [(T0 + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in range(8)]
    levels = [0.0, 0.5, 1.0, 0.99, 1.01, 1.0, 0.5, 0.0]  # one high with a 2 cm wobble on top
    ext = tide_extremes(times, levels)
    assert [e["type"] for e in ext] == ["high"]


def test_heights_are_measured_from_an_average_low():
    times, levels = series()
    rows = model_tide_rows(times, levels)
    lows = [r["height_ft"] for r in rows if r["type"] == "low"]
    highs = [r["height_ft"] for r in rows if r["type"] == "high"]
    assert all(abs(h) < 0.1 for h in lows)  # every low is the same here, so each is ~0 ft
    assert all(h == pytest.approx(3.0 * 3.28084, abs=0.1) for h in highs)
    assert all(r["time"].endswith("Z") for r in rows)


def test_flat_or_missing_sea_level_is_an_error():
    times, _ = series(24)
    with pytest.raises(SourceError):
        model_tide_rows(times, [0.0] * 24)


def test_fetch_model_tides_and_routing():
    beach = Beach(id="b", name="Grande Plage", latitude=43.48, longitude=-1.56,
                  noaa_station=MODEL_TIDES, facing_deg=270)
    times, levels = series(24 * 9)
    settings = Settings(http_retries=1)

    async def run(payload):
        async with httpx.AsyncClient() as c:
            return await tides_for(c, beach, settings)

    with respx.mock() as router:
        route = router.get(MARINE_URL).respond(200, json={"hourly": {"time": times, "sea_level_height_msl": levels}})
        rows, window = asyncio.run(run(None))
    assert rows and window[0].endswith("T00:00:00Z")
    params = route.calls[0].request.url.params
    assert params["hourly"] == "sea_level_height_msl" and params["timezone"] == "GMT"

    with respx.mock() as router:
        router.get(MARINE_URL).respond(200, json={"hourly": {"time": times[:3], "sea_level_height_msl": [None] * 3}})
        with pytest.raises(SourceError, match="on land"):
            asyncio.run(run(None))
