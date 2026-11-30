// Apple Maps on iOS (works in Expo Go). Saved beaches get a green pin.

import MapView, { Marker } from 'react-native-maps';

import type { BeachSummary } from '../lib/types';

export interface BeachMapProps {
  beaches: BeachSummary[];
  savedIds: string[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function regionFor(beaches: BeachSummary[]) {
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

export function BeachMap({ beaches, savedIds, selectedId, onSelect }: BeachMapProps) {
  return (
    <MapView style={{ flex: 1 }} initialRegion={regionFor(beaches)} showsUserLocation={false}>
      {beaches.map((b) => (
        <Marker
          key={`${b.id}-${savedIds.includes(b.id)}-${selectedId === b.id}`}
          coordinate={{ latitude: b.latitude, longitude: b.longitude }}
          title={b.name}
          description={savedIds.includes(b.id) ? 'Saved' : 'Tap to see options below'}
          pinColor={savedIds.includes(b.id) ? 'green' : selectedId === b.id ? 'orange' : 'red'}
          onPress={() => onSelect(b.id)}
        />
      ))}
    </MapView>
  );
}
