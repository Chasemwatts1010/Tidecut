// Offline cache and API error handling.

import AsyncStorage from '@react-native-async-storage/async-storage';

import { ApiError, fetchSnapshot, normalizeBaseUrl } from './api';
import {
  DEFAULT_SETTINGS, clearDownloads, loadSaved, loadSettings, loadSnapshot, saveSaved, saveSettings,
  saveSnapshot,
} from './storage';
import type { BeachSnapshot } from './types';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const snapshot = (id: string): BeachSnapshot => ({
  beachId: id,
  downloadedAt: '2026-12-01T10:00:00.000Z',
  detail: { beach: { id } } as any,
  scores: { low_tides: [] } as any,
});

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

describe('storage', () => {
  it('round-trips a forecast snapshot', async () => {
    await saveSnapshot(snapshot('vero'));
    expect(await loadSnapshot('vero')).toEqual(snapshot('vero'));
    expect(await loadSnapshot('other')).toBeNull();
  });

  it('ignores corrupt or incomplete cache entries instead of crashing', async () => {
    await AsyncStorage.setItem('tidecut:snapshot:bad', '{not json');
    await AsyncStorage.setItem('tidecut:snapshot:half', JSON.stringify({ beachId: 'half' }));
    expect(await loadSnapshot('bad')).toBeNull();
    expect(await loadSnapshot('half')).toBeNull();
  });

  it('fills in missing settings with defaults', async () => {
    expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
    await AsyncStorage.setItem('tidecut:settings', JSON.stringify({ units: 'm' }));
    expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, units: 'm' });
    await saveSettings({ ...DEFAULT_SETTINGS, daylightOnly: false });
    expect((await loadSettings()).daylightOnly).toBe(false);
  });

  it('saved beaches survive and junk is filtered', async () => {
    await saveSaved(['a', 'b']);
    expect(await loadSaved()).toEqual(['a', 'b']);
    await AsyncStorage.setItem('tidecut:saved', JSON.stringify(['a', 3, null]));
    expect(await loadSaved()).toEqual(['a']);
  });

  it('clearing downloads keeps settings and saved beaches', async () => {
    await saveSnapshot(snapshot('vero'));
    await saveSaved(['vero']);
    await saveSettings({ ...DEFAULT_SETTINGS, units: 'm' });
    await clearDownloads();
    expect(await loadSnapshot('vero')).toBeNull();
    expect(await loadSaved()).toEqual(['vero']);
    expect((await loadSettings()).units).toBe('m');
  });
});

describe('api', () => {
  it('normalizes the backend address', () => {
    expect(normalizeBaseUrl(' 192.168.1.5:8000/ ')).toBe('http://192.168.1.5:8000');
    expect(normalizeBaseUrl('https://tidecut.example.com//')).toBe('https://tidecut.example.com');
    expect(normalizeBaseUrl('')).toBe('');
  });

  it('marks network failures as offline', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'));
    const err = await fetchSnapshot('http://x', 'vero').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.offline).toBe(true);
    expect(err.message).toBe("Can't reach the server at http://x.");
  });

  it('reports server errors with the backend detail', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify({ detail: "unknown beach 'nope'" }), { status: 404 }),
    );
    const err = await fetchSnapshot('http://x', 'nope').catch((e) => e);
    expect(err.offline).toBe(false);
    expect(err.message).toBe("Server error 404: unknown beach 'nope'");
  });

  it('asks for a backend address when none is set', async () => {
    await expect(fetchSnapshot('  ', 'vero')).rejects.toThrow('Set your backend address in Settings.');
  });

  it('downloads detail and scores together, stamped with the download time', async () => {
    const calls: string[] = [];
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: string | URL | Request) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ ok: String(url) }), { status: 200 });
    });
    const s = await fetchSnapshot('http://x', 'vero beach');
    expect(calls.sort()).toEqual([
      'http://x/beaches/vero%20beach/scores',
      'http://x/beaches/vero%20beach?hours_back=6&hours_ahead=180',
    ]);
    expect(Date.parse(s.downloadedAt)).not.toBeNaN();
  });
});

describe('device ID', () => {
  it('is made once, even when several screens ask at the same time on first launch', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { loadDeviceId, resetDeviceIdCache } = require('./storage');
    resetDeviceIdCache();
    let n = 0;
    const make = () => `device-${++n}-abcdef`;
    const ids = await Promise.all([loadDeviceId(make), loadDeviceId(make), loadDeviceId(make)]);
    expect(new Set(ids).size).toBe(1);
    expect(n).toBe(1);
    resetDeviceIdCache();
    expect(await loadDeviceId(make)).toBe(ids[0]); // read back from storage
    expect(n).toBe(1);
  });
});
