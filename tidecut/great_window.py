"""Great-window alerts (Tidecut Pro): "tomorrow looks great at <beach>", the evening before.

After each scheduled refresh, for every Pro account with a phone registered and great-window
alerts on, each saved beach with alerts on is checked for a daylight low tide tomorrow whose
score is at least the account's minimum (default 8). If there is one, one push goes to each of
the account's phones, in the evening (5-10 PM) of the account's time zone and outside its quiet
hours. Rules:

- at most one great-window alert per beach per day (the beach's calendar day of the low);
- never a great-window alert for a low a storm alert already covered, and the storm alerter
  skips a low a great-window alert already covered (see alerts.StormAlerter);
- the cron job runs every 3 hours, so the 5-hour evening always contains at least one run.

"Tomorrow" is the day after today on the account's clock; the low's day is read on the beach's
clock (its own time zone, or the account's if the beach's isn't known yet).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from .alert_text import WINDOW_BODY, WINDOW_TITLE, Phrasebook
from .alerts import ExpoPush, PushUnavailable, _local, _zone_label, display_zone
from .db import Database, upsert, utcnow
from .scoring import LowTideScore, daylight_spans, score_beach
from .storm import WINDOW_HALF_HOURS, _t
from .subscriptions import ProChecker

log = logging.getLogger("tidecut.great_window")

DEFAULT_MIN_SCORE = 8
EVENING_START_HOUR = 17   # 5 PM
EVENING_END_HOUR = 22     # until 10 PM (exclusive)
# Two lows this close are the same detecting window (their 4-hour windows overlap).
SAME_WINDOW = timedelta(hours=2 * WINDOW_HALF_HOURS)


@dataclass
class AlertPrefs:
    great_windows: bool = True
    min_score: int = DEFAULT_MIN_SCORE
    quiet_start: int | None = None   # hour 0-23 on the account's clock; None: no quiet hours
    quiet_end: int | None = None

    def as_dict(self) -> dict:
        return {"great_windows": self.great_windows, "min_score": self.min_score,
                "quiet_start": self.quiet_start, "quiet_end": self.quiet_end}


def load_prefs(db: Database, user_id: str) -> AlertPrefs:
    with db.connect() as conn:
        r = conn.execute("SELECT * FROM alert_prefs WHERE user_id=?", (user_id,)).fetchone()
    if not r:
        return AlertPrefs()
    return AlertPrefs(bool(r["great_windows"]), int(r["min_score"]), r["quiet_start"], r["quiet_end"])


def save_prefs(db: Database, user_id: str, p: AlertPrefs) -> None:
    with db.connect() as conn:
        conn.execute(upsert("alert_prefs", ["user_id", "great_windows", "min_score", "quiet_start", "quiet_end",
                                            "updated_at"], ["user_id"]),
                     (user_id, int(p.great_windows), p.min_score, p.quiet_start, p.quiet_end, utcnow()))


def in_quiet_hours(hour: int, start: int | None, end: int | None) -> bool:
    """Quiet from `start` up to `end` (hours), wrapping past midnight (22-7 means 10 PM to 7 AM)."""
    if start is None or end is None or start == end:
        return False
    return start <= hour < end if start < end else hour >= start or hour < end


def is_evening(local: datetime) -> bool:
    return EVENING_START_HOUR <= local.hour < EVENING_END_HOUR


def _zone(tz: str | None):
    try:
        return ZoneInfo(tz) if tz else timezone.utc
    except (KeyError, ValueError):
        return timezone.utc


def pick_great_low(lows: list[LowTideScore], sun: list[dict], day: date, beach_tz: str | None,
                   min_score: int, grace_hours: float) -> LowTideScore | None:
    """The best daylight low on `day` (the beach's calendar) scoring at least min_score."""
    spans = daylight_spans(sun)
    grace = timedelta(hours=grace_hours)
    zone = _zone(beach_tz)
    best = None
    for low in lows:
        t = _t(low.time)
        if low.score < min_score or t.astimezone(zone).date() != day:
            continue
        if not any(rise - grace <= t <= sset + grace for rise, sset in spans):
            continue  # at night, or no sunrise/sunset data to say otherwise
        if best is None or low.score > best.score:  # lows are in time order: ties keep the earliest
            best = low
    return best


def window_message(beach_name: str, low: LowTideScore, phone_tz: str | None,
                   beach_tz: str | None, book: Phrasebook | None = None) -> tuple[str, str]:
    book = book or Phrasebook()
    tz, name_zone = display_zone(phone_tz, beach_tz)
    t = _t(low.time)
    start, end, at = (_local(t - timedelta(hours=WINDOW_HALF_HOURS), tz),
                      _local(t + timedelta(hours=WINDOW_HALF_HOURS), tz), _local(t, tz))
    zone = f" {_zone_label(start, tz)}" if name_zone else ""
    body = book.t(WINDOW_BODY, score=low.score, low=book.clock(at), height=book.height(low.height_ft, 1),
                  window=f"{book.day(at)} {book.clock(start)}–{book.clock(end)}{zone}")
    return book.t(WINDOW_TITLE, beach=beach_name), body


class GreatWindowAlerter:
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

    def _phones(self, user_id: str) -> list[dict]:
        with self.db.connect() as conn:
            return [dict(r) for r in conn.execute(
                "SELECT token, timezone, language, units FROM push_tokens WHERE user_id=? ORDER BY updated_at DESC", (user_id,))]

    def _covered(self, user_id: str, beach_id: str, day: date, low: LowTideScore) -> bool:
        """Already alerted for this beach on this day, or a storm alert covered this window."""
        t = _t(low.time)
        with self.db.connect() as conn:
            if conn.execute("SELECT 1 FROM window_alerts WHERE user_id=? AND beach_id=? AND day=?",
                            (user_id, beach_id, day.isoformat())).fetchone():
                return True
            storm_lows = [r["low_time"] for r in conn.execute(
                "SELECT low_time FROM storm_alerts WHERE user_id=? AND beach_id=?", (user_id, beach_id))]
        return any(abs(_t(s) - t) <= SAME_WINDOW for s in storm_lows)

    def run(self, now: datetime | None = None) -> list[dict]:
        """Check every eligible beach and send what's due. Returns what was sent."""
        now = now or datetime.now(timezone.utc)
        scored: dict[tuple[str, int], tuple[list[LowTideScore], list[dict]]] = {}
        users: dict[str, tuple[bool, AlertPrefs, list[dict]] | None] = {}
        sent = []
        for t in self._targets():
            uid, bid = t["user_id"], t["beach_id"]
            if uid not in users:
                prefs = load_prefs(self.db, uid)
                users[uid] = (self.pro.is_pro(uid), prefs, self._phones(uid)) if prefs.great_windows else None
            if not users[uid]:
                continue
            is_pro, prefs, phones = users[uid]
            if not is_pro or not phones:
                continue
            # The account's clock: its most recently registered phone's zone (else the beach's, else UTC).
            user_tz = next((p["timezone"] for p in phones if p["timezone"]), None) or t["beach_tz"]
            local_now = now.astimezone(_zone(user_tz))
            if not is_evening(local_now) or in_quiet_hours(local_now.hour, prefs.quiet_start, prefs.quiet_end):
                continue
            tomorrow = local_now.date() + timedelta(days=1)

            facing = t["user_facing"] if t["user_facing"] is not None else t["beach_facing"]
            key = (bid, round(facing))
            if key not in scored:
                lows, _ = score_beach(self.db, bid, facing, now, self.cfg, self.median_overrides.get(bid))
                scored[key] = (lows, self.db.sun(bid, (tomorrow - timedelta(days=2)).isoformat(),
                                                 (tomorrow + timedelta(days=2)).isoformat()))
            lows, sun = scored[key]
            low = pick_great_low(lows, sun, tomorrow, t["beach_tz"] or user_tz, prefs.min_score,
                                 self.cfg["daylight"]["grace_hours"])
            if not low or self._covered(uid, bid, tomorrow, low):
                continue
            if self._send(uid, bid, t["name"] or t["beach_name"], low, tomorrow, phones, t["beach_tz"]):
                sent.append({"user_id": uid, "beach_id": bid, "low_time": low.time, "score": low.score})
        return sent

    def _send(self, user_id: str, beach_id: str, name: str, low: LowTideScore, day: date,
              phones: list[dict], beach_tz: str | None) -> bool:
        messages = []
        for p in phones:
            book = Phrasebook.load(self.db, p.get("language"), p.get("units"))
            title, body = window_message(name, low, p["timezone"], beach_tz, book)
            messages.append({"to": p["token"], "title": title, "body": body, "sound": "default",
                             "data": {"type": "great_window", "beachId": beach_id, "lowTime": low.time}})
        try:
            accepted, dead = self.push.send(messages)
        except PushUnavailable as e:
            log.error("great-window alert for %s/%s… not sent (will retry): %s", beach_id, user_id[:8], e)
            return False
        if dead:
            with self.db.connect() as conn:
                conn.executemany("DELETE FROM push_tokens WHERE token=?", [(d,) for d in dead])
        if not accepted:
            return False
        with self.db.connect() as conn:
            conn.execute("INSERT INTO window_alerts (user_id, beach_id, day, low_time, sent_at) VALUES (?, ?, ?, ?, ?) "
                         "ON CONFLICT (user_id, beach_id, day) DO NOTHING",
                         (user_id, beach_id, day.isoformat(), low.time, utcnow()))
        log.info("great-window alert sent: %s for %s… (score %d)", beach_id, user_id[:8], low.score)
        return True
