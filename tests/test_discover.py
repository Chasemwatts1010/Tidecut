import asyncio

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from tidecut.api import create_app
from tidecut.config import Settings
from tidecut.discover import BeachFinder, DiscoverUnavailable, parse_beaches, snap_box, too_wide

URL = "https://overpass.test/api/interpreter"
OVERPASS = {"elements": [
    {"type": "way", "id": 1, "center": {"lat": 43.4832, "lon": -1.5586}, "tags": {"name": "Grande Plage", "natural": "beach"}},
    {"type": "node", "id": 2, "lat": 43.47, "lon": -1.57, "tags": {"name": "Plage de la Côte des Basques"}},
    {"type": "way", "id": 3, "center": {"lat": 43.5, "lon": -1.5}, "tags": {"natural": "beach"}},  # no name
    {"type": "way", "id": 1, "center": {"lat": 43.4832, "lon": -1.5586}, "tags": {"name": "Grande Plage"}},  # repeat
    {"type": "relation", "id": 4, "tags": {"name": "No point"}},
]}


def test_parse_keeps_named_beaches_with_a_point_once():
    got = parse_beaches(OVERPASS)
    assert [b["name"] for b in got] == ["Grande Plage", "Plage de la Côte des Basques"]
    assert got[0] == {"id": "osm:way/1", "name": "Grande Plage", "latitude": 43.4832, "longitude": -1.5586}


def test_box_snapping_and_width():
    assert snap_box(43.31, -1.81, 43.59, -1.41) == (43.25, -2.0, 43.75, -1.25)
    assert snap_box(-89.9, -179.9, 89.9, 179.9) == (-90.0, -180.0, 90.0, 180.0)
    assert not too_wide(43.3, -1.8, 43.6, -1.4)
    assert too_wide(40, -10, 45, -1)          # zoomed out
    assert too_wide(10, 179, 11, -179)        # crosses the date line


def test_finder_caches_by_snapped_box():
    finder = BeachFinder(URL, "test")
    with respx.mock() as router:
        route = router.post(URL).mock(return_value=httpx.Response(200, json=OVERPASS))
        a = asyncio.run(finder.find(43.31, -1.81, 43.59, -1.41))
        b = asyncio.run(finder.find(43.32, -1.79, 43.58, -1.42))  # same grid cells
    assert a == b and route.call_count == 1
    assert '"natural"="beach"' in route.calls[0].request.content.decode().replace("%22", '"').replace("%3D", "=")


def test_finder_reports_outages():
    with respx.mock() as router:
        router.post(URL).mock(return_value=httpx.Response(504))
        with pytest.raises(DiscoverUnavailable):
            asyncio.run(BeachFinder(URL, "test").find(43.3, -1.8, 43.6, -1.4))


class FakeFinder:
    def __init__(self, error=False):
        self.error, self.calls = error, 0

    async def find(self, *box):
        self.calls += 1
        if self.error:
            raise DiscoverUnavailable("down")
        return parse_beaches(OVERPASS)


def client_with(tmp_path, finder):
    settings = Settings(db_path=str(tmp_path / "t.db"), refresh_on_start=False, photos_dir=str(tmp_path / "p"))
    return TestClient(create_app(settings, finder=finder))


def test_discover_endpoint(tmp_path):
    finder = FakeFinder()
    client = client_with(tmp_path, finder)
    body = client.get("/beaches/discover", params={"south": 43.475, "west": -1.6, "north": 43.6, "east": -1.4}).json()
    # Only beaches inside the asked-for box (the node at 43.47 is just outside it).
    assert [b["name"] for b in body["beaches"]] == ["Grande Plage"]
    assert body["zoom_in"] is False and "OpenStreetMap" in body["attribution"]

    wide = client.get("/beaches/discover", params={"south": 30, "west": -20, "north": 50, "east": 10}).json()
    assert wide == {**wide, "beaches": [], "zoom_in": True} and finder.calls == 1


def test_discover_outage_is_503(tmp_path):
    client = client_with(tmp_path, FakeFinder(error=True))
    r = client.get("/beaches/discover", params={"south": 43.3, "west": -1.8, "north": 43.6, "east": -1.4})
    assert r.status_code == 503
