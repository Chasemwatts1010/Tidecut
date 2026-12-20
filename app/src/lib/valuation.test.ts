import type { Find } from './finds/types';
import type { SavedScan, ScanResult } from './scanner/types';
import { collectionValue, formatRange, formatUsd, latestScanByFind, parseValueText, scanValue } from './valuation';

const base: ScanResult = {
  category: 'coin', identification: '1964 quarter', details: '', likely_age: '1964', likely_material: 'silver',
  confidence: 'high', alternatives: [], value_estimate: '$5-8', cleaning_advice: '', safety_alert: null,
  legal_note: null, better_photo_tips: '',
};
const scan = (id: string, findId: string | null, at: string, result: Partial<ScanResult>): SavedScan =>
  ({ id, at, findId, context: {}, result: { ...base, ...result }, thumb: null, photoCount: 1 });
const find = (id: string, kind: 'find' | 'spot' = 'find') => ({ id, kind } as Find);

describe('parseValueText', () => {
  it('reads common ways of writing a range', () => {
    expect(parseValueText('$5-8 for silver content')).toEqual({ low: 5, high: 8 });
    expect(parseValueText('About $1,200 – $1,500 depending on condition')).toEqual({ low: 1200, high: 1500 });
    expect(parseValueText('$20 to $40')).toEqual({ low: 20, high: 40 });
    expect(parseValueText('roughly $25')).toEqual({ low: 25, high: 25 });
    expect(parseValueText('$0.25 face value')).toEqual({ low: 0.25, high: 0.25 });
    expect(parseValueText('$2k-3k')).toEqual({ low: 2000, high: 3000 });
  });
  it('gives up without a dollar amount', () => {
    expect(parseValueText('not enough information')).toBeNull();
    expect(parseValueText('')).toBeNull();
    expect(parseValueText(null)).toBeNull();
  });
});

describe('scanValue', () => {
  it('prefers the numbers, and orders them', () => {
    expect(scanValue({ ...base, value_low_usd: 9, value_high_usd: 4 })).toEqual({ low: 4, high: 9 });
    expect(scanValue({ ...base, value_low_usd: 3, value_high_usd: null })).toEqual({ low: 3, high: 3 });
  });
  it('falls back to the text, and counts trash as worth nothing', () => {
    expect(scanValue(base)).toEqual({ low: 5, high: 8 });
    expect(scanValue({ ...base, category: 'modern trash', value_estimate: 'none' })).toEqual({ low: 0, high: 0 });
    expect(scanValue({ ...base, value_estimate: 'needs an appraisal' })).toBeNull();
  });
});

describe('collectionValue', () => {
  it('adds up each find’s latest priced scan and skips spots', () => {
    const scans = [
      scan('a', 'f1', '2026-12-01T00:00:00Z', { value_estimate: '$1' }),
      scan('b', 'f1', '2026-12-05T00:00:00Z', { value_low_usd: 5, value_high_usd: 8 }),
      scan('c', 'f2', '2026-12-02T00:00:00Z', { value_estimate: '$100-$150' }),
      scan('d', 'f3', '2026-12-02T00:00:00Z', { value_estimate: 'unknown' }),
      scan('e', null, '2026-12-02T00:00:00Z', { value_estimate: '$999' }),
    ];
    expect(latestScanByFind(scans).get('f1')?.id).toBe('b');
    expect(collectionValue([find('f1'), find('f2'), find('f3'), find('f4'), find('s1', 'spot')], scans))
      .toEqual({ low: 105, high: 158, valued: 2, total: 4 });
  });
});

describe('formatting', () => {
  it('formats dollars and ranges', () => {
    expect(formatUsd(1250)).toBe('$1,250');
    expect(formatUsd(0.25)).toBe('$0.25');
    expect(formatUsd(0)).toBe('$0');
    expect(formatUsd(12_400)).toBe('$12k');
    expect(formatRange({ low: 5, high: 8 })).toBe('$5–$8');
    expect(formatRange({ low: 20, high: 20 })).toBe('$20');
  });
});
