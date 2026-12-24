// Community finds: labels, and the calls to the server (see tidecut/community.py).
// Other hunters' finds are part of Tidecut Pro; how many were shared near a beach is free.

import { ApiError, authHeaders, normalizeBaseUrl } from './api';
import type { FindCategory } from './finds/types';
import { t, tk } from './i18n';

export const CATEGORIES: readonly { id: FindCategory; label: string; icon: string }[] = [
  { id: 'coin', label: tk('Coin'), icon: 'circle-multiple' },
  { id: 'jewelry', label: tk('Jewelry'), icon: 'ring' },
  { id: 'relic', label: tk('Relic'), icon: 'anchor' },
  { id: 'other', label: tk('Other'), icon: 'treasure-chest' },
];

export function categoryLabel(c: FindCategory | null | undefined): string {
  return t(CATEGORIES.find((x) => x.id === c)?.label ?? 'Find');
}

export function categoryIcon(c: FindCategory | null | undefined): string {
  return CATEGORIES.find((x) => x.id === c)?.icon ?? 'treasure-chest';
}

/** "beach": shared within a few miles. "area": the beach was quiet, so the server widened the search. */
export type CommunityScope = 'beach' | 'area';

export interface CommunitySummary {
  beach_id: string;
  days: number;
  scope?: CommunityScope; // missing from older servers: treat as "beach"
  radius_mi?: number;
  count: number;
  hunters: number;
  categories: Record<FindCategory, number>;
  avg_score: number | null;
  pro: boolean;
}

export interface CommunityFind {
  id: string;
  author: string;
  author_name: string;
  mine: boolean;
  category: FindCategory;
  title: string | null;
  found_at: string;
  depth_in: number | null;
  detector_reading: string | null;
  has_photo: boolean;
  miles_away?: number | null; // set only for finds well outside the beach's own few miles
  conditions: { score: number | null; tide_ft: number | null; surf_ft: number | null;
    surf_peak_ft: number | null; hours_from_low: number | null } | null;
}

/** Where the counted finds came from, for headings: "near here" or "within 25 miles". */
export function scopePlace(s: Pick<CommunitySummary, 'scope' | 'radius_mi'> | null | undefined): string {
  return s?.scope === 'area' ? t('within {{round}} miles', { round: Math.round(s.radius_mi ?? 25) }) : 'near here';
}

export function milesAwayLabel(miles: number | null | undefined): string | null {
  return miles == null ? null : t('{{miles}} mi away', { miles: miles });
}

export interface HotBeach { beach_id: string; name: string; count: number; last_found_at: string }

export interface CommunityProfile { display_name: string | null; default_name: string; shared_count: number; blocked_count: number }

async function call(baseUrl: string, token: string, path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${normalizeBaseUrl(baseUrl)}${path}`, {
      ...init,
      headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...authHeaders(token), ...(init.headers ?? {}) },
    });
  } catch {
    throw new ApiError(t('No connection to the Tidecut server.'), true);
  }
  if (!res.ok) {
    let body: unknown = null;
    try { body = await res.json(); } catch { /* not JSON */ }
    const detail = (body as { detail?: unknown } | null)?.detail;
    const message = typeof detail === 'string' ? detail
      : (detail as { message?: string } | null)?.message ?? t('Server error {{status}}', { status: res.status });
    throw new ApiError(message, false, res.status, body);
  }
  return res;
}

/** True when the server said this needs Pro (so the app shows the paywall teaser, not an error). */
export function isProRequired(e: unknown): boolean {
  return e instanceof ApiError && e.status === 403;
}

export const getCommunitySummary = async (url: string, token: string, beachId: string): Promise<CommunitySummary> =>
  (await call(url, token, `/community/beaches/${encodeURIComponent(beachId)}/summary`)).json();

export const getCommunityFinds = async (url: string, token: string, beachId: string): Promise<CommunityFind[]> =>
  ((await (await call(url, token, `/community/beaches/${encodeURIComponent(beachId)}/finds`)).json()) as { finds: CommunityFind[] }).finds;

export const getHotBeaches = async (url: string, token: string): Promise<HotBeach[]> =>
  ((await (await call(url, token, '/community/hot')).json()) as { beaches: HotBeach[] }).beaches;

export const reportCommunityFind = async (url: string, token: string, id: string, reason: string): Promise<void> => {
  await call(url, token, `/community/finds/${id}/report`, { method: 'POST', body: JSON.stringify({ reason }) });
};

export const blockAuthor = async (url: string, token: string, author: string): Promise<void> => {
  await call(url, token, `/community/authors/${author}/block`, { method: 'POST' });
};

export const unblockAll = async (url: string, token: string): Promise<void> => {
  await call(url, token, '/community/blocks', { method: 'DELETE' });
};

export const getCommunityProfile = async (url: string, token: string): Promise<CommunityProfile> =>
  (await call(url, token, '/community/profile')).json();

export const putCommunityProfile = async (url: string, token: string, name: string): Promise<CommunityProfile> =>
  (await call(url, token, '/community/profile', { method: 'PUT', body: JSON.stringify({ display_name: name }) })).json();

/** The URL of a shared find's photo (Pro), and the headers to load it with. */
export function communityPhotoSource(url: string, token: string, id: string): { uri: string; headers: Record<string, string> } {
  return { uri: t('{{normalizeBaseUrl}}/community/finds/{{id}}/photo', { normalizeBaseUrl: normalizeBaseUrl(url), id: id }), headers: authHeaders(token) };
}

/** "3 coins, 2 jewelry, 1 relic" from a summary's counts, biggest first. */
export function categorySummary(cats: Partial<Record<FindCategory, number>>): string {
  const word = (c: FindCategory, count: number) =>
    c === 'coin' ? t('{{count}} coins', { count }) : c === 'jewelry' ? t('{{count}} pieces of jewelry', { count })
      : c === 'relic' ? t('{{count}} relics', { count }) : t('{{count}} other finds', { count });
  return (Object.entries(cats) as [FindCategory, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([c, n]) => word(c, n))
    .join(', ');
}

/** "Just now", "3 h ago", "Yesterday", "4 days ago" for a shared find's (hour-rounded) time. */
export function agoLabel(iso: string, now: number): string {
  const h = (now - Date.parse(iso)) / 3_600_000;
  if (!Number.isFinite(h) || h < 1) return t('Just now');
  if (h < 24) return t('{{n}} h ago', { n: Math.floor(h) });
  const d = Math.floor(h / 24);
  return d === 1 ? t('Yesterday') : t('{{count}} days ago', { count: d });
}
