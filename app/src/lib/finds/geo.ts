// Distance and unit helpers for the finds log.

import type { Units } from '../forecast';

export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** The closest beach within `maxKm`, or null. */
export function nearestBeach<B extends { id: string; latitude: number; longitude: number }>(
  lat: number, lon: number, beaches: B[], maxKm = 10,
): B | null {
  let best: B | null = null;
  let bestKm = Infinity;
  for (const b of beaches) {
    const km = distanceKm(lat, lon, b.latitude, b.longitude);
    if (km < bestKm) {
      best = b;
      bestKm = km;
    }
  }
  return bestKm <= maxKm ? best : null;
}

const CM_PER_IN = 2.54;

/** Parse what the user typed (inches in ft mode, centimetres in m mode) into inches. */
export function parseDepth(text: string, units: Units): number | null | 'invalid' {
  const t = text.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0) return 'invalid';
  const inches = units === 'ft' ? n : n / CM_PER_IN;
  return inches > 200 ? 'invalid' : Math.round(inches * 10) / 10;
}

export function formatDepth(inches: number, units: Units): string {
  return units === 'ft' ? `${inches.toFixed(inches % 1 ? 1 : 0)} in` : `${Math.round(inches * CM_PER_IN)} cm`;
}

export function formatAccuracy(m: number | null, units: Units): string {
  if (m === null) return 'accuracy unknown';
  return units === 'ft' ? `±${Math.round(m * 3.28084)} ft` : `±${Math.round(m)} m`;
}
