// A small, fixed, north-up map of one spot (iPhone). Shown under the facing arrow.

import MapView, { Marker } from 'react-native-maps';

export function MiniMap({ latitude, longitude, spanDeg = 0.012 }: { latitude: number; longitude: number; spanDeg?: number }) {
  return (
    <MapView
      style={{ flex: 1 }}
      region={{ latitude, longitude, latitudeDelta: spanDeg, longitudeDelta: spanDeg }}
      scrollEnabled={false}
      zoomEnabled={false}
      rotateEnabled={false}
      pitchEnabled={false}
      mapType="hybrid"
    >
      <Marker coordinate={{ latitude, longitude }} pinColor="orange" />
    </MapView>
  );
}
