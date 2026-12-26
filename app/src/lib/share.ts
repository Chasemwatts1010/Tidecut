// Share cards: what goes on the picture of a find or of a beach's best window. Pure, so it can be tested.

import { formatDay, formatHeight, formatTime, ms, scoreLabel, type BestWindow, type Units } from './forecast';
import type { Find } from './finds/types';
import { formatDepth } from './finds/geo';
import { t } from './i18n';
import { lowReasons } from './reasons';

/** What the find is: the first line of its notes, or a plain fallback. */
export function findTitle(f: Pick<Find, 'notes' | 'kind'>): string {
  const first = (f.notes ?? '').split('\n').map((l) => l.trim()).find(Boolean);
  if (first) return first.length > 60 ? `${first.slice(0, 57).trimEnd()}…` : first;
  return f.kind === 'spot' ? t('A marked spot') : 'Beach find';
}

export interface FindCardData {
  title: string;
  beach: string | null;
  date: string;
  depth: string | null;
  score: number | null;
  /** Exact coordinates, only when the person chose to include them. */
  location: string | null;
}

export function findCardData(f: Find, beachName: string | null, units: Units, includeLocation: boolean): FindCardData {
  return {
    title: findTitle(f),
    beach: beachName,
    date: formatDay(ms(f.foundAt)),
    depth: f.depthIn !== null ? formatDepth(f.depthIn, units) : null,
    score: f.conditions?.score ?? null,
    location: includeLocation ? `${f.latitude.toFixed(4)}, ${f.longitude.toFixed(4)}` : null,
  };
}

export interface BeachCardData {
  beach: string;
  score: number;
  label: string;
  day: string;
  window: string;
  low: string;
  reason: string | null;
}

/** The beach's best window this week, on the beach's clock (`zone`: its name when it isn't the phone's). */
export function beachCardData(beach: string, best: BestWindow, units: Units, tz: string | null,
  zone: string | null): BeachCardData {
  const at = ms(best.low.time);
  // The strongest reason with points, without its "+2:" prefix.
  const top = lowReasons(best.low, units)
    .filter((r) => r.points !== null && r.points > 0)
    .sort((a, b) => (b.points ?? 0) - (a.points ?? 0))[0];
  return {
    beach,
    score: best.low.score,
    label: scoreLabel(best.low.score),
    day: formatDay(at, tz),
    window: `${formatTime(best.start, tz)} – ${formatTime(best.end, tz)}${zone ? ` ${zone}` : ''}`,
    low: t('Low tide {{formatTime}}, {{formatHeight}}', { formatTime: formatTime(at, tz), formatHeight: formatHeight(best.low.height_ft, units, 1) }),
    reason: top ? top.text : null,
  };
}

/** The text that goes with the picture in the share sheet. */
export function shareMessage(kind: 'find' | 'beach', d: FindCardData | BeachCardData): string {
  if (kind === 'find') {
    const f = d as FindCardData;
    return t('{{title}}{{v}}, {{date}}. Found with Tidecut.', { title: f.title, v: f.beach ? ` at ${f.beach}` : '', date: f.date });
  }
  const b = d as BeachCardData;
  return t('Best detecting window at {{beach}} this week: {{day}}, {{window}} (score {{score}}/10). From Tidecut.', { beach: b.beach, day: b.day, window: b.window, score: b.score });
}
