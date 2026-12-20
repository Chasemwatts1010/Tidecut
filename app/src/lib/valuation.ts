// What finds could be worth (Tidecut Pro), from the value range of each find's latest scan.
// Newer scans carry the range as numbers; older ones only as text like "$5-8", which is parsed.

import type { Find } from './finds/types';
import type { SavedScan, ScanResult } from './scanner/types';

export interface ValueRange { low: number; high: number }

const AMOUNT = /\$\s*([\d,]+(?:\.\d+)?)\s*(k)?(?:\s*(?:-|–|—|to)\s*\$?\s*([\d,]+(?:\.\d+)?)\s*(k)?)?/i;

/** "$5-8", "$1,200 – $1,500", "about $20", "$0.25 face value" → a range; null if there's no dollar amount. */
export function parseValueText(text: string | null | undefined): ValueRange | null {
  if (!text) return null;
  const m = AMOUNT.exec(text);
  if (!m) return null;
  const num = (s: string, k: boolean) => parseFloat(s.replace(/,/g, '')) * (k ? 1000 : 1);
  const a = num(m[1], !!m[2]);
  const b = m[3] ? num(m[3], !!(m[4] || m[2])) : a;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return { low: Math.min(a, b), high: Math.max(a, b) };
}

/** A scan result's value range, preferring the numbers. */
export function scanValue(r: ScanResult): ValueRange | null {
  const lo = r.value_low_usd;
  const hi = r.value_high_usd;
  if (typeof lo === 'number' || typeof hi === 'number') {
    const a = typeof lo === 'number' ? lo : (hi as number);
    const b = typeof hi === 'number' ? hi : a;
    return { low: Math.min(a, b), high: Math.max(a, b) };
  }
  if (r.category === 'modern trash') return { low: 0, high: 0 };
  return parseValueText(r.value_estimate);
}

/** Each find's most recent scan. */
export function latestScanByFind(scans: readonly SavedScan[]): Map<string, SavedScan> {
  const out = new Map<string, SavedScan>();
  for (const s of scans) {
    if (!s.findId) continue;
    const cur = out.get(s.findId);
    if (!cur || s.at > cur.at) out.set(s.findId, s);
  }
  return out;
}

/** A find's value, from its latest scan. */
export function findValue(findId: string, byFind: Map<string, SavedScan>): ValueRange | null {
  const s = byFind.get(findId);
  return s ? scanValue(s.result) : null;
}

export interface CollectionValue { low: number; high: number; valued: number; total: number }

/** The whole collection: finds (not spots) that have a priced scan, added up. */
export function collectionValue(finds: readonly Find[], scans: readonly SavedScan[]): CollectionValue {
  const byFind = latestScanByFind(scans);
  let low = 0;
  let high = 0;
  let valued = 0;
  let total = 0;
  for (const f of finds) {
    if (f.kind === 'spot') continue;
    total++;
    const v = findValue(f.id, byFind);
    if (v) {
      low += v.low;
      high += v.high;
      valued++;
    }
  }
  return { low, high, valued, total };
}

/** "$5", "$1,250", "$0.25", "$12k" for big numbers. */
export function formatUsd(n: number): string {
  if (n >= 10_000) return `$${Math.round(n / 1000)}k`;
  if (n > 0 && n < 1) return `$${n.toFixed(2)}`;
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

/** "$5–$8", or "$5" when both ends match. */
export function formatRange(v: ValueRange): string {
  const a = formatUsd(v.low);
  const b = formatUsd(v.high);
  return a === b ? a : `${a}–${b}`;
}
