"""Clients for NOAA Tides & Currents and the two Open-Meteo APIs.

Each fetch_* function returns parsed, normalized rows or raises SourceError.
Transient problems (timeouts, connection errors, HTTP 429/5xx) are retried with
exponential backoff; permanent ones (bad station ID, HTTP 400) fail at once.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

from .config import Beach, Settings

log = logging.getLogger(__name__)

NOAA_URL = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter"
MARINE_URL = "https://marine-api.open-meteo.com/v1/marine"
FORECAST_URL = "https://api.open-meteo.com/v1/forecast"

RETRY_STATUS = {429, 500, 502, 503, 504}


class SourceError(Exception):
    """An upstream API could not give us usable data."""


async def _get_json(client: httpx.AsyncClient, url: str, params: dict, *,
                    source: str, settings: Settings) -> dict:
    attempts = max(1, settings.http_retries)
    last_exc: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            resp = await client.get(url, params=params, timeout=settings.http_timeout)
            if resp.status_code in RETRY_STATUS:
                raise httpx.HTTPStatusError(
                    f"HTTP {resp.status_code}", request=resp.request, response=resp)
            if resp.status_code >= 400:
                # Open-Meteo puts the reason in {"error": true, "reason": "..."}
                try:
                    reason = resp.json().get("reason") or resp.text[:200]
                except ValueError:
                    reason = resp.text[:200]
                raise SourceError(f"{source}: HTTP {resp.status_code}: {reason}")
            try:
                return resp.json()
            except ValueError as exc:
                raise SourceError(f"{source}: response was not JSON") from exc
        except SourceError:
            raise
        except (httpx.TransportError, httpx.HTTPStatusError) as exc:
            last_exc = exc
            if attempt < attempts:
                delay = 2 ** (attempt - 1)
                log.warning("%s request failed (attempt %d/%d): %s; retrying in %ds",
                            source, attempt, attempts, _describe(exc), delay)
                await asyncio.sleep(delay)
    raise SourceError(f"{source}: unavailable after {attempts} attempts: {_describe(last_exc)}")


def _describe(exc: Exception | None) -> str:
    if isinstance(exc, httpx.HTTPStatusError):
        return f"HTTP {exc.response.status_code}"
    if isinstance(exc, httpx.TimeoutException):
        return "timed out"
    return f"{type(exc).__name__}: {exc}" if exc else "unknown error"


def _iso_z(naive: str) -> str:
    """'2026-11-30T05:00' or '2026-11-30 05:11' (UTC) -> '2026-11-30T05:00:00Z'."""
    dt = datetime.fromisoformat(naive.replace(" ", "T"))
    return dt.replace(tzinfo=None).isoformat(timespec="seconds") + "Z"


def _when(v) -> str:
    """An Open-Meteo time: unix seconds (timeformat=unixtime), or a naive UTC string."""
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return datetime.fromtimestamp(v, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return _iso_z(v)


def valid_timezone(tz) -> str | None:
    """An IANA zone name we can use, or None (Open-Meteo says 'GMT' when it can't tell)."""
    if not isinstance(tz, str) or not tz or tz.upper() in ("GMT", "UTC"):
        return None
    try:
        ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError):
        return None
    return tz


def _num(v):
    return None if v is None else float(v)


# ---- NOAA tides -------------------------------------------------------------

def tide_window(settings: Settings, today: date | None = None) -> tuple[date, date]:
    today = today or datetime.now(timezone.utc).date()
    return today - timedelta(days=1), today + timedelta(days=settings.forecast_days)


async def fetch_tides(client: httpx.AsyncClient, beach: Beach, settings: Settings,
                      today: date | None = None) -> tuple[list[dict], tuple[str, str]]:
    start, end = tide_window(settings, today)
    params = {
        "product": "predictions",
        "application": "tidecut",
        "station": beach.noaa_station,
        "begin_date": start.strftime("%Y%m%d"),
        "end_date": end.strftime("%Y%m%d"),
        "datum": "MLLW",
        "interval": "hilo",
        "units": "english",
        "time_zone": "gmt",
        "format": "json",
    }
    data = await _get_json(client, NOAA_URL, params, source="NOAA tides", settings=settings)
    # NOAA answers HTTP 200 with {"error": {"message": ...}} for bad stations etc.
    if "error" in data:
        raise SourceError(f"NOAA tides: {data['error'].get('message', data['error'])}")
    preds = data.get("predictions")
    if not isinstance(preds, list):
        raise SourceError("NOAA tides: response had no 'predictions' list")
    rows = []
    for p in preds:
        try:
            rows.append({
                "time": _iso_z(p["t"]),
                "type": {"H": "high", "L": "low"}[p["type"]],
                "height_ft": float(p["v"]),
            })
        except (KeyError, ValueError) as exc:
            log.warning("NOAA tides: skipping malformed prediction %r (%s)", p, exc)
    if preds and not rows:
        raise SourceError("NOAA tides: every prediction was malformed")
    window = (f"{start.isoformat()}T00:00:00Z", f"{end.isoformat()}T23:59:59Z")
    return rows, window


# ---- Model tides (anywhere in the world) -----------------------------------
#
# Away from NOAA's stations, tides come from Open-Meteo's global ocean model: an hourly sea level
# (tide plus surge) relative to mean sea level. We find each high and low by fitting a parabola
# through the hour before, the turning hour and the hour after, then measure heights from the
# average lower low of the window, which is roughly NOAA's MLLW datum. That keeps heights on the
# same footing as NOAA beaches ("0 ft" is a normal low, minus is a big one). Times are within
# roughly half an hour; heights within a few inches on open coasts, worse in bays.

MODEL_TIDES = "model"  # noaa_station value for beaches whose tides come from the global model
M_TO_FT = 3.28084
MIN_RANGE_M = 0.05  # a turn smaller than this is noise in the model, not a tide


def tide_extremes(times: list[str], levels: list) -> list[dict]:
    """Highs and lows in an hourly series: [{"time", "type", "level_m"}], alternating, oldest first."""
    found: list[dict] = []
    for i in range(1, len(levels) - 1):
        a, b, c = levels[i - 1], levels[i], levels[i + 1]
        if a is None or b is None or c is None:
            continue
        if b >= a and b > c:
            kind = "high"
        elif b <= a and b < c:
            kind = "low"
        else:
            continue
        denom = a - 2 * b + c
        offset = 0.5 * (a - c) / denom if denom else 0.0  # hours from the turning hour, within ±0.5
        level = b - 0.25 * (a - c) * offset
        t = datetime.fromisoformat(_iso_z(times[i]).replace("Z", "+00:00")) + timedelta(hours=offset)
        found.append({"time": t, "type": kind, "level_m": level})
    # Drop wiggles: keep turns that alternate high/low and differ by a real amount.
    out: list[dict] = []
    for e in found:
        if out and out[-1]["type"] == e["type"]:
            better = e["level_m"] > out[-1]["level_m"] if e["type"] == "high" else e["level_m"] < out[-1]["level_m"]
            if better:
                out[-1] = e
            continue
        if out and abs(e["level_m"] - out[-1]["level_m"]) < MIN_RANGE_M:
            out.pop()  # the last turn and this one are a wiggle: drop both
            continue
        out.append(e)
    return out


def model_tide_rows(times: list[str], levels: list) -> list[dict]:
    """Tide rows (as NOAA's: time, high/low, feet above about MLLW) from an hourly sea level."""
    ext = tide_extremes(times, levels)
    lows_by_day: dict[str, float] = {}
    for e in ext:
        if e["type"] == "low":
            day = e["time"].date().isoformat()
            lows_by_day[day] = min(lows_by_day.get(day, e["level_m"]), e["level_m"])
    if not lows_by_day:
        raise SourceError("Model tides: no tides found at this spot (it may be inland or in an enclosed sea)")
    datum = sum(lows_by_day.values()) / len(lows_by_day)
    return [{
        "time": e["time"].strftime("%Y-%m-%dT%H:%M:%SZ"),
        "type": e["type"],
        "height_ft": round((e["level_m"] - datum) * M_TO_FT, 2),
    } for e in ext]


async def fetch_model_tides(client: httpx.AsyncClient, beach: Beach, settings: Settings,
                            today: date | None = None) -> tuple[list[dict], tuple[str, str]]:
    start, end = tide_window(settings, today)
    params = {
        "latitude": beach.latitude,
        "longitude": beach.longitude,
        "hourly": "sea_level_height_msl",
        "start_date": start.isoformat(),
        "end_date": end.isoformat(),
        "timezone": "GMT",
    }
    data = await _get_json(client, MARINE_URL, params, source="Model tides", settings=settings)
    cols = _columns(data, "hourly", ["sea_level_height_msl"], "Model tides")
    levels = [_num(c["sea_level_height_msl"]) for c in cols]
    if not any(v is not None for v in levels):
        raise SourceError("Model tides: no sea level at this point (it may be on land; move it to the water's edge)")
    rows = model_tide_rows([c["time"] for c in cols], levels)
    window = (f"{start.isoformat()}T00:00:00Z", f"{end.isoformat()}T23:59:59Z")
    return rows, window


def tides_for(client: httpx.AsyncClient, beach: Beach, settings: Settings):
    """NOAA's predictions where a station covers the beach, the global model everywhere else."""
    if beach.noaa_station == MODEL_TIDES:
        return fetch_model_tides(client, beach, settings)
    return fetch_tides(client, beach, settings)


# ---- Open-Meteo marine ------------------------------------------------------

def _columns(data: dict, block: str, fields: list[str], source: str) -> list[dict]:
    section = data.get(block)
    if not isinstance(section, dict) or not isinstance(section.get("time"), list):
        raise SourceError(f"{source}: response had no '{block}' data")
    times = section["time"]
    for f in fields:
        if not isinstance(section.get(f), list) or len(section[f]) != len(times):
            raise SourceError(f"{source}: '{block}.{f}' missing or wrong length")
    return [{"time": t, **{f: section[f][i] for f in fields}} for i, t in enumerate(times)]


async def fetch_marine(client: httpx.AsyncClient, beach: Beach, settings: Settings) -> list[dict]:
    fields = ["wave_height", "wave_direction", "wave_period"]
    params = {
        "latitude": beach.latitude,
        "longitude": beach.longitude,
        "hourly": ",".join(fields),
        "past_days": settings.marine_past_days,
        "forecast_days": settings.forecast_days + 1,  # +1: cover the full tide window
        "timezone": "GMT",
    }
    data = await _get_json(client, MARINE_URL, params, source="Open-Meteo marine", settings=settings)
    cols = _columns(data, "hourly", fields, "Open-Meteo marine")
    rows = [{
        "time": _iso_z(c["time"]),
        "wave_height_m": _num(c["wave_height"]),
        "wave_direction_deg": _num(c["wave_direction"]),
        "wave_period_s": _num(c["wave_period"]),
    } for c in cols]
    if rows and all(r["wave_height_m"] is None for r in rows):
        # Open-Meteo returns all-null waves for points it treats as land.
        raise SourceError("Open-Meteo marine: no wave data at this point "
                          "(coordinates may be on land; move them slightly offshore)")
    return rows


# ---- Open-Meteo forecast ----------------------------------------------------

async def fetch_weather(client: httpx.AsyncClient, beach: Beach,
                        settings: Settings) -> tuple[list[dict], list[dict], str | None]:
    """Hourly weather, sunrise/sunset per local day, and the beach's IANA time zone.

    timezone=auto makes Open-Meteo use the beach's own zone (so each "day" of sunrise and sunset is
    the beach's calendar day, and the response names the zone); timeformat=unixtime keeps every
    time unambiguous, so we store them in UTC as before.
    """
    hourly_fields = ["precipitation_probability", "wind_speed_10m", "wind_direction_10m",
                     "wind_gusts_10m", "weather_code"]
    params = {
        "latitude": beach.latitude,
        "longitude": beach.longitude,
        "hourly": ",".join(hourly_fields),
        "daily": "sunrise,sunset",
        "forecast_days": settings.forecast_days + 1,  # +1: cover the full tide window
        "wind_speed_unit": "mph",
        "timezone": "auto",
        "timeformat": "unixtime",
    }
    data = await _get_json(client, FORECAST_URL, params, source="Open-Meteo forecast", settings=settings)
    tz = valid_timezone(data.get("timezone"))
    hourly = [{
        "time": _when(c["time"]),
        "precip_probability_pct": _num(c["precipitation_probability"]),
        "wind_speed_mph": _num(c["wind_speed_10m"]),
        "wind_direction_deg": _num(c["wind_direction_10m"]),
        "wind_gusts_mph": _num(c["wind_gusts_10m"]),
        "weather_code": None if c["weather_code"] is None else int(c["weather_code"]),
    } for c in _columns(data, "hourly", hourly_fields, "Open-Meteo forecast")]

    def day(v) -> str:
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            # Unix time of local midnight: its date in the beach's zone.
            return datetime.fromtimestamp(v, ZoneInfo(tz) if tz else timezone.utc).date().isoformat()
        return str(v)[:10]

    daily = [{
        "date": day(c["time"]),
        "sunrise": _when(c["sunrise"]) if c["sunrise"] else None,
        "sunset": _when(c["sunset"]) if c["sunset"] else None,
    } for c in _columns(data, "daily", ["sunrise", "sunset"], "Open-Meteo forecast")]
    return hourly, daily, tz
