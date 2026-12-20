// Map tab: every featured beach plus the ones you added. Tap a pin to save or open it,
// or tap the coast to add your own spot. The map fills the screen; the choice sits on top of it.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { BeachMap, type MapBeach } from '../../components/BeachMap';
import { Text } from '../../components/Text';
import { Card, usePalette } from '../../components/ui';
import { useAppState } from '../../lib/AppState';
import { useSaveBeach } from '../../lib/pro/useSaveBeach';
import { useBeachList } from '../../lib/useOfflineData';

export default function MapScreen() {
  const p = usePalette();
  const { saved, savedInfo, isSaved } = useAppState();
  const toggleSaved = useSaveBeach();
  const featured = useBeachList().data ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ latitude: number; longitude: number } | null>(null);

  const mapBeaches: MapBeach[] = [
    ...featured,
    ...Object.values(savedInfo).filter((b) => !featured.some((f) => f.id === b.id)),
  ];
  const selected = mapBeaches.find((b) => b.id === selectedId) ?? null;

  const open = (id: string) => router.push({ pathname: '/beach/[id]', params: { id } });
  const addAt = (latitude: number, longitude: number) =>
    router.push({ pathname: '/beach/new', params: { lat: String(latitude), lon: String(longitude) } });

  return (
    <View style={[styles.screen, { backgroundColor: p.bg }]}>
      <BeachMap
        beaches={mapBeaches}
        savedIds={saved}
        selectedId={selectedId}
        onSelect={(id) => { setPending(null); setSelectedId(id); }}
        pending={pending}
        onMapPress={(latitude, longitude) => { setSelectedId(null); setPending({ latitude, longitude }); }}
      />

      {!pending && !selected ? (
        <View style={[styles.hint, { backgroundColor: 'rgba(11,13,16,0.88)', borderColor: p.border }]} pointerEvents="none">
          <Ionicons name="hand-left-outline" size={18} color={p.accent} />
          <Text style={{ color: p.text, flex: 1, fontSize: 14 }}>Tap a pin to see its forecast, or tap the coast to add your own spot.</Text>
        </View>
      ) : null}

      {pending ? (
        <Card style={[styles.sheet, styles.row]}>
          <Ionicons name="location" size={26} color="#e8890c" />
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: p.text }]}>New spot</Text>
            <Text style={{ color: p.muted }}>{pending.latitude.toFixed(4)}, {pending.longitude.toFixed(4)}</Text>
          </View>
          <Pressable onPress={() => { addAt(pending.latitude, pending.longitude); setPending(null); }}
            style={[styles.button, { borderColor: p.accent, backgroundColor: p.accent }]} accessibilityRole="button">
            <Text style={{ color: p.onAccent, fontWeight: '800' }}>Add beach here</Text>
          </Pressable>
          <Pressable onPress={() => setPending(null)} hitSlop={12} accessibilityLabel="Cancel">
            <Ionicons name="close" size={22} color={p.muted} />
          </Pressable>
        </Card>
      ) : selected ? (
        <Card style={[styles.sheet, { gap: 12 }]}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: p.text }]} numberOfLines={1}>{selected.name}</Text>
              {'noaa_station' in selected ? <Text style={{ color: p.muted }}>NOAA station {String(selected.noaa_station)}</Text> : null}
            </View>
            <Pressable onPress={() => setSelectedId(null)} hitSlop={12} accessibilityLabel="Close">
              <Ionicons name="close" size={22} color={p.muted} />
            </Pressable>
          </View>
          <View style={styles.row}>
            <Pressable
              onPress={() => toggleSaved(selected.id, { id: selected.id, name: selected.name, latitude: selected.latitude, longitude: selected.longitude })}
              style={[styles.button, styles.grow, { borderColor: p.accent, backgroundColor: isSaved(selected.id) ? p.accent : 'transparent' }]}
              accessibilityRole="button">
              <Ionicons name={isSaved(selected.id) ? 'star' : 'star-outline'} size={16} color={isSaved(selected.id) ? p.onAccent : p.accent} />
              <Text style={{ color: isSaved(selected.id) ? p.onAccent : p.accent, fontWeight: '800' }}>
                {isSaved(selected.id) ? 'Saved' : 'Save'}
              </Text>
            </Pressable>
            <Pressable onPress={() => open(selected.id)} style={[styles.button, styles.grow, { borderColor: p.accent }]} accessibilityRole="button">
              <Text style={{ color: p.accent, fontWeight: '800' }}>See forecast</Text>
              <Ionicons name="chevron-forward" size={16} color={p.accent} />
            </Pressable>
          </View>
        </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  hint: {
    position: 'absolute', top: 12, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1,
  },
  sheet: { position: 'absolute', left: 12, right: 12, bottom: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 18, fontWeight: '800' },
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingHorizontal: 16, minHeight: 46, borderRadius: 23, borderWidth: 1.5,
  },
  grow: { flex: 1 },
});
