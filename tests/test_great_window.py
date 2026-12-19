"""Great-window alerts: a daylight low scoring at least the account's minimum tomorrow, sent the evening before.

Forecasts are made up and pushes are simulated; nothing is sent.
"""

from datetime import date, datetime, timedelta, timezone

from tidecut.great_window import in_quiet_hours, pick_great_low, window_message
from tidecut.scoring import LowTideScore

from .test_storm_alerts import NOW, TOKEN, FakePush, iso, make, subscribe, tides, waves  # noqa: F401

EVENING = datetime(2026, 12, 1, 23, tzinfo=timezone.utc)   # 6 PM in Florida
TOMORROW_LOW = "2026-12-02T15:50:24Z"                       # 10:50 AM Dec 2 in Florida (see tides())


def sun_rows(days=4):
    """Sunrise 11:55 UTC, sunset 22:25 UTC (about right for Florida in December)."""
    out = []
    for d in range(-1, days):
        day = (NOW + timedelta(days=d)).date()
        out.append({"date": day.isoformat(), "sunrise": f"{day}T11:55:00Z", "sunset": f"{day}T22:25:00Z"})
    return out


def setup(client, marine=None, **prefs):
    h = subscribe(client)
    db = client.db
    db.save_marine("vero", marine or waves(storm_ft=2.0), iso(NOW))
    db.save_tides("vero", tides(), iso(NOW), (iso(NOW - timedelta(days=1)), iso(NOW + timedelta(days=9))))
    db.save_weather("vero", [], sun_rows(), iso(NOW))
    body = {"great_windows": True, "min_score": 1, "quiet_start": None, "quiet_end": None, **prefs}
    assert client.put("/me/alert-prefs", json=body, headers=h).status_code == 200
    return h


def low(t, score, height=0.3):
    return LowTideScore(t, height, score, [])


# ---- the pieces ---------------------------------------------------------------------------

def test_quiet_hours_wrap_past_midnight():
    assert in_quiet_hours(23, 22, 7) and in_quiet_hours(3, 22, 7) and not in_quiet_hours(18, 22, 7)
    assert in_quiet_hours(13, 12, 14) and not in_quiet_hours(14, 12, 14)
    assert not in_quiet_hours(20, None, None) and not in_quiet_hours(20, 5, 5)


def test_picks_the_best_daylight_low_on_the_day():
    lows = [low("2026-12-02T03:25:00Z", 10),   # 10:25 PM Dec 1 in Florida: wrong day, and dark
            low("2026-12-02T15:50:00Z", 8),    # Dec 2, daylight
            low("2026-12-02T23:59:00Z", 9),    # Dec 2 in Florida but 1.5 h after sunset
            low("2026-12-03T16:30:00Z", 9)]    # Dec 3
    got = pick_great_low(lows, sun_rows(), date(2026, 12, 2), "America/New_York", 8, 1.0)
    assert got.time == "2026-12-02T15:50:00Z"
    assert pick_great_low(lows, sun_rows(), date(2026, 12, 2), "America/New_York", 9, 1.0) is None
    # Without sunrise/sunset data, nothing counts as daylight.
    assert pick_great_low(lows, [], date(2026, 12, 2), "America/New_York", 1, 1.0) is None


def test_message():
    title, body = window_message("Vero Beach", low(TOMORROW_LOW, 9, 0.24), "America/New_York", "America/New_York")
    assert title == "Great detecting tomorrow at Vero Beach"
    assert body == "Score 9/10. Best window Wed 8:50 AM–12:50 PM (low tide 10:50 AM, 0.2 ft)."
    _, body = window_message("Huntington", low(TOMORROW_LOW, 9), "America/New_York", "America/Los_Angeles")
    assert "5:50 AM–9:50 AM PST" in body


# ---- the job ------------------------------------------------------------------------------

def test_one_alert_the_evening_before(make):
    client = make()
    setup(client)
    sent = client.app.state.window_alerter.run(EVENING)
    assert [s["low_time"] for s in sent] == [TOMORROW_LOW]
    msg = client.push.sent[0]
    assert msg["to"] == TOKEN and msg["title"] == "Great detecting tomorrow at Vero Beach"
    assert msg["data"] == {"type": "great_window", "beachId": "vero", "lowTime": TOMORROW_LOW}
    # The next run that evening: already sent for that day.
    assert client.app.state.window_alerter.run(EVENING + timedelta(hours=3)) == []
    assert len(client.push.sent) == 1


def test_not_in_the_morning_or_during_quiet_hours(make):
    client = make()
    setup(client, quiet_start=17, quiet_end=23)
    alerter = client.app.state.window_alerter
    assert alerter.run(datetime(2026, 12, 1, 14, tzinfo=timezone.utc)) == []   # 9 AM: not evening
    assert alerter.run(EVENING) == []                                         # 6 PM: quiet hours
    assert client.push.sent == []


def test_minimum_score_and_switch(make):
    client = make()
    h = setup(client, min_score=10)
    assert client.app.state.window_alerter.run(EVENING) == []
    client.put("/me/alert-prefs", json={"great_windows": False, "min_score": 1}, headers=h)
    assert client.app.state.window_alerter.run(EVENING) == []
    assert client.get("/me/alert-prefs", headers=h).json() == {
        "great_windows": False, "min_score": 1, "quiet_start": None, "quiet_end": None}


def test_pro_only(make):
    client = make(pro=False)
    setup(client)
    assert client.app.state.window_alerter.run(EVENING) == []


def test_never_both_a_storm_alert_and_a_great_window_alert(make):
    client = make()
    setup(client)
    with client.db.connect() as conn:  # a storm alert already went out for that low
        conn.execute("INSERT INTO storm_alerts VALUES (?, ?, ?, ?, ?, ?)",
                     ("device-aaaa-1111", "vero", iso(NOW), iso(NOW + timedelta(hours=24)),
                      TOMORROW_LOW, iso(NOW)))
    # subscribe() made the guest account; find its id
    with client.db.connect() as conn:
        uid = conn.execute("SELECT user_id FROM push_tokens").fetchone()[0]
        conn.execute("UPDATE storm_alerts SET user_id=?", (uid,))
    assert client.app.state.window_alerter.run(EVENING) == []


def test_the_storm_alerter_skips_a_window_already_alerted(make):
    client = make()
    setup(client, marine=None)
    sent = client.app.state.window_alerter.run(EVENING)
    assert len(sent) == 1
    with client.db.connect() as conn:
        uid = conn.execute("SELECT user_id FROM push_tokens").fetchone()[0]
    from tidecut.storm import Storm, StormAlert
    alert = StormAlert(Storm(NOW, NOW + timedelta(hours=10), 8.0, NOW), 2.0, low(TOMORROW_LOW, 9), 2.0)
    assert client.alerter._window_alerted(uid, "vero", alert)
    later = StormAlert(alert.storm, 2.0, low("2026-12-03T16:30:00Z", 9), 2.0)
    assert not client.alerter._window_alerted(uid, "vero", later)


def test_prefs_validation(make):
    client = make()
    h = subscribe(client)
    assert client.get("/me/alert-prefs", headers=h).json()["min_score"] == 8   # the default
    assert client.put("/me/alert-prefs", json={"min_score": 11}, headers=h).status_code == 422
    assert client.put("/me/alert-prefs", json={"quiet_start": 22}, headers=h).status_code == 422
    r = client.put("/me/alert-prefs", json={"min_score": 7, "quiet_start": 22, "quiet_end": 7}, headers=h)
    assert r.json() == {"great_windows": True, "min_score": 7, "quiet_start": 22, "quiet_end": 7}


def test_deleting_the_account_removes_prefs_and_history(make):
    client = make()
    h = setup(client)
    client.app.state.window_alerter.run(EVENING)
    assert client.delete("/me", headers=h).status_code == 200
    with client.db.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM alert_prefs").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM window_alerts").fetchone()[0] == 0
