import asyncio
import json
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from tidecut import sources
from tidecut.api import create_app, relation_to_beach
from tidecut.config import Settings, load_beaches, parse_facing
from tidecut.db import Database
from tidecut.refresh import refresh_all

NOW = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)


def hours(n_back, n_ahead):
    return [(NOW + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in range(-n_back, n_ahead)]


def noaa_ok():
    t = (NOW + timedelta(hours=2)).strftime("%Y-%m-%d %H:%M")
    t2 = (NOW + timedelta(hours=8)).strftime("%Y-%m-%d %H:%M")
    return {"predictions": [{"t": t, "v": "3.1", "type": "H"}, {"t": t2, "v": "0.2", "type": "L"}]}


def marine_ok():
    ts = hours(72, 24)
    return {"hourly": {"time": ts, "wave_height": [1.2] * len(ts),
                       "wave_direction": [90.0] * len(ts), "wave_period": [8.0] * len(ts)}}


def forecast_ok():
    ts = hours(0, 24)
    day = NOW.strftime("%Y-%m-%d")
    return {
        "hourly": {"time": ts, "precipitation_probability": [10] * len(ts),
                   "wind_speed_10m": [12.0] * len(ts), "wind_direction_10m": [270.0] * len(ts),
                   "wind_gusts_10m": [20.0] * len(ts), "weather_code": [3] * len(ts)},
        "daily": {"time": [day], "sunrise": [f"{day}T11:50"], "sunset": [f"{day}T22:30"]},
    }


@pytest.fixture
def settings(tmp_path):
    beaches = tmp_path / "beaches.json"
    beaches.write_text(json.dumps([
        {"id": "test-beach", "name": "Test Beach", "latitude": 26.7, "longitude": -80.03,
         "noaa_station": "8722670", "facing": "E"},
    ]))
    return Settings(db_path=str(tmp_path / "t.db"), beaches_file=str(beaches),
                    refresh_on_start=False, http_retries=2, refresh_hours=3)


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    async def instant(_):
        return None
    monkeypatch.setattr(sources.asyncio, "sleep", instant)


def run_refresh(settings):
    db = Database(settings.db_path)
    beaches = load_beaches(settings.beaches_file)
    db.sync_beaches(beaches)
    return db, asyncio.run(refresh_all(db, beaches, settings))


def mock_all(router, noaa=None, marine=None, forecast=None):
    """Mock all three APIs; pass a Response or an exception to override one."""
    for url, override, default in [(sources.NOAA_URL, noaa, noaa_ok),
                                   (sources.MARINE_URL, marine, marine_ok),
                                   (sources.FORECAST_URL, forecast, forecast_ok)]:
        if isinstance(override, Exception):
            router.get(url).mock(side_effect=override)
        else:
            router.get(url).mock(override or httpx.Response(200, json=default()))


# ---- config -----------------------------------------------------------------

def test_parse_facing():
    assert parse_facing("SE") == 135
    assert parse_facing(" ssw ") == 202.5
    assert parse_facing(90) == 90
    assert parse_facing("270") == 270
    with pytest.raises(ValueError):
        parse_facing("sideways")
    with pytest.raises(ValueError):
        parse_facing(400)


def test_bad_beach_file(tmp_path):
    p = tmp_path / "b.json"
    p.write_text(json.dumps([{"name": "No station", "latitude": 1, "longitude": 2, "facing": "E"}]))
    with pytest.raises(ValueError, match="beach #0"):
        load_beaches(p)


def test_relation_to_beach():
    assert relation_to_beach(90, 90) == "onshore"      # east wind on an east-facing beach
    assert relation_to_beach(270, 90) == "offshore"
    assert relation_to_beach(0, 90) == "cross-shore"
    assert relation_to_beach(350, 20) == "onshore"     # wraps around north
    assert relation_to_beach(None, 90) is None


# ---- refresh + error handling -----------------------------------------------

def test_refresh_all_sources_ok(settings):
    with respx.mock as router:
        mock_all(router)
        db, results = run_refresh(settings)
    assert results == {"test-beach": {"tides": True, "marine": True, "weather": True}}
    assert db.statuses("test-beach")["marine"]["last_error"] is None


def test_weather_in_the_beachs_time_zone(settings):
    """timezone=auto + unixtime: times stay UTC, days are the beach's, and the zone is saved and served."""
    unix = lambda dt: int(dt.timestamp())  # noqa: E731
    ts = [NOW + timedelta(hours=h) for h in range(24)]
    la = ZoneInfo("America/Los_Angeles")
    d = NOW.astimezone(la).date()
    midnight = datetime(d.year, d.month, d.day, tzinfo=la)  # the beach's local midnight
    payload = {
        "timezone": "America/Los_Angeles",
        "hourly": {"time": [unix(t) for t in ts], "precipitation_probability": [0] * 24,
                   "wind_speed_10m": [5.0] * 24, "wind_direction_10m": [270.0] * 24,
                   "wind_gusts_10m": [9.0] * 24, "weather_code": [0] * 24},
        "daily": {"time": [unix(midnight)], "sunrise": [unix(midnight + timedelta(hours=5, minutes=48))],
                  "sunset": [unix(midnight + timedelta(hours=20, minutes=9))]},
    }
    with respx.mock as router:
        mock_all(router, forecast=httpx.Response(200, json=payload))
        db, results = run_refresh(settings)
        sent = router.routes[2].calls.last.request.url.params
    assert sent["timezone"] == "auto" and sent["timeformat"] == "unixtime"
    assert results["test-beach"]["weather"] is True
    assert db.get_beach("test-beach")["timezone"] == "America/Los_Angeles"
    sun = db.sun("test-beach", (d - timedelta(days=2)).isoformat(), (d + timedelta(days=2)).isoformat())
    # Sunset at 8:09 PM in Los Angeles is the next day in UTC, but it's filed under the beach's own day.
    utc = lambda dt: dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")  # noqa: E731
    assert sun == [{"date": d.isoformat(), "sunrise": utc(midnight + timedelta(hours=5, minutes=48)),
                    "sunset": utc(midnight + timedelta(hours=20, minutes=9))}]
    assert sun[0]["sunset"][:10] != d.isoformat()
    weather = db.weather("test-beach", ts[0].strftime("%Y-%m-%dT%H:%M:%SZ"), ts[-1].strftime("%Y-%m-%dT%H:%M:%SZ"))
    assert weather[0]["time"] == ts[0].strftime("%Y-%m-%dT%H:%M:%SZ")

    client = TestClient(create_app(settings))
    with client:
        beaches = client.get("/beaches").json()
    assert beaches[0]["timezone"] == "America/Los_Angeles"


def test_unknown_time_zone_is_not_saved(settings):
    payload = forecast_ok()
    payload["timezone"] = "GMT"
    with respx.mock as router:
        mock_all(router, forecast=httpx.Response(200, json=payload))
        db, _ = run_refresh(settings)
    assert db.get_beach("test-beach")["timezone"] is None
    assert sources.valid_timezone("Mars/Olympus") is None
    assert sources.valid_timezone("America/Chicago") == "America/Chicago"


def test_one_source_down_does_not_block_others(settings, caplog):
    with respx.mock as router:
        mock_all(router, noaa=httpx.Response(503))
        db, results = run_refresh(settings)
    assert results["test-beach"] == {"tides": False, "marine": True, "weather": True}
    status = db.statuses("test-beach")["tides"]
    assert "unavailable after 2 attempts" in status["last_error"]
    assert status["consecutive_failures"] == 1
    assert "NOAA tides request failed (attempt 1/2)" in caplog.text
    assert "tides failed" in caplog.text


def test_retry_recovers_from_transient_error(settings):
    with respx.mock as router:
        mock_all(router)
        router.get(sources.MARINE_URL).mock(side_effect=[
            httpx.ConnectError("boom"), httpx.Response(200, json=marine_ok())])
        _, results = run_refresh(settings)
    assert results["test-beach"]["marine"] is True


def test_timeout_is_reported(settings):
    with respx.mock as router:
        mock_all(router, forecast=httpx.ReadTimeout("slow"))
        db, _ = run_refresh(settings)
    assert "timed out" in db.statuses("test-beach")["weather"]["last_error"]


def test_noaa_error_body_is_not_retried(settings):
    with respx.mock as router:
        mock_all(router, noaa=httpx.Response(200, json={"error": {"message": "No Predictions data was found."}}))
        db, _ = run_refresh(settings)
        assert router.routes[0].call_count == 1
    assert "No Predictions data" in db.statuses("test-beach")["tides"]["last_error"]


def test_open_meteo_400_reason_is_kept(settings):
    with respx.mock as router:
        mock_all(router, marine=httpx.Response(400, json={"error": True, "reason": "Latitude must be in range"}))
        db, _ = run_refresh(settings)
    assert "Latitude must be in range" in db.statuses("test-beach")["marine"]["last_error"]


def test_malformed_payload_is_a_failure(settings):
    with respx.mock as router:
        mock_all(router, forecast=httpx.Response(200, json={"hourly": {"time": ["2026-01-01T00:00"]}}))
        db, results = run_refresh(settings)
    assert results["test-beach"]["weather"] is False
    assert "missing or wrong length" in db.statuses("test-beach")["weather"]["last_error"]


def test_land_point_with_no_waves_is_a_failure(settings):
    data = marine_ok()
    data["hourly"]["wave_height"] = [None] * len(data["hourly"]["time"])
    with respx.mock as router:
        mock_all(router, marine=httpx.Response(200, json=data))
        db, _ = run_refresh(settings)
    assert "on land" in db.statuses("test-beach")["marine"]["last_error"]


def test_old_data_survives_a_failed_refresh(settings):
    with respx.mock as router:
        mock_all(router)
        run_refresh(settings)
    with respx.mock as router:
        mock_all(router, noaa=httpx.Response(500), marine=httpx.Response(500), forecast=httpx.Response(500))
        db, _ = run_refresh(settings)
    start = (NOW - timedelta(days=4)).strftime("%Y-%m-%dT%H:%M:%SZ")
    end = (NOW + timedelta(days=2)).strftime("%Y-%m-%dT%H:%M:%SZ")
    assert len(db.tides("test-beach", start, end)) == 2
    assert len(db.marine("test-beach", start, end)) == 96
    s = db.statuses("test-beach")["tides"]
    assert s["last_success"] is not None and s["last_error"] is not None


# ---- HTTP API ---------------------------------------------------------------

def test_api_json(settings):
    with respx.mock as router:
        mock_all(router)
        run_refresh(settings)
    with TestClient(create_app(settings)) as client:
        assert client.get("/health").json()["status"] == "ok"

        listing = client.get("/beaches").json()
        assert [b["id"] for b in listing] == ["test-beach"]

        body = client.get("/beaches/test-beach").json()
        assert body["beach"]["facing_deg"] == 90
        assert [t["type"] for t in body["tides"]] == ["high", "low"]
        assert len(body["marine_hourly"]) >= 72          # includes the past 3 days
        assert body["marine_hourly"][0]["time"].endswith("Z")
        assert body["marine_hourly"][0]["swell_relation"] == "onshore"
        assert body["weather_hourly"][0]["wind_relation"] == "offshore"
        assert body["sun"][0]["sunrise"].endswith("Z")
        assert all(s["ok"] and not s["stale"] for s in body["sources"].values())

        short = client.get("/beaches/test-beach", params={"hours_back": 0, "hours_ahead": 3}).json()
        assert len(short["marine_hourly"]) <= 4

        assert client.get("/beaches/nowhere").status_code == 404


def test_health_degraded_when_source_failing(settings):
    with respx.mock as router:
        mock_all(router, marine=httpx.Response(502))
        run_refresh(settings)
    with TestClient(create_app(settings)) as client:
        health = client.get("/health").json()
    assert health["status"] == "degraded"
    assert [p["source"] for p in health["problems"]] == ["marine"]


def test_health_degraded_before_first_refresh(settings):
    with TestClient(create_app(settings)) as client:
        assert client.get("/health").json()["status"] == "degraded"


def test_scores_endpoint(settings):
    with respx.mock as router:
        mock_all(router)
        run_refresh(settings)
    with TestClient(create_app(settings)) as client:
        body = client.get("/beaches/test-beach/scores").json()
        assert client.get("/beaches/nowhere/scores").status_code == 404
    assert body["beach"]["id"] == "test-beach"
    lows = body["low_tides"]
    assert len(lows) == 1 and lows[0]["height_ft"] == 0.2
    assert 1 <= lows[0]["score"] <= 10
    assert lows[0]["reasons"] and all(isinstance(r, str) for r in lows[0]["reasons"])
