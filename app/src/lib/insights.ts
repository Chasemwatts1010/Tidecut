// Personal insights (Tidecut Pro): when your finds happen, from the conditions the server recorded for each.
// Pure, so it can be tested.

import type { Find } from './finds/types';
import { t } from './i18n';

/** Insights appear once there are this many finds (marked spots don't count). */
export const MIN_FINDS = 5;
/** "Near low tide" means within this many hours of it. */
export const NEAR_LOW_HOURS = 2;

export interface BeachTally {
  beachId: string | null;
  name: string;
  finds: number;
  /** Average score of the finds there that have one. */
  avgScore: number | null;
}

export type Insights =
  | { ready: false; finds: number; needed: number }
  | {
      ready: true;
      finds: number;
      /** Finds whose conditions are known. */
      known: number;
      /** e.g. "8 of your 10 finds were at scores of 7+ within 2 hours of low tide." (null: too few known) */
      headline: string | null;
      /** Count of finds at each score 1..10 (index 0 = score 1). */
      byScore: number[];
      beaches: BeachTally[];
      avgHoursFromLow: number | null;
      /** Finds after big surf (peak of 6 ft or more in the 72 hours before). */
      afterBigSurf: number;
    };

export function computeInsights(all: Find[], beachName: (id: string) => string | undefined): Insights {
  const finds = all.filter((f) => f.kind === 'find' && !f.sync.deleted);
  if (finds.length < MIN_FINDS) return { ready: false, finds: finds.length, needed: MIN_FINDS - finds.length };

  const scored = finds.filter((f) => typeof f.conditions?.score === 'number');
  const byScore = Array.from({ length: 10 }, () => 0);
  for (const f of scored) byScore[Math.min(10, Math.max(1, f.conditions!.score!)) - 1]++;

  // The headline: the highest score threshold that still covers at least half of the finds near a low.
  let headline: string | null = null;
  if (scored.length >= 3) {
    for (const t of [8, 7, 6, 5]) {
      const n = scored.filter((f) => f.conditions!.score! >= t && Math.abs(f.conditions!.hours_from_low ?? 99) <= NEAR_LOW_HOURS).length;
      if (n * 2 >= scored.length || t === 5) {
        headline = `${n} of your ${scored.length} finds ${n === 1 ? 'was' : 'were'} at scores of ${t}+ within ${NEAR_LOW_HOURS} hours of low tide.`;
        break;
      }
    }
  }

  const groups = new Map<string, Find[]>();
  for (const f of finds) {
    const k = f.beachId ?? '';
    groups.set(k, [...(groups.get(k) ?? []), f]);
  }
  const beaches: BeachTally[] = [...groups.entries()]
    .map(([id, list]) => {
      const s = list.map((f) => f.conditions?.score).filter((x): x is number => typeof x === 'number');
      return {
        beachId: id || null,
        name: id ? beachName(id) ?? id : t('No beach'),
        finds: list.length,
        avgScore: s.length ? Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10 : null,
      };
    })
    .sort((a, b) => b.finds - a.finds || (b.avgScore ?? 0) - (a.avgScore ?? 0))
    .slice(0, 3);

  const hours = scored.map((f) => f.conditions!.hours_from_low).filter((x): x is number => typeof x === 'number');
  return {
    ready: true,
    finds: finds.length,
    known: scored.length,
    headline,
    byScore,
    beaches,
    avgHoursFromLow: hours.length ? Math.round((hours.reduce((a, b) => a + Math.abs(b), 0) / hours.length) * 10) / 10 : null,
    afterBigSurf: finds.filter((f) => (f.conditions?.surf_peak_ft ?? 0) >= 6).length,
  };
}

/** "0.5 h after low", "1.2 h before low", "at low tide". */
export function lowTideOffset(hours: number | null | undefined): string | null {
  if (hours === null || hours === undefined) return null;
  if (Math.abs(hours) < 0.25) return t('at low tide');
  const h = Math.abs(hours).toFixed(1);
  return hours > 0 ? t('{{h}} h after low tide', { h }) : t('{{h}} h before low tide', { h });
}
