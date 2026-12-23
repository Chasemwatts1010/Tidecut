// What the phone tells us about where its owner is: units, currency, and where the map should start.

import { getLocales } from 'expo-localization';

import type { Units } from './forecast';

function firstLocale() {
  try {
    return getLocales()[0] ?? null;
  } catch {
    return null;
  }
}

/** The phone's region, e.g. "US", "FR", "AU". Null if unknown. */
export function deviceRegion(): string | null {
  return firstLocale()?.regionCode?.toUpperCase() ?? null;
}

/** Feet in the US (and the few places that still use them for tides), meters everywhere else. */
export function defaultUnits(): Units {
  const l = firstLocale();
  if (l?.measurementSystem) return l.measurementSystem === 'metric' ? 'm' : 'ft';
  return unitsForRegion(l?.regionCode ?? null);
}

export function unitsForRegion(region: string | null): Units {
  return !region || ['US', 'LR', 'MM', 'PR', 'GU', 'VI', 'AS', 'MP'].includes(region.toUpperCase()) ? 'ft' : 'm';
}

/** The phone's currency code, e.g. "EUR". Null if unknown. */
export function deviceCurrency(): string | null {
  return firstLocale()?.currencyCode?.toUpperCase() ?? null;
}

type Region = { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number };

// Rough centers of countries' coasts, for the first view of the map before any beach is saved.
const CENTERS: Record<string, [number, number, number]> = {
  US: [37.5, -96, 30], CA: [50, -95, 40], MX: [23, -102, 20], BR: [-14, -48, 30], AR: [-38, -62, 25],
  CL: [-33, -71, 25], PE: [-10, -77, 15], CO: [7, -75, 15], GB: [54.5, -3, 10], IE: [53.3, -8, 5],
  FR: [46.5, 2, 10], ES: [40, -3.7, 10], PT: [39.5, -8.5, 6], IT: [42, 12.5, 10], DE: [52, 9, 8],
  NL: [52.2, 5, 4], BE: [50.8, 4.3, 3], DK: [56, 10, 5], NO: [63, 10, 15], SE: [60, 15, 12],
  FI: [62, 25, 10], PL: [53, 19, 7], GR: [38.5, 23.5, 8], TR: [39, 34, 12], HR: [44.5, 16, 5],
  AU: [-27, 134, 35], NZ: [-41, 173, 12], JP: [36, 138, 15], KR: [36, 128, 6], CN: [32, 117, 25],
  TW: [23.7, 121, 4], PH: [12, 122, 15], ID: [-2, 118, 30], MY: [4, 109, 15], TH: [13, 101, 12],
  VN: [16, 107, 15], SG: [1.35, 103.8, 1], IN: [20, 78, 25], AE: [24.5, 54.5, 5], SA: [24, 45, 20],
  IL: [31.5, 34.9, 4], EG: [27, 30, 15], ZA: [-30, 25, 15], NG: [8, 6, 12], KE: [-1, 38, 10],
  MA: [32, -6, 10], RU: [60, 60, 60], UA: [48.5, 31, 12], RO: [45.9, 25, 8], CZ: [49.8, 15.5, 4],
  HU: [47.2, 19.5, 4], SK: [48.7, 19.7, 3], CH: [46.8, 8.2, 3], AT: [47.5, 14.5, 4], IS: [65, -18, 6],
  PR: [18.2, -66.5, 2], GU: [13.45, 144.8, 1], CU: [21.5, -79, 8], DO: [18.8, -70.2, 3], JM: [18.1, -77.3, 2],
};

/** Where the map should open when there's nothing saved yet: the phone's own country, else the world. */
export function homeRegion(region: string | null = deviceRegion()): Region {
  const c = region ? CENTERS[region.toUpperCase()] : undefined;
  if (!c) return { latitude: 20, longitude: 0, latitudeDelta: 120, longitudeDelta: 160 };
  return { latitude: c[0], longitude: c[1], latitudeDelta: c[2], longitudeDelta: c[2] * 1.6 };
}
