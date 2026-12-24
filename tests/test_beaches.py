"""Adding any US beach: tide stations, coastline facing, place search, the forecast cache.

Every upstream API is mocked, so these run offline.
"""

import asyncio
import json
import math
import sqlite3
import time
from datetime import datetime, timedelta, timezone

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from tidecut import coastline as coastline_mod
from tidecut import geocode as geocode_mod
from tidecut.api import create_app

from .auth_helpers import auth_headers
from tidecut.beaches import ForecastCache, make_beach_id
from tidecut.coastline import CoastlineService, CoastlineUnavailable, FacingEstimate, estimate_facing
from tidecut.config import Settings
from tidecut.db import Database, utcnow
from tidecut.geo import compass, distance_mi
from tidecut.geocode import Geocoder, GeocoderUnavailable, parse_results
from tidecut.sources import FORECAST_URL, MARINE_URL
from tidecut.stations import STATIONS_URL, Station, StationIndex, StationsUnavailable, parse_stations

from .test_service import mock_all

DEV = "device-aaaa-1111"
LAT0, LON0 = 28.32, -80.6076  # Cocoa Beach, FL

# Small fake NOAA station list around Cocoa Beach, plus one far away in Maine.
STATIONS = [
    Station("8721649", "Cocoa Beach", "FL", 28.3683, -80.6000, False),
    Station("8721727", "Patrick Air Force Base", "FL", 28.2450, -80.6000, False),
    Station("8721604", "Port Canaveral", "FL", 28.4158, -80.5931, True),
    Station("8418150", "Portland", "ME", 43.6567, -70.2467, True),
]


def m_to_deg(north_m=0.0, east_m=0.0, lat=LAT0, lon=LON0):
    """A point north_m/east_m meters from (lat, lon)."""
    return (lat + north_m / 110_574.0, lon + east_m / (111_320.0 * math.cos(math.radians(lat))))


def line(*pts_m):
    """A coastline way through points given in meters (east, north) from the origin, in OSM order."""
    return [m_to_deg(north_m=n, east_m=e) for e, n in pts_m]


def angle_diff(a, b):
    return abs((a - b + 180) % 360 - 180)


# ---- coastline facing --------------------------------------------------------
# OSM convention: land on the left, water on the right, walking along the way.

def test_coast_running_north_with_water_east_faces_east():
    est = estimate_facing([line((60, -2000), (60, 2000))], LAT0, LON0)  # 60 m west of the water line
    assert angle_diff(est.deg, 90) < 1
    assert est.coast_distance_m == pytest.approx(60, abs=2)
    assert est.confidence > 0.99


def test_same_coast_drawn_the_other_way_faces_west():
    est = estimate_facing([line((60, 2000), (60, -2000))], LAT0, LON0)
    assert angle_diff(est.deg, 270) < 1


@pytest.mark.parametrize("pts, expected", [
    (((-2000, -50), (2000, -50)), 180),   # heading east, water to the right = south
    (((-1500, -1500), (1500, 1500)), 135),  # heading NE: a SE-facing beach
    (((1500, -1500), (-1500, 1500)), 45),   # heading NW: a NE-facing beach
])
def test_other_orientations(pts, expected):
    assert angle_diff(estimate_facing([line(*pts)], LAT0, LON0).deg, expected) < 1


def test_wiggles_average_out():
    zigzag = [(50 + (25 if i % 2 else -25), -2000 + i * 100) for i in range(41)]  # ±25 m wiggles
    est = estimate_facing([line(*zigzag)], LAT0, LON0)
    assert angle_diff(est.deg, 90) < 8


def test_barrier_island_uses_the_nearer_ocean_side():
    ocean = line((150, -3000), (150, 3000))          # water to the east
    lagoon = line((-1500, 3000), (-1500, -3000))     # lagoon shore: water to the west
    est = estimate_facing([ocean, lagoon], LAT0, LON0)
    assert angle_diff(est.deg, 90) < 1


def test_point_between_two_opposite_coasts_has_low_confidence():
    east_coast = line((300, -2000), (300, 2000))
    west_coast = line((-300, 2000), (-300, -2000))
    est = estimate_facing([east_coast, west_coast], LAT0, LON0)
    assert est is None or est.confidence < 0.2


def test_no_coastline_or_too_far_gives_no_estimate():
    assert estimate_facing([], LAT0, LON0) is None
    assert estimate_facing([line((5000, -2000), (5000, 2000))], LAT0, LON0) is None


def test_overpass_query_and_parsing():
    q = coastline_mod.overpass_query(LAT0, LON0, 0.02)
    assert '"natural"="coastline"' in q and "out geom(" in q and "28.30000" in q
    ways = coastline_mod.parse_ways({"elements": [
        {"type": "way", "geometry": [{"lat": 1, "lon": 2}, {"lat": 1.1, "lon": 2}]},
        {"type": "way", "geometry": [{"lat": 1, "lon": 2}]},  # too short: dropped
    ]})
    assert ways == [[(1.0, 2.0), (1.1, 2.0)]]


def overpass_body(ways):
    return {"elements": [{"type": "way", "geometry": [{"lat": a, "lon": b} for a, b in w]} for w in ways]}


def test_coastline_service_fetches_and_caches():
    svc = CoastlineService("https://overpass.test/api")
    with respx.mock() as router:
        route = router.post("https://overpass.test/api").respond(
            200, json=overpass_body([line((60, -2000), (60, 2000))]))
        est = asyncio.run(svc.estimate(LAT0, LON0))
        again = asyncio.run(svc.estimate(LAT0, LON0))
    assert angle_diff(est.deg, 90) < 1 and again == est
    assert route.call_count == 1
    assert "coastline" in route.calls[0].request.content.decode()


def test_coastline_service_widens_the_search_once():
    svc = CoastlineService("https://overpass.test/api")
    with respx.mock() as router:
        route = router.post("https://overpass.test/api")
        route.side_effect = [httpx.Response(200, json={"elements": []}),
                             httpx.Response(200, json=overpass_body([line((1500, -4000), (1500, 4000))]))]
        est = asyncio.run(svc.estimate(LAT0, LON0))
    assert route.call_count == 2 and angle_diff(est.deg, 90) < 1


def test_coastline_service_error():
    svc = CoastlineService("https://overpass.test/api")
    with respx.mock() as router:
        router.post("https://overpass.test/api").respond(504)
        with pytest.raises(CoastlineUnavailable):
            asyncio.run(svc.estimate(LAT0, LON0))


def test_compass_names():
    assert [compass(d) for d in (0, 90, 112, 135, 359, 202.5)] == ["N", "E", "ESE", "SE", "N", "SSW"]


# ---- NOAA stations ------------------------------------------------------------

def noaa_station_list():
    return {"count": 3, "stations": [
        {"id": "8721649", "name": "Cocoa Beach", "state": "FL", "lat": 28.3683, "lng": -80.6, "type": "S"},
        {"id": "8721604", "name": "Port Canaveral", "state": "FL", "lat": 28.4158, "lng": -80.5931, "type": "R"},
        {"id": "broken", "name": "No coordinates"},
    ]}


def test_parse_stations_skips_malformed():
    st = parse_stations(noaa_station_list())
    assert [s.id for s in st] == ["8721649", "8721604"]
    assert st[1].reference and not st[0].reference


def test_station_index_downloads_once_and_finds_nearest(tmp_path):
    db = Database(str(tmp_path / "s.db"))
    idx = StationIndex(db)
    with respx.mock() as router:
        route = router.get(STATIONS_URL).respond(200, json=noaa_station_list())
        asyncio.run(idx.ensure())
        asyncio.run(idx.ensure())  # fresh: no second download
    assert route.call_count == 1
    assert route.calls[0].request.url.params["type"] == "tidepredictions"
    (first, d1), (second, d2) = idx.nearest(LAT0, LON0, 2)
    assert first.id == "8721649" and d1 == pytest.approx(distance_mi(LAT0, LON0, 28.3683, -80.6))
    assert second.id == "8721604" and d2 > d1
    # A new index reads the saved list without downloading.
    assert StationIndex(db).get("8721604").name == "Port Canaveral"


def test_station_index_keeps_old_list_when_update_fails(tmp_path):
    db = Database(str(tmp_path / "s.db"))
    db.save_stations(STATIONS, "2000-01-01T00:00:00Z")  # very old
    idx = StationIndex(db)
    with respx.mock() as router:
        route = router.get(STATIONS_URL).respond(503)
        asyncio.run(idx.ensure())
    assert route.called and idx.get("8418150") is not None


def test_station_index_with_no_list_and_no_network(tmp_path):
    idx = StationIndex(Database(str(tmp_path / "s.db")))
    with respx.mock() as router:
        router.get(STATIONS_URL).respond(503)
        with pytest.raises(StationsUnavailable):
            asyncio.run(idx.ensure())


# ---- place search -------------------------------------------------------------

NOMINATIM = [
    {"name": "Cocoa Beach", "display_name": "Cocoa Beach, Brevard County, Florida, United States",
     "lat": "28.3184", "lon": "-80.6095", "type": "administrative",
     "address": {"city": "Cocoa Beach", "county": "Brevard County", "state": "Florida"}},
    {"name": "Lori Wilson Park", "display_name": "Lori Wilson Park, Cocoa Beach, Florida",
     "lat": "28.3337", "lon": "-80.6060", "type": "beach",
     "address": {"city": "Cocoa Beach", "state": "Florida"}},
    {"name": "bad", "lat": "x", "lon": "1"},
]


def test_parse_geocoder_results():
    r = parse_results(NOMINATIM)
    assert [x["label"] for x in r] == ["Cocoa Beach, Florida", "Lori Wilson Park, Cocoa Beach, Florida"]
    assert r[1]["kind"] == "beach" and r[1]["latitude"] == 28.3337


def test_geocoder_worldwide_identified_cached_and_spaced(monkeypatch):
    sleeps = []

    async def fake_sleep(s):
        sleeps.append(s)
    monkeypatch.setattr(geocode_mod.asyncio, "sleep", fake_sleep)
    g = Geocoder("https://geo.test/search", user_agent="Tidecut/0.1 (ops@example.com)")
    with respx.mock() as router:
        route = router.get("https://geo.test/search").respond(200, json=NOMINATIM)
        a = asyncio.run(g.search("Cocoa Beach"))
        b = asyncio.run(g.search("  cocoa   BEACH "))  # same query: cached
        asyncio.run(g.search("Sebastian Inlet"))      # new query: must wait ~1 s
    assert a == b and route.call_count == 2
    req = route.calls[0].request
    assert "countrycodes" not in req.url.params  # worldwide
    assert req.headers["User-Agent"] == "Tidecut/0.1 (ops@example.com)"
    assert sleeps and 0 < sleeps[0] <= 1.0


def test_geocoder_error():
    g = Geocoder("https://geo.test/search")
    with respx.mock() as router:
        router.get("https://geo.test/search").respond(503)
        with pytest.raises(GeocoderUnavailable):
            asyncio.run(g.search("anything"))


# ---- HTTP API ---------------------------------------------------------------------

class FakeCoastline:
    def __init__(self, deg=90.0, error=False):
        self.deg, self.error, self.calls = deg, error, 0

    async def estimate(self, lat, lon):
        self.calls += 1
        if self.error:
            raise CoastlineUnavailable("down")
        return None if self.deg is None else FacingEstimate(self.deg, 80.0, 0.95)


class FakeGeocoder:
    def __init__(self, results=None, error=False):
        self.results, self.error = results or [], error

    async def search(self, q):
        if self.error:
            raise GeocoderUnavailable("down")
        return self.results


@pytest.fixture
def make(tmp_path):
    beaches = tmp_path / "beaches.json"
    beaches.write_text(json.dumps([{"id": "featured-beach", "name": "Featured Beach", "latitude": 26.7,
                                    "longitude": -80.03, "noaa_station": "8722670", "facing": "E"}]))

    def build(coast=None, geocoder=None, pro_checker=None, **over):
        settings = Settings(db_path=str(tmp_path / "t.db"), beaches_file=str(beaches), refresh_on_start=False,
                            photos_dir=str(tmp_path / "photos"), http_retries=1, **over)
        Database(settings.db_path).save_stations(STATIONS, utcnow())
        coast = coast or FakeCoastline()
        app = create_app(settings, geocoder=geocoder or FakeGeocoder(), coastline=coast, pro_checker=pro_checker)
        return TestClient(app), coast
    return build


def add(client, **body):
    payload = {"name": "Cocoa Beach Pier", "latitude": LAT0, "longitude": LON0, "facing_deg": 90, **body}
    return client.post("/beaches", json=payload, headers=auth_headers(client, DEV))


def test_geocode_endpoint(make):
    client, _ = make(geocoder=FakeGeocoder(parse_results(NOMINATIM)))
    body = client.get("/geocode", params={"q": "cocoa"}).json()
    assert body["results"][0]["name"] == "Cocoa Beach" and "OpenStreetMap" in body["attribution"]
    assert client.get("/geocode", params={"q": "c"}).status_code == 422
    down, _ = make(geocoder=FakeGeocoder(error=True))
    assert down.get("/geocode", params={"q": "cocoa"}).status_code == 503


def test_lookup_near_station_with_coastline_facing(make):
    client, _ = make(coast=FakeCoastline(deg=92))
    body = client.get("/beaches/lookup", params={"lat": LAT0, "lon": LON0}).json()
    assert body["in_coverage"] is True
    assert [s["id"] for s in body["stations"]] == ["8721649", "8721727", "8721604"]
    assert body["stations"][0]["distance_mi"] == pytest.approx(3.4, abs=0.1)
    assert body["stations"][0]["far"] is False and body["station_warning"] is None
    assert body["facing"]["deg"] == 92 and body["facing"]["compass"] == "E"
    assert body["facing"]["source"] == "coastline" and body["facing_note"] is None
    assert body["existing"] is None


def test_lookup_warns_when_station_is_over_15_miles(make):
    client, _ = make()
    lat, lon = 28.65, -80.65  # about 20 miles north of Port Canaveral
    body = client.get("/beaches/lookup", params={"lat": lat, "lon": lon}).json()
    nearest = body["stations"][0]
    assert 15 < nearest["distance_mi"] < 100 and nearest["far"] is True
    assert "miles away" in body["station_warning"] and "less accurate" in body["station_warning"]


def test_lookup_inland_is_outside_coverage(make):
    client, _ = make(coast=FakeCoastline(deg=None))
    body = client.get("/beaches/lookup", params={"lat": 38.5, "lon": -98.0}).json()  # Kansas
    assert body["in_coverage"] is False and "coastline" in body["coverage_message"]
    assert body["facing"] is None


def test_lookup_abroad_uses_the_tide_model(make):
    client, _ = make(coast=FakeCoastline(deg=270))
    body = client.get("/beaches/lookup", params={"lat": 43.4832, "lon": -1.5586}).json()  # Biarritz
    assert body["in_coverage"] is True and body["tide_source"] == "model"
    assert body["stations"][0]["id"] == "model" and "global ocean model" in body["station_warning"]
    assert body["facing"]["compass"] == "W"


def test_add_beach_abroad_uses_model_tides(make):
    client, _ = make(coast=FakeCoastline(deg=270))
    with respx.mock(assert_all_called=False) as router:
        router.get(MARINE_URL).respond(200, json={"hourly": {"time": [], "sea_level_height_msl": []}})
        router.get(FORECAST_URL).respond(500)
        r = add(client, name="Grande Plage", latitude=43.4832, longitude=-1.5586, facing_deg=None)
    assert r.status_code == 200, r.text
    beach = r.json()["beach"]
    assert beach["noaa_station"] == "model" and beach["facing_compass"] == "W"
    assert beach["station"]["source"] == "model" and beach["station"]["warning"]


def test_lookup_when_coastline_unavailable(make):
    client, _ = make(coast=FakeCoastline(error=True))
    body = client.get("/beaches/lookup", params={"lat": LAT0, "lon": LON0}).json()
    assert body["facing"] is None and "arrow" in body["facing_note"]


def test_add_beach_fetches_its_forecast_once(make):
    client, _ = make()
    with respx.mock() as router:
        mock_all(router)
        r = add(client)
        assert r.status_code == 200 and r.json()["created"] is True
        b = r.json()["beach"]
        assert b["kind"] == "user" and b["facing_source"] == "user" and b["facing_deg"] == 90
        assert b["noaa_station"] == "8721649" and b["station"]["distance_mi"] == pytest.approx(3.4, abs=0.1)
        assert b["id"].startswith("cocoa-beach-pier-")
        # The forecast is already there, and opening the beach again doesn't download it again.
        for _ in range(3):
            assert client.get(f"/beaches/{b['id']}/scores").status_code == 200
            assert client.get(f"/beaches/{b['id']}").status_code == 200
        assert router.routes[0].call_count == 1  # NOAA
        assert router.routes[1].call_count == 1  # Open-Meteo marine
    lows = client.get(f"/beaches/{b['id']}/scores").json()["low_tides"]
    assert len(lows) == 1


def test_add_beach_estimates_facing_when_not_given(make):
    client, coast = make(coast=FakeCoastline(deg=101.4))
    with respx.mock() as router:
        mock_all(router)
        b = add(client, facing_deg=None).json()["beach"]
    assert b["facing_deg"] == 101 and b["facing_source"] == "coastline" and coast.calls == 1


def test_add_beach_needs_a_facing_when_coastline_fails(make):
    client, _ = make(coast=FakeCoastline(error=True))
    r = add(client, facing_deg=None)
    assert r.status_code == 422 and "arrow" in r.json()["detail"]


def test_same_beach_is_reused_not_added_twice(make):
    client, _ = make()
    with respx.mock() as router:
        mock_all(router)
        first = add(client).json()["beach"]
        lat, lon = LAT0 - 0.003, LON0  # about 0.2 mi away, same nearest station
        again = add(client, name="Pier south", latitude=lat, longitude=lon, facing_deg=120).json()
        assert router.routes[0].call_count == 1
    assert again["created"] is False and again["beach"]["id"] == first["id"]
    assert again["beach"]["facing_deg"] == 90  # the stored default isn't changed by someone else
    # Lookup reports the beach that's already here.
    assert client.get("/beaches/lookup", params={"lat": lat, "lon": lon}).json()["existing"]["id"] == first["id"]


def test_choosing_a_different_station_makes_a_separate_beach(make):
    client, _ = make()
    with respx.mock() as router:
        mock_all(router)
        a = add(client).json()["beach"]
        b = add(client, noaa_station="8721604").json()
    assert b["created"] is True and b["beach"]["id"] != a["id"] and b["beach"]["noaa_station"] == "8721604"


@pytest.mark.parametrize("body, status", [
    ({"noaa_station": "0000000"}, 422),                      # unknown station
    ({"noaa_station": "8418150"}, 422),                      # Maine station for a Florida beach
    ({"name": "   "}, 422),
    ({"facing_deg": 360}, 422),
])
def test_add_beach_rejects_bad_input(make, body, status):
    client, _ = make()
    assert add(client, **body).status_code == status


def test_inland_spot_is_refused(make):
    client, _ = make(coast=FakeCoastline(deg=None))
    r = add(client, latitude=38.5, longitude=-98.0)  # Kansas
    assert r.status_code == 422 and "coastline" in r.json()["detail"]


def test_add_beach_needs_sign_in(make):
    client, _ = make()
    r = client.post("/beaches", json={"name": "X", "latitude": LAT0, "longitude": LON0, "facing_deg": 90})
    assert r.status_code == 401


def test_daily_limit_on_new_beaches(make):
    client, _ = make(new_beaches_per_day=2)
    with respx.mock() as router:
        mock_all(router)
        for i in range(2):
            assert add(client, latitude=LAT0 + i * 0.05).json()["created"] is True
        r = add(client, latitude=LAT0 + 0.2)
    assert r.status_code == 429


def test_pro_gets_a_higher_daily_ceiling(make):
    class AllPro:
        def is_pro(self, _user):
            return True
    client, _ = make(new_beaches_per_day=1, new_beaches_per_day_pro=3, pro_checker=AllPro())
    with respx.mock() as router:
        mock_all(router)
        for i in range(3):
            assert add(client, latitude=LAT0 + i * 0.05).json()["created"] is True
        assert add(client, latitude=LAT0 + 0.3).status_code == 429


def test_users_own_facing_changes_swell_and_wind_relation(make):
    client, _ = make()
    with respx.mock() as router:
        mock_all(router)  # waves come from 90°, wind from 270°
        bid = add(client).json()["beach"]["id"]
        east = client.get(f"/beaches/{bid}").json()
        west = client.get(f"/beaches/{bid}", params={"facing": 270}).json()
    assert east["marine_hourly"][0]["swell_relation"] == "onshore"
    assert west["marine_hourly"][0]["swell_relation"] == "offshore"
    assert west["weather_hourly"][0]["wind_relation"] == "onshore"
    assert west["beach"]["facing_deg"] == 270 and west["beach"]["facing_default_deg"] == 90
    assert client.get(f"/beaches/{bid}/scores", params={"facing": 400}).status_code == 422


def test_stale_beach_is_served_then_refreshed_in_background(make, tmp_path):
    client, _ = make()
    with respx.mock() as router:
        mock_all(router)
        bid = add(client).json()["beach"]["id"]
        old = (datetime.now(timezone.utc) - timedelta(hours=10)).strftime("%Y-%m-%dT%H:%M:%SZ")
        with client.app.state.accounts.db.connect() as conn:
            conn.execute("UPDATE source_status SET last_success=?, last_attempt=?", (old, old))
        with client:  # keep the event loop alive for the background task
            assert client.get(f"/beaches/{bid}/scores").status_code == 200
            for _ in range(50):
                if router.routes[0].call_count == 2:
                    break
                time.sleep(0.05)
        assert router.routes[0].call_count == 2  # stale: downloaded again, once


def test_beach_list_and_health_cover_only_featured_beaches(make):
    client, _ = make()
    with respx.mock() as router:
        mock_all(router)
        add(client)
    ids = [b["id"] for b in client.get("/beaches").json()]
    assert ids == ["featured-beach"]
    assert all(p["beach"] == "featured-beach" for p in client.get("/health").json()["problems"])


def test_scheduler_keeps_featured_and_recently_opened_beaches_warm(tmp_path):
    settings = Settings(db_path=str(tmp_path / "w.db"), refresh_on_start=False)
    db = Database(settings.db_path)
    base = {"latitude": LAT0, "longitude": LON0, "noaa_station": "8721649", "facing_deg": 90.0,
            "facing_source": "user", "station_name": "Cocoa Beach", "station_distance_mi": 3.4,
            "created_by": DEV}
    db.add_user_beach({**base, "id": "recent", "name": "Recent", "created_at": utcnow()})
    db.add_user_beach({**base, "id": "dormant", "name": "Dormant", "created_at": "2026-01-01T00:00:00Z"})
    since = (datetime.now(timezone.utc) - timedelta(days=7)).strftime("%Y-%m-%dT%H:%M:%SZ")
    assert [r["id"] for r in db.warm_beaches(since)] == ["recent"]
    cache = ForecastCache(db, settings)
    assert [r["id"] for r in cache.due_for_scheduled_refresh(db.warm_beaches(since))] == ["recent"]
    now = utcnow()
    for s in ("tides", "marine", "weather"):
        db.record_success("recent", s, now)
    assert cache.due_for_scheduled_refresh(db.warm_beaches(since)) == []


@pytest.mark.sqlite_only
def test_old_database_gets_new_columns(tmp_path):
    path = tmp_path / "old.db"
    with sqlite3.connect(path) as conn:
        conn.execute("""CREATE TABLE beaches (id TEXT PRIMARY KEY, name TEXT NOT NULL, latitude REAL NOT NULL,
                        longitude REAL NOT NULL, noaa_station TEXT NOT NULL, facing_deg REAL NOT NULL)""")
        conn.execute("INSERT INTO beaches VALUES ('old', 'Old Beach', 1, 2, '123', 90)")
    db = Database(str(path))
    row = db.get_beach("old")
    assert row["kind"] == "featured" and row["facing_source"] == "config" and row["last_requested_at"] is None


def test_beach_ids_are_slugs_and_unique():
    a = make_beach_id("Cocoa Beach Pier!", LAT0, LON0, "8721649", lambda i: False)
    assert a.startswith("cocoa-beach-pier-") and len(a) == len("cocoa-beach-pier-") + 6
    b = make_beach_id("Cocoa Beach Pier!", LAT0, LON0, "8721649", lambda i: i == a)
    assert b != a and b.startswith(a)
