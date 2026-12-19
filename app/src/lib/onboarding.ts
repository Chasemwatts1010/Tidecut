// First-launch intro: who sees it, and which beach to suggest as "home". Pure, so it can be tested.

import { distanceKm } from './finds/geo';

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

/** "12 mi away", "<1 mi away", or for a long way, a rounded figure. */
export function milesLabel(miles: number | null): string | null {
  if (miles === null) return null;
  if (miles < 1) return 'Under 1 mi away';
  if (miles < 100) return `${Math.round(miles)} mi away`;
  return `${Math.round(miles / 10) * 10} mi away`;
}

/** What each score band means, for the first intro screen. */
export const SCORE_BANDS = [
  { score: 9, title: '8–10 · Gold: go dig', text: 'Storm surf has cut the sand and a low tide falls in daylight. Old drops are exposed.' },
  { score: 6, title: '5–7 · Silver & copper: worth a look', text: 'Some cut or a good low tide. Work the low spots and the waterline.' },
  { score: 2, title: '1–4 · Iron & trash: sand is in', text: 'Calm surf has piled sand on the beach. Finds are buried deep.' },
] as const;
