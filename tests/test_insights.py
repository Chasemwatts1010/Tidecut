"""Conditions at the time of a find: worked out on upload from stored forecasts, and retried later."""

from datetime import timedelta

from tidecut.insights import backfill_conditions, tide_height_at
from tidecut.jobs import run_cycle  # noqa: F401  (the job wires the backfill in)

from .test_great_window import sun_rows
from .test_storm_alerts import NOW, iso, make, subscribe, tides, waves  # noqa: F401

FIND_ID = "11111111-2222-4333-8444-555555555555"
LOW = NOW + timedelta(hours=3)  # tides(): the first low is 3 h after NOW, 0.2 ft


def put_find(client, h, found_at, beach="vero", kind="find", updated=None):
    body = {"kind": kind, "found_at": iso(found_at), "latitude": 27.6, "longitude": -80.3, "beach_id": beach,
            "updated_at": updated or iso(NOW)}
    r = client.put(f"/finds/{FIND_ID}", json=body, headers=h)
    assert r.status_code == 200
    return r.json()


def forecast(client):
    db = client.db
    db.save_marine("vero", waves(storm=(-30, -10)), iso(NOW))  # a storm the day before
    db.save_tides("vero", tides(), iso(NOW), (iso(NOW - timedelta(days=1)), iso(NOW + timedelta(days=9))))
    db.save_weather("vero", [{"time": iso(LOW + timedelta(minutes=30)), "precip_probability_pct": 0, "wind_speed_mph": 11.6,
                              "wind_direction_deg": 270, "wind_gusts_mph": 15, "weather_code": 0}], sun_rows(), iso(NOW))


def test_tide_height_between_high_and_low():
    rows = [{"time": iso(NOW), "height_ft": 4.0}, {"time": iso(NOW + timedelta(hours=6)), "height_ft": 0.0}]
    assert tide_height_at(NOW, rows) == 4.0
    assert abs(tide_height_at(NOW + timedelta(hours=3), rows) - 2.0) < 1e-9
    assert tide_height_at(NOW - timedelta(hours=1), rows) is None


def test_conditions_are_worked_out_on_upload(make):
    client = make()
    h = subscribe(client)
    forecast(client)
    out = put_find(client, h, LOW + timedelta(minutes=30))
    c = out["conditions"]
    assert c["low_time"] == iso(LOW) and c["hours_from_low"] == 0.5
    assert 1 <= c["score"] <= 10
    assert 0.2 <= c["tide_ft"] < 0.5
    assert c["surf_peak_ft"] == 8.0      # waves(): the storm peaks at 8 ft within the last 72 h
    assert c["wind_mph"] == 12
    assert client.get("/finds", headers=h).json()[0]["conditions"] == c


def test_marked_spots_and_finds_without_a_beach_get_none(make):
    client = make()
    h = subscribe(client)
    forecast(client)
    assert put_find(client, h, LOW, kind="spot")["conditions"] is None


def test_no_forecast_yet_then_backfilled(make):
    client = make()
    h = subscribe(client)
    assert put_find(client, h, LOW)["conditions"] is None   # no forecast stored for that time yet
    forecast(client)
    assert backfill_conditions(client.db, client.alerter.cfg, now=NOW) == 1
    assert client.get("/finds", headers=h).json()[0]["conditions"]["low_time"] == iso(LOW)
    assert backfill_conditions(client.db, client.alerter.cfg, now=NOW) == 0  # nothing left to do


def test_moving_a_find_works_them_out_again(make):
    client = make()
    h = subscribe(client)
    forecast(client)
    first = put_find(client, h, LOW)["conditions"]
    later = put_find(client, h, LOW + timedelta(hours=12.42), updated=iso(NOW + timedelta(minutes=5)))["conditions"]
    assert first["low_time"] == iso(LOW) and later["low_time"] != first["low_time"]


def test_old_finds_are_not_retried(make):
    client = make()
    h = subscribe(client)
    put_find(client, h, NOW - timedelta(days=20))
    forecast(client)
    assert backfill_conditions(client.db, client.alerter.cfg, now=NOW) == 0
