import { getAlertPrefsRemote, putAlertPrefsRemote } from '../api';
import { beachFromNotification } from './push';
import { DEFAULT_ALERT_PREFS, hourLabel, quietBlocksEvening, quietLabel, stepHour, stepScore } from './prefs';

afterEach(() => jest.restoreAllMocks());

it('words hours and quiet hours', () => {
  expect(hourLabel(0)).toBe('12 AM');
  expect(hourLabel(12)).toBe('12 PM');
  expect(hourLabel(22)).toBe('10 PM');
  expect(quietLabel(DEFAULT_ALERT_PREFS)).toBe('Off');
  expect(quietLabel({ ...DEFAULT_ALERT_PREFS, quiet_start: 22, quiet_end: 7 })).toBe('10 PM – 7 AM');
});

it('keeps the minimum score in range and hours on the clock', () => {
  expect(stepScore(10, 1)).toBe(10);
  expect(stepScore(5, -1)).toBe(5);
  expect(stepScore(8, -1)).toBe(7);
  expect(stepHour(23, 1)).toBe(0);
  expect(stepHour(0, -1)).toBe(23);
});

it('warns when quiet hours cover the whole evening', () => {
  expect(quietBlocksEvening({ ...DEFAULT_ALERT_PREFS, quiet_start: 22, quiet_end: 7 })).toBe(false);
  expect(quietBlocksEvening({ ...DEFAULT_ALERT_PREFS, quiet_start: 16, quiet_end: 23 })).toBe(true);
  expect(quietBlocksEvening({ ...DEFAULT_ALERT_PREFS, quiet_start: 12, quiet_end: 8 })).toBe(true);
  expect(quietBlocksEvening(DEFAULT_ALERT_PREFS)).toBe(false);
});

it('a tapped great-window alert opens its beach', () => {
  expect(beachFromNotification({ type: 'great_window', beachId: 'vero', lowTime: '2026-12-03T15:50:00Z' })).toBe('vero');
});

it('reads and saves the settings on the account', async () => {
  const spy = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) =>
    new Response(init?.body ? String(init.body) : JSON.stringify(DEFAULT_ALERT_PREFS), { status: 200 }));
  expect(await getAlertPrefsRemote('http://x', 'tc')).toEqual(DEFAULT_ALERT_PREFS);
  const next = { ...DEFAULT_ALERT_PREFS, min_score: 7 };
  expect(await putAlertPrefsRemote('http://x', 'tc', next)).toEqual(next);
  const [url, init] = spy.mock.calls[1] as [string, RequestInit];
  expect(url).toBe('http://x/me/alert-prefs');
  expect(init.method).toBe('PUT');
});
