"""Storm alerts (Tidecut Pro): one push notification per beach per storm.

After each scheduled refresh, for every Pro account with a registered phone, each saved
beach with storm alerts on is checked with storm.detect_storm_alert (using the user's
own facing for that beach). A new storm sends one push to each of the account's phones
through Expo's push service. A storm already alerted (same beach, overlapping storm,
allowing for the forecast shifting) isn't alerted again.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import httpx

from .alert_text import STORM_BODY, STORM_BODY_NORMAL, STORM_TITLE, Phrasebook
from .db import Database, utcnow
from .scoring import score_beach
from .storm import StormAlert, _t, beach_median_ft, detect_storm_alert, same_storm
from .subscriptions import ProChecker

log = logging.getLogger("tidecut.alerts")

EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"
CHUNK = 100  # Expo accepts at most 100 messages per request


class PushUnavailable(Exception):
    pass


class ExpoPush:
    """Sends notifications through Expo's push service and reports tokens that are no longer valid."""

    def __init__(self, access_token: str | None = None, url: str = EXPO_PUSH_URL, timeout: float = 20.0):
        self.access_token, self.url, self.timeout = access_token, url, timeout

    def send(self, messages: list[dict]) -> tuple[int, list[str]]:
        """Returns (how many were accepted, tokens Expo says are no longer registered)."""
        headers = {"Accept": "application/json", "Content-Type": "application/json"}
        if self.access_token:
            headers["Authorization"] = f"Bearer {self.access_token}"
        accepted, dead = 0, []
        for i in range(0, len(messages), CHUNK):
            chunk = messages[i:i + CHUNK]
            try:
                res = httpx.post(self.url, json=chunk, headers=headers, timeout=self.timeout)
                res.raise_for_status()
                body = res.json()
            except (httpx.HTTPError, ValueError) as e:
                raise PushUnavailable(str(e)) from e
            if body.get("errors"):
                raise PushUnavailable(str(body["errors"])[:300])
            for msg, ticket in zip(chunk, body.get("data") or []):
                if ticket.get("status") == "ok":
                    accepted += 1
                elif (ticket.get("details") or {}).get("error") == "DeviceNotRegistered":
                    dead.append(msg["to"])
                else:
                    log.warning("push to %s… failed: %s", msg["to"][:24], ticket.get("message"))
        return accepted, dead


def _local(dt: datetime, tz: str | None) -> datetime:
    try:
        return dt.astimezone(ZoneInfo(tz)) if tz else dt
    except (KeyError, ValueError):
        return dt


def _clock(dt: datetime) -> str:
    return dt.strftime("%I:%M %p").lstrip("0")


def display_zone(phone_tz: str | None, beach_tz: str | None) -> tuple[str | None, bool]:
    """Which zone to show times in, and whether to name it.

    Times are on the beach's clock (what you'd read on a watch there). The zone is named when that
    isn't the phone's zone, or when neither is known (then the times are UTC).
    """
    tz = beach_tz or phone_tz
    return tz, tz is None or (beach_tz is not None and beach_tz != phone_tz)


def _zone_label(dt: datetime, tz: str | None) -> str:
    return dt.strftime("%Z") if tz else "UTC"


def alert_message(beach_name: str, alert: StormAlert, phone_tz: str | None,
                  beach_tz: str | None = None, book: Phrasebook | None = None) -> tuple[str, str]:
    """Title and body, with times on the beach's clock (the phone's zone, or UTC, if unknown),
    in the phone's language and units (`book`; English and feet without one)."""
    book = book or Phrasebook()
    tz, name_zone = display_zone(phone_tz, beach_tz)
    s = alert.storm
    start, end = _local(alert.window_start, tz), _local(alert.window_end, tz)
    low = _local(_t(alert.low.time), tz)
    zone = f" {_zone_label(start, tz)}" if name_zone else ""
    params = {"peak": book.height(s.peak_ft, 0), "day": book.day(_local(s.peak_time, tz)),
              "window": f"{book.day(start)} {book.clock(start)}–{book.clock(end)}{zone}",
              "low": book.clock(low), "score": alert.low.score}
    if alert.median_ft:
        body = book.t(STORM_BODY_NORMAL, multiple=f"{s.peak_ft / alert.median_ft:.1f}", **params)
    else:
        body = book.t(STORM_BODY, **params)
    return book.t(STORM_TITLE, beach=beach_name), body


class StormAlerter:
    def __init__(self, db: Database, cfg: dict, pro: ProChecker, push: ExpoPush, median_overrides=None):
        self.db, self.cfg, self.pro, self.push = db, cfg, pro, push
        self.median_overrides = median_overrides or {}

    def _targets(self) -> list[dict]:
        with self.db.connect() as conn:
            return [dict(r) for r in conn.execute(
                """SELECT sb.user_id, sb.beach_id, sb.name, sb.facing_deg AS user_facing,
                          b.facing_deg AS beach_facing, b.name AS beach_name, b.timezone AS beach_tz
                   FROM saved_beaches sb JOIN beaches b ON b.id = sb.beach_id
                   WHERE sb.storm_alerts = 1
                     AND sb.user_id IN (SELECT user_id FROM push_tokens)
                   ORDER BY sb.user_id, sb.position""")]

    def _already_alerted(self, user_id: str, beach_id: str, alert: StormAlert) -> bool:
        with self.db.connect() as conn:
            rows = conn.execute("SELECT storm_start, storm_end FROM storm_alerts WHERE user_id=? AND beach_id=?",
                                (user_id, beach_id)).fetchall()
        return any(same_storm(_t(r["storm_start"]), _t(r["storm_end"]), alert.storm.start, alert.storm.end, self.cfg)
                   for r in rows)

    def _window_alerted(self, user_id: str, beach_id: str, alert: StormAlert) -> bool:
        """A great-window alert (great_window.py) already covered this window: don't send both."""
        low = _t(alert.low.time)
        with self.db.connect() as conn:
            rows = conn.execute("SELECT low_time FROM window_alerts WHERE user_id=? AND beach_id=?",
                                (user_id, beach_id)).fetchall()
        return any(abs(_t(r["low_time"]) - low) <= timedelta(hours=4) for r in rows)

    def run(self, now: datetime | None = None) -> list[dict]:
        """Check every eligible beach and send what's due. Returns what was sent."""
        now = now or datetime.now(timezone.utc)
        detections: dict[tuple[str, float], StormAlert | None] = {}
        pro_cache: dict[str, bool] = {}
        sent = []
        for t in self._targets():
            uid, bid = t["user_id"], t["beach_id"]
            if uid not in pro_cache:
                pro_cache[uid] = self.pro.is_pro(uid)
            if not pro_cache[uid]:
                continue
            facing = t["user_facing"] if t["user_facing"] is not None else t["beach_facing"]
            key = (bid, round(facing))
            if key not in detections:
                override = self.median_overrides.get(bid)
                lows, marine = score_beach(self.db, bid, facing, now, self.cfg, override)
                detections[key] = detect_storm_alert(marine=marine, lows=lows, now=now, cfg=self.cfg,
                                                     median_ft=beach_median_ft(marine, override))
            alert = detections[key]
            if not alert or self._already_alerted(uid, bid, alert) or self._window_alerted(uid, bid, alert):
                continue
            if self._send(uid, bid, t["name"] or t["beach_name"], alert, t["beach_tz"]):
                sent.append({"user_id": uid, "beach_id": bid, "low_time": alert.low.time, "score": alert.low.score})
        return sent

    def _send(self, user_id: str, beach_id: str, name: str, alert: StormAlert, beach_tz: str | None = None) -> bool:
        with self.db.connect() as conn:
            phones = [dict(r) for r in conn.execute(
                "SELECT token, timezone, language, units FROM push_tokens WHERE user_id=?", (user_id,))]
        messages = []
        for p in phones:
            book = Phrasebook.load(self.db, p.get("language"), p.get("units"))
            title, body = alert_message(name, alert, p["timezone"], beach_tz, book)
            messages.append({"to": p["token"], "title": title, "body": body, "sound": "default",
                             "data": {"type": "storm_alert", "beachId": beach_id, "lowTime": alert.low.time}})
        try:
            accepted, dead = self.push.send(messages)
        except PushUnavailable as e:
            log.error("storm alert for %s/%s… not sent (will retry): %s", beach_id, user_id[:8], e)
            return False
        if dead:
            with self.db.connect() as conn:
                conn.executemany("DELETE FROM push_tokens WHERE token=?", [(d,) for d in dead])
        if not accepted:
            return False
        with self.db.connect() as conn:
            conn.execute("INSERT INTO storm_alerts VALUES (?, ?, ?, ?, ?, ?)",
                         (user_id, beach_id, alert.storm.start.strftime("%Y-%m-%dT%H:%M:%SZ"),
                          alert.storm.end.strftime("%Y-%m-%dT%H:%M:%SZ"), alert.low.time, utcnow()))
        log.info("storm alert sent: %s to %s… (window %s, score %d)", beach_id, user_id[:8], alert.low.time, alert.low.score)
        return True
