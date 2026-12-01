// Apple Maps on iOS (works in Expo Go). Saved beaches get a green pin.
// Tapping empty map drops an orange pin, so the user can add a beach there.

import { useRef } from 'react';
import MapView, { Marker, type MapPressEvent } from 'react-native-maps';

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
}

export function regionFor(beaches: MapBeach[]) {
  if (!beaches.length) {
    // continental US
    return { latitude: 37.5, longitude: -96, latitudeDelta: 30, longitudeDelta: 50 };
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

export function BeachMap({ beaches, savedIds, selectedId, onSelect, pending, onMapPress }: BeachMapProps) {
  // iOS can report a pin tap as a map tap too; ignore map taps right after a pin tap.
  const lastPinTap = useRef(0);
  const pressMap = (e: MapPressEvent) => {
    if (!onMapPress || e.nativeEvent.action === 'marker-press' || Date.now() - lastPinTap.current < 400) return;
    onMapPress(e.nativeEvent.coordinate.latitude, e.nativeEvent.coordinate.longitude);
  };
  return (
    <MapView style={{ flex: 1 }} initialRegion={regionFor(beaches)} showsUserLocation={false} onPress={pressMap}>
      {beaches.map((b) => (
        <Marker
          key={`${b.id}-${savedIds.includes(b.id)}-${selectedId === b.id}`}
          coordinate={{ latitude: b.latitude, longitude: b.longitude }}
          title={b.name}
          description={savedIds.includes(b.id) ? 'Saved' : 'Tap to see options below'}
          pinColor={savedIds.includes(b.id) ? 'green' : selectedId === b.id ? 'orange' : 'red'}
          onPress={() => {
            lastPinTap.current = Date.now();
            onSelect(b.id);
          }}
        />
      ))}
      {pending ? <Marker key="pending" coordinate={pending} pinColor="orange" title="New beach" /> : null}
    </MapView>
  );
}
