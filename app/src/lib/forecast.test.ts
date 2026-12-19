import {
  HOUR, bestWindow, dayKey, dayName, daylightSpans, daysFromNow, groupByDay, whenLabel, forecastUpdatedAt, formatHeight, isDaylight, sourceWarnings,
  splitReason, tideCurve, tideHeightAt, timeAgo, waveHeight,
} from './forecast';
import type { ScoredLow, SourceStatus, SunDay, TidePoint } from './types';

const T0 = Date.parse('2026-12-01T00:00:00Z');
const at = (h: number) => new Date(T0 + h * HOUR).toISOString().replace('.000Z', 'Z');

// Sun up 12:00-22:00 UTC for Nov 30 - Dec 8.
const sun: SunDay[] = Array.from({ length: 9 }, (_, i) => ({
  date: `day${i}`,
  sunrise: at(-24 + i * 24 + 12),
  sunset: at(-24 + i * 24 + 22),
}));
const spans = daylightSpans(sun);

const low = (h: number, score: number, height_ft = 0.3): ScoredLow => ({
  time: at(h), height_ft, score, reasons: [`+1: test ${h}`],
});

describe('daylight', () => {
  it('pairs sunrises with the following sunset', () => {
    expect(spans).toHaveLength(9);
    expect(isDaylight(T0 + 15 * HOUR, spans)).toBe(true);
    expect(isDaylight(T0 + 3 * HOUR, spans)).toBe(false);
  });

  it('handles a sunset filed under the previous UTC date (US west coast)', () => {
    const west = daylightSpans([
      { date: '2026-12-01', sunrise: '2026-12-01T15:00:00Z', sunset: '2026-12-01T00:50:00Z' },
      { date: '2026-12-02', sunrise: '2026-12-02T15:01:00Z', sunset: '2026-12-02T00:50:00Z' },
    ]);
    expect(isDaylight(Date.parse('2026-12-02T00:30:00Z'), west)).toBe(true);
  });

  it('returns null with no sun data nearby', () => {
    expect(isDaylight(T0, [])).toBeNull();
    expect(isDaylight(T0 + 40 * 24 * HOUR, spans)).toBeNull();
  });
});

describe('bestWindow', () => {
  const now = T0;

  it('picks the highest score and spans 2 h either side', () => {
    const best = bestWindow([low(15, 5), low(39, 7), low(63, 6)], spans, now)!;
    expect(best.low.time).toBe(at(39));
    expect(best.end - best.start).toBe(4 * HOUR);
    expect(best.daylight).toBe(true);
  });

  it('on a tie prefers daylight, then the earliest', () => {
    // 27 h = 03:00 (night), 39 h = 15:00 (day), 63 h = 15:00 (day)
    const best = bestWindow([low(27, 7), low(63, 7), low(39, 7)], spans, now)!;
    expect(best.low.time).toBe(at(39));
  });

  it('daylightOnly skips a higher-scoring night low', () => {
    const lows = [low(27, 8), low(39, 6)];
    expect(bestWindow(lows, spans, now, false)!.low.time).toBe(at(27));
    expect(bestWindow(lows, spans, now, true)!.low.time).toBe(at(39));
  });

  it('daylightOnly falls back to night lows when there are no daytime ones', () => {
    expect(bestWindow([low(27, 6), low(51, 5)], spans, now, true)!.low.time).toBe(at(27));
  });

  it('ignores lows whose window is already over (old offline data)', () => {
    const lows = [low(-5, 10), low(15, 4)];
    expect(bestWindow(lows, spans, now)!.low.time).toBe(at(15));
    // still inside the window 1 h after low tide
    expect(bestWindow([low(-1, 9)], spans, now)!.low.time).toBe(at(-1));
  });

  it('returns null when nothing is upcoming', () => {
    expect(bestWindow([], spans, now)).toBeNull();
    expect(bestWindow([low(-10, 9)], spans, now)).toBeNull();
  });
});

describe('tide curve', () => {
  const tides: TidePoint[] = [
    { time: at(0), type: 'high', height_ft: 4 },
    { time: at(6), type: 'low', height_ft: 0 },
    { time: at(12), type: 'high', height_ft: 4 },
  ];

  it('passes through the highs and lows and is halfway at mid-time', () => {
    expect(tideHeightAt(T0, tides)).toBeCloseTo(4);
    expect(tideHeightAt(T0 + 6 * HOUR, tides)).toBeCloseTo(0);
    expect(tideHeightAt(T0 + 3 * HOUR, tides)).toBeCloseTo(2);
  });

  it('follows the rule-of-twelfths shape (slow near the turn)', () => {
    // one hour after high it has dropped much less than a quarter of the range
    expect(4 - tideHeightAt(T0 + 1 * HOUR, tides)!).toBeLessThan(0.3 * 4);
  });

  it('is null outside the predictions', () => {
    expect(tideHeightAt(T0 - HOUR, tides)).toBeNull();
    expect(tideHeightAt(T0 + 13 * HOUR, tides)).toBeNull();
  });

  it('samples a curve only where it is defined', () => {
    const c = tideCurve(tides, T0 - HOUR, T0 + 13 * HOUR, 60);
    expect(c[0].t).toBe(T0);
    expect(c[c.length - 1].t).toBe(T0 + 12 * HOUR);
  });
});

describe('source freshness', () => {
  const ok = (iso: string): SourceStatus => ({
    ok: true, last_attempt: iso, last_success: iso, last_error: null, consecutive_failures: 0, stale: false,
  });

  it('reports the oldest source as the forecast time', () => {
    const t = forecastUpdatedAt({ tides: ok(at(0)), marine: ok(at(-2)), weather: ok(at(-1)) });
    expect(t).toBe(T0 - 2 * HOUR);
  });

  it('is null if any source never succeeded', () => {
    const never = { ...ok(at(0)), last_success: null };
    expect(forecastUpdatedAt({ tides: ok(at(0)), marine: never, weather: ok(at(0)) })).toBeNull();
  });

  it('warns about stale or missing sources in plain English', () => {
    const stale = { ...ok(at(-30)), stale: true };
    const never = { ...ok(at(0)), last_success: null };
    const w = sourceWarnings({ tides: ok(at(0)), marine: stale, weather: never });
    expect(w).toHaveLength(2);
    expect(w[0]).toMatch(/^Waves data is out of date/);
    expect(w[1]).toBe('Weather: no data yet.');
  });
});

describe('formatting', () => {
  it('timeAgo', () => {
    expect(timeAgo(T0, T0 + 20_000)).toBe('just now');
    expect(timeAgo(T0, T0 + 12 * 60_000)).toBe('12 min ago');
    expect(timeAgo(T0, T0 + 5 * HOUR)).toBe('5 h ago');
    expect(timeAgo(T0, T0 + 72 * HOUR)).toBe('3 days ago');
  });

  it('units', () => {
    expect(formatHeight(3.28084, 'm')).toBe('1.0 m');
    expect(formatHeight(0.456, 'ft', 2)).toBe('0.46 ft');
    expect(waveHeight(1, 'ft')).toBe('3.3 ft');
  });

  it('splitReason', () => {
    expect(splitReason('+2: Big surf.')).toEqual({ points: 2, text: 'Big surf.' });
    expect(splitReason('-3: Storms.')).toEqual({ points: -3, text: 'Storms.' });
    expect(splitReason('Nothing stands out.')).toEqual({ points: null, text: 'Nothing stands out.' });
  });
});

describe('days at the beach', () => {
  const tz = 'America/New_York';
  // Sat Dec 19 2026, 9 PM in New York (Dec 20 02:00 UTC)
  const now = Date.parse('2026-12-20T02:00:00Z');

  it('uses the beach calendar, not UTC', () => {
    expect(dayKey(now, tz)).toBe('2026-12-19');
    expect(dayKey(now, 'UTC')).toBe('2026-12-20');
  });

  it('counts days from today', () => {
    expect(daysFromNow(Date.parse('2026-12-20T03:30:00Z'), now, tz)).toBe(0); // 10:30 PM Sat
    expect(daysFromNow(Date.parse('2026-12-20T15:00:00Z'), now, tz)).toBe(1);
    expect(daysFromNow(Date.parse('2026-12-24T18:00:00Z'), now, tz)).toBe(5);
  });

  it('names days in plain words', () => {
    expect(dayName(Date.parse('2026-12-20T03:30:00Z'), now, tz)).toBe('Today');
    expect(dayName(Date.parse('2026-12-20T15:00:00Z'), now, tz)).toBe('Tomorrow');
    expect(dayName(Date.parse('2026-12-20T15:00:00Z'), now, tz, true)).toBe('Tmrw');
    expect(dayName(Date.parse('2026-12-24T18:00:00Z'), now, tz)).toBe('Thursday');
    expect(whenLabel(Date.parse('2026-12-24T18:00:00Z'), now, tz)).toBe('In 5 days');
    expect(whenLabel(Date.parse('2026-12-20T15:00:00Z'), now, tz)).toBe('Tomorrow');
  });

  it('groups lows by beach day', () => {
    const items = ['2026-12-20T03:30:00Z', '2026-12-20T15:00:00Z', '2026-12-21T03:00:00Z', '2026-12-21T16:00:00Z']
      .map((time) => ({ time }));
    expect(groupByDay(items, tz).map((g) => [g.key, g.items.length])).toEqual([
      ['2026-12-19', 1], ['2026-12-20', 2], ['2026-12-21', 1],
    ]);
  });
});
