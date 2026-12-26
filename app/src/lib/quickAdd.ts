// Adding a map beach to Tidecut in one tap: the nearest tide source and the coast's own direction,
// as the add-beach screen would pick them. Null when the spot needs the full screen (no station,
// outside coverage, or a direction to set by hand).

import { addBeachRemote, lookupSpot } from './api';
import type { SavedBeachInfo } from './storage';

export async function quickAddBeach(
  baseUrl: string, token: string, b: { name: string; latitude: number; longitude: number },
): Promise<SavedBeachInfo | null> {
  const spot = await lookupSpot(baseUrl, b.latitude, b.longitude);
  if (spot.existing && spot.existing.distance_mi < 0.3) {
    return { id: spot.existing.id, name: spot.existing.name, latitude: b.latitude, longitude: b.longitude };
  }
  const station = spot.stations[0];
  if (!spot.in_coverage || !station || !spot.facing) return null;
  const { beach } = await addBeachRemote(baseUrl, token, {
    name: b.name, latitude: b.latitude, longitude: b.longitude,
    noaa_station: station.id, facing_deg: Math.round(spot.facing.deg) % 360,
  });
  return { id: beach.id, name: beach.name, latitude: beach.latitude, longitude: beach.longitude };
}
