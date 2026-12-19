// Great-window alert settings: wording and the small rules the settings card follows. Pure, so it can be tested.

import type { AlertPrefs } from '../api';

export const DEFAULT_ALERT_PREFS: AlertPrefs = { great_windows: true, min_score: 8, quiet_start: null, quiet_end: null };
export const MIN_SCORE_RANGE = { min: 5, max: 10 } as const;
/** Quiet hours when the person first turns them on: 10 PM to 7 AM. */
export const DEFAULT_QUIET = { start: 22, end: 7 } as const;

/** 0 -> "12 AM", 13 -> "1 PM". */
export function hourLabel(h: number): string {
  const n = ((h % 24) + 24) % 24;
  return `${n % 12 === 0 ? 12 : n % 12} ${n < 12 ? 'AM' : 'PM'}`;
}

export function quietLabel(p: AlertPrefs): string {
  return p.quiet_start === null || p.quiet_end === null ? 'Off' : `${hourLabel(p.quiet_start)} – ${hourLabel(p.quiet_end)}`;
}

export function stepScore(score: number, by: number): number {
  return Math.max(MIN_SCORE_RANGE.min, Math.min(MIN_SCORE_RANGE.max, score + by));
}

export function stepHour(h: number, by: number): number {
  return (((h + by) % 24) + 24) % 24;
}

/** Alerts go out 5-10 PM on the phone's clock; quiet hours covering all of that mean none ever will. */
export function quietBlocksEvening(p: AlertPrefs): boolean {
  if (p.quiet_start === null || p.quiet_end === null || p.quiet_start === p.quiet_end) return false;
  const quiet = (h: number) => (p.quiet_start! < p.quiet_end! ? h >= p.quiet_start! && h < p.quiet_end! : h >= p.quiet_start! || h < p.quiet_end!);
  return [17, 18, 19, 20, 21].every(quiet);
}
