"""Conditions at the time of a find, for personal insights (Tidecut Pro, in the app).

When a find is uploaded, the server works out from its stored forecasts:

- the detecting score of the nearest low tide (within 6 hours), as the score said then;
- how many hours from that low tide the find was made (negative: before it);
- the tide height at the time (interpolated between NOAA's highs and lows);
- the biggest surf in the 72 hours before, and the surf and wind at the time.

Forecast history is kept for 14 days (refresh.KEEP_DAYS), so this is done at upload, and the
cron job retries finds from the last 13 days that couldn't be worked out yet (for example, the
beach's forecast hadn't been downloaded). Older finds keep null conditions.
"""

from __future__ import annotations

import json
import logging
import math
from datetime import datetime, timedelta, timezone

from .db import Database
from .scoring import score_low_tides
from .storm import _t

log = logging.getLogger("tidecut.insights")

M_TO_FT = 3.28084
NEAREST_LOW = timedelta(hours=6)
SURF_LOOKBACK = timedelta(hours=72)
RETRY_DAYS = 13


def _fmt(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def tide_height_at(t: datetime, tides: list[dict]) -> float | None:
    """Cosine interpolation between the high and low either side of t (as the app's chart draws it)."""
    for a, b in zip(tides, tides[1:]):
        ta, tb = _t(a["time"]), _t(b["time"])
        if ta <= t <= tb:
            f = (t - ta) / (tb - ta) if tb > ta else 0
            return a["height_ft"] + (b["height_ft"] - a["height_ft"]) * (1 - math.cos(math.pi * f)) / 2
    return None


def _nearest(rows: list[dict], t: datetime, max_gap=timedelta(hours=2)) -> dict | None:
    best = min(rows, key=lambda r: abs(_t(r["time"]) - t), default=None)
    return best if best and abs(_t(best["time"]) - t) <= max_gap else None


def conditions_at(db: Database, beach_id: str, found_at: datetime, facing_deg: float, cfg: dict,
                  median_wave_ft: float | None = None) -> dict | None:
    """Conditions for a find at this beach and time, or None if the forecasts don't cover it."""
    tides = db.tides(beach_id, _fmt(found_at - timedelta(days=1)), _fmt(found_at + timedelta(days=1)))
    tide_ft = tide_height_at(found_at, tides)
    if tide_ft is None:
        return None
    pad = timedelta(hours=cfg["weather"]["window_hours"] + 1)
    marine = db.marine(beach_id, "0000", "9999")
    # Score as it would have read a few hours before: the nearby lows are "upcoming" then.
    as_of = found_at - NEAREST_LOW
    far = found_at + timedelta(days=cfg["tide_rank"]["window_days"]) + pad
    scores = score_low_tides(
        tides=db.tides(beach_id, _fmt(as_of), _fmt(far)), marine=marine,
        weather=db.weather(beach_id, _fmt(as_of - pad), _fmt(far)),
        sun=db.sun(beach_id, _fmt(as_of - timedelta(days=1)), _fmt(far)),
        facing_deg=facing_deg, now=as_of, cfg=cfg, median_wave_ft=median_wave_ft)
    near = [s for s in scores if abs(_t(s.time) - found_at) <= NEAREST_LOW]
    low = min(near, key=lambda s: abs(_t(s.time) - found_at), default=None)

    recent = [m["wave_height_m"] for m in marine
              if m["wave_height_m"] is not None and found_at - SURF_LOOKBACK <= _t(m["time"]) <= found_at]
    surf_now = _nearest([m for m in marine if m["wave_height_m"] is not None], found_at)
    wind = _nearest([w for w in db.weather(beach_id, _fmt(found_at - timedelta(hours=3)),
                                           _fmt(found_at + timedelta(hours=3))) if w["wind_speed_mph"] is not None],
                    found_at)
    return {
        "score": low.score if low else None,
        "low_time": low.time if low else None,
        "hours_from_low": round((found_at - _t(low.time)) / timedelta(hours=1), 2) if low else None,
        "tide_ft": round(tide_ft, 2),
        "surf_peak_ft": round(max(recent) * M_TO_FT, 1) if recent else None,
        "surf_ft": round(surf_now["wave_height_m"] * M_TO_FT, 1) if surf_now else None,
        "wind_mph": round(wind["wind_speed_mph"]) if wind else None,
    }


def _facing(db: Database, user_id: str, beach: dict) -> float:
    with db.connect() as conn:
        r = conn.execute("SELECT facing_deg FROM saved_beaches WHERE user_id=? AND beach_id=?",
                         (user_id, beach["id"])).fetchone()
    return r["facing_deg"] if r and r["facing_deg"] is not None else beach["facing_deg"]


def update_find_conditions(db: Database, user_id: str, find_id: str, cfg: dict, medians=None) -> dict | None:
    """Work out and store one find's conditions. Returns them (None if they can't be worked out yet)."""
    with db.connect() as conn:
        f = conn.execute("SELECT kind, found_at, beach_id FROM finds WHERE user_id=? AND id=?",
                         (user_id, find_id)).fetchone()
    if not f or f["kind"] != "find" or not f["beach_id"]:
        return None
    beach = db.get_beach(f["beach_id"])
    if not beach:
        return None
    try:
        cond = conditions_at(db, beach["id"], _t(f["found_at"]), _facing(db, user_id, beach), cfg,
                             (medians or {}).get(beach["id"]))
    except Exception:  # never let this break saving a find
        log.exception("conditions for find %s failed", find_id)
        return None
    if cond is not None:
        with db.connect() as conn:
            conn.execute("UPDATE finds SET conditions=? WHERE user_id=? AND id=?",
                         (json.dumps(cond), user_id, find_id))
    return cond


def backfill_conditions(db: Database, cfg: dict, medians=None, now: datetime | None = None) -> int:
    """Retry finds from the last RETRY_DAYS days that have no conditions yet. Returns how many were filled."""
    since = _fmt((now or datetime.now(timezone.utc)) - timedelta(days=RETRY_DAYS))
    with db.connect() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT user_id, id FROM finds WHERE conditions IS NULL AND kind='find' AND beach_id IS NOT NULL "
            "AND found_at >= ?", (since,))]
    return sum(1 for r in rows if update_find_conditions(db, r["user_id"], r["id"], cfg, medians))
