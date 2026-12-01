// Small typed wrapper around AsyncStorage. Every read tolerates missing or
// corrupt data so a bad cache entry can never crash the app.

import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Find } from './finds/types';
import type { SavedScan } from './scanner/types';
import type { BeachSnapshot, BeachSummary } from './types';
import type { Units } from './forecast';

const KEYS = {
  settings: 'tidecut:settings',
  saved: 'tidecut:saved',
  beaches: 'tidecut:beaches',
  snapshot: (id: string) => `tidecut:snapshot:${id}`,
};

export interface Settings {
  backendUrl: string;
  units: Units;
  daylightOnly: boolean; // best window ignores night-time lows
}

export const DEFAULT_SETTINGS: Settings = {
  // Works in the iOS simulator; on a phone use your computer's network address.
  backendUrl: 'http://localhost:8000',
  units: 'ft',
  daylightOnly: true,
};

async function read<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

async function write(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn(`Couldn't save ${key}`, e);
  }
}

export async function loadSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...(await read<Partial<Settings>>(KEYS.settings)) };
}
export const saveSettings = (s: Settings) => write(KEYS.settings, s);

export async function loadSaved(): Promise<string[]> {
  const ids = await read<unknown>(KEYS.saved);
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
}
export const saveSaved = (ids: string[]) => write(KEYS.saved, ids);

/** Name and position of each saved beach, so beaches added in the app show on the map offline. */
export interface SavedBeachInfo {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

const SAVED_INFO_KEY = 'tidecut:savedInfo';
const FACING_KEY = 'tidecut:facing';

export async function loadSavedInfo(): Promise<Record<string, SavedBeachInfo>> {
  const raw = await read<Record<string, SavedBeachInfo>>(SAVED_INFO_KEY);
  const out: Record<string, SavedBeachInfo> = {};
  if (raw && typeof raw === 'object') {
    for (const [id, v] of Object.entries(raw)) {
      if (v && typeof v.name === 'string' && Number.isFinite(v.latitude) && Number.isFinite(v.longitude)) out[id] = { ...v, id };
    }
  }
  return out;
}
export const saveSavedInfo = (info: Record<string, SavedBeachInfo>) => write(SAVED_INFO_KEY, info);

/** The user's own facing direction per beach (degrees), where they changed it. */
export async function loadFacing(): Promise<Record<string, number>> {
  const raw = await read<Record<string, unknown>>(FACING_KEY);
  const out: Record<string, number> = {};
  if (raw && typeof raw === 'object') {
    for (const [id, v] of Object.entries(raw)) if (typeof v === 'number' && v >= 0 && v < 360) out[id] = v;
  }
  return out;
}
export const saveFacing = (f: Record<string, number>) => write(FACING_KEY, f);

export interface CachedBeaches {
  downloadedAt: string;
  beaches: BeachSummary[];
}
export const loadBeachList = () => read<CachedBeaches>(KEYS.beaches);
export const saveBeachList = (beaches: BeachSummary[]) =>
  write(KEYS.beaches, { downloadedAt: new Date().toISOString(), beaches });

export async function loadSnapshot(id: string): Promise<BeachSnapshot | null> {
  const s = await read<BeachSnapshot>(KEYS.snapshot(id));
  return s && s.detail && s.scores && s.downloadedAt ? s : null;
}
export const saveSnapshot = (s: BeachSnapshot) => write(KEYS.snapshot(s.beachId), s);

/** Remove every downloaded forecast and the beach list (keeps settings and saved beaches). */
export async function clearDownloads(): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  await AsyncStorage.multiRemove(
    keys.filter((k) => k.startsWith('tidecut:snapshot:') || k === KEYS.beaches),
  );
}

// ---- finds log --------------------------------------------------------------

const FINDS_KEY = 'tidecut:finds';
const DEVICE_KEY = 'tidecut:device';

export async function loadFinds(): Promise<Find[]> {
  const list = await read<unknown>(FINDS_KEY);
  return Array.isArray(list)
    ? list.filter((f): f is Find => !!f && typeof f === 'object' && typeof (f as Find).id === 'string' && !!(f as Find).sync)
    : [];
}
export const saveFinds = (finds: Find[]) => write(FINDS_KEY, finds);

let deviceIdPromise: Promise<string> | null = null;

/**
 * A random ID for this phone, made once. The backend uses it to keep each phone's finds
 * separate, and it is also the RevenueCat app user ID, so the backend can check Tidecut Pro.
 * Calls made at the same time share one read, so first launch can't make two different IDs.
 */
export function loadDeviceId(make: () => string): Promise<string> {
  deviceIdPromise ??= (async () => {
    const existing = await read<string>(DEVICE_KEY);
    if (typeof existing === 'string' && existing.length >= 8) return existing;
    const id = make();
    await write(DEVICE_KEY, id);
    return id;
  })().catch((e) => {
    deviceIdPromise = null;
    throw e;
  });
  return deviceIdPromise;
}

/** For tests: forget the in-memory device ID. */
export function resetDeviceIdCache(): void {
  deviceIdPromise = null;
}

// ---- find scanner -------------------------------------------------------------

const SCANS_KEY = 'tidecut:scans';
const MAX_SAVED_SCANS = 30;

export async function loadScans(): Promise<SavedScan[]> {
  const list = await read<unknown>(SCANS_KEY);
  return Array.isArray(list)
    ? list.filter((s): s is SavedScan => !!s && typeof s === 'object' && typeof (s as SavedScan).id === 'string' && !!(s as SavedScan).result)
    : [];
}

export async function addScan(scan: SavedScan): Promise<void> {
  const list = await loadScans();
  await write(SCANS_KEY, [scan, ...list.filter((s) => s.id !== scan.id)].slice(0, MAX_SAVED_SCANS));
}

// ---- Tidecut Pro ----------------------------------------------------------------

const PRO_KEY = 'tidecut:pro';

/** The last subscription status RevenueCat reported, so Pro works when the app opens offline. */
export interface CachedPro {
  active: boolean;
  expiresAt: string | null; // null = no end date
  checkedAt: string;
}

export async function loadCachedPro(): Promise<CachedPro | null> {
  const c = await read<CachedPro>(PRO_KEY);
  return c && typeof c.active === 'boolean' && typeof c.checkedAt === 'string' ? c : null;
}
export const saveCachedPro = (c: CachedPro) => write(PRO_KEY, c);
