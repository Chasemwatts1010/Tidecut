// Talks to the Tidecut backend.

import type { Find } from './finds/types';
import type { BeachDetail, BeachScores, BeachSnapshot, BeachSummary } from './types';

const TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  constructor(message: string, readonly offline = false) {
    super(message);
  }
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
    let detail = '';
    try {
      detail = (await res.json()).detail ?? '';
    } catch {}
    throw new ApiError(`Server error ${res.status}${detail ? `: ${detail}` : ''}`);
  }
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError('The server sent something that isn\'t valid data.');
  }
}

export const fetchBeaches = (baseUrl: string) => getJson<BeachSummary[]>(baseUrl, '/beaches');

export async function fetchSnapshot(baseUrl: string, beachId: string): Promise<BeachSnapshot> {
  const id = encodeURIComponent(beachId);
  // Six hours of history so the chart starts a little before "now"; 7 days + a bit ahead.
  const [detail, scores] = await Promise.all([
    getJson<BeachDetail>(baseUrl, `/beaches/${id}?hours_back=6&hours_ahead=180`),
    getJson<BeachScores>(baseUrl, `/beaches/${id}/scores`),
  ]);
  return { beachId, downloadedAt: new Date().toISOString(), detail, scores };
}

export async function checkServer(baseUrl: string): Promise<string> {
  const health = await getJson<{ status: string; problems: unknown[] }>(baseUrl, '/health');
  return health.status === 'ok'
    ? 'Connected. All data sources are up to date.'
    : `Connected, but ${health.problems.length} data source(s) are failing or out of date.`;
}

// ---- finds log --------------------------------------------------------------

async function send(baseUrl: string, path: string, init: RequestInit): Promise<Response> {
  const base = normalizeBaseUrl(baseUrl);
  if (!base) throw new ApiError('Set your backend address in Settings.', true);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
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
    let detail = '';
    try {
      const d = (await res.json()).detail;
      detail = typeof d === 'string' ? d : Array.isArray(d) ? d.map((x) => x.msg).join('; ') : '';
    } catch {}
    throw new ApiError(`Server error ${res.status}${detail ? `: ${detail}` : ''}`);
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
