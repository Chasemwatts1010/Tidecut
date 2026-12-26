import { ScanError, scanFind } from '../api';
import type { ScanResult } from './types';

const RESULT: ScanResult = {
  category: 'coin', identification: '1964 Washington quarter', details: 'Date visible', likely_age: '1964',
  likely_material: '90% silver', confidence: 'high', alternatives: [], value_estimate: '$5-8',
  cleaning_advice: 'Rinse only', safety_alert: null, legal_note: null, better_photo_tips: 'Shoot the reverse',
};
const QUOTA = { used: 1, limit: 3, remaining: 2, month: '2026-12', resets_on: '2027-01-01' };
const IMG = [{ media_type: 'image/jpeg' as const, data: 'AAAA' }];

const respond = (status: number, body: unknown) =>
  jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status }));

afterEach(() => jest.restoreAllMocks());

it('sends photos and context as the signed-in account, and returns result + quota', async () => {
  const spy = respond(200, { result: RESULT, quota: QUOTA });
  const out = await scanFind('http://x', 'tc_token', IMG, { region: 'Vero Beach, FL' });
  expect(out).toEqual({ result: RESULT, quota: QUOTA });
  const [url, init] = spy.mock.calls[0] as [string, RequestInit];
  expect(url).toBe('http://x/scan');
  expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tc_token');
  expect(JSON.parse(init.body as string)).toEqual({ images: IMG, context: { region: 'Vero Beach, FL' }, language: 'en' });
});

it('sends the scan’s ID, find and thumbnail so it is saved in the account’s history', async () => {
  const spy = respond(200, { result: RESULT, quota: QUOTA, scan_id: 'abc' });
  await scanFind('http://x', 'tc_token', IMG, {}, { scan_id: 'abc', find_id: 'f1', thumb: 'data:image/jpeg;base64,AA' });
  const body = JSON.parse((spy.mock.calls[0] as [string, RequestInit])[1].body as string);
  expect(body).toMatchObject({ scan_id: 'abc', find_id: 'f1', thumb: 'data:image/jpeg;base64,AA' });
});

it('out of free scans: 402 with the server message and quota', async () => {
  respond(402, { detail: { message: "You've used all 3 free scans this month.", quota: { ...QUOTA, used: 3, remaining: 0 } } });
  const err = await scanFind('http://x', 'dev-123456', IMG, {}).catch((e) => e);
  expect(err).toBeInstanceOf(ScanError);
  expect(err.status).toBe(402);
  expect(err.message).toBe("You've used all 3 free scans this month.");
  expect(err.quota.remaining).toBe(0);
});

it('server-side failure keeps the friendly message and the (unchanged) quota', async () => {
  respond(503, { detail: { message: 'The scanner is busy. Try again in a minute.', quota: { ...QUOTA, used: 0, remaining: 3 } } });
  const err = await scanFind('http://x', 'dev-123456', IMG, {}).catch((e) => e);
  expect(err.message).toBe('The scanner is busy. Try again in a minute.');
  expect(err.quota.used).toBe(0);
  expect(err.offline).toBe(false);
});

it('no signal: offline error asking to retry', async () => {
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Network request failed'));
  const err = await scanFind('http://x', 'dev-123456', IMG, {}).catch((e) => e);
  expect(err.offline).toBe(true);
  expect(err.message).toMatch(/needs a connection/);
});

it('validation errors (422 list) become readable text', async () => {
  respond(422, { detail: [{ msg: 'List should have at most 3 items' }] });
  const err = await scanFind('http://x', 'dev-123456', IMG, {}).catch((e) => e);
  expect(err.message).toBe('List should have at most 3 items');
  expect(err.quota).toBeNull();
});
