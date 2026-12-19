import type { BestWindow } from './forecast';
import type { Find } from './finds/types';
import { beachCardData, findCardData, findTitle, shareMessage } from './share';

const find: Find = {
  id: 'f1', kind: 'find', foundAt: '2026-12-19T15:30:00Z', latitude: 27.638612, longitude: -80.356123,
  accuracyM: 5, beachId: 'vero', depthIn: 6, detectorReading: '78', notes: '1964 silver quarter\nnear the cut',
  photoFile: null, updatedAt: '2026-12-19T15:31:00Z', sync: { data: 'synced', photo: 'none' },
  conditions: { score: 8, low_time: null, hours_from_low: 0.5, tide_ft: 0.4, surf_peak_ft: 7, surf_ft: 3, wind_mph: 10 },
};

it('titles a find from the first line of its notes', () => {
  expect(findTitle(find)).toBe('1964 silver quarter');
  expect(findTitle({ notes: null, kind: 'find' })).toBe('Beach find');
  expect(findTitle({ notes: '\n  \n', kind: 'spot' })).toBe('A marked spot');
  expect(findTitle({ notes: 'x'.repeat(80), kind: 'find' })).toHaveLength(58);
});

it('leaves exact location off a find card unless asked', () => {
  const d = findCardData(find, 'Vero Beach, FL', 'ft', false);
  expect(d).toMatchObject({ title: '1964 silver quarter', beach: 'Vero Beach, FL', depth: '6 in', score: 8, location: null });
  expect(findCardData(find, null, 'ft', true).location).toBe('27.6386, -80.3561');
  expect(findCardData({ ...find, conditions: undefined }, null, 'm', false)).toMatchObject({ score: null, depth: '15 cm' });
  expect(shareMessage('find', d)).toMatch(/^1964 silver quarter at Vero Beach, FL, .+\. Found with Tidecut\.$/);
});

it('describes a beach’s best window on its own clock', () => {
  const t = Date.UTC(2026, 11, 23, 23, 5); // 3:05 PM in Los Angeles
  const best: BestWindow = {
    low: { time: '2026-12-23T23:05:00Z', height_ft: -1.77, score: 9,
      reasons: ['+1: One of the lowest low tides this week.', '+3: Big surf in the past 72 hours.', '-1: Windy.'] },
    start: t - 2 * 3600_000, end: t + 2 * 3600_000, daylight: true,
  };
  const d = beachCardData('Huntington Beach, CA', best, 'ft', 'America/Los_Angeles', 'PST');
  expect(d.score).toBe(9);
  expect(d.day).toMatch(/Wed, Dec 23/);
  expect(d.window).toMatch(/^1:05\sPM – 5:05\sPM PST$/);
  expect(d.low).toMatch(/Low tide 3:05\sPM, -1\.8 ft/);
  expect(d.reason).toBe('Big surf in the past 72 hours.');
  expect(shareMessage('beach', d)).toMatch(/Huntington Beach, CA.*score 9\/10/);
});
