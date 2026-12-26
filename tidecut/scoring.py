"""Score each upcoming low tide 1-10 for beach metal detecting.

Everything here is pure: the functions take the same row dicts the database
returns (times as UTC ISO strings ending in 'Z') and the thresholds from
scoring.toml, so they're easy to test and tune.
"""

from __future__ import annotations

import os
import statistics
import tomllib
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path

M_TO_FT = 3.28084
DEFAULT_CONFIG = Path(__file__).resolve().parent.parent / "scoring.toml"


def load_scoring_config(path: str | Path | None = None) -> dict:
    path = Path(path or os.environ.get("TIDECUT_SCORING") or DEFAULT_CONFIG)
    with open(path, "rb") as f:
        return tomllib.load(f)


class Reason(str):
    """A reason's English text, which also keeps its template and numbers so the app can show it in
    the user's language and units. Templates use {{name}}; a name's ending says what the number is:
    _ft feet, _mph wind, _pct percent, _x a multiple, _deg degrees; anything else is a whole number."""

    template: str
    params: dict

    def __new__(cls, template: str, **params):
        obj = super().__new__(cls, render_reason(template, params))
        obj.template, obj.params = template, params
        return obj


def _fmt_param(name: str, v: float) -> str:
    if name.endswith("_ft"):
        return f"{v:.1f} ft"
    if name.endswith("_mph"):
        return f"{v:.0f} mph"
    if name.endswith("_pct"):
        return f"{v:.0f}%"
    if name.endswith("_x"):
        return f"{v:.1f}"
    if name.endswith("_deg"):
        return f"{v:.0f}"
    return str(round(v))


def render_reason(template: str, params: dict) -> str:
    out = template
    for k, v in params.items():
        out = out.replace("{{" + k + "}}", _fmt_param(k, v))
    return out


@dataclass
class LowTideScore:
    time: str
    height_ft: float
    score: int
    reasons: list[str] = field(default_factory=list)
    # The same reasons for the app to translate: {points, text (template), params}.
    reason_items: list[dict] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {"time": self.time, "height_ft": self.height_ft,
                "score": self.score, "reasons": self.reasons, "reason_items": self.reason_items}


# ---- helpers ----------------------------------------------------------------

def _t(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def _ft(m: float) -> float:
    return m * M_TO_FT


def _signed(points: int) -> str:
    return f"+{points}" if points > 0 else str(points)


def angle_off(direction_deg: float, facing_deg: float) -> float:
    """Smallest angle (0-180) between where waves come from and where the beach faces."""
    return abs((direction_deg - facing_deg + 180) % 360 - 180)


def percentile_ranks(values: list[float]) -> list[float]:
    """Rank each value from 0 (lowest) to 1 (highest); ties share the average rank."""
    n = len(values)
    if n == 1:
        return [0.5]
    order = sorted(values)
    ranks = []
    for v in values:
        below = sum(1 for x in order if x < v)
        equal = sum(1 for x in order if x == v)
        ranks.append((below + (equal - 1) / 2) / (n - 1))
    return ranks


def daylight_spans(sun_rows: list[dict]) -> list[tuple[datetime, datetime]]:
    """Pair every sunrise with the next sunset (works whatever UTC day they're filed under)."""
    rises = sorted(_t(r["sunrise"]) for r in sun_rows if r.get("sunrise"))
    sets = sorted(_t(r["sunset"]) for r in sun_rows if r.get("sunset"))
    spans = []
    for rise in rises:
        nxt = next((s for s in sets if s > rise), None)
        if nxt and nxt - rise < timedelta(hours=24):
            spans.append((rise, nxt))
    return spans


# ---- the rules --------------------------------------------------------------
# Each returns (points, reason) or None when it doesn't apply. A rule that
# can't run because data is missing returns (0, "<what's missing>").

def rule_tide_rank(height_ft: float, rank: float | None, n_tides: int, cfg: dict):
    c = cfg["tide_rank"]
    if rank is None:
        return 0, Reason("Not enough upcoming low tides to compare this one ({{n}}).", n=n_tides)
    if rank <= 0.25:
        p = c["lowest_quarter_points"]
        return p, Reason("One of the lowest low tides this week ({{height_ft}}), exposing more beach.", height_ft=height_ft)
    if rank < 0.5:
        p = c["below_median_points"]
        return p, Reason("Lower than most low tides this week ({{height_ft}}).", height_ft=height_ft)
    if rank >= 0.75:
        p = c["top_quarter_points"]
        return p, Reason("One of the weakest low tides this week ({{height_ft}}), so less beach is exposed.", height_ft=height_ft)
    return None


def rule_storm_surf(peak: dict | None, median_ft: float | None, facing_deg: float, cfg: dict):
    """Returns a list of (points, reason): the surf rule, plus the angle bonus if it applies."""
    c, a = cfg["storm_surf"], cfg["surf_angle"]
    hours = c["lookback_hours"]
    if peak is None or peak.get("wave_height_m") is None:
        return [(0, Reason("No wave data for the {{hours}} hours before this tide.", hours=hours))]
    peak_ft = _ft(peak["wave_height_m"])
    multiple = peak_ft / median_ft if median_ft else None
    mult = ", {{multiple_x}}x this beach's typical {{median_ft}}" if multiple else ""
    nums = {"hours": hours, "peak_ft": peak_ft, **({"multiple_x": multiple, "median_ft": median_ft} if multiple else {})}

    out = []
    if (multiple is not None and multiple >= c["big_multiple_of_median"]) or peak_ft > c["big_over_ft"]:
        out.append((c["big_points"],
                    Reason("Big surf in the past {{hours}} hours (peak {{peak_ft}}" + mult + ") likely stripped sand.", **nums)))
    elif (peak_ft > c["moderate_over_ft"] and multiple is not None
          and multiple >= c["moderate_multiple_of_median"]):
        out.append((c["moderate_points"],
                    Reason("Above-average surf in the past {{hours}} hours (peak {{peak_ft}}" + mult + ") may have moved sand.", **nums)))

    direction = peak.get("wave_direction_deg")
    if out and direction is not None:
        off = angle_off(direction, facing_deg)
        if a["min_offset_deg"] <= off <= a["max_offset_deg"]:
            out.append((a["points"],
                        Reason("Those waves hit the beach at an angle ({{off_deg}} degrees off straight-on), "
                               "which pulls sand along the shore.", off_deg=off)))
    return out


def rule_surf_at_low(reading: dict | None, cfg: dict):
    c = cfg["surf_at_low"]
    if reading is None or reading.get("wave_height_m") is None:
        return 0, Reason("No wave forecast for the time of this low tide.")
    ft = _ft(reading["wave_height_m"])
    if ft > c["heavy_over_ft"]:
        return c["heavy_points"], Reason("Heavy surf at low tide ({{wave_ft}}) will cover the low beach and make it unsafe.", wave_ft=ft)
    if ft > c["rough_over_ft"]:
        return c["rough_points"], Reason("Rough surf at low tide ({{wave_ft}}) will wash over the low beach.", wave_ft=ft)
    return None


def rules_weather(rows: list[dict], cfg: dict):
    c = cfg["weather"]
    if not rows:
        return [(0, Reason("No weather forecast for the time of this low tide."))]
    out = []
    codes = {r["weather_code"] for r in rows if r.get("weather_code") is not None}
    if codes & set(c["thunderstorm_codes"]):
        out.append((c["thunderstorm_points"], Reason("Thunderstorms forecast around low tide: lightning on an open beach is dangerous.")))
    rain = max((r["precip_probability_pct"] for r in rows if r.get("precip_probability_pct") is not None), default=None)
    if rain is not None and rain >= c["rain_chance_at_least_pct"]:
        out.append((c["rain_points"], Reason("High chance of rain around low tide ({{rain_pct}}).", rain_pct=rain)))
    wind = max((r["wind_speed_mph"] for r in rows if r.get("wind_speed_mph") is not None), default=None)
    if wind is not None and wind >= c["wind_at_least_mph"]:
        out.append((c["wind_points"], Reason("Strong wind around low tide ({{wind_mph}}).", wind_mph=wind)))
    return out


def rule_daylight(low_time: datetime, spans: list[tuple[datetime, datetime]], cfg: dict):
    c = cfg["daylight"]
    if not spans:
        return 0, Reason("No sunrise/sunset data for this day.")
    grace = timedelta(hours=c["grace_hours"])
    if any(rise - grace <= low_time <= sset + grace for rise, sset in spans):
        return None
    # Outside the first sunrise .. last sunset we have, we can't tell night from missing data.
    if low_time < spans[0][0] or low_time > spans[-1][1]:
        return 0, Reason("No sunrise/sunset data for this day.")
    return c["points"], Reason("Low tide is in the dark (more than an hour from sunrise or sunset).")


# ---- putting it together ----------------------------------------------------

def score_low_tides(*, tides: list[dict], marine: list[dict], weather: list[dict],
                    sun: list[dict], facing_deg: float, now: datetime, cfg: dict,
                    median_wave_ft: float | None = None) -> list[LowTideScore]:
    """Score every low tide from `now` through the next tide_rank.window_days days.

    `marine` should include the past few days (for the storm-surf lookback) and,
    unless median_wave_ft is given, is also what the beach's median comes from.
    """
    end = now + timedelta(days=cfg["tide_rank"]["window_days"])
    lows = [t for t in tides if t["type"] == "low" and now <= _t(t["time"]) <= end]
    lows.sort(key=lambda t: t["time"])

    if len(lows) >= cfg["tide_rank"]["min_tides"]:
        ranks = percentile_ranks([t["height_ft"] for t in lows])
    else:
        ranks = [None] * len(lows)

    waves = sorted(((_t(m["time"]), m) for m in marine if m.get("wave_height_m") is not None),
                   key=lambda x: x[0])
    if median_wave_ft is None and waves:
        median_wave_ft = _ft(statistics.median(m["wave_height_m"] for _, m in waves))
    wx = [(_t(w["time"]), w) for w in weather]
    spans = daylight_spans(sun)

    lookback = timedelta(hours=cfg["storm_surf"]["lookback_hours"])
    max_gap = timedelta(hours=cfg["surf_at_low"]["max_gap_hours"])
    wx_window = timedelta(hours=cfg["weather"]["window_hours"])

    results = []
    for low, rank in zip(lows, ranks):
        lt = _t(low["time"])
        adjustments: list[tuple[int, str]] = []

        def add(item):
            if item is not None:
                adjustments.append(item)

        add(rule_tide_rank(low["height_ft"], rank, len(lows), cfg))

        prior = [m for t, m in waves if lt - lookback <= t <= lt]
        peak = max(prior, key=lambda m: m["wave_height_m"]) if prior else None
        adjustments.extend(rule_storm_surf(peak, median_wave_ft, facing_deg, cfg))

        nearest = min(waves, key=lambda x: abs(x[0] - lt), default=None)
        at_low = nearest[1] if nearest and abs(nearest[0] - lt) <= max_gap else None
        add(rule_surf_at_low(at_low, cfg))

        adjustments.extend(rules_weather([w for t, w in wx if abs(t - lt) <= wx_window], cfg))
        add(rule_daylight(lt, spans, cfg))

        raw = cfg["score"]["start"] + sum(p for p, _ in adjustments)
        score = max(cfg["score"]["min"], min(cfg["score"]["max"], raw))
        reasons = [f"{_signed(p)}: {r}" if p else r for p, r in adjustments]
        items = [{"points": p, "text": r.template, "params": r.params} for p, r in adjustments]
        if not any(p for p, _ in adjustments):
            reasons.insert(0, "Nothing stands out: an ordinary low tide.")
            items.insert(0, {"points": 0, "text": "Nothing stands out: an ordinary low tide.", "params": {}})
        if raw != score:
            reasons.append(f"(Raw score {raw} capped to {score}.)")
            items.append({"points": 0, "text": "(Raw score {{raw}} capped to {{score}}.)", "params": {"raw": raw, "score": score}})
        results.append(LowTideScore(low["time"], low["height_ft"], score, reasons, items))
    return results


def score_beach(db, beach_id: str, facing_deg: float, now: datetime, cfg: dict,
                median_wave_ft: float | None = None) -> tuple[list[LowTideScore], list[dict]]:
    """Score a beach's upcoming low tides from what's stored in the database.

    Returns the scores and the stored hourly waves they used (all of them: the lookback
    needs the past and the median uses everything).
    """
    def fmt(dt: datetime) -> str:
        return dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    pad = timedelta(hours=cfg["weather"]["window_hours"] + 1)
    far = fmt(now + timedelta(days=cfg["tide_rank"]["window_days"]) + pad)
    marine = db.marine(beach_id, "0000", "9999")
    scores = score_low_tides(
        tides=db.tides(beach_id, fmt(now), far),
        marine=marine,
        weather=db.weather(beach_id, fmt(now - pad), far),
        sun=db.sun(beach_id, fmt(now - timedelta(days=1)), far),
        facing_deg=facing_deg, now=now, cfg=cfg, median_wave_ft=median_wave_ft,
    )
    return scores, marine
