// Pure helpers for the beach screen: no React, no network, easy to test.

import type { ScoredLow, SourceName, SourceStatus, SunDay, TidePoint } from './types';
import { usableZone } from './zone';
import { appLocale, t, tk } from './i18n';

export const M_TO_FT = 3.28084;
export const HOUR = 3600_000;
/** How long either side of a low tide counts as the detecting window. */
export const WINDOW_HOURS = 2;

export type Units = 'ft' | 'm';

export const ms = (iso: string) => Date.parse(iso);

// ---- daylight -------------------------------------------------------------

export interface Span {
  start: number;
  end: number;
}

/** Pair each sunrise with the next sunset (robust to which UTC date they're filed under). */
export function daylightSpans(sun: SunDay[]): Span[] {
  const rises = sun.flatMap((d) => (d.sunrise ? [ms(d.sunrise)] : [])).sort((a, b) => a - b);
  const sets = sun.flatMap((d) => (d.sunset ? [ms(d.sunset)] : [])).sort((a, b) => a - b);
  const spans: Span[] = [];
  for (const rise of rises) {
    const set = sets.find((s) => s > rise);
    if (set !== undefined && set - rise < 24 * HOUR) spans.push({ start: rise, end: set });
  }
  return spans;
}

/** true / false, or null when we have no sun data around that time. */
export function isDaylight(t: number, spans: Span[]): boolean | null {
  if (!spans.length || t < spans[0].start - 24 * HOUR || t > spans[spans.length - 1].end + 24 * HOUR) {
    return null;
  }
  return spans.some((s) => t >= s.start && t <= s.end);
}

// ---- best window ----------------------------------------------------------

export interface BestWindow {
  low: ScoredLow;
  start: number;
  end: number;
  daylight: boolean | null;
}

/**
 * The best upcoming low tide to go detecting at. Highest score wins; on a tie a
 * daylight low beats a night one, then the earliest wins. With `daylightOnly`,
 * night lows are skipped entirely (unless there's nothing else).
 */
export function bestWindow(
  lows: ScoredLow[],
  spans: Span[],
  now: number,
  daylightOnly = false,
): BestWindow | null {
  const upcoming = lows
    .filter((l) => ms(l.time) + WINDOW_HOURS * HOUR >= now) // window not over yet
    .map((low) => ({ low, t: ms(low.time), daylight: isDaylight(ms(low.time), spans) }));
  const pool = daylightOnly && upcoming.some((u) => u.daylight !== false)
    ? upcoming.filter((u) => u.daylight !== false)
    : upcoming;
  if (!pool.length) return null;
  const best = [...pool].sort(
    (a, b) =>
      b.low.score - a.low.score ||
      Number(b.daylight === true) - Number(a.daylight === true) ||
      a.t - b.t,
  )[0];
  return {
    low: best.low,
    start: best.t - WINDOW_HOURS * HOUR,
    end: best.t + WINDOW_HOURS * HOUR,
    daylight: best.daylight,
  };
}

// ---- tide curve -----------------------------------------------------------

/**
 * Estimate the tide height at time t from high/low predictions using cosine
 * interpolation between neighbouring extremes (the standard "rule of twelfths"
 * shape). Returns null outside the predictions.
 */
export function tideHeightAt(t: number, tides: TidePoint[]): number | null {
  for (let i = 0; i < tides.length - 1; i++) {
    const a = tides[i];
    const b = tides[i + 1];
    const ta = ms(a.time);
    const tb = ms(b.time);
    if (t >= ta && t <= tb) {
      const f = tb === ta ? 0 : (t - ta) / (tb - ta);
      return a.height_ft + (b.height_ft - a.height_ft) * (1 - Math.cos(Math.PI * f)) / 2;
    }
  }
  return null;
}

export function tideCurve(tides: TidePoint[], from: number, to: number, stepMinutes = 20) {
  const pts: { t: number; ft: number }[] = [];
  for (let t = from; t <= to; t += stepMinutes * 60_000) {
    const ft = tideHeightAt(t, tides);
    if (ft !== null) pts.push({ t, ft });
  }
  return pts;
}

// ---- sources / freshness --------------------------------------------------

const SOURCE_LABEL: Record<SourceName, string> = {
  tides: tk('Tides'),
  marine: tk('Waves'),
  weather: tk('Weather'),
};

/** Plain-English warnings when the backend couldn't refresh something. */
export function sourceWarnings(sources: Record<SourceName, SourceStatus>): string[] {
  return (Object.keys(SOURCE_LABEL) as SourceName[]).flatMap((k) => {
    const s = sources[k];
    if (!s) return [];
    if (!s.last_success) return [t('{{source}}: no data yet.', { source: t(SOURCE_LABEL[k]) })];
    if (s.stale) return [t('{{source}} data is out of date (last updated {{ago}}).', { source: t(SOURCE_LABEL[k]), ago: timeAgo(ms(s.last_success), Date.now()) })];
    return [];
  });
}

/** The oldest successful update among the sources, i.e. how fresh the forecast really is. */
export function forecastUpdatedAt(sources: Record<SourceName, SourceStatus>): number | null {
  const times = Object.values(sources).map((s) => (s.last_success ? ms(s.last_success) : NaN));
  if (!times.length || times.some(Number.isNaN)) return null;
  return Math.min(...times);
}

// ---- formatting -----------------------------------------------------------

export function timeAgo(then: number, now: number): string {
  const mins = Math.round((now - then) / 60_000);
  if (mins < 1) return t('just now');
  if (mins < 60) return t('{{n}} min ago', { n: mins });
  const hours = Math.round(mins / 60);
  if (hours < 48) return t('{{n}} h ago', { n: hours });
  return t('{{count}} days ago', { count: Math.round(hours / 24) });
}

/** Wind speed in mph for feet users, km/h for meters users. */
export function formatWind(mph: number, units: Units): string {
  return units === 'ft' ? `${Math.round(mph)} mph` : `${Math.round(mph * 1.609344)} km/h`;
}

export function formatHeight(ft: number, units: Units, digits = 1): string {
  return units === 'ft' ? `${ft.toFixed(digits)} ft` : `${(ft / M_TO_FT).toFixed(digits)} m`;
}

export function waveHeight(m: number, units: Units): string {
  return units === 'ft' ? `${(m * M_TO_FT).toFixed(1)} ft` : `${m.toFixed(1)} m`;
}

/** `tz`: an IANA zone (a beach's own clock). Omit it to use the phone's zone. */
export function formatTime(t: number, tz?: string | null): string {
  return new Date(t).toLocaleTimeString(appLocale(), { hour: 'numeric', minute: '2-digit', timeZone: usableZone(tz) });
}

export function formatDay(t: number, tz?: string | null): string {
  return new Date(t).toLocaleDateString(appLocale(), { weekday: 'short', month: 'short', day: 'numeric', timeZone: usableZone(tz) });
}

/** The calendar day in the beach's time zone, as "2026-12-24", for grouping and comparing days. */
export function dayKey(t: number, tz?: string | null): string {
  const parts = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: usableZone(tz) })
    .formatToParts(new Date(t));
  const get = (type: string) => parts.find((x) => x.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Whole calendar days from `now` to `t` at the beach: 0 today, 1 tomorrow, -1 yesterday. */
export function daysFromNow(t: number, now: number, tz?: string | null): number {
  const a = Date.parse(`${dayKey(now, tz)}T00:00:00Z`);
  const b = Date.parse(`${dayKey(t, tz)}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

/** "Today", "Tomorrow", or the weekday ("Thursday"). `short` gives "Today", "Tmrw", "Thu". */
export function dayName(when: number, now: number, tz?: string | null, short = false): string {
  const d = daysFromNow(when, now, tz);
  if (d === 0) return t('Today');
  if (d === 1) return short ? t('Tmrw') : t('Tomorrow');
  return new Date(when).toLocaleDateString(appLocale(), { weekday: short ? 'short' : 'long', timeZone: usableZone(tz) });
}

/** "Dec 24" */
export function shortDate(t: number, tz?: string | null): string {
  return new Date(t).toLocaleDateString(appLocale(), { month: 'short', day: 'numeric', timeZone: usableZone(tz) });
}

/** "Today", "Tomorrow", "In 5 days". */
export function whenLabel(when: number, now: number, tz?: string | null): string {
  const d = daysFromNow(when, now, tz);
  return d <= 0 ? t('Today') : d === 1 ? t('Tomorrow') : t('In {{count}} days', { count: d });
}

/** Items with a time, grouped by calendar day at the beach, in order. */
export function groupByDay<T extends { time: string }>(items: readonly T[], tz?: string | null): { key: string; t: number; items: T[] }[] {
  const out: { key: string; t: number; items: T[] }[] = [];
  for (const it of items) {
    const t = ms(it.time);
    const key = dayKey(t, tz);
    const last = out[out.length - 1];
    if (last && last.key === key) last.items.push(it);
    else out.push({ key, t, items: [it] });
  }
  return out;
}

export function formatDayTime(t: number, tz?: string | null): string {
  return `${formatDay(t, tz)}, ${formatTime(t, tz)}`;
}

/** Split "+2: One of the lowest…" into its points and text. */
export function splitReason(reason: string): { points: number | null; text: string } {
  const m = /^([+-]\d+):\s*(.*)$/.exec(reason);
  return m ? { points: Number(m[1]), text: m[2] } : { points: null, text: reason };
}

export function scoreColor(score: number): string {
  if (score >= 8) return '#1a9850';
  if (score >= 6) return '#66bd63';
  if (score >= 5) return '#d9a520';
  if (score >= 3) return '#f46d43';
  return '#d73027';
}

export function scoreLabel(score: number): string {
  if (score >= 8) return t('Excellent');
  if (score >= 6) return t('Good');
  if (score >= 5) return t('Average');
  if (score >= 3) return t('Poor');
  return t('Bad');
}
