import * as Location from 'expo-location';
import { t } from '../i18n';

export interface Position {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
}

export class LocationError extends Error {}

/** Current GPS position, asking permission if needed. Errors are in plain English. */
export async function getPosition(): Promise<Position> {
  const perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') {
    throw new LocationError(t('Location is turned off for Tidecut. Allow it in Settings > Privacy > Location Services.'));
  }
  try {
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new LocationError(t('Couldn’t get a GPS fix. Try again with a clear view of the sky.'))), 20_000),
    );
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      timeout,
    ]);
    return {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracyM: pos.coords.accuracy ?? null,
    };
  } catch (e) {
    if (e instanceof LocationError) throw e;
    throw new LocationError(t('Couldn’t get your location. Check that Location Services is on.'));
  }
}
