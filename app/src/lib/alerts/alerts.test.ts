// Storm alerts on the phone: the paywall lists them, a tap opens the right beach, the phone registers.

import { registerPushTokenRemote } from '../api';
import { PAYWALL_HEADLINE, PRO_FEATURES } from '../pro/plan';
import { beachFromNotification, deviceTimeZone } from './push';

afterEach(() => jest.restoreAllMocks());

it('is on the paywall as a Pro feature, with its own headline', () => {
  expect(PRO_FEATURES.map((f) => f.title)).toContain('Storm alerts');
  expect(PAYWALL_HEADLINE.alerts).toMatch(/storm alerts/i);
});

it('opens the beach a storm alert is about, and ignores other notifications', () => {
  expect(beachFromNotification({ type: 'storm_alert', beachId: 'vero', lowTime: '2026-12-03T22:00:00Z' })).toBe('vero');
  expect(beachFromNotification({ type: 'something_else', beachId: 'vero' })).toBeNull();
  expect(beachFromNotification({ type: 'storm_alert' })).toBeNull();
  expect(beachFromNotification(null)).toBeNull();
});

it('registers the phone’s push token with its time zone', async () => {
  const spy = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{"registered":true}', { status: 200 }));
  await registerPushTokenRemote('http://x', 'tc_token', 'ExponentPushToken[abc123def456]', 'America/New_York');
  const [url, init] = spy.mock.calls[0] as [string, RequestInit];
  expect(url).toBe('http://x/me/push-token');
  expect(init.method).toBe('PUT');
  expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tc_token');
  expect(JSON.parse(String(init.body))).toEqual({ token: 'ExponentPushToken[abc123def456]', timezone: 'America/New_York' });
});

it('knows the phone’s time zone', () => {
  expect(typeof deviceTimeZone()).toBe('string');
});
