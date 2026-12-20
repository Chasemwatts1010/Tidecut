// What Tidecut Pro unlocks, and how its price is worded. Pure functions so they can be tested.

/** RevenueCat entitlement that means "has Tidecut Pro". Must match the dashboard and the server. */
export const PRO_ENTITLEMENT = 'pro';

/** Free users get beach scores for this many saved beaches (the first ones they saved). */
export const FREE_SAVED_BEACHES = 1;

/** Shown on the paywall. Only list features that exist in the app (App Review guideline 2.3.1). */
export const PRO_FEATURES = [
  { icon: 'cash', title: 'What your finds are worth', text: 'An estimated value for every identified find, and your whole collection added up.' },
  { icon: 'star', title: 'Unlimited beaches', text: 'Save every beach you hunt and see its scores and best window.' },
  { icon: 'thunderstorm', title: 'Storm alerts', text: 'A notification when storm surf builds at a saved beach, with the best calm low tide after it.' },
  { icon: 'notifications', title: 'Great window alerts', text: 'A heads-up the evening before a daylight low tide that scores 8 or more.' },
  { icon: 'sparkles', title: 'Unlimited find scans', text: 'Identify every find with Claude, with no monthly limit.' },
  { icon: 'analytics', title: 'Personal insights', text: 'See the scores, tides and surf your finds came at, and your best beaches.' },
  { icon: 'people', title: 'See what others are finding', text: 'Photos, finds and the conditions other hunters shared at your beaches and nearby. Growing every day.' },
  { icon: 'flame', title: 'Hot beaches', text: 'The beaches near you where the most finds are being shared right now.' },
] as const;

export const FREE_FEATURES = [
  'Beach scores for 1 saved beach',
  'Tide charts for every beach',
  'Finds log with photos and map',
  '3 find scans a month',
] as const;

export type PaywallReason = 'beaches' | 'scores' | 'scans' | 'alerts' | 'insights' | 'community' | 'value' | 'settings';

export const PAYWALL_HEADLINE: Record<PaywallReason, string> = {
  beaches: 'Save more than one beach with Pro',
  scores: 'See scores for every beach with Pro',
  scans: 'Get unlimited find scans with Pro',
  alerts: 'Get storm alerts with Pro',
  insights: 'See your personal insights with Pro',
  community: 'See what hunters are finding at your beach',
  value: 'See what your finds could be worth',
  settings: 'Tidecut Pro',
};

/** Whether beach scores (and the best window) are shown for this beach. */
export function scoresUnlocked(isPro: boolean, saved: readonly string[], beachId: string): boolean {
  return isPro || saved.slice(0, FREE_SAVED_BEACHES).includes(beachId);
}

/** On the free plan, the beach can be switched this often. */
export const FREE_SWAP_DAYS = 7;
/** A change within this long of picking is a correction, not a switch. */
export const FREE_SWAP_GRACE_MS = 60 * 60 * 1000;

/**
 * When a free user may next make `id` their free beach, or null if they may now.
 * Re-saving the same beach is always fine, and so is changing it within an hour of picking.
 */
export function freeSwapAllowedAt(pick: { id: string; at: number } | undefined, id: string, now: number): number | null {
  if (!pick || pick.id === id || now - pick.at <= FREE_SWAP_GRACE_MS) return null;
  const next = pick.at + FREE_SWAP_DAYS * 86_400_000;
  return now >= next ? null : next;
}

/** The free-beach record after saving `id`: a correction within the grace hour keeps the original time. */
export function nextFreePick(pick: { id: string; at: number } | undefined, id: string, now: number): { id: string; at: number } {
  if (pick?.id === id) return pick;
  if (pick && now - pick.at <= FREE_SWAP_GRACE_MS) return { id, at: pick.at };
  return { id, at: now };
}

/** Whether the user may save one more beach. */
export function canSaveAnother(isPro: boolean, savedCount: number): boolean {
  return isPro || savedCount < FREE_SAVED_BEACHES;
}

const UNIT_WORD: Record<string, string> = { D: 'day', W: 'week', M: 'month', Y: 'year', DAY: 'day', WEEK: 'week', MONTH: 'month', YEAR: 'year' };

/** "P1Y" → "year", "P3M" → "3 months", "P1W" → "week". Null if unreadable. */
export function periodLabel(iso: string | null | undefined): string | null {
  const m = /^P(\d+)([DWMY])$/.exec(iso ?? '');
  if (!m) return null;
  const n = Number(m[1]);
  const word = UNIT_WORD[m[2]];
  return n === 1 ? word : `${n} ${word}s`;
}

export interface IntroLike {
  price: number;
  periodUnit: string;
  periodNumberOfUnits: number;
}

/** "3-day free trial" for a free intro offer; null if there is none or it isn't free. */
export function trialLabel(intro: IntroLike | null | undefined): string | null {
  if (!intro || intro.price !== 0 || intro.periodNumberOfUnits <= 0) return null;
  const word = UNIT_WORD[intro.periodUnit.toUpperCase()];
  return word ? `${intro.periodNumberOfUnits}-${word} free trial` : null;
}

/** "3 days" for a free intro offer; null if there is none or it isn't free. */
export function trialDuration(intro: IntroLike | null | undefined): string | null {
  if (!trialLabel(intro)) return null;
  const n = intro!.periodNumberOfUnits;
  const word = UNIT_WORD[intro!.periodUnit.toUpperCase()];
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/** "$39.99/year" from the store's localized price. */
export function priceLabel(priceString: string, subscriptionPeriod: string | null | undefined): string {
  const period = periodLabel(subscriptionPeriod);
  if (!period) return priceString;
  return period.includes(' ') ? `${priceString} every ${period}` : `${priceString}/${period}`;
}
