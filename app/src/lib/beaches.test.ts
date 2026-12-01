// Adding beaches: the API calls, and what the phone remembers about saved beaches.

import AsyncStorage from '@react-native-async-storage/async-storage';

import { ApiError, addBeachRemote, fetchSnapshot, lookupSpot, searchPlaces } from './api';
import { loadFacing, loadSavedInfo, saveFacing, saveSavedInfo } from './storage';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

function recordFetch(reply: unknown, status = 200) {
  const calls: { url: string; init?: RequestInit }[] = [];
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(reply), { status });
  });
  return calls;
}

describe('adding beaches: API', () => {
  it('searches places through the backend', async () => {
    const calls = recordFetch({ results: [{ name: 'Cocoa Beach' }], attribution: '© OpenStreetMap contributors' });
    const r = await searchPlaces('http://x', '  cocoa beach ');
    expect(calls[0].url).toBe('http://x/geocode?q=cocoa%20beach');
    expect(r.results[0].name).toBe('Cocoa Beach');
  });

  it('looks up a tapped spot with rounded coordinates', async () => {
    const calls = recordFetch({ in_coverage: true, stations: [] });
    await lookupSpot('http://x', 28.123456789, -80.6);
    expect(calls[0].url).toBe('http://x/beaches/lookup?lat=28.12346&lon=-80.60000');
  });

  it('adds a beach as the signed-in account', async () => {
    const calls = recordFetch({ created: true, beach: { id: 'cocoa-beach-pier-abc123' } });
    const r = await addBeachRemote('http://x', 'tc_token', {
      name: 'Cocoa Beach Pier', latitude: 28.32, longitude: -80.6, noaa_station: '8721649', facing_deg: 92,
    });
    expect(r.beach.id).toBe('cocoa-beach-pier-abc123');
    const { url, init } = calls[0];
    expect(url).toBe('http://x/beaches');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tc_token');
    expect(JSON.parse(String(init?.body))).toMatchObject({ noaa_station: '8721649', facing_deg: 92 });
  });

  it('passes the server’s reason on when adding fails', async () => {
    recordFetch({ detail: "There's no NOAA tide station within 100 miles of this spot." }, 422);
    await expect(addBeachRemote('http://x', 'device-1234-abcd', {
      name: 'Inland', latitude: 38.5, longitude: -98, noaa_station: 'x', facing_deg: 0,
    })).rejects.toThrow(/no NOAA tide station within 100 miles/);
  });

  it('downloads a beach with the user’s own facing', async () => {
    const calls = recordFetch({});
    const s = await fetchSnapshot('http://x', 'b1', 271.6);
    expect(calls.map((c) => c.url).sort()).toEqual([
      'http://x/beaches/b1/scores?facing=272',
      'http://x/beaches/b1?hours_back=6&hours_ahead=180&facing=272',
    ]);
    expect(s.facing).toBe(271.6);
  });

  it('is an ApiError marked offline when the server can’t be reached', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'));
    const err = await lookupSpot('http://x', 1, 2).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.offline).toBe(true);
  });
});

describe('adding beaches: storage', () => {
  it('remembers saved beaches’ names and positions, dropping bad entries', async () => {
    await saveSavedInfo({ b1: { id: 'b1', name: 'Cocoa Beach Pier', latitude: 28.32, longitude: -80.6 } });
    await AsyncStorage.setItem('tidecut:savedInfo', JSON.stringify({
      ...JSON.parse((await AsyncStorage.getItem('tidecut:savedInfo'))!),
      broken: { name: 'No position' },
    }));
    expect(await loadSavedInfo()).toEqual({ b1: { id: 'b1', name: 'Cocoa Beach Pier', latitude: 28.32, longitude: -80.6 } });
  });

  it('remembers the user’s own facing per beach, dropping bad values', async () => {
    await saveFacing({ b1: 95 });
    await AsyncStorage.setItem('tidecut:facing', JSON.stringify({ b1: 95, bad: 400, worse: 'east' }));
    expect(await loadFacing()).toEqual({ b1: 95 });
  });

  it('copes with nothing saved yet', async () => {
    expect(await loadSavedInfo()).toEqual({});
    expect(await loadFacing()).toEqual({});
  });
});
