"""Tidecut Pro checks against RevenueCat (mocked with respx, so these run offline)."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest
import respx

from tidecut.subscriptions import API_BASE, ProChecker, entitlement_active

NOW = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)
DEV = "device-aaaa-1111"
URL = f"{API_BASE}/subscribers/{DEV}"


def iso(dt):
    return dt.isoformat().replace("+00:00", "Z")


def subscriber(expires=None, grace=None, entitlement="pro", include=True):
    ents = {}
    if include:
        ents[entitlement] = {"expires_date": expires, "grace_period_expires_date": grace,
                             "product_identifier": "tidecut_pro_annual", "purchase_date": iso(NOW - timedelta(days=1))}
    return {"request_date": iso(NOW), "subscriber": {"entitlements": ents, "subscriptions": {}}}


@pytest.mark.parametrize("sub, expected", [
    (subscriber(include=False)["subscriber"], False),
    (subscriber(expires=iso(NOW - timedelta(hours=1)))["subscriber"], False),
    (subscriber(expires=iso(NOW + timedelta(days=3)))["subscriber"], NOW + timedelta(days=3)),
    (subscriber(expires=iso(NOW - timedelta(hours=1)), grace=iso(NOW + timedelta(days=2)))["subscriber"],
     NOW + timedelta(days=2)),
    (subscriber(expires=None)["subscriber"], None),
    (subscriber(expires=iso(NOW + timedelta(days=3)), entitlement="other")["subscriber"], False),
])
def test_entitlement_active(sub, expected):
    assert entitlement_active(sub, "pro", NOW) == expected


def test_no_secret_key_means_free_and_no_request():
    with respx.mock(assert_all_called=False) as mock:
        route = mock.get(URL)
        assert ProChecker(None).is_pro(DEV) is False
        assert not route.called


def test_active_subscriber_is_pro_and_cached():
    future = iso(datetime.now(timezone.utc) + timedelta(days=3))
    with respx.mock() as mock:
        route = mock.get(URL).respond(200, json=subscriber(expires=future))
        checker = ProChecker("sk_test_not_real")
        assert checker.is_pro(DEV) is True
        assert checker.is_pro(DEV) is True
        assert route.call_count == 1
        assert route.calls[0].request.headers["Authorization"] == "Bearer sk_test_not_real"


def test_not_pro_is_rechecked_every_time():
    """A purchase made a moment ago must count on the very next scan."""
    future = iso(datetime.now(timezone.utc) + timedelta(days=3))
    with respx.mock() as mock:
        route = mock.get(URL)
        route.side_effect = [httpx.Response(200, json=subscriber(include=False)),
                             httpx.Response(200, json=subscriber(expires=future))]
        checker = ProChecker("sk_test_not_real")
        assert checker.is_pro(DEV) is False
        assert checker.is_pro(DEV) is True
        assert route.call_count == 2


def test_revenuecat_down_falls_back_to_free():
    with respx.mock() as mock:
        mock.get(URL).respond(500)
        assert ProChecker("sk_test_not_real").is_pro(DEV) is False


def test_revenuecat_down_keeps_a_known_pro_until_it_ends():
    future = iso(datetime.now(timezone.utc) + timedelta(days=3))
    with respx.mock() as mock:
        route = mock.get(URL)
        route.side_effect = [httpx.Response(200, json=subscriber(expires=future)), httpx.ConnectError("down")]
        checker = ProChecker("sk_test_not_real")
        assert checker.is_pro(DEV) is True
        checker._cache[DEV] = (0.0, checker._cache[DEV][1])  # cache window over: must ask again
        assert checker.is_pro(DEV) is True
        assert route.call_count == 2


def test_device_id_is_url_encoded():
    odd = "device/with?chars"
    with respx.mock() as mock:
        route = mock.get(f"{API_BASE}/subscribers/device%2Fwith%3Fchars").respond(200, json=subscriber(include=False))
        assert ProChecker("sk_test_not_real").is_pro(odd) is False
        assert route.called
