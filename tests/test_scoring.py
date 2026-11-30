"""One group of tests per scoring rule, plus the score as a whole.

Most tests build a "quiet" scenario that scores exactly the starting 5, then
change one thing and check that only the matching rule fires.
"""

import copy
from datetime import datetime, timedelta, timezone

import pytest

from tidecut.scoring import (M_TO_FT, angle_off, daylight_spans, load_scoring_config,
                             percentile_ranks, rule_daylight, rule_storm_surf,
                             rule_surf_at_low, rule_tide_rank, rules_weather,
                             score_low_tides)

CFG = load_scoring_config()          # the real scoring.toml
NOW = datetime(2026, 12, 1, 0, 0, tzinfo=timezone.utc)
FACING = 90.0                        # an east-facing beach


def iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def m(ft: float) -> float:
    return ft / M_TO_FT


def scenario(*, low_heights=(0.5, 0.5, 0.5, 0.5, 0.5, 0.5), low_hour=15,
             wave_ft=2.0, wave_dir=90.0, waves_at=None, weather_at_low=None,
             sunrise_hour=12, sunset_hour=22):
    """A week of identical, unremarkable days (UTC hours; 15:00 = mid-morning in Florida).

    Returns kwargs for score_low_tides. `waves_at` maps an hour offset from the
    first low tide to (height_ft, direction) to make a single spike.
    """
    first_low = NOW.replace(hour=low_hour)
    tides = []
    for i, h in enumerate(low_heights):
        tides.append({"time": iso(first_low + timedelta(days=i)), "type": "low", "height_ft": h})
        tides.append({"time": iso(first_low + timedelta(days=i, hours=6)), "type": "high", "height_ft": 3.5})

    marine = []
    for h in range(-24 * 10, 24 * 8):          # ten days back so the median is stable
        t = first_low + timedelta(hours=h)
        ft, d = (waves_at or {}).get(h, (wave_ft, wave_dir))
        marine.append({"time": iso(t), "wave_height_m": m(ft), "wave_direction_deg": d,
                       "wave_period_s": 8.0})

    weather = []
    for h in range(-3, 24 * 8):
        t = first_low + timedelta(hours=h)
        row = {"time": iso(t), "precip_probability_pct": 10, "wind_speed_mph": 8.0,
               "wind_direction_deg": 270.0, "wind_gusts_mph": 12.0, "weather_code": 2}
        if h == 0 and weather_at_low:
            row.update(weather_at_low)
        weather.append(row)

    sun = []
    for d in range(-1, 9):
        day = NOW + timedelta(days=d)
        sun.append({"date": day.strftime("%Y-%m-%d"),
                    "sunrise": iso(day.replace(hour=sunrise_hour)),
                    "sunset": iso(day.replace(hour=sunset_hour))})
    return dict(tides=tides, marine=marine, weather=weather, sun=sun,
                facing_deg=FACING, now=NOW, cfg=CFG)


def first(**kw):
    """Score the scenario and return the first upcoming low tide."""
    overrides = {k: kw.pop(k) for k in ("cfg", "median_wave_ft") if k in kw}
    args = scenario(**kw)
    args.update(overrides)
    return score_low_tides(**args)[0]


def points(result):
    """Reasons that changed the score, as {first word after the points: points}."""
    out = []
    for r in result.reasons:
        if r[0] in "+-" and ":" in r:
            out.append(int(r.split(":")[0]))
    return out


# ---- baseline ---------------------------------------------------------------

def test_quiet_day_scores_the_starting_five():
    r = first()
    assert r.score == 5
    assert points(r) == []
    assert r.reasons[0].startswith("Nothing stands out")


def test_only_upcoming_lows_in_the_window_are_scored():
    args = scenario(low_heights=[0.5] * 10)
    scores = score_low_tides(**args)
    assert len(scores) == 7                    # window_days = 7, lows at 15:00 on days 0..6
    assert all(s.time > iso(NOW) for s in scores)


# ---- tide rank --------------------------------------------------------------

def test_percentile_ranks_handle_ties():
    assert percentile_ranks([1, 2, 3, 4, 5]) == [0, 0.25, 0.5, 0.75, 1]
    assert percentile_ranks([1, 1, 1, 1]) == [0.5] * 4


@pytest.mark.parametrize("rank,expected", [
    (0.0, 2), (0.25, 2),           # lowest 25% (boundary included)
    (0.26, 1), (0.49, 1),          # below median
    (0.5, None), (0.74, None),     # ordinary
    (0.75, -1), (1.0, -1),         # top 25% (boundary included)
])
def test_tide_rank_tiers(rank, expected):
    result = rule_tide_rank(0.3, rank, 8, CFG)
    assert (result[0] if result else None) == expected


def test_tide_rank_in_full_scoring():
    # nine lows, the first is the lowest, the last the highest
    heights = [-0.4, 0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.9]
    args = scenario(low_heights=heights)
    args["now"] = NOW
    args["cfg"] = copy.deepcopy(CFG)
    args["cfg"]["tide_rank"]["window_days"] = 9
    s = score_low_tides(**args)
    assert [x.score for x in s] == [7, 7, 7, 6, 5, 5, 4, 4, 4]
    assert "lowest low tides this week" in s[0].reasons[0]
    assert "weakest low tides" in s[-1].reasons[0]


def test_tide_rank_skipped_with_too_few_lows():
    r = first(low_heights=[-1.0, 1.0, 2.0])
    assert r.score == 5
    assert "Not enough upcoming low tides to compare this one (3)." in r.reasons


# ---- storm surf (prior 72 h) ------------------------------------------------

def peak(ft, direction=90.0):
    return {"wave_height_m": m(ft), "wave_direction_deg": direction}


@pytest.mark.parametrize("peak_ft,median_ft,expected", [
    (4.0, 2.0, 2),     # exactly 2x median: "at least" -> big
    (3.9, 2.0, None),  # 1.95x median, not over 4 ft -> nothing
    (6.1, 5.0, 2),     # over 6 ft, only 1.2x median -> still big
    (6.0, 5.0, None),  # exactly 6 ft is not "over", and only 1.2x -> nothing
    (4.2, 3.0, 1),     # over 4 ft and 1.4x median -> moderate
    (4.2, 3.3, None),  # over 4 ft but only 1.27x median -> nothing
    (3.9, 2.9, None),  # 1.34x median but not over 4 ft -> nothing
])
def test_storm_surf_thresholds(peak_ft, median_ft, expected):
    result = rule_storm_surf(peak(peak_ft, direction=90), median_ft, FACING, CFG)
    got = result[0][0] if result else None
    assert got == expected


def test_storm_surf_uses_the_prior_72_hours_only():
    # 8 ft spike 48 h before the low counts...
    r = first(waves_at={-48: (8.0, 90.0)})
    assert 2 in points(r) and "Big surf" in " ".join(r.reasons)
    # ...but not 80 h before
    r = first(waves_at={-80: (8.0, 90.0)})
    assert points(r) == []


def test_storm_surf_median_override():
    # 5 ft is 2.5x the computed 2 ft median, but only 1.25x a 4 ft override
    assert 2 in points(first(waves_at={-24: (5.0, 90.0)}))
    assert points(first(waves_at={-24: (5.0, 90.0)}, median_wave_ft=4.0)) == []


def test_missing_wave_history_is_explained():
    result = rule_storm_surf(None, 2.0, FACING, CFG)
    assert result == [(0, "No wave data for the 72 hours before this tide.")]


# ---- surf angle bonus -------------------------------------------------------

@pytest.mark.parametrize("direction,bonus", [
    (90, False),    # straight on
    (65, True),     # exactly 25 off (boundary included)
    (125, True),    # 35 off on the other side
    (140, True),    # exactly 50 off (boundary included)
    (141, False),   # 51 off
    (66, False),    # 24 off
])
def test_surf_angle_bonus(direction, bonus):
    result = rule_storm_surf(peak(8.0, direction), 2.0, FACING, CFG)
    assert (len(result) == 2 and result[1][0] == 1) is bonus


def test_surf_angle_needs_qualifying_surf():
    assert rule_storm_surf(peak(2.0, 125), 2.0, FACING, CFG) == []


def test_angle_off_wraps_around_north():
    assert angle_off(350, 20) == 30
    assert angle_off(20, 350) == 30


# ---- surf during the low tide -----------------------------------------------

@pytest.mark.parametrize("ft,expected", [
    (6.6, -2), (6.5, -1),     # exactly 6.5 is not "over" 6.5, but is over 4.5
    (4.6, -1), (4.5, None), (2.0, None),
])
def test_surf_at_low_tide(ft, expected):
    result = rule_surf_at_low({"wave_height_m": m(ft)}, CFG)
    assert (result[0] if result else None) == expected


def test_surf_at_low_in_full_scoring():
    # a 7 ft reading at the low itself: -2 for heavy surf, +2 for big surf in the
    # lookback (the low's own hour is inside the 72 h window), net 5
    r = first(waves_at={0: (7.0, 90.0)})
    assert sorted(points(r)) == [-2, 2]


def test_missing_wave_reading_at_low_is_explained():
    assert rule_surf_at_low(None, CFG)[0] == 0


# ---- weather ----------------------------------------------------------------

@pytest.mark.parametrize("code,expected", [(95, -3), (96, -3), (99, -3), (61, None), (3, None)])
def test_thunderstorms(code, expected):
    r = first(weather_at_low={"weather_code": code})
    assert (points(r) or [None]) == [expected]


def test_thunderstorm_near_but_not_at_low_counts_within_window():
    args = scenario()
    low = datetime.fromisoformat(args["tides"][0]["time"].replace("Z", "+00:00"))
    for w in args["weather"]:
        t = datetime.fromisoformat(w["time"].replace("Z", "+00:00"))
        if t == low + timedelta(hours=2):
            w["weather_code"] = 95
    assert points(score_low_tides(**args)[0]) == [-3]


@pytest.mark.parametrize("pct,expected", [(60, -1), (59, None), (90, -1)])
def test_rain_chance(pct, expected):
    r = first(weather_at_low={"precip_probability_pct": pct})
    assert (points(r) or [None]) == [expected]


@pytest.mark.parametrize("mph,expected", [(25.0, -1), (24.9, None), (40.0, -1)])
def test_wind(mph, expected):
    r = first(weather_at_low={"wind_speed_mph": mph})
    assert (points(r) or [None]) == [expected]


def test_missing_weather_is_explained():
    assert rules_weather([], CFG) == [(0, "No weather forecast for the time of this low tide.")]


# ---- daylight ---------------------------------------------------------------

def spans_for_day():
    """Sun up 12:00-22:00 UTC on Nov 30, Dec 1 and Dec 2."""
    days = [NOW + timedelta(days=d) for d in (-1, 0, 1)]
    return daylight_spans([{"sunrise": iso(d.replace(hour=12)), "sunset": iso(d.replace(hour=22))}
                           for d in days])


@pytest.mark.parametrize("hour,minute,expected", [
    (11, 0, None),     # exactly 1 h before sunrise: still OK
    (10, 59, -1),      # just over an hour before sunrise
    (17, 0, None),     # midday
    (23, 0, None),     # exactly 1 h after sunset: still OK
    (23, 1, -1),       # just over an hour after sunset
])
def test_daylight(hour, minute, expected):
    result = rule_daylight(NOW.replace(hour=hour, minute=minute), spans_for_day(), CFG)
    assert (result[0] if result else None) == expected


def test_daylight_handles_sunset_after_utc_midnight():
    # West-coast style: sunrise 15:00 UTC, sunset 01:00 UTC the next calendar day.
    sun = [{"sunrise": "2026-12-01T15:00:00Z", "sunset": "2026-12-01T00:50:00Z"},
           {"sunrise": "2026-12-02T15:01:00Z", "sunset": "2026-12-02T00:50:00Z"}]
    spans = daylight_spans(sun)
    late_afternoon = datetime(2026, 12, 2, 0, 30, tzinfo=timezone.utc)
    assert rule_daylight(late_afternoon, spans, CFG) is None


def test_night_low_in_full_scoring():
    r = first(low_hour=7)            # 07:00 UTC, sun up 12:00-22:00
    assert points(r) == [-1]
    assert "in the dark" in r.reasons[0]


def test_missing_sun_data_is_explained():
    assert rule_daylight(NOW, [], CFG)[0] == 0


# ---- clamping and config ----------------------------------------------------

def test_score_clamps_at_ten():
    heights = [-1.0, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0]
    r = first(low_heights=heights, waves_at={-30: (9.0, 125.0)})
    # 5 + 2 (lowest) + 2 (big surf) + 1 (angle) = 10
    assert r.score == 10
    cfg = copy.deepcopy(CFG)
    cfg["score"]["start"] = 8
    r = first(low_heights=heights, waves_at={-30: (9.0, 125.0)}, cfg=cfg)
    assert r.score == 10 and "capped to 10" in r.reasons[-1]


def test_score_clamps_at_one():
    r = first(low_hour=7, low_heights=[2.0, 0.1, 0.2, 0.3, 0.4, 0.5],
              waves_at={0: (8.0, 90.0)},
              weather_at_low={"weather_code": 95, "precip_probability_pct": 80, "wind_speed_mph": 30})
    # 5 -1 (weak tide) +2 (big surf incl. the 8 ft at low) -2 (heavy at low) -3 -1 -1 -1 (dark) = -2
    assert r.score == 1
    assert "capped to 1" in r.reasons[-1]


def test_thresholds_come_from_config():
    cfg = copy.deepcopy(CFG)
    cfg["weather"]["wind_at_least_mph"] = 10
    cfg["weather"]["wind_points"] = -4
    r = first(cfg=cfg, weather_at_low={"wind_speed_mph": 12})
    assert points(r) == [-4]


def test_reasons_are_plain_english_with_points():
    r = first(weather_at_low={"precip_probability_pct": 70})
    assert r.reasons == ["-1: High chance of rain around low tide (70%)."]


def test_low_after_last_sun_data_is_unknown_not_dark():
    # sun data ends with sunset at 22:00 on Dec 2; a noon low the next day
    # can't be judged (this was a real bug: it used to score as "in the dark")
    result = rule_daylight(NOW.replace(hour=17) + timedelta(days=2), spans_for_day(), CFG)
    assert result == (0, "No sunrise/sunset data for this day.")
