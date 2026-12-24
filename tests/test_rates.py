import asyncio

import respx
from fastapi.testclient import TestClient

from tidecut.api import create_app
from tidecut.config import Settings
from tidecut.rates import RATES_URL, RateService

GOOD = {"result": "success", "time_last_update_unix": 1798070401,
        "rates": {"USD": 1, "EUR": 0.92, "JPY": 151.3, "GBP": 0.79, "bad": "x"}}


def test_rates_are_fetched_once_and_cached():
    svc = RateService()
    with respx.mock() as router:
        route = router.get(RATES_URL).respond(200, json=GOOD)
        a, updated = asyncio.run(svc.get())
        b, _ = asyncio.run(svc.get())
    assert route.call_count == 1 and a == b
    assert a["EUR"] == 0.92 and a["USD"] == 1.0 and "BAD" not in a
    assert updated.endswith("Z")


def test_old_rates_are_kept_when_the_source_fails():
    svc = RateService()
    with respx.mock() as router:
        router.get(RATES_URL).respond(200, json=GOOD)
        asyncio.run(svc.get())
    svc._next_fetch = 0  # due for a refresh
    with respx.mock() as router:
        router.get(RATES_URL).respond(500)
        rates, _ = asyncio.run(svc.get())
    assert rates["JPY"] == 151.3


def test_rates_endpoint(tmp_path):
    settings = Settings(db_path=str(tmp_path / "t.db"), refresh_on_start=False, photos_dir=str(tmp_path / "p"))
    client = TestClient(create_app(settings, rates=RateService()))
    with respx.mock(assert_all_called=False) as router:
        router.get(RATES_URL).respond(200, json=GOOD)
        body = client.get("/rates").json()
    assert body["base"] == "USD" and body["rates"]["GBP"] == 0.79 and "Exchange Rate API" in body["attribution"]
    down = TestClient(create_app(settings, rates=RateService()))
    with respx.mock(assert_all_called=False) as router:
        router.get(RATES_URL).respond(503)
        assert down.get("/rates").status_code == 503
