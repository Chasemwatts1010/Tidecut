// Find values in the phone's own currency. Estimates are made in US dollars; the server passes on
// daily exchange rates (GET /rates), which are kept on the phone so values still convert offline.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

import { useAppState } from './AppState';
import { normalizeBaseUrl } from './api';
import { deviceCurrency } from './locale';
import type { ValueRange } from './valuation';

export interface Rates { rates: Record<string, number>; updated: string }

const KEY = 'tidecut:rates';
const REFRESH_MS = 12 * 3600 * 1000;

let current: Rates | null = null;
let fetchedAt = 0;
let inFlight: Promise<void> | null = null;
const listeners = new Set<(r: Rates | null) => void>();

function publish(r: Rates) {
  current = r;
  listeners.forEach((fn) => fn(r));
}

async function loadSaved(): Promise<void> {
  if (current) return;
  try {
    const raw = await AsyncStorage.getItem(KEY);
    if (raw && !current) publish(JSON.parse(raw) as Rates);
  } catch {}
}

/** Get today's rates (at most twice a day); keep the saved ones if the server can't be reached. */
export function refreshRates(baseUrl: string): Promise<void> {
  if (inFlight) return inFlight;
  if (Date.now() - fetchedAt < REFRESH_MS && current) return Promise.resolve();
  inFlight = (async () => {
    await loadSaved();
    const base = normalizeBaseUrl(baseUrl);
    if (!base) return;
    try {
      const res = await fetch(`${base}/rates`);
      if (!res.ok) return;
      const body = await res.json();
      if (body && typeof body.rates === 'object') {
        const r: Rates = { rates: body.rates, updated: String(body.updated ?? '') };
        fetchedAt = Date.now();
        publish(r);
        AsyncStorage.setItem(KEY, JSON.stringify(r)).catch(() => {});
      }
    } catch {}
  })().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** "€4.60", "¥760", "$5". Amounts under 1 keep cents; others are rounded to whole units. */
export function formatMoney(usd: number, currency = 'USD', rate = 1, locale?: string): string {
  const n = usd * rate;
  const small = n > 0 && n < 1;
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency', currency,
      minimumFractionDigits: small ? 2 : 0, maximumFractionDigits: small ? 2 : 0,
    }).format(n);
  } catch {
    return `${small ? n.toFixed(2) : Math.round(n).toLocaleString()} ${currency}`;
  }
}

/** "€5–€8", or a single amount when both ends round the same. */
export function formatMoneyRange(v: ValueRange, currency = 'USD', rate = 1, locale?: string): string {
  const a = formatMoney(v.low, currency, rate, locale);
  const b = formatMoney(v.high, currency, rate, locale);
  return a === b ? a : `${a}–${b}`;
}

/** The currency to show and its rate: the phone's own if a rate is known, else US dollars. */
export function pickCurrency(rates: Rates | null, wanted: string | null): { currency: string; rate: number } {
  const code = wanted?.toUpperCase();
  const rate = code ? rates?.rates[code] : undefined;
  return code && typeof rate === 'number' && rate > 0 ? { currency: code, rate } : { currency: 'USD', rate: 1 };
}

/** Formatters for find values in the phone's currency. */
export function useMoney() {
  const { settings } = useAppState();
  const [rates, setRates] = useState<Rates | null>(current);
  useEffect(() => {
    listeners.add(setRates);
    refreshRates(settings.backendUrl);
    return () => {
      listeners.delete(setRates);
    };
  }, [settings.backendUrl]);
  const { currency, rate } = pickCurrency(rates, deviceCurrency());
  return {
    currency,
    converted: currency !== 'USD',
    money: (usd: number) => formatMoney(usd, currency, rate),
    range: (v: ValueRange) => formatMoneyRange(v, currency, rate),
  };
}
