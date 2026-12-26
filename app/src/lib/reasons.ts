// Score reasons in the user's language and units. The server sends each reason as an English
// template with its numbers (tidecut/scoring.py, Reason); this lists the templates so they're
// translated, and fills them in. tests/test_reason_templates.py checks the list is complete.

import { formatHeight, formatWind, splitReason, type Units } from './forecast';
import { t, tk } from './i18n';
import type { ScoredLow } from './types';

export const REASON_TEMPLATES = [
  tk('Not enough upcoming low tides to compare this one ({{n}}).'),
  tk('One of the lowest low tides this week ({{height_ft}}), exposing more beach.'),
  tk('Lower than most low tides this week ({{height_ft}}).'),
  tk('One of the weakest low tides this week ({{height_ft}}), so less beach is exposed.'),
  tk('No wave data for the {{hours}} hours before this tide.'),
  tk('Big surf in the past {{hours}} hours (peak {{peak_ft}}) likely stripped sand.'),
  tk('Big surf in the past {{hours}} hours (peak {{peak_ft}}, {{multiple_x}}x this beach\'s typical {{median_ft}}) likely stripped sand.'),
  tk('Above-average surf in the past {{hours}} hours (peak {{peak_ft}}) may have moved sand.'),
  tk('Above-average surf in the past {{hours}} hours (peak {{peak_ft}}, {{multiple_x}}x this beach\'s typical {{median_ft}}) may have moved sand.'),
  tk('Those waves hit the beach at an angle ({{off_deg}} degrees off straight-on), which pulls sand along the shore.'),
  tk('No wave forecast for the time of this low tide.'),
  tk('Heavy surf at low tide ({{wave_ft}}) will cover the low beach and make it unsafe.'),
  tk('Rough surf at low tide ({{wave_ft}}) will wash over the low beach.'),
  tk('No weather forecast for the time of this low tide.'),
  tk('Thunderstorms forecast around low tide: lightning on an open beach is dangerous.'),
  tk('High chance of rain around low tide ({{rain_pct}}).'),
  tk('Strong wind around low tide ({{wind_mph}}).'),
  tk('No sunrise/sunset data for this day.'),
  tk('Low tide is in the dark (more than an hour from sunrise or sunset).'),
  tk('Nothing stands out: an ordinary low tide.'),
  tk('(Raw score {{raw}} capped to {{score}}.)'),
] as const;

export interface ReasonItem {
  points: number;
  text: string;
  params: Record<string, number>;
}

/** A number as the template expects it, by its name's ending (see tidecut/scoring.py). */
function formatParam(name: string, v: number, units: Units): string {
  if (name.endsWith('_ft')) return formatHeight(v, units, 1);
  if (name.endsWith('_mph')) return formatWind(v, units);
  if (name.endsWith('_pct')) return `${Math.round(v)}%`;
  if (name.endsWith('_x')) return v.toFixed(1);
  return String(Math.round(v));
}

export function reasonText(item: ReasonItem, units: Units): string {
  const values = Object.fromEntries(Object.entries(item.params ?? {}).map(([k, v]) => [k, formatParam(k, v, units)]));
  return t(item.text, { ...values, interpolation: { escapeValue: false } });
}

/** A low tide's reasons: points (null when none) and text, translated when the server sent templates. */
export function lowReasons(low: Pick<ScoredLow, 'reasons' | 'reason_items'>, units: Units): { points: number | null; text: string }[] {
  if (low.reason_items?.length) {
    return low.reason_items.map((r) => ({ points: r.points || null, text: reasonText(r, units) }));
  }
  return low.reasons.map(splitReason);
}
