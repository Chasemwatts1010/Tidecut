// Apple Maps on iOS (works in Expo Go). Saved beaches get a green pin.
// Beaches found on OpenStreetMap (not in Tidecut yet) get a blue pin; tapping one offers to add it.
// Tapping empty map drops an orange pin, so the user can add a beach there.

import { useRef, type RefObject } from 'react';
import MapView, { Marker, type MapPressEvent, type Region } from 'react-native-maps';
import type { DiscoveredBeach } from '../lib/api';
import { homeRegion } from '../lib/locale';
import { t } from '../lib/i18n';

export interface MapBeach {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
}

export interface BeachMapProps {
  beaches: MapBeach[];
  savedIds: string[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Where the user tapped to add a beach (shown as an orange pin). */
  pending?: { latitude: number; longitude: number } | null;
  onMapPress?: (latitude: number, longitude: number) => void;
  /** Beaches from OpenStreetMap in view that aren't in Tidecut yet. */
  discovered?: DiscoveredBeach[];
  onSelectDiscovered?: (b: DiscoveredBeach) => void;
  onRegionChange?: (r: Region) => void;
  /** Where the map opens. Defaults to fitting `beaches`. */
  initialRegion?: Region;
  mapRef?: RefObject<MapView | null>;
  /** Show the blue dot (only once the user has allowed location). */
  showsUserLocation?: boolean;
}

export function regionFor(beaches: MapBeach[]) {
  if (!beaches.length) {
    return homeRegion(); // the phone's own country
  }
  const lats = beaches.map((b) => b.latitude);
  const lons = beaches.map((b) => b.longitude);
  const [minLat, maxLat, minLon, maxLon] = [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)];
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLon + maxLon) / 2,
    latitudeDelta: Math.max(0.5, (maxLat - minLat) * 1.4),
    longitudeDelta: Math.max(0.5, (maxLon - minLon) * 1.4),
  };
}

export function BeachMap({ beaches, savedIds, selectedId, onSelect, pending, onMapPress, discovered, onSelectDiscovered, onRegionChange, initialRegion, mapRef, showsUserLocation }: BeachMapProps) {
  // iOS can report a pin tap as a map tap too; ignore map taps right after a pin tap.
  const lastPinTap = useRef(0);
  const pressMap = (e: MapPressEvent) => {
    if (!onMapPress || e.nativeEvent.action === 'marker-press' || Date.now() - lastPinTap.current < 400) return;
    onMapPress(e.nativeEvent.coordinate.latitude, e.nativeEvent.coordinate.longitude);
  };
  return (
    <MapView ref={mapRef} style={{ flex: 1 }} initialRegion={initialRegion ?? regionFor(beaches)} showsUserLocation={!!showsUserLocation} onPress={pressMap}
      onRegionChangeComplete={(r) => onRegionChange?.(r)}>
      {(discovered ?? []).map((b) => (
        <Marker
          key={b.id}
          coordinate={{ latitude: b.latitude, longitude: b.longitude }}
          title={b.name}
          pinColor="#2f8fd8"
          onPress={() => {
            lastPinTap.current = Date.now();
            onSelectDiscovered?.(b);
          }}
        />
      ))}
      {beaches.map((b) => (
        <Marker
          key={`${b.id}-${savedIds.includes(b.id)}-${selectedId === b.id}`}
          coordinate={{ latitude: b.latitude, longitude: b.longitude }}
          title={b.name}
          description={savedIds.includes(b.id) ? 'Saved' : t('Tap to see options below')}
          pinColor={savedIds.includes(b.id) ? 'green' : selectedId === b.id ? 'orange' : 'red'}
          onPress={() => {
            lastPinTap.current = Date.now();
            onSelect(b.id);
          }}
        />
      ))}
      {pending ? <Marker key="pending" coordinate={pending} pinColor="orange" title={t('New beach')} /> : null}
    </MapView>
  );
}

/** The whole world, for the map's globe button. */
export const WORLD_REGION: Region = { latitude: 20, longitude: 0, latitudeDelta: 140, longitudeDelta: 360 };
