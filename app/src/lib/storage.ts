// Small typed wrapper around AsyncStorage. Every read tolerates missing or
// corrupt data so a bad cache entry can never crash the app.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { defaultUnits } from './locale';

import type { Find } from './finds/types';
import type { SavedScan } from './scanner/types';
import type { BeachSnapshot, BeachSummary } from './types';
import type { Units } from './forecast';
import { DEFAULT_SERVER_URL, DEV_SERVER_URL } from './server';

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
  onboarded?: boolean; // finished (or skipped) the first-launch intro
  // From the intro, to make the app feel like theirs. All optional, all on the phone only.
  name?: string; // what to call them in greetings
  hunting?: HuntTarget[]; // what they hunt for
  experience?: Experience; // how long they've been detecting
  openedForecast?: boolean; // has opened a beach's forecast (for the getting-started checklist)
  checklistDone?: boolean; // finished or hid the getting-started checklist
  noSharePrompt?: boolean; // "Don't ask again" on the ask-to-share after saving a private find
  shareFinds?: boolean; // last choice of the "share with the community" switch on a new find
  freeBeach?: { id: string; at: number };
  language?: string; // 'auto' (the phone's language) or a language code from lib/i18n/languages.ts // the free plan's beach and when it was picked (swap limit)
}

export type HuntTarget = 'coins' | 'jewelry' | 'relics' | 'everything';
export type Experience = 'new' | 'some' | 'seasoned';

export { DEFAULT_SERVER_URL, DEV_SERVER_URL };

export const DEFAULT_SETTINGS: Settings = {
  backendUrl: DEFAULT_SERVER_URL,
  units: defaultUnits(),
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
  const saved = { ...DEFAULT_SETTINGS, ...(await read<Partial<Settings>>(KEYS.settings)) };
  // A phone that only ever had the old development default moves to this build's server.
  if (saved.backendUrl === DEV_SERVER_URL) saved.backendUrl = DEFAULT_SERVER_URL;
  return saved;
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

const ALERTS_OFF_KEY = 'tidecut:alertsOff';

/** Saved beaches the user turned storm alerts off for (alerts are on by default). */
export async function loadAlertsOff(): Promise<string[]> {
  const ids = await read<unknown>(ALERTS_OFF_KEY);
  return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
}
export const saveAlertsOff = (ids: string[]) => write(ALERTS_OFF_KEY, ids);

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

// Before accounts, the phone made a random device ID (stored under DEVICE_KEY) and the
// server kept its data under it. See readLegacyDeviceId below.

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

// ---- accounts -----------------------------------------------------------------------

/** This phone's device ID from before accounts, if it ever made one (never creates one). */
export async function readLegacyDeviceId(): Promise<string | null> {
  const id = await read<string>(DEVICE_KEY);
  return typeof id === 'string' && id.length >= 8 ? id : null;
}

const SAVED_UPDATED_KEY = 'tidecut:savedUpdatedAt';

/** When the saved-beach list last changed on this phone (for syncing with the account). */
export async function loadSavedUpdatedAt(): Promise<string | null> {
  const v = await read<string>(SAVED_UPDATED_KEY);
  return typeof v === 'string' ? v : null;
}
export const saveSavedUpdatedAt = (at: string | null) =>
  at ? write(SAVED_UPDATED_KEY, at) : AsyncStorage.removeItem(SAVED_UPDATED_KEY).catch(() => {});

export const replaceScans = (list: SavedScan[]) => write(SCANS_KEY, list.slice(0, MAX_SAVED_SCANS));

/**
 * Forget everything that belongs to the signed-in account (after signing out or deleting
 * it), so the next account starts clean. Settings and downloaded forecasts are kept.
 */
export async function clearAccountData(): Promise<void> {
  await AsyncStorage.multiRemove([
    FINDS_KEY, SCANS_KEY, KEYS.saved, 'tidecut:savedInfo', 'tidecut:facing', SAVED_UPDATED_KEY, 'tidecut:alertsOff',
    'tidecut:pro', DEVICE_KEY,
  ]).catch(() => {});
}
