// First-launch intro: who sees it, and which beach to suggest as "home". Pure, so it can be tested.

import { distanceKm } from './finds/geo';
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

/** "12 mi away", "<1 mi away", or for a long way, a rounded figure. */
export function milesLabel(miles: number | null): string | null {
  if (miles === null) return null;
  if (miles < 1) return 'Under 1 mi away';
  if (miles < 100) return `${Math.round(miles)} mi away`;
  return `${Math.round(miles / 10) * 10} mi away`;
}

/** What each score band means, in a few words each. */
export const SCORE_BANDS = [
  { score: 9, title: '8–10 · Gold', text: 'Go dig. Storm surf has stripped the sand.' },
  { score: 6, title: '5–7 · Silver & copper', text: 'Worth a look at the waterline.' },
  { score: 2, title: '1–4 · Iron & trash', text: 'Sand is piled up. Finds are buried deep.' },
] as const;

export const HUNT_OPTIONS: readonly { id: HuntTarget; label: string; icon: string }[] = [
  { id: 'coins', label: 'Coins', icon: 'circle-multiple' },
  { id: 'jewelry', label: 'Jewelry', icon: 'ring' },
  { id: 'relics', label: 'Relics', icon: 'anchor' },
  { id: 'everything', label: 'A bit of everything', icon: 'treasure-chest' },
];

export const EXPERIENCE_OPTIONS: readonly { id: Experience; label: string }[] = [
  { id: 'new', label: 'Just starting' },
  { id: 'some', label: 'A few seasons' },
  { id: 'seasoned', label: 'Years of digging' },
];

/** A first name to greet with: trimmed, one line, at most 24 characters. Empty means none. */
export function cleanName(raw: string | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 24).trim();
}

/** "Good morning, Sam" and friends, by the hour on the phone. */
export function greeting(hour: number, name?: string): string {
  const n = cleanName(name);
  const base = hour < 5 ? 'Up early' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return n ? `${base}, ${n}` : base;
}

/** One tip for the intro's last page, picked from what they told us. */
export function personalTip(experience: Experience | undefined, hunting: readonly HuntTarget[] | undefined): string {
  const h = hunting ?? [];
  if (experience === 'new') {
    return 'New to it? Start on a Gold low tide and walk the wet sand near the water. That’s where storm-cut finds collect.';
  }
  if (h.includes('jewelry') && !h.includes('relics')) {
    return 'Jewelry hunters: check the towel line after busy weekends, and the waterline after a Gold tide.';
  }
  if (h.includes('relics') || h.includes('coins')) {
    return 'Old coins and relics show up when storms cut deep. Gold scores after a blow are your best shot.';
  }
  if (experience === 'seasoned') {
    return 'You know the drill. Tidecut does the tide and surf math so you can pick the best day at a glance.';
  }
  return 'Check your beach the night before. The best dig time is always at the top.';
}

export interface ChecklistStep { id: 'beach' | 'forecast' | 'find'; title: string; text: string; done: boolean }

/** The getting-started checklist on the Beaches tab, in order. */
export function gettingStarted(state: { savedCount: number; openedForecast?: boolean; findCount: number }): ChecklistStep[] {
  return [
    { id: 'beach', title: 'Save your home beach', text: 'Search above or tap a pin on the map.', done: state.savedCount > 0 },
    { id: 'forecast', title: 'Check its best dig time', text: 'Tap your beach to see the week ahead.', done: !!state.openedForecast },
    { id: 'find', title: 'Log your first find', text: 'Snap a photo and Tidecut remembers the spot.', done: state.findCount > 0 },
  ];
}
