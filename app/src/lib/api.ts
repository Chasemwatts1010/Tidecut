// Talks to the Tidecut backend.

import type { Find } from './finds/types';
import type { ScanContext, ScanImage, ScanQuota, ScanResult } from './scanner/types';
import type { BeachDetail, BeachScores, BeachSnapshot, BeachSummary, PlaceResult, SpotLookup } from './types';

const TIMEOUT_MS = 15_000;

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
  if (!base) throw new ApiError('Set your backend address in Settings.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { signal: controller.signal });
  } catch {
    const timedOut = controller.signal.aborted;
    throw new ApiError(
      timedOut ? 'The server took too long to answer.' : `Can't reach the server at ${base}.`,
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
    throw new ApiError(`Server error ${res.status}${detail ? `: ${detail}` : ''}`, false, res.status, body);
  }
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError('The server sent something that isn\'t valid data.');
  }
}

export const fetchBeaches = (baseUrl: string) => getJson<BeachSummary[]>(baseUrl, '/beaches');

/** `facing`: the user's own direction for this beach, if they changed it. */
export async function fetchSnapshot(baseUrl: string, beachId: string, facing?: number | null): Promise<BeachSnapshot> {
  const id = encodeURIComponent(beachId);
  const f = facing == null ? '' : `facing=${Math.round(facing) % 360}`;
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

export interface NewBeachRequest {
  name: string;
  latitude: number;
  longitude: number;
  noaa_station: string;
  facing_deg: number;
}

/** Adds the beach, or returns the one already added at the same spot ("created": false). */
export async function addBeachRemote(
  baseUrl: string, deviceId: string, body: NewBeachRequest,
): Promise<{ created: boolean; beach: Omit<BeachSummary, 'sources'> }> {
  // The first forecast download happens before the server answers, so allow extra time.
  const res = await send(baseUrl, '/beaches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId },
    body: JSON.stringify(body),
  }, 60_000);
  return (await res.json()) as { created: boolean; beach: Omit<BeachSummary, 'sources'> };
}

export async function checkServer(baseUrl: string): Promise<string> {
  const health = await getJson<{ status: string; problems: unknown[] }>(baseUrl, '/health');
  return health.status === 'ok'
    ? 'Connected. All data sources are up to date.'
    : `Connected, but ${health.problems.length} data source(s) are failing or out of date.`;
}

// ---- finds log --------------------------------------------------------------

async function send(baseUrl: string, path: string, init: RequestInit, timeoutMs = TIMEOUT_MS): Promise<Response> {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) throw new ApiError('Set your backend address in Settings.', true);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...init, signal: controller.signal });
  } catch {
    throw new ApiError(
      controller.signal.aborted ? 'The server took too long to answer.' : `Can't reach the server at ${base}.`,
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
    throw new ApiError(`Server error ${res.status}${detail ? `: ${detail}` : ''}`, false, res.status, body);
  }
  return res;
}

export async function putFindRemote(baseUrl: string, deviceId: string, f: Find): Promise<void> {
  await send(baseUrl, `/finds/${f.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId },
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
      updated_at: f.updatedAt,
    }),
  });
}

export async function deleteFindRemote(baseUrl: string, deviceId: string, id: string): Promise<void> {
  await send(baseUrl, `/finds/${id}`, { method: 'DELETE', headers: { 'X-Device-Id': deviceId } });
}

// ---- find scanner -------------------------------------------------------------

/** Scans can take up to a minute or two (Claude looks closely at the photos). */
const SCAN_TIMEOUT_MS = 150_000;

export class ScanError extends ApiError {
  constructor(message: string, offline: boolean, status: number | null, readonly quota: ScanQuota | null) {
    super(message, offline, status);
  }
}

export async function fetchScanQuota(baseUrl: string, deviceId: string): Promise<ScanQuota> {
  const res = await send(baseUrl, '/scan/quota', { headers: { 'X-Device-Id': deviceId } });
  return (await res.json()) as ScanQuota;
}

export async function scanFind(
  baseUrl: string, deviceId: string, images: ScanImage[], context: ScanContext,
): Promise<{ result: ScanResult; quota: ScanQuota }> {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) throw new ScanError('Set your backend address in Settings.', true, null, null);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SCAN_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${base}/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Device-Id': deviceId },
      body: JSON.stringify({ images, context }),
      signal: controller.signal,
    });
  } catch {
    throw new ScanError(
      controller.signal.aborted
        ? 'The scan took too long. Your free scan wasn’t used if it didn’t finish. Try again.'
        : 'Scanning needs a connection. Try again when you have signal.',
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
    throw new ScanError(detailMessage(body) || `Server error ${res.status}`, false, res.status, quota);
  }
  return body as { result: ScanResult; quota: ScanQuota };
}
