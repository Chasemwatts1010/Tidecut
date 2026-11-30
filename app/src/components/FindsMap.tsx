// Map of past finds (orange) and marked spots (blue). Tap a pin, then its bubble, to open it.

import { useEffect, useRef } from 'react';
import MapView, { Marker } from 'react-native-maps';

import { formatDayTime, ms } from '../lib/forecast';
import type { Find } from '../lib/finds/types';

export interface FindsMapProps {
  finds: Find[];
  onOpen: (id: string) => void;
}

export function FindsMap({ finds, onOpen }: FindsMapProps) {
  const ref = useRef<MapView>(null);
  const key = finds.map((f) => f.id).join(',');

  // Zoom to show every pin whenever the set of finds changes.
  useEffect(() => {
    if (!finds.length) return;
    const t = setTimeout(() => {
      ref.current?.fitToCoordinates(
        finds.map((f) => ({ latitude: f.latitude, longitude: f.longitude })),
        { edgePadding: { top: 60, right: 60, bottom: 60, left: 60 }, animated: false },
      );
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const first = finds[0];
  return (
    <MapView
      ref={ref}
      style={{ flex: 1 }}
      showsUserLocation
      initialRegion={first
        ? { latitude: first.latitude, longitude: first.longitude, latitudeDelta: 0.05, longitudeDelta: 0.05 }
        : { latitude: 37.5, longitude: -96, latitudeDelta: 30, longitudeDelta: 50 }}
    >
      {finds.map((f) => (
        <Marker
          key={f.id}
          coordinate={{ latitude: f.latitude, longitude: f.longitude }}
          pinColor={f.kind === 'find' ? 'orange' : 'blue'}
          title={f.kind === 'find' ? (f.notes?.split('\n')[0] || 'Find') : 'Marked spot'}
          description={`${formatDayTime(ms(f.foundAt))} · tap for details`}
          onCalloutPress={() => onOpen(f.id)}
        />
      ))}
    </MapView>
  );
}
