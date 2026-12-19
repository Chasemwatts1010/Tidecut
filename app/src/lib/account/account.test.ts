// Accounts on the phone: merge rules, account API calls, and where the session is kept.

import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  ApiError, createGuest, deleteAccountRemote, putSavedBeachesRemote, setUnauthorizedHandler, signInWithAppleRemote,
  listFindsRemote, type RemoteFind, type RemoteScan,
} from '../api';
import type { Find } from '../finds/types';
import type { SavedScan } from '../scanner/types';
import { clearAccountData, loadFinds, readLegacyDeviceId, saveFinds, saveSettings, loadSettings, DEFAULT_SETTINGS } from '../storage';
import { mergeFinds, mergeScans, savedFromRemote, savedSyncDirection, savedToRemote } from './merge';
import { clearSession, loadSession, saveSession } from './session';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockKeychain = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK: 'AFTER_FIRST_UNLOCK',
  getItemAsync: async (k: string) => mockKeychain.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockKeychain.set(k, v),
  deleteItemAsync: async (k: string) => void mockKeychain.delete(k),
}));

beforeEach(async () => {
  await AsyncStorage.clear();
  mockKeychain.clear();
  jest.restoreAllMocks();
  setUnauthorizedHandler(null);
});

// ---- finds -------------------------------------------------------------------------

function local(id: string, over: Partial<Find> = {}, sync: Partial<Find['sync']> = {}): Find {
  return {
    id, kind: 'find', foundAt: '2026-12-01T10:00:00Z', latitude: 1, longitude: 2, accuracyM: null, beachId: null,
    depthIn: null, detectorReading: null, notes: 'phone', photoFile: null, updatedAt: '2026-12-01T10:00:00Z',
    ...over, sync: { data: 'synced', photo: 'none', ...sync },
  };
}

function remote(id: string, over: Partial<RemoteFind> = {}): RemoteFind {
  return {
    id, kind: 'find', found_at: '2026-12-01T10:00:00Z', latitude: 1, longitude: 2, accuracy_m: null, beach_id: null,
    depth_in: null, detector_reading: null, notes: 'server', updated_at: '2026-12-01T10:00:00Z', has_photo: false, ...over,
  };
}

describe('merging finds with the account', () => {
  it('adds the account’s finds and lists photos to download', () => {
    const { list, download } = mergeFinds([], [remote('a', { has_photo: true }), remote('b')]);
    expect(list.map((f) => f.id).sort()).toEqual(['a', 'b']);
    expect(list.find((f) => f.id === 'a')?.sync).toMatchObject({ data: 'synced', photo: 'synced' });
    expect(download).toEqual(['a']);
  });

  it('takes the conditions the server worked out, even when the phone’s copy wins', () => {
    const conditions = { score: 8, low_time: '2026-12-01T09:30:00Z', hours_from_low: 0.5, tide_ft: 0.4,
      surf_peak_ft: 7, surf_ft: 3, wind_mph: 10 };
    const { list } = mergeFinds([local('a')], [remote('a', { conditions })]);
    expect(list[0].notes).toBe('phone');
    expect(list[0].conditions).toEqual(conditions);
    // An older server sends none: what the phone had stays.
    const kept = mergeFinds([local('b', { conditions })], [remote('b')]).list[0];
    expect(kept.conditions).toEqual(conditions);
  });

  it('keeps changes that haven’t uploaded yet, even if the account’s copy is newer', () => {
    const l = local('a', { notes: 'edited offline' }, { data: 'pending' });
    const { list } = mergeFinds([l], [remote('a', { updated_at: '2026-12-02T00:00:00Z' })]);
    expect(list[0].notes).toBe('edited offline');
  });

  it('takes the newer copy otherwise, keeping the photo already on the phone', () => {
    const l = local('a', { photoFile: 'a.jpg' }, { photo: 'synced' });
    const { list, download } = mergeFinds([l], [remote('a', { notes: 'edited on iPad', updated_at: '2026-12-02T00:00:00Z', has_photo: true })]);
    expect(list[0].notes).toBe('edited on iPad');
    expect(list[0].photoFile).toBe('a.jpg');
    expect(download).toEqual([]);
  });

  it('drops a synced find that was deleted on another phone, but not one waiting to upload', () => {
    const { list } = mergeFinds([local('gone'), local('new', {}, { data: 'pending' })], []);
    expect(list.map((f) => f.id)).toEqual(['new']);
  });
});

// ---- saved beaches ----------------------------------------------------------------

describe('syncing saved beaches', () => {
  it('converts both ways, keeping save order and the user’s own facing', () => {
    const local = {
      saved: ['b', 'a'],
      savedInfo: { a: { id: 'a', name: 'A', latitude: 1, longitude: 2 }, b: { id: 'b', name: 'B', latitude: 3, longitude: 4 } },
      facing: { a: 95, other: 10 },
      updatedAt: '2026-12-01T00:00:00Z',
    };
    const out = savedToRemote(local);
    expect(out).toEqual([
      { id: 'b', name: 'B', latitude: 3, longitude: 4, facing_deg: null, storm_alerts: true },
      { id: 'a', name: 'A', latitude: 1, longitude: 2, facing_deg: 95, storm_alerts: true },
    ]);
    const back = savedFromRemote(out, local.facing);
    expect(back.saved).toEqual(['b', 'a']);
    expect(back.facing).toEqual({ a: 95, other: 10 }); // facing of an unsaved beach stays
  });

  it('fills in beaches saved before names were stored, from the featured list', () => {
    const local = { saved: ['vero'], savedInfo: {}, facing: {}, updatedAt: null };
    expect(savedToRemote(local)).toEqual([]);
    expect(savedToRemote(local, [{ id: 'vero', name: 'Vero Beach', latitude: 27.6, longitude: -80.3 }]))
      .toEqual([{ id: 'vero', name: 'Vero Beach', latitude: 27.6, longitude: -80.3, facing_deg: null, storm_alerts: true }]);
  });

  it('carries each beach’s storm alerts switch both ways (on unless turned off)', () => {
    const local = {
      saved: ['a', 'b'],
      savedInfo: { a: { id: 'a', name: 'A', latitude: 1, longitude: 2 }, b: { id: 'b', name: 'B', latitude: 3, longitude: 4 } },
      facing: {}, alertsOff: ['b'], updatedAt: null,
    };
    const out = savedToRemote(local);
    expect(out.map((b) => b.storm_alerts)).toEqual([true, false]);
    expect(savedFromRemote(out, {}).alertsOff).toEqual(['b']);
    // An older server doesn't send the field: alerts stay on.
    expect(savedFromRemote([{ id: 'a', name: 'A', latitude: 1, longitude: 2, facing_deg: null }], {}).alertsOff).toEqual([]);
  });

  it('syncs toward the newer side', () => {
    expect(savedSyncDirection(null, null)).toBe('none');
    expect(savedSyncDirection(null, '2026-12-01T00:00:00Z')).toBe('pull');
    expect(savedSyncDirection('2026-12-01T00:00:00Z', null)).toBe('push');
    expect(savedSyncDirection('2026-12-02T00:00:00Z', '2026-12-01T00:00:00Z')).toBe('push');
    expect(savedSyncDirection('2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z')).toBe('pull');
    expect(savedSyncDirection('2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z')).toBe('none');
  });
});

// ---- scans --------------------------------------------------------------------------

describe('merging scan history', () => {
  const result = { category: 'coin' } as SavedScan['result'];
  const phoneScan = (id: string, at: string): SavedScan => ({ id, at, findId: null, context: {}, result, thumb: null, photoCount: 1 });
  const serverScan = (id: string, at: string): RemoteScan => ({ id, at, find_id: null, context: {}, result, thumb: null, photo_count: 1 });

  it('keeps the account’s scans and uploads ones only on this phone', () => {
    const { list, upload } = mergeScans(
      [phoneScan('old', '2026-11-01T00:00:00Z'), phoneScan('both', '2026-11-20T00:00:00Z')],
      [serverScan('both', '2026-11-20T00:00:00Z'), serverScan('ipad', '2026-12-01T00:00:00Z')],
    );
    expect(list.map((s) => s.id)).toEqual(['ipad', 'both', 'old']);
    expect(upload.map((s) => s.id)).toEqual(['old']);
  });
});

// ---- API ------------------------------------------------------------------------------

function recordFetch(reply: unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(reply), { status });
  });
  return calls;
}

const USER = { id: 'u1', kind: 'guest' as const, email: null, created_at: '2026-12-01T00:00:00Z' };

describe('account API', () => {
  it('starts a guest, passing the old device ID when there is one', async () => {
    const calls = recordFetch({ token: 'tc_x', user: USER });
    await createGuest('http://x', 'device-aaaa-1111');
    expect(calls[0].url).toBe('http://x/auth/guest');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ legacy_device_id: 'device-aaaa-1111' });
    await createGuest('http://x', null);
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({});
  });

  it('signs in with Apple as the guest, so the guest’s data is kept', async () => {
    const calls = recordFetch({ token: 'tc_new', user: { ...USER, kind: 'apple' }, merged_guest: false });
    const r = await signInWithAppleRemote('http://x', 'tc_guest', { identity_token: 'eyJ.a.b', authorization_code: 'c1' });
    expect(r.token).toBe('tc_new');
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer tc_guest');
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ identity_token: 'eyJ.a.b', authorization_code: 'c1' });
  });

  it('reports an expired session, but not a refused Apple token', async () => {
    const onUnauthorized = jest.fn();
    setUnauthorizedHandler(onUnauthorized);
    recordFetch({ detail: 'Sign in with Apple failed: identity token has expired' }, 401);
    await expect(signInWithAppleRemote('http://x', 'tc_guest', { identity_token: 'eyJ.a.b' })).rejects.toThrow(/expired/);
    expect(onUnauthorized).not.toHaveBeenCalled();
    await expect(listFindsRemote('http://x', 'tc_old')).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('deletes the account, and says so when it fails', async () => {
    const calls = recordFetch({ deleted: true });
    await deleteAccountRemote('http://x', 'tc_x');
    expect(calls[0]).toMatchObject({ url: 'http://x/me', init: { method: 'DELETE' } });
    jest.restoreAllMocks();
    recordFetch({ detail: 'boom' }, 500);
    await expect(deleteAccountRemote('http://x', 'tc_x')).rejects.toThrow(/500/);
  });

  it('uploads the saved-beach list with when it changed', async () => {
    const calls = recordFetch({ beaches: [], updated_at: '2026-12-01T00:00:00Z', accepted: true });
    await putSavedBeachesRemote('http://x', 'tc_x', [{ id: 'a', name: 'A', latitude: 1, longitude: 2, facing_deg: null }], '2026-12-01T00:00:00Z');
    expect(calls[0].init?.method).toBe('PUT');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({
      beaches: [{ id: 'a', name: 'A', latitude: 1, longitude: 2, facing_deg: null }], updated_at: '2026-12-01T00:00:00Z',
    });
  });
});

// ---- on the phone ----------------------------------------------------------------------

describe('session and account data on the phone', () => {
  it('keeps the session in the Keychain, not in ordinary storage', async () => {
    await saveSession({ token: 'tc_secret', user: USER });
    expect(await loadSession()).toEqual({ token: 'tc_secret', user: USER });
    expect(JSON.stringify(await AsyncStorage.multiGet(await AsyncStorage.getAllKeys()))).not.toContain('tc_secret');
    await clearSession();
    expect(await loadSession()).toBeNull();
  });

  it('clears the account’s data but keeps settings', async () => {
    await saveFinds([local('a')]);
    await AsyncStorage.setItem('tidecut:device', JSON.stringify('device-aaaa-1111'));
    await saveSettings({ ...DEFAULT_SETTINGS, units: 'm' });
    await clearAccountData();
    expect(await loadFinds()).toEqual([]);
    expect(await readLegacyDeviceId()).toBeNull();
    expect((await loadSettings()).units).toBe('m');
  });
});
