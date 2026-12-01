"""Storm detection for storm alerts (Tidecut Pro). Pure functions, like scoring.py.

A storm is a run of forecast hours with surf well above normal for the beach: at least
[storm_surf] big_multiple_of_median times the beach's median, or over big_over_ft
(the same "big surf" that earns points in the score). An alert needs the storm to be
ongoing or still ahead, and a calmer low tide after it (and before any next storm): surf at that low no more than
[storm_alert] calm_over_ft and calm_multiple_of_median x median. Of those calm lows,
within after_storm_hours of the storm ending, the best-scoring one is the window.
"""

from __future__ import annotations

import statistics
from dataclasses import dataclass
from datetime import datetime, timedelta

from .scoring import LowTideScore, M_TO_FT

WINDOW_HALF_HOURS = 2  # the window is the low tide +/- 2 hours, as in the app


def _t(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


@dataclass(frozen=True)
class Storm:
    start: datetime          # first big-surf hour
    end: datetime            # last big-surf hour
    peak_ft: float
    peak_time: datetime


@dataclass(frozen=True)
class StormAlert:
    storm: Storm
    median_ft: float | None
    low: LowTideScore        # the best calm low tide after the storm
    surf_at_low_ft: float

    @property
    def window_start(self) -> datetime:
        return _t(self.low.time) - timedelta(hours=WINDOW_HALF_HOURS)

    @property
    def window_end(self) -> datetime:
        return _t(self.low.time) + timedelta(hours=WINDOW_HALF_HOURS)


def beach_median_ft(marine: list[dict], override: float | None = None) -> float | None:
    if override is not None:
        return override
    heights = [m["wave_height_m"] for m in marine if m.get("wave_height_m") is not None]
    return statistics.median(heights) * M_TO_FT if heights else None


def is_big(ft: float, median_ft: float | None, cfg: dict) -> bool:
    c = cfg["storm_surf"]
    return ft > c["big_over_ft"] or (median_ft is not None and ft >= c["big_multiple_of_median"] * median_ft)


def is_calm(ft: float, median_ft: float | None, cfg: dict) -> bool:
    c = cfg["storm_alert"]
    return ft <= c["calm_over_ft"] and (median_ft is None or ft <= c["calm_multiple_of_median"] * median_ft)


def find_storms(marine: list[dict], median_ft: float | None, cfg: dict) -> list[Storm]:
    """Runs of big-surf hours, merging runs separated by short lulls."""
    gap = timedelta(hours=cfg["storm_alert"]["merge_gap_hours"])
    hours = sorted((_t(m["time"]), m["wave_height_m"] * M_TO_FT) for m in marine if m.get("wave_height_m") is not None)
    storms: list[Storm] = []
    run: list[tuple[datetime, float]] = []
    for t, ft in hours:
        if not is_big(ft, median_ft, cfg):
            continue
        if run and t - run[-1][0] > gap:
            storms.append(_storm(run))
            run = []
        run.append((t, ft))
    if run:
        storms.append(_storm(run))
    return storms


def _storm(run: list[tuple[datetime, float]]) -> Storm:
    peak_t, peak_ft = max(run, key=lambda x: x[1])
    return Storm(start=run[0][0], end=run[-1][0], peak_ft=peak_ft, peak_time=peak_t)


def surf_at(marine: list[dict], when: datetime, max_gap_hours: float) -> float | None:
    best = None
    for m in marine:
        if m.get("wave_height_m") is None:
            continue
        gap = abs(_t(m["time"]) - when)
        if gap <= timedelta(hours=max_gap_hours) and (best is None or gap < best[0]):
            best = (gap, m["wave_height_m"] * M_TO_FT)
    return best[1] if best else None


def detect_storm_alert(*, marine: list[dict], lows: list[LowTideScore], now: datetime, cfg: dict,
                       median_ft: float | None) -> StormAlert | None:
    """The alert to send now, if this beach has a storm coming (or under way) and a calm low after it."""
    a = cfg["storm_alert"]
    lead = now + timedelta(hours=a["min_lead_hours"])
    storms = find_storms(marine, median_ft, cfg)
    for i, storm in enumerate(storms):
        if storm.end < now - timedelta(hours=a["merge_gap_hours"]):
            continue  # over: its calm lows (if any) are already here, and the moment has passed
        horizon = storm.end + timedelta(hours=a["after_storm_hours"])
        if i + 1 < len(storms):
            horizon = min(horizon, storms[i + 1].start)  # the calm has to come before the next storm
        calm = []
        for low in lows:
            lt = _t(low.time)
            if not (lt > storm.end and lt <= horizon and lt - timedelta(hours=WINDOW_HALF_HOURS) >= lead):
                continue
            ft = surf_at(marine, lt, cfg["surf_at_low"]["max_gap_hours"])
            if ft is not None and is_calm(ft, median_ft, cfg):
                calm.append((low, ft))
        if calm:
            low, ft = max(calm, key=lambda x: (x[0].score, -_t(x[0].time).timestamp()))
            return StormAlert(storm=storm, median_ft=median_ft, low=low, surf_at_low_ft=ft)
        return None  # a storm, but no calm low after it yet: check again after the next refresh
    return None


def same_storm(a_start: datetime, a_end: datetime, b_start: datetime, b_end: datetime, cfg: dict) -> bool:
    """Two detections are the same storm if they overlap, allowing for forecasts shifting."""
    slack = timedelta(hours=cfg["storm_alert"]["same_storm_hours"])
    return a_start <= b_end + slack and b_start <= a_end + slack
