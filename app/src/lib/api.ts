// Talks to the Tidecut backend.

import type { Find, FindCategory, FindConditions } from './finds/types';
import type { ScanContext, ScanImage, ScanQuota, ScanResult } from './scanner/types';
import type { BeachDetail, BeachScores, BeachSnapshot, BeachSummary, PlaceResult, SpotLookup } from './types';
import i18n, { t } from './i18n';

const TIMEOUT_MS = 15_000;

/** Headers that sign a request in as the current account. */
export function authHeaders(token: string): Record<string, string> {
  return { Authorization: t('Bearer {{token}}', { token: token }) };
}

// Called when the server says a sign-in is no longer valid (expired, or the account was
// deleted on another phone). The account code registers itself here.
let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly offline = false,
    readonly status: number | null = null,
    readonly body: unknown = null,
  ) {
    super(message);
  }
}

/** FastAPI puts errors in `detail`: a string, a list of validation errors, or {message, ...}. */
function detailMessage(body: unknown): string {
  const d = (body as { detail?: unknown } | null)?.detail;
  if (typeof d === 'string') return d;
  if (Array.isArray(d)) return d.map((x) => x?.msg).filter(Boolean).join('; ');
  if (d && typeof d === 'object' && typeof (d as { message?: unknown }).message === 'string') {
    return (d as { message: string }).message;
  }
  return '';
}

export function normalizeBaseUrl(url: string): string {
  let u = url.trim().replace(/\/+$/, '');
  if (u && !/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u;
}

async function getJson<T>(baseUrl: string, path: string): Promise<T> {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) throw new ApiError(t('Set your backend address in Settings.'));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { signal: controller.signal });
  } catch {
    const timedOut = controller.signal.aborted;
    throw new ApiError(
      timedOut ? t('The server took too long to answer.') : t('Can\'t reach the server at {{base}}.', { base: base }),
      true,
    );
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {}
    const detail = detailMessage(body);
    throw new ApiError(t('Server error {{status}}{{v}}', { status: res.status, v: detail ? `: ${detail}` : '' }), false, res.status, body);
  }
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError(t('The server sent something that isn\'t valid data.'));
  }
}

/** The app's text in `lang`, translated on the server; `pending` sentences are still being translated. */
export const fetchTranslations = (baseUrl: string, lang: string) =>
  getJson<{ lang: string; strings: Record<string, string>; pending: number }>(baseUrl, `/i18n/${encodeURIComponent(lang)}`);

export const fetchBeaches = (baseUrl: string) => getJson<BeachSummary[]>(baseUrl, '/beaches');

/** `facing`: the user's own direction for this beach, if they changed it. */
export async function fetchSnapshot(baseUrl: string, beachId: string, facing?: number | null): Promise<BeachSnapshot> {
  const id = encodeURIComponent(beachId);
  const f = facing == null ? '' : t('facing={{v}}', { v: Math.round(facing) % 360 });
  // Six hours of history so the chart starts a little before "now"; 7 days + a bit ahead.
  const [detail, scores] = await Promise.all([
    getJson<BeachDetail>(baseUrl, `/beaches/${id}?hours_back=6&hours_ahead=180${f ? `&${f}` : ''}`),
    getJson<BeachScores>(baseUrl, `/beaches/${id}/scores${f ? `?${f}` : ''}`),
  ]);
  return { beachId, downloadedAt: new Date().toISOString(), detail, scores, facing: facing ?? null };
}

// ---- adding beaches -------------------------------------------------------------

export async function searchPlaces(baseUrl: string, query: string): Promise<{ results: PlaceResult[]; attribution: string }> {
  return getJson(baseUrl, `/geocode?q=${encodeURIComponent(query.trim())}`);
}

export function lookupSpot(baseUrl: string, lat: number, lon: number): Promise<SpotLookup> {
  return getJson<SpotLookup>(baseUrl, `/beaches/lookup?lat=${lat.toFixed(5)}&lon=${lon.toFixed(5)}`);
}

export interface DiscoveredBeach {
  id: string; // "osm:way/123": OpenStreetMap's, not yet a Tidecut beach
  name: string;
  latitude: number;
  longitude: number;
}

export interface MapBox {
  south: number;
  west: number;
  north: number;
  east: number;
}

/** Named beaches inside the box. Zoomed out too far, the server answers none with zoom_in. */
export function discoverBeaches(baseUrl: string, box: MapBox): Promise<{ beaches: DiscoveredBeach[]; zoom_in: boolean }> {
  const q = (['south', 'west', 'north', 'east'] as const).map((k) => `${k}=${box[k].toFixed(4)}`).join('&');
  return getJson(baseUrl, `/beaches/discover?${q}`);
}

/** The visible box of a map region, or null when it's too wide for beach pins (or crosses the date line). */
export function boxForRegion(r: { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number }, maxSpan = 2): MapBox | null {
  if (r.latitudeDelta > maxSpan || r.longitudeDelta > maxSpan) return null;
  const box = {
    south: Math.max(-90, r.latitude - r.latitudeDelta / 2),
    north: Math.min(90, r.latitude + r.latitudeDelta / 2),
    west: r.longitude - r.longitudeDelta / 2,
    east: r.longitude + r.longitudeDelta / 2,
  };
  if (box.west < -180 || box.east > 180) return null;
  return box;
}

export interface NewBeachRequest {
  name: string;
  latitude: number;
  longitude: number;
  noaa_station: string;
  facing_deg: number;
}

/** Adds the beach, or returns the one already added at the same spot ("created": false). */
export async function addBeachRemote(
  baseUrl: string, token: string, body: NewBeachRequest,
): Promise<{ created: boolean; beach: Omit<BeachSummary, 'sources'> }> {
  // The first forecast download happens before the server answers, so allow extra time.
  const res = await send(baseUrl, '/beaches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(body),
  }, 60_000);
  return (await res.json()) as { created: boolean; beach: Omit<BeachSummary, 'sources'> };
}

export async function checkServer(baseUrl: string): Promise<string> {
  const health = await getJson<{ status: string; problems: unknown[] }>(baseUrl, '/health');
  return health.status === 'ok'
    ? t('Connected. All data sources are up to date.')
    : t('Connected, but {{length}} data source(s) are failing or out of date.', { length: health.problems.length });
}

// ---- finds log --------------------------------------------------------------

async function send(
  baseUrl: string, path: string, init: RequestInit, timeoutMs = TIMEOUT_MS, ignore401 = false,
): Promise<Response> {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) throw new ApiError(t('Set your backend address in Settings.'), true);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...init, signal: controller.signal });
  } catch {
    throw new ApiError(
      controller.signal.aborted ? t('The server took too long to answer.') : t('Can\'t reach the server at {{base}}.', { base: base }),
      true,
    );
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {}
    const detail = detailMessage(body);
    const authorized = !!(init.headers as Record<string, string> | undefined)?.Authorization;
    if (res.status === 401 && authorized && !ignore401) onUnauthorized?.();
    throw new ApiError(t('Server error {{status}}{{v}}', { status: res.status, v: detail ? `: ${detail}` : '' }), false, res.status, body);
  }
  return res;
}

export async function putFindRemote(baseUrl: string, token: string, f: Find): Promise<void> {
  await send(baseUrl, `/finds/${f.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({
      kind: f.kind,
      found_at: f.foundAt,
      latitude: f.latitude,
      longitude: f.longitude,
      accuracy_m: f.accuracyM,
      beach_id: f.beachId,
      depth_in: f.depthIn,
      detector_reading: f.detectorReading,
      notes: f.notes,
      category: f.category ?? null,
      title: f.title ?? null,
      shared: f.kind === 'find' && !!f.shared,
      updated_at: f.updatedAt,
    }),
  });
}

export async function deleteFindRemote(baseUrl: string, token: string, id: string): Promise<void> {
  await send(baseUrl, `/finds/${id}`, { method: 'DELETE', headers: authHeaders(token) });
}

/** A find as the server stores it. */
export interface RemoteFind {
  id: string;
  kind: 'find' | 'spot';
  found_at: string;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  beach_id: string | null;
  depth_in: number | null;
  detector_reading: string | null;
  notes: string | null;
  category?: FindCategory | null;
  title?: string | null;
  shared?: boolean;
  updated_at: string;
  has_photo: boolean;
  /** Conditions when it was found, worked out by the server (missing on older servers). */
  conditions?: FindConditions | null;
}

export async function listFindsRemote(baseUrl: string, token: string): Promise<RemoteFind[]> {
  const res = await send(baseUrl, '/finds', { headers: authHeaders(token) });
  return (await res.json()) as RemoteFind[];
}

// ---- find scanner -------------------------------------------------------------

/** Scans can take up to a minute or two (Claude looks closely at the photos). */
const SCAN_TIMEOUT_MS = 150_000;

export class ScanError extends ApiError {
  constructor(message: string, offline: boolean, status: number | null, readonly quota: ScanQuota | null) {
    super(message, offline, status);
  }
}

export async function fetchScanQuota(baseUrl: string, token: string): Promise<ScanQuota> {
  const res = await send(baseUrl, '/scan/quota', { headers: authHeaders(token) });
  return (await res.json()) as ScanQuota;
}

/** `extra`: saved with the result in the account's scan history. */
export async function scanFind(
  baseUrl: string, token: string, images: ScanImage[], context: ScanContext,
  extra: { scan_id?: string; find_id?: string | null; thumb?: string | null } = {},
): Promise<{ result: ScanResult; quota: ScanQuota; scan_id?: string }> {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) throw new ScanError(t('Set your backend address in Settings.'), true, null, null);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SCAN_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${base}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify({ images, context, ...extra, language: i18n.language || 'en' }),
      signal: controller.signal,
    });
  } catch {
    throw new ScanError(
      controller.signal.aborted
        ? t('The scan took too long. Your free scan wasn’t used if it didn’t finish. Try again.')
        : t('Scanning needs a connection. Try again when you have signal.'),
      true, null, null,
    );
  } finally {
    clearTimeout(timer);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {}
  if (!res.ok) {
    const d = (body as { detail?: { quota?: ScanQuota } } | null)?.detail;
    const quota = d && typeof d === 'object' && 'quota' in d ? (d.quota ?? null) : null;
    if (res.status === 401) onUnauthorized?.();
    throw new ScanError(detailMessage(body) || t('Server error {{status}}', { status: res.status }), false, res.status, quota);
  }
  return body as { result: ScanResult; quota: ScanQuota; scan_id?: string };
}

// ---- accounts ----------------------------------------------------------------------

export interface AccountUser {
  id: string;
  kind: 'guest' | 'apple';
  email: string | null;
  created_at: string;
}

export interface SessionReply {
  token: string;
  user: AccountUser;
  /** Sign in with Apple only: this phone's guest data was merged into an existing account. */
  merged_guest?: boolean;
  guest_was_pro?: boolean;
}

/** Start as a guest. `legacyDeviceId`: this phone's ID from before accounts, to keep its data. */
export async function createGuest(baseUrl: string, legacyDeviceId: string | null): Promise<SessionReply> {
  const res = await send(baseUrl, '/auth/guest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(legacyDeviceId ? { legacy_device_id: legacyDeviceId } : {}),
  });
  return (await res.json()) as SessionReply;
}

/** Sign in with Apple. Pass the guest's token so its data is kept. */
export async function signInWithAppleRemote(
  baseUrl: string, guestToken: string | null,
  body: { identity_token: string; authorization_code?: string | null; email?: string | null },
): Promise<SessionReply> {
  const res = await send(baseUrl, '/auth/apple', {
    method: 'POST',
    // The guest token may be gone already (e.g. account deleted elsewhere); that's fine here.
    headers: { 'Content-Type': 'application/json', ...(guestToken ? authHeaders(guestToken) : {}) },
    body: JSON.stringify(body),
  }, 30_000, true); // a 401 here means Apple's token was refused, not that the session expired
  return (await res.json()) as SessionReply;
}

export async function signOutRemote(baseUrl: string, token: string): Promise<void> {
  await send(baseUrl, '/auth/signout', { method: 'POST', headers: authHeaders(token) });
}

export async function deleteAccountRemote(baseUrl: string, token: string): Promise<{ deleted: boolean }> {
  const res = await send(baseUrl, '/me', { method: 'DELETE', headers: authHeaders(token) }, 30_000);
  return (await res.json()) as { deleted: boolean };
}

export interface RemoteSavedBeach {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  facing_deg: number | null;
  /** Storm alerts for this beach (Pro). Missing from older servers: treat as on. */
  storm_alerts?: boolean;
}

/** Register this phone for storm alerts (an Expo push token), with its time zone for the message. */
export async function registerPushTokenRemote(
  baseUrl: string, token: string, pushToken: string, timezone: string | null,
  prefs: { language?: string; units?: 'ft' | 'm' } = {},
): Promise<void> {
  // The language and units the server writes this phone's alerts in.
  await send(baseUrl, '/me/push-token', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ token: pushToken, timezone, ...prefs }),
  });
}

/** Great-window alert settings (Tidecut Pro), kept on the account. Quiet hours are 0-23 on the phone's clock. */
export interface AlertPrefs {
  great_windows: boolean;
  min_score: number;
  quiet_start: number | null;
  quiet_end: number | null;
}

export async function getAlertPrefsRemote(baseUrl: string, token: string): Promise<AlertPrefs> {
  const res = await send(baseUrl, '/me/alert-prefs', { headers: authHeaders(token) });
  return (await res.json()) as AlertPrefs;
}

export async function putAlertPrefsRemote(baseUrl: string, token: string, prefs: AlertPrefs): Promise<AlertPrefs> {
  const res = await send(baseUrl, '/me/alert-prefs', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(prefs),
  });
  return (await res.json()) as AlertPrefs;
}

export interface RemoteSavedBeaches {
  beaches: RemoteSavedBeach[];
  updated_at: string | null;
  accepted?: boolean;
}

export async function getSavedBeachesRemote(baseUrl: string, token: string): Promise<RemoteSavedBeaches> {
  const res = await send(baseUrl, '/me/beaches', { headers: authHeaders(token) });
  return (await res.json()) as RemoteSavedBeaches;
}

export async function putSavedBeachesRemote(
  baseUrl: string, token: string, beaches: RemoteSavedBeach[], updatedAt: string,
): Promise<RemoteSavedBeaches> {
  const res = await send(baseUrl, '/me/beaches', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify({ beaches, updated_at: updatedAt }),
  });
  return (await res.json()) as RemoteSavedBeaches;
}

export interface RemoteScan {
  id: string;
  at: string;
  find_id: string | null;
  context: ScanContext;
  result: ScanResult;
  thumb: string | null;
  photo_count: number;
}

export async function listScansRemote(baseUrl: string, token: string): Promise<RemoteScan[]> {
  const res = await send(baseUrl, '/me/scans', { headers: authHeaders(token) });
  return (await res.json()) as RemoteScan[];
}

export async function putScanRemote(baseUrl: string, token: string, s: RemoteScan): Promise<void> {
  const { id, ...body } = s;
  await send(baseUrl, `/me/scans/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
    body: JSON.stringify(body),
  });
}
