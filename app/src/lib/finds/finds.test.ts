import { ApiError } from '../api';
import { distanceKm, formatDepth, nearestBeach, parseDepth } from './geo';
import { applyUpdate, editFind, needsSync, pendingCount, syncFinds, type SyncDeps, type Update } from './sync';
import type { Find } from './types';

const find = (id: string, over: Partial<Find> = {}): Find => ({
  id,
  kind: 'find',
  foundAt: '2026-12-01T13:00:00.000Z',
  latitude: 27.64,
  longitude: -80.36,
  accuracyM: 5,
  beachId: 'vero',
  depthIn: 6,
  detectorReading: 'VDI 78',
  notes: null,
  photoFile: null,
  updatedAt: '2026-12-01T13:00:00.000Z',
  sync: { data: 'pending', photo: 'none' },
  ...over,
});

/** Runs a sync against fake network calls and applies updates like the app does. */
async function run(list: Find[], deps: Partial<SyncDeps>) {
  let state = list;
  const calls: string[] = [];
  const full: SyncDeps = {
    putFind: async (f) => { calls.push(`put ${f.id}`); },
    putPhoto: async (f) => { calls.push(`photo ${f.id}`); },
    deleteFind: async (id) => { calls.push(`delete ${id}`); },
    now: () => 'NOW',
    ...deps,
  };
  const result = await syncFinds(list, full, (u: Update) => { state = applyUpdate(state, u); });
  return { result, state, calls };
}

const offline = () => Promise.reject(new ApiError("Can't reach the server.", true));
const rejected = () => Promise.reject(new ApiError('Server error 422: latitude out of range'));

describe('syncFinds', () => {
  it('uploads details then photo and marks both synced', async () => {
    const { result, state, calls } = await run(
      [find('a', { photoFile: 'a.jpg', sync: { data: 'pending', photo: 'pending' } })], {});
    expect(calls).toEqual(['put a', 'photo a']);
    expect(state[0].sync).toMatchObject({ data: 'synced', photo: 'synced', lastError: null });
    expect(result).toEqual({ uploaded: 1, failed: 0, offline: false });
    expect(pendingCount(state)).toBe(0);
  });

  it('skips finds that are already synced', async () => {
    const done = find('a', { sync: { data: 'synced', photo: 'synced' } });
    const { calls } = await run([done], {});
    expect(calls).toEqual([]);
    expect(needsSync(done)).toBe(false);
  });

  it('retries only the photo when the details already went up', async () => {
    const { calls } = await run([find('a', { photoFile: 'a.jpg', sync: { data: 'synced', photo: 'pending' } })], {});
    expect(calls).toEqual(['photo a']);
  });

  it('stops at the first network failure and keeps everything pending', async () => {
    const calls: string[] = [];
    const { result, state } = await run([find('a'), find('b')], {
      putFind: (f) => { calls.push(f.id); return offline(); },
    });
    expect(calls).toEqual(['a']); // didn't bother trying b
    expect(result.offline).toBe(true);
    expect(state.every((f) => f.sync.data === 'pending')).toBe(true);
    expect(state[0].sync.lastError).toBe("Can't reach the server.");
  });

  it('records a server rejection and carries on with the others', async () => {
    const { result, state } = await run([find('a'), find('b')], {
      putFind: (f) => (f.id === 'a' ? rejected() : Promise.resolve()),
    });
    expect(result).toEqual({ uploaded: 1, failed: 1, offline: false });
    expect(state[0].sync).toMatchObject({ data: 'pending', lastError: 'Server error 422: latitude out of range' });
    expect(state[1].sync.data).toBe('synced');
  });

  it('keeps the photo pending if its upload fails after the details succeed', async () => {
    const { state } = await run([find('a', { photoFile: 'a.jpg', sync: { data: 'pending', photo: 'pending' } })], {
      putPhoto: offline,
    });
    expect(state[0].sync).toMatchObject({ data: 'synced', photo: 'pending' });
  });

  it('sends deletes and removes the marker once the server confirms', async () => {
    const { calls, state } = await run([find('a', { sync: { data: 'synced', photo: 'none', deleted: true } })], {});
    expect(calls).toEqual(['delete a']);
    expect(state).toEqual([]);
  });

  it('keeps a delete marker when offline', async () => {
    const { state } = await run([find('a', { sync: { data: 'synced', photo: 'none', deleted: true } })], {
      deleteFind: offline,
    });
    expect(state).toHaveLength(1);
    expect(state[0].sync.deleted).toBe(true);
  });

  it('an edit made while uploading stays pending', async () => {
    let state: Find[] = [find('a')];
    await syncFinds(state, {
      putFind: async () => {
        // the user edits the notes while the upload is in flight
        state = state.map((f) => ({ ...f, notes: 'edited', updatedAt: '2026-12-01T14:00:00.000Z' }));
      },
      putPhoto: async () => {},
      deleteFind: async () => {},
    }, (u) => { state = applyUpdate(state, u); });
    expect(state[0].notes).toBe('edited');
    expect(state[0].sync.data).toBe('pending'); // so the edit gets uploaded next time
  });
});

describe('geo helpers', () => {
  const beaches = [
    { id: 'vero', latitude: 27.6386, longitude: -80.3561 },
    { id: 'palm', latitude: 26.7056, longitude: -80.0364 },
  ];

  it('distanceKm is about right', () => {
    expect(distanceKm(27.6386, -80.3561, 26.7056, -80.0364)).toBeCloseTo(108, -1);
  });

  it('nearestBeach picks the closest within range', () => {
    expect(nearestBeach(27.64, -80.355, beaches)?.id).toBe('vero');
    expect(nearestBeach(30, -81, beaches)).toBeNull(); // far from both
  });

  it('parseDepth reads inches or centimetres and stores inches', () => {
    expect(parseDepth('', 'ft')).toBeNull();
    expect(parseDepth('6', 'ft')).toBe(6);
    expect(parseDepth('7,5', 'ft')).toBe(7.5);
    expect(parseDepth('15', 'm')).toBe(5.9);
    expect(parseDepth('-2', 'ft')).toBe('invalid');
    expect(parseDepth('deep', 'ft')).toBe('invalid');
    expect(parseDepth('600', 'm')).toBe('invalid');
  });

  it('formatDepth', () => {
    expect(formatDepth(6, 'ft')).toBe('6 in');
    expect(formatDepth(5.9, 'm')).toBe('15 cm');
  });
});

describe('editFind', () => {
  const cond = { score: 9, low_time: null, hours_from_low: 0.5, tide_ft: -0.4, surf_peak_ft: 7, surf_ft: 3, wind_mph: 8 };
  it('drops the conditions when the time or beach changes', () => {
    const f = find('a', { conditions: cond });
    expect(editFind(f, { beachId: 'sebastian' }, '2026-12-02T00:00:00Z').conditions).toBeNull();
    expect(editFind(f, { foundAt: '2026-12-01T15:00:00.000Z' }, '2026-12-02T00:00:00Z').conditions).toBeNull();
  });
  it('keeps them for other edits, and marks the find for upload', () => {
    const e = editFind(find('a', { conditions: cond }), { notes: 'Silver ring', beachId: 'vero' }, '2026-12-02T00:00:00Z');
    expect(e.conditions).toEqual(cond);
    expect(e.notes).toBe('Silver ring');
    expect(e.sync.data).toBe('pending');
    expect(e.updatedAt).toBe('2026-12-02T00:00:00Z');
  });
});
