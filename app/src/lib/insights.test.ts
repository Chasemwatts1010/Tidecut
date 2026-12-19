import type { Find, FindConditions } from './finds/types';
import { computeInsights, lowTideOffset } from './insights';

let n = 0;
function find(beachId: string | null, c: Partial<FindConditions> | null, kind: Find['kind'] = 'find'): Find {
  n++;
  return {
    id: `id-${n}`, kind, foundAt: '2026-12-10T15:00:00Z', latitude: 27, longitude: -80, accuracyM: null, beachId,
    depthIn: null, detectorReading: null, notes: null, photoFile: null, updatedAt: '2026-12-10T15:00:00Z',
    sync: { data: 'synced', photo: 'none' },
    conditions: c ? { score: null, low_time: null, hours_from_low: null, tide_ft: null, surf_peak_ft: null,
      surf_ft: null, wind_mph: null, ...c } : null,
  };
}
const names = (id: string) => ({ vero: 'Vero Beach', palm: 'Palm Beach' } as Record<string, string>)[id];

it('waits for 5 finds, not counting marked spots', () => {
  const four = [1, 2, 3, 4].map(() => find('vero', { score: 8 }));
  expect(computeInsights([...four, find('vero', null, 'spot')], names)).toEqual({ ready: false, finds: 4, needed: 1 });
});

it('summarises when finds happen', () => {
  const list = [
    ...Array.from({ length: 6 }, () => find('vero', { score: 8, hours_from_low: 0.5, surf_peak_ft: 7 })),
    find('vero', { score: 9, hours_from_low: 3 }),        // high score but far from low
    find('palm', { score: 7, hours_from_low: -1 }),
    find('palm', { score: 4, hours_from_low: 0 }),
    find('palm', { score: 3, hours_from_low: 1.5 }),
    find(null, null),                                      // no conditions known
  ];
  const r = computeInsights(list, names);
  if (!r.ready) throw new Error('should be ready');
  expect(r.finds).toBe(11);
  expect(r.known).toBe(10);
  // 8+ near low: 6 of 10 (at least half), so the threshold is 8.
  expect(r.headline).toBe('6 of your 10 finds were at scores of 8+ within 2 hours of low tide.');
  expect(r.byScore).toEqual([0, 0, 1, 1, 0, 0, 1, 6, 1, 0]);
  expect(r.beaches.map((b) => [b.name, b.finds, b.avgScore])).toEqual([
    ['Vero Beach', 7, 8.1], ['Palm Beach', 3, 4.7], ['No beach', 1, null]]);
  expect(r.afterBigSurf).toBe(6);
  expect(r.avgHoursFromLow).toBe(0.9);
});

it('falls back to a lower threshold when high scores are rare', () => {
  const list = [5, 5, 6, 3, 2].map((s) => find('vero', { score: s, hours_from_low: 0 }));
  const r = computeInsights(list, names);
  expect(r.ready && r.headline).toBe('3 of your 5 finds were at scores of 5+ within 2 hours of low tide.');
});

it('words the time from low tide', () => {
  expect(lowTideOffset(0.1)).toBe('at low tide');
  expect(lowTideOffset(0.5)).toBe('0.5 h after low tide');
  expect(lowTideOffset(-1.25)).toBe('1.3 h before low tide');
  expect(lowTideOffset(null)).toBeNull();
});
