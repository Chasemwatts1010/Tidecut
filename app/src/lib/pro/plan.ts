// What Tidecut Pro unlocks, and how its price is worded. Pure functions so they can be tested.

import { t, tk } from '../i18n';

/** RevenueCat entitlement that means "has Tidecut Pro". Must match the dashboard and the server. */
export const PRO_ENTITLEMENT = 'pro';

/** Free users get beach scores for this many saved beaches (the first ones they saved). */
export const FREE_SAVED_BEACHES = 1;

/** Shown on the paywall. Only list features that exist in the app (App Review guideline 2.3.1). */
export const PRO_FEATURES = [
  { icon: 'cash', title: tk('What your finds are worth'), text: tk('An estimated value for every identified find, and your whole collection added up.') },
  { icon: 'star', title: tk('Unlimited beaches'), text: tk('Save every beach you hunt and see its scores and best window.') },
  { icon: 'thunderstorm', title: tk('Storm alerts'), text: tk('A notification when storm surf builds at a saved beach, with the best calm low tide after it.') },
  { icon: 'notifications', title: tk('Great window alerts'), text: tk('A heads-up the evening before a daylight low tide that scores 8 or more.') },
  { icon: 'sparkles', title: tk('Unlimited find scans'), text: tk('Identify every find with Claude, with no monthly limit.') },
  { icon: 'analytics', title: tk('Personal insights'), text: tk('See the scores, tides and surf your finds came at, and your best beaches.') },
  { icon: 'people', title: tk('See what others are finding'), text: tk('Photos, finds and the conditions other hunters shared at your beaches and nearby. Growing every day.') },
  { icon: 'flame', title: tk('Hot beaches'), text: tk('The beaches near you where the most finds are being shared right now.') },
] as const;

export const FREE_FEATURES = [
  tk('Beach scores for 1 saved beach'),
  tk('Tide charts for every beach'),
  tk('Finds log with photos and map'),
  tk('3 find scans a month'),
] as const;

export type PaywallReason = 'beaches' | 'scores' | 'scans' | 'alerts' | 'insights' | 'community' | 'value' | 'settings';

export const PAYWALL_HEADLINE: Record<PaywallReason, string> = {
  beaches: tk('Save more than one beach with Pro'),
  scores: tk('See scores for every beach with Pro'),
  scans: tk('Get unlimited find scans with Pro'),
  alerts: tk('Get storm alerts with Pro'),
  insights: tk('See your personal insights with Pro'),
  community: tk('See what hunters are finding at your beach'),
  value: tk('See what your finds could be worth'),
  settings: tk('Tidecut Pro'),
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

/** "day" / "3 days" (and so on) in the app's language. */
function unitLabel(word: string, n: number): string {
  if (n === 1) return word === 'day' ? t('day') : word === 'week' ? t('week') : word === 'month' ? t('month') : t('year');
  const count = n;
  return word === 'day' ? t('{{count}} days', { count }) : word === 'week' ? t('{{count}} weeks', { count })
    : word === 'month' ? t('{{count}} months', { count }) : t('{{count}} years', { count });
}

function parsePeriod(iso: string | null | undefined): { n: number; word: string } | null {
  const m = /^P(\d+)([DWMY])$/.exec(iso ?? '');
  return m ? { n: Number(m[1]), word: UNIT_WORD[m[2]] } : null;
}

/** "P1Y" → "year", "P3M" → "3 months", "P1W" → "week". Null if unreadable. */
export function periodLabel(iso: string | null | undefined): string | null {
  const p = parsePeriod(iso);
  return p ? unitLabel(p.word, p.n) : null;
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
  const count = intro.periodNumberOfUnits;
  if (!word) return null;
  return word === 'day' ? t('{{count}}-day free trial', { count }) : word === 'week' ? t('{{count}}-week free trial', { count })
    : word === 'month' ? t('{{count}}-month free trial', { count }) : t('{{count}}-year free trial', { count });
}

/** "3 days" for a free intro offer; null if there is none or it isn't free. */
export function trialDuration(intro: IntroLike | null | undefined): string | null {
  if (!trialLabel(intro)) return null;
  const n = intro!.periodNumberOfUnits;
  const word = UNIT_WORD[intro!.periodUnit.toUpperCase()];
  return n === 1 ? t('1 {{unit}}', { unit: unitLabel(word, 1) }) : unitLabel(word, n);
}

/** How much less a year costs on the annual plan than paying monthly, in whole percent; null if it isn't cheaper. */
export function savingsPercent(annualPrice: number, monthlyPrice: number): number | null {
  if (!(annualPrice > 0) || !(monthlyPrice > 0)) return null;
  const pct = Math.floor((1 - annualPrice / (monthlyPrice * 12)) * 100);
  return pct > 0 ? pct : null;
}

/** "$39.99/year" from the store's localized price. */
export function priceLabel(priceString: string, subscriptionPeriod: string | null | undefined): string {
  const p = parsePeriod(subscriptionPeriod);
  if (!p) return priceString;
  const period = unitLabel(p.word, p.n);
  return p.n === 1 ? t('{{price}}/{{period}}', { price: priceString, period }) : t('{{price}} every {{period}}', { price: priceString, period });
}
