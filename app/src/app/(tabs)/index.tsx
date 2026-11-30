// Screen 1: pick beaches on the map and save them.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { BeachMap } from '../../components/BeachMap';
import { Card, FreshnessBar, usePalette } from '../../components/ui';
import { useAppState } from '../../lib/AppState';
import { scoresUnlocked } from '../../lib/pro/plan';
import { usePro } from '../../lib/pro/ProContext';
import { useSaveBeach } from '../../lib/pro/useSaveBeach';
import { useBeachList } from '../../lib/useOfflineData';

export default function BeachesScreen() {
  const p = usePalette();
  const { saved, isSaved } = useAppState();
  const { isPro } = usePro();
  const toggleSaved = useSaveBeach();
  const list = useBeachList();
  const beaches = list.data ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = beaches.find((b) => b.id === selectedId) ?? null;
  const savedBeaches = saved
    .map((id) => beaches.find((b) => b.id === id) ?? { id, name: id })
    .sort((a, b) => a.name.localeCompare(b.name));

  const open = (id: string) => router.push({ pathname: '/beach/[id]', params: { id } });

  return (
    <View style={[styles.screen, { backgroundColor: p.bg }]}>
      <View style={styles.map}>
        <BeachMap beaches={beaches} savedIds={saved} selectedId={selectedId} onSelect={setSelectedId} />
      </View>

      <View style={styles.body}>
        <FreshnessBar status={list.status} downloadedAt={list.downloadedAt} error={list.error} onRetry={list.refresh} />

        {list.status === 'error' && !beaches.length ? (
          <Card>
            <Text style={{ color: p.text, fontWeight: '600' }}>Couldn’t load beaches</Text>
            <Text style={{ color: p.muted, marginTop: 4 }}>
              {list.error} Check the backend address in Settings, then tap the bar above to try again.
            </Text>
          </Card>
        ) : null}

        {selected ? (
          <Card style={styles.selected}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: p.text }]}>{selected.name}</Text>
              <Text style={{ color: p.muted }}>NOAA station {selected.noaa_station}</Text>
            </View>
            <Pressable
              onPress={() => toggleSaved(selected.id)}
              style={[styles.button, { borderColor: p.accent, backgroundColor: isSaved(selected.id) ? p.accent : 'transparent' }]}
              accessibilityRole="button"
            >
              <Text style={{ color: isSaved(selected.id) ? '#fff' : p.accent, fontWeight: '600' }}>
                {isSaved(selected.id) ? 'Saved' : 'Save'}
              </Text>
            </Pressable>
            <Pressable onPress={() => open(selected.id)} style={[styles.button, { borderColor: p.accent }]} accessibilityRole="button">
              <Text style={{ color: p.accent, fontWeight: '600' }}>Open</Text>
            </Pressable>
          </Card>
        ) : beaches.length ? (
          <Text style={{ color: p.muted }}>Tap a pin to save a beach or see its forecast.</Text>
        ) : null}

        <Text style={[styles.heading, { color: p.text }]}>Saved beaches</Text>
        <FlatList
          data={savedBeaches}
          keyExtractor={(b) => b.id}
          ListEmptyComponent={<Text style={{ color: p.muted }}>None yet. Save one from the map.</Text>}
          contentContainerStyle={{ gap: 8, paddingBottom: 24 }}
          renderItem={({ item }) => (
            <Pressable onPress={() => open(item.id)} accessibilityRole="button">
              <Card style={styles.row}>
                <Ionicons name="star" size={18} color="#d9a520" />
                <Text style={[styles.rowText, { color: p.text }]}>{item.name}</Text>
                {scoresUnlocked(isPro, saved, item.id) ? null : (
                  <Ionicons name="lock-closed" size={16} color={p.muted} accessibilityLabel="Scores need Tidecut Pro" />
                )}
                <Pressable onPress={() => toggleSaved(item.id)} hitSlop={10} accessibilityLabel={`Remove ${item.name}`}>
                  <Ionicons name="close-circle-outline" size={20} color={p.muted} />
                </Pressable>
                <Ionicons name="chevron-forward" size={18} color={p.muted} />
              </Card>
            </Pressable>
          )}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  map: { flex: 1, minHeight: 240 },
  body: { flex: 1, padding: 16, gap: 10 },
  selected: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 17, fontWeight: '600' },
  button: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1.5 },
  heading: { fontSize: 17, fontWeight: '700', marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  rowText: { flex: 1, fontSize: 16 },
});
