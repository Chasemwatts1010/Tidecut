// First-launch intro: who sees it, and which beach to suggest as "home". Pure, so it can be tested.

import { distanceKm } from './finds/geo';
import type { Units } from './forecast';
import { t, tk } from './i18n';
import type { Experience, HuntTarget } from './storage';

/** Shown once, to people who haven't finished it and haven't already saved a beach (older installs). */
export function needsOnboarding(onboarded: boolean | undefined, savedCount: number): boolean {
  return !onboarded && savedCount === 0;
}

export interface Located { id: string; latitude: number; longitude: number }

/** Beaches sorted nearest first, each with its distance in miles. Without a position, the list as is. */
export function nearestFirst<B extends Located>(
  beaches: readonly B[], pos: { latitude: number; longitude: number } | null,
): { beach: B; miles: number | null }[] {
  const rows = beaches.map((beach) => ({
    beach,
    miles: pos ? distanceKm(pos.latitude, pos.longitude, beach.latitude, beach.longitude) * 0.621371 : null,
  }));
  if (pos) rows.sort((a, b) => (a.miles as number) - (b.miles as number));
  return rows;
}

/** "12 mi away", "Under 1 mi away", or for a long way, a rounded figure; in km for meters users. */
export function milesLabel(miles: number | null, units: Units = 'ft'): string | null {
  if (miles === null) return null;
  const d = units === 'm' ? miles * 1.609344 : miles;
  const round = d < 100 ? Math.round(d) : Math.round(d / 10) * 10;
  if (units === 'm') return d < 1 ? t('Under 1 km away') : t('{{n}} km away', { n: round });
  return d < 1 ? t('Under 1 mi away') : t('{{n}} mi away', { n: round });
}

/** What each score band means, in a few words each. */
export const SCORE_BANDS = [
  { score: 9, title: tk('8–10 · Gold'), text: tk('Go dig. Storm surf has stripped the sand.') },
  { score: 6, title: tk('5–7 · Silver & copper'), text: tk('Worth a look at the waterline.') },
  { score: 2, title: tk('1–4 · Iron & trash'), text: tk('Sand is piled up. Finds are buried deep.') },
] as const;

export const HUNT_OPTIONS: readonly { id: HuntTarget; label: string; icon: string }[] = [
  { id: 'coins', label: tk('Coins'), icon: 'circle-multiple' },
  { id: 'jewelry', label: tk('Jewelry'), icon: 'ring' },
  { id: 'relics', label: tk('Relics'), icon: 'anchor' },
  { id: 'everything', label: tk('A bit of everything'), icon: 'treasure-chest' },
];

export const EXPERIENCE_OPTIONS: readonly { id: Experience; label: string }[] = [
  { id: 'new', label: tk('Just starting') },
  { id: 'some', label: tk('A few seasons') },
  { id: 'seasoned', label: tk('Years of digging') },
];

/** A first name to greet with: trimmed, one line, at most 24 characters. Empty means none. */
export function cleanName(raw: string | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 24).trim();
}

/** "Good morning, Sam" and friends, by the hour on the phone. */
export function greeting(hour: number, name?: string): string {
  const n = cleanName(name);
  if (hour < 5) return n ? t('Up early, {{name}}', { name: n }) : t('Up early');
  if (hour < 12) return n ? t('Good morning, {{name}}', { name: n }) : t('Good morning');
  if (hour < 17) return n ? t('Good afternoon, {{name}}', { name: n }) : t('Good afternoon');
  return n ? t('Good evening, {{name}}', { name: n }) : t('Good evening');
}

/** One tip for the intro's last page, picked from what they told us. */
export function personalTip(experience: Experience | undefined, hunting: readonly HuntTarget[] | undefined): string {
  const h = hunting ?? [];
  if (experience === 'new') {
    return t('New to it? Start on a Gold low tide and walk the wet sand near the water. That’s where storm-cut finds collect.');
  }
  if (h.includes('jewelry') && !h.includes('relics')) {
    return t('Jewelry hunters: check the towel line after busy weekends, and the waterline after a Gold tide.');
  }
  if (h.includes('relics') || h.includes('coins')) {
    return t('Old coins and relics show up when storms cut deep. Gold scores after a blow are your best shot.');
  }
  if (experience === 'seasoned') {
    return t('You know the drill. Tidecut does the tide and surf math so you can pick the best day at a glance.');
  }
  return t('Check your beach the night before. The best dig time is always at the top.');
}

export interface ChecklistStep { id: 'beach' | 'forecast' | 'find'; title: string; text: string; done: boolean }

/** The getting-started checklist on the Beaches tab, in order. */
export function gettingStarted(state: { savedCount: number; openedForecast?: boolean; findCount: number }): ChecklistStep[] {
  return [
    { id: 'beach', title: t('Save your home beach'), text: t('Search above or tap a pin on the map.'), done: state.savedCount > 0 },
    { id: 'forecast', title: t('Check its best dig time'), text: t('Tap your beach to see the week ahead.'), done: !!state.openedForecast },
    { id: 'find', title: t('Log your first find'), text: t('Snap a photo and Tidecut remembers the spot.'), done: state.findCount > 0 },
  ];
}

/** A box around a position for the map's beach search, `half` degrees each way (the server takes up to 2°). */
export function boxAround(pos: { latitude: number; longitude: number }, half: number) {
  return {
    south: Math.max(-90, pos.latitude - half), north: Math.min(90, pos.latitude + half),
    west: Math.max(-180, pos.longitude - half), east: Math.min(180, pos.longitude + half),
  };
}

/**
 * Tidecut's own beaches and the map's nearby beaches in one nearest-first list, dropping a map beach
 * within half a km of a Tidecut one (the same beach).
 */
export function mergeNearby<B extends Located & { id: string; name: string }>(
  own: readonly B[], nearby: readonly (Located & { id: string; name: string })[],
  pos: { latitude: number; longitude: number },
): { beach: B | (Located & { id: string; name: string }); miles: number; discovered: boolean }[] {
  const fresh = nearby.filter((n) => !own.some((o) => distanceKm(o.latitude, o.longitude, n.latitude, n.longitude) < 0.5));
  const miles = (b: Located) => distanceKm(pos.latitude, pos.longitude, b.latitude, b.longitude) * 0.621371;
  return [
    ...own.map((beach) => ({ beach, miles: miles(beach), discovered: false })),
    ...fresh.map((beach) => ({ beach, miles: miles(beach), discovered: true })),
  ].sort((a, b) => a.miles - b.miles);
}

/** The beach to pick for someone: the closest, if it's close enough to plausibly be theirs. */
export const AUTO_PICK_MILES = 30;
