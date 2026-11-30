// Small typed wrapper around AsyncStorage. Every read tolerates missing or
// corrupt data so a bad cache entry can never crash the app.

import AsyncStorage from '@react-native-async-storage/async-storage';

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
