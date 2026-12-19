"""Storm alerts: detecting a storm and the calm low after it, and sending one push per storm.

Forecasts are made up; Expo's push service is simulated (respx), so nothing is sent.
"""

import json
from datetime import datetime, timedelta, timezone

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from tidecut.alerts import EXPO_PUSH_URL, ExpoPush, alert_message
from tidecut.api import create_app
from tidecut.config import Settings
from tidecut.scoring import LowTideScore, load_scoring_config
from tidecut.storm import Storm, StormAlert, detect_storm_alert, find_storms, same_storm

from .auth_helpers import auth_headers

CFG = load_scoring_config()
NOW = datetime(2026, 12, 1, 12, tzinfo=timezone.utc)
M = 1 / 3.28084  # feet to meters
TOKEN = "ExponentPushToken[abcdefghij0123456789]"


def iso(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def waves(normal_ft=2.0, storm_ft=8.0, storm=(12, 36), after_ft=2.3, back=72, ahead=8 * 24):
    """Hourly waves: normal before the storm, big during storm=(start_h, end_h) from NOW, then after_ft."""
    rows = []
    for h in range(-back, ahead):
        ft = normal_ft if h < storm[0] else storm_ft if h <= storm[1] else after_ft
        rows.append({"time": iso(NOW + timedelta(hours=h)), "wave_height_m": ft * M,
                     "wave_direction_deg": 90.0, "wave_period_s": 9.0})
    return rows


def low(hours, score, height=0.3):
    return LowTideScore(iso(NOW + timedelta(hours=hours)), height, score, [])


def detect(marine, lows, median=2.0, now=NOW):
    return detect_storm_alert(marine=marine, lows=lows, now=now, cfg=CFG, median_ft=median)


# ---- detection -------------------------------------------------------------------------

def test_storm_then_calm_low_picks_the_best_calm_low():
    lows = [low(20, 9), low(45, 6), low(58, 8), low(70, 7), low(150, 10)]  # 20 h: in the storm; 150 h: too late
    a = detect(waves(), lows)
    assert a is not None
    assert a.low.time == iso(NOW + timedelta(hours=58)) and a.low.score == 8
    assert a.storm.start == NOW + timedelta(hours=12) and a.storm.end == NOW + timedelta(hours=36)
    assert a.storm.peak_ft == pytest.approx(8.0)
    assert a.window_start == NOW + timedelta(hours=56) and a.window_end == NOW + timedelta(hours=60)


def test_window_comes_before_the_next_storm():
    marine = waves()  # storm 12-36 h
    for r in marine:  # a second storm 60-70 h (its own alert, later)
        h = (datetime.fromisoformat(r["time"].replace("Z", "+00:00")) - NOW) / timedelta(hours=1)
        if 60 <= h <= 70:
            r["wave_height_m"] = 8 * M
    a = detect(marine, [low(45, 6), low(80, 10)])  # the 80 h low is after the second storm
    assert a.low.time == iso(NOW + timedelta(hours=45))


def test_no_storm_no_alert():
    assert detect(waves(storm_ft=2.5), [low(45, 9)]) is None


def test_storm_without_a_calm_low_afterwards_waits():
    # Surf stays rough (5 ft) after the storm: no calm low yet, so no alert (yet).
    assert detect(waves(after_ft=5.0), [low(45, 9), low(58, 9)]) is None


def test_window_must_be_far_enough_ahead():
    marine = waves(storm=(-30, -6))  # storm ended 6 hours ago
    assert detect(marine, [low(4, 9)]) is None          # window would start in 2 hours: too soon
    assert detect(marine, [low(4, 9), low(16, 6)]).low.score == 6


def test_storm_long_over_is_not_alerted():
    assert detect(waves(storm=(-60, -30)), [low(10, 9)]) is None


def test_big_means_twice_normal_or_over_6_ft():
    # Normal 4 ft: 7 ft is under 2x normal, but over 6 ft, so it's a storm.
    assert find_storms(waves(normal_ft=4.0, storm_ft=7.0, after_ft=4.0), 4.0, CFG)
    # Normal 1.5 ft: 3.5 ft is over 2x normal, so it's a storm even though it's small...
    marine = waves(normal_ft=1.5, storm_ft=3.5, after_ft=2.0)
    assert find_storms(marine, 1.5, CFG)
    # ...and "calm" afterwards means at most 1.5x normal (2.25 ft): 2.0 ft is calm.
    assert detect(marine, [low(45, 7)], median=1.5) is not None
    assert detect(waves(normal_ft=1.5, storm_ft=3.5, after_ft=2.5), [low(45, 7)], median=1.5) is None


def test_short_lulls_dont_split_a_storm():
    marine = waves(storm=(12, 24))
    for r in marine:  # a second burst 6 hours after the first ends: same storm
        h = (datetime.fromisoformat(r["time"].replace("Z", "+00:00")) - NOW) / timedelta(hours=1)
        if 30 <= h <= 40:
            r["wave_height_m"] = 8 * M
    assert len(find_storms(marine, 2.0, CFG)) == 1
    for r in marine:  # but a burst two days later is a new storm
        h = (datetime.fromisoformat(r["time"].replace("Z", "+00:00")) - NOW) / timedelta(hours=1)
        if 90 <= h <= 100:
            r["wave_height_m"] = 8 * M
    assert len(find_storms(marine, 2.0, CFG)) == 2


def test_same_storm_allows_for_the_forecast_shifting():
    a = (NOW, NOW + timedelta(hours=24))
    assert same_storm(*a, NOW + timedelta(hours=6), NOW + timedelta(hours=30), CFG)  # shifted 6 h
    assert same_storm(*a, NOW + timedelta(hours=50), NOW + timedelta(hours=70), CFG)  # 26 h after: still within 36 h
    assert not same_storm(*a, NOW + timedelta(hours=80), NOW + timedelta(hours=100), CFG)


def test_message_uses_the_phones_time_zone():
    storm = Storm(NOW, NOW + timedelta(hours=24), 7.9, NOW + timedelta(hours=12))
    alert = StormAlert(storm, 2.0, low(58, 8), 2.3)  # low at 22:00 UTC Dec 3
    title, body = alert_message("Vero Beach", alert, "America/New_York")
    assert title == "Storm surf at Vero Beach"
    assert "8 ft (4.0x normal)" in body and "score 8/10" in body
    assert "Thu 3:00 PM–7:00 PM (low tide 5:00 PM" in body
    _, utc_body = alert_message("Vero Beach", alert, None)
    assert "Thu 8:00 PM–12:00 AM UTC" in utc_body


def test_message_uses_the_beachs_clock():
    storm = Storm(NOW, NOW + timedelta(hours=24), 7.9, NOW + timedelta(hours=12))
    alert = StormAlert(storm, 2.0, low(58, 8), 2.3)
    # A phone in Florida, a beach in California: California times, labeled.
    _, body = alert_message("Huntington", alert, "America/New_York", "America/Los_Angeles")
    assert "Thu 12:00 PM–4:00 PM PST (low tide 2:00 PM" in body
    # Same zone: no label.
    _, body = alert_message("Vero Beach", alert, "America/New_York", "America/New_York")
    assert "Thu 3:00 PM–7:00 PM (low tide" in body
    # Phone zone unknown: the beach's clock, labeled.
    _, body = alert_message("Vero Beach", alert, None, "America/New_York")
    assert "3:00 PM–7:00 PM EST" in body


# ---- the alert job ------------------------------------------------------------------------

class FakePro:
    def __init__(self, pro=True):
        self.pro = pro

    def is_pro(self, uid):
        return self.pro

    def delete_customer(self, uid):
        return True


class FakePush:
    def __init__(self, dead=(), fail=False):
        self.sent, self.dead, self.fail = [], set(dead), fail

    def send(self, messages):
        from tidecut.alerts import PushUnavailable
        if self.fail:
            raise PushUnavailable("down")
        self.sent.extend(messages)
        ok = [m for m in messages if m["to"] not in self.dead]
        return len(ok), [m["to"] for m in messages if m["to"] in self.dead]


def tides(first_low_h=3.0, days=8):
    rows, t = [], NOW + timedelta(hours=first_low_h)
    i = 0
    while t < NOW + timedelta(days=days):
        rows.append({"time": iso(t), "type": "low", "height_ft": round(0.2 + 0.1 * (i % 5), 2)})
        rows.append({"time": iso(t + timedelta(hours=6.2)), "type": "high", "height_ft": 3.5})
        t += timedelta(hours=12.42)
        i += 1
    return rows


@pytest.fixture
def make(tmp_path):
    beaches = tmp_path / "beaches.json"
    beaches.write_text(json.dumps([{"id": "vero", "name": "Vero Beach, FL", "latitude": 27.6, "longitude": -80.3,
                                    "noaa_station": "8722105", "facing": "E"}]))

    def build(pro=True, push=None, **over):
        settings = Settings(db_path=str(tmp_path / "t.db"), beaches_file=str(beaches), refresh_on_start=False,
                            photos_dir=str(tmp_path / "photos"), fetch_on_demand=False, **over)
        push = push or FakePush()
        client = TestClient(create_app(settings, pro_checker=FakePro(pro), push=push))
        client.push, client.alerter = push, client.app.state.alerter
        client.db = client.app.state.accounts.db
        return client
    return build


def set_forecast(client, marine):
    db = client.db
    db.save_marine("vero", marine, iso(NOW))
    db.save_tides("vero", tides(), iso(NOW), (iso(NOW - timedelta(days=1)), iso(NOW + timedelta(days=9))))


def subscribe(client, user="device-aaaa-1111", token=TOKEN, alerts=True, tz="America/New_York"):
    h = auth_headers(client, user)
    assert client.put("/me/push-token", json={"token": token, "timezone": tz}, headers=h).status_code == 200
    body = {"beaches": [{"id": "vero", "name": "Vero Beach", "latitude": 27.6, "longitude": -80.3,
                         "storm_alerts": alerts}], "updated_at": iso(NOW)}
    assert client.put("/me/beaches", json=body, headers=h).status_code == 200
    return h


def test_one_alert_per_storm(make):
    client = make()
    subscribe(client)
    set_forecast(client, waves())
    sent = client.alerter.run(NOW)
    assert len(sent) == 1 and len(client.push.sent) == 1
    msg = client.push.sent[0]
    assert msg["to"] == TOKEN and msg["title"] == "Storm surf at Vero Beach"
    assert msg["data"] == {"type": "storm_alert", "beachId": "vero", "lowTime": sent[0]["low_time"]}
    low_time = datetime.fromisoformat(sent[0]["low_time"].replace("Z", "+00:00"))
    assert NOW + timedelta(hours=36) < low_time <= NOW + timedelta(hours=108)  # a calm low after the storm
    # Next refresh: same storm, nothing new.
    assert client.alerter.run(NOW + timedelta(hours=3)) == []
    # The forecast shifts the storm 8 hours later: still the same storm.
    set_forecast(client, waves(storm=(20, 44)))
    assert client.alerter.run(NOW + timedelta(hours=6)) == []
    assert len(client.push.sent) == 1


def test_a_later_storm_gets_its_own_alert(make):
    client = make()
    subscribe(client)
    set_forecast(client, waves())
    assert len(client.alerter.run(NOW)) == 1
    later = waves(storm=(110, 130), back=0)  # a new storm, days after the first
    client.db.save_marine("vero", later, iso(NOW))
    assert len(client.alerter.run(NOW + timedelta(hours=60))) == 1
    assert len(client.push.sent) == 2


def test_only_pro_accounts_get_alerts(make):
    client = make(pro=False)
    subscribe(client)
    set_forecast(client, waves())
    assert client.alerter.run(NOW) == [] and client.push.sent == []


def test_alerts_can_be_turned_off_per_beach(make):
    client = make()
    h = subscribe(client, alerts=False)
    set_forecast(client, waves())
    assert client.alerter.run(NOW) == []
    assert client.get("/me/beaches", headers=h).json()["beaches"][0]["storm_alerts"] is False


def test_job_sends_nothing_without_a_storm(make):
    client = make()
    subscribe(client)
    set_forecast(client, waves(storm_ft=2.5))
    assert client.alerter.run(NOW) == []


def test_every_phone_on_the_account_gets_it_in_its_own_time_zone(make):
    client = make()
    h = subscribe(client)
    other = "ExponentPushToken[zyxwvutsrq9876543210]"
    client.put("/me/push-token", json={"token": other, "timezone": "America/Los_Angeles"}, headers=h)
    set_forecast(client, waves())
    client.alerter.run(NOW)
    bodies = {m["to"]: m["body"] for m in client.push.sent}
    assert set(bodies) == {TOKEN, other} and bodies[TOKEN] != bodies[other]


def test_a_phone_that_uninstalled_is_forgotten(make):
    client = make(push=FakePush(dead={TOKEN}))
    subscribe(client)
    set_forecast(client, waves())
    assert client.alerter.run(NOW) == []
    with client.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM push_tokens").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM storm_alerts").fetchone()[0] == 0


def test_if_push_is_down_the_alert_is_sent_next_time(make):
    push = FakePush(fail=True)
    client = make(push=push)
    subscribe(client)
    set_forecast(client, waves())
    assert client.alerter.run(NOW) == []
    push.fail = False
    assert len(client.alerter.run(NOW + timedelta(hours=3))) == 1


def test_expo_push_protocol():
    push = ExpoPush(access_token="expo-access")
    msgs = [{"to": TOKEN, "title": "t", "body": "b"}, {"to": "ExponentPushToken[gonegonegone12]", "title": "t", "body": "b"}]
    with respx.mock() as router:
        route = router.post(EXPO_PUSH_URL).respond(200, json={"data": [
            {"status": "ok", "id": "r1"},
            {"status": "error", "message": "not registered", "details": {"error": "DeviceNotRegistered"}},
        ]})
        accepted, dead = push.send(msgs)
    assert accepted == 1 and dead == ["ExponentPushToken[gonegonegone12]"]
    req = route.calls[0].request
    assert req.headers["Authorization"] == "Bearer expo-access"
    assert json.loads(req.content) == msgs


def test_expo_push_sends_in_chunks_of_100():
    push = ExpoPush()
    msgs = [{"to": f"ExponentPushToken[token{i:010d}]", "title": "t", "body": "b"} for i in range(150)]
    with respx.mock() as router:
        route = router.post(EXPO_PUSH_URL)
        route.side_effect = lambda req: httpx.Response(200, json={"data": [{"status": "ok"}] * len(json.loads(req.content))})
        assert push.send(msgs) == (150, [])
    assert [len(json.loads(c.request.content)) for c in route.calls] == [100, 50]


# ---- endpoints and account changes -----------------------------------------------------------

@pytest.mark.parametrize("token", ["not-a-token", "ExponentPushToken[]", "ExponentPushToken[abc def ghi jkl]"])
def test_push_token_must_be_an_expo_token(make, token):
    client = make()
    r = client.put("/me/push-token", json={"token": token}, headers=auth_headers(client, "device-aaaa-1111"))
    assert r.status_code == 422


def test_push_token_follows_the_last_account_signed_in(make):
    client = make()
    subscribe(client, user="device-aaaa-1111")
    subscribe(client, user="device-bbbb-2222")
    with client.db.connect() as conn:
        assert conn.execute("SELECT user_id FROM push_tokens").fetchall()[0][0] == "device-bbbb-2222"
    assert client.request("DELETE", "/me/push-token", json={"token": TOKEN},
                          headers=auth_headers(client, "device-bbbb-2222")).status_code == 204
    with client.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM push_tokens").fetchone()[0] == 0


def test_unknown_time_zone_falls_back_to_utc(make):
    client = make()
    subscribe(client, tz="Mars/Olympus_Mons")
    set_forecast(client, waves())
    client.alerter.run(NOW)
    assert " UTC " in client.push.sent[0]["body"]


def test_deleting_the_account_removes_tokens_and_alert_history(make):
    client = make()
    h = subscribe(client)
    set_forecast(client, waves())
    client.alerter.run(NOW)
    assert client.delete("/me", headers=h).status_code == 200
    with client.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM push_tokens").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM storm_alerts").fetchone()[0] == 0


def test_beaches_with_alerts_on_are_kept_up_to_date(make):
    client = make()
    since = iso(NOW + timedelta(days=30))  # nobody opened anything recently
    with client.db.connect() as conn:
        conn.execute("UPDATE beaches SET kind='user' WHERE id='vero'")
    assert client.db.warm_beaches(since) == []
    subscribe(client)
    assert [b["id"] for b in client.db.warm_beaches(since)] == ["vero"]
