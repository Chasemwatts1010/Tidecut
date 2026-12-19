// Screen 1: find beaches on the map, search for any US beach, and save them.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { FONTS, Text, TextInput } from '../../components/Text';

import { BeachMap, type MapBeach } from '../../components/BeachMap';
import { BeachTile } from '../../components/BeachTile';
import { Card, FreshnessBar, usePalette } from '../../components/ui';
import { ApiError, searchPlaces } from '../../lib/api';
import { useAppState } from '../../lib/AppState';
import { FREE_SAVED_BEACHES, scoresUnlocked } from '../../lib/pro/plan';
import { usePro } from '../../lib/pro/ProContext';
import { useSaveBeach } from '../../lib/pro/useSaveBeach';
import type { PlaceResult } from '../../lib/types';
import { useBeachList } from '../../lib/useOfflineData';

export default function BeachesScreen() {
  const p = usePalette();
  const { saved, savedInfo, isSaved, settings } = useAppState();
  const { isPro } = usePro();
  const toggleSaved = useSaveBeach();
  const list = useBeachList();
  const featured = list.data ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ latitude: number; longitude: number } | null>(null);

  // Search
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const [attribution, setAttribution] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // On the map: the server's featured beaches plus beaches this user added.
  const mapBeaches: MapBeach[] = [
    ...featured,
    ...Object.values(savedInfo).filter((b) => !featured.some((f) => f.id === b.id)),
  ];
  const selected = mapBeaches.find((b) => b.id === selectedId) ?? null;
  // In the order they were saved, so the free plan's beach (the first) is on top.
  const savedBeaches = saved.map((id) => mapBeaches.find((b) => b.id === id) ?? { id, name: id, latitude: 0, longitude: 0 });

  const open = (id: string) => router.push({ pathname: '/beach/[id]', params: { id } });
  const addAt = (latitude: number, longitude: number, name?: string) =>
    router.push({ pathname: '/beach/new', params: { lat: String(latitude), lon: String(longitude), ...(name ? { name } : {}) } });

  async function search() {
    const q = query.trim();
    if (q.length < 2) return;
    Keyboard.dismiss();
    setSearching(true);
    setSearchError(null);
    try {
      const r = await searchPlaces(settings.backendUrl, q);
      setResults(r.results);
      setAttribution(r.attribution);
    } catch (e) {
      setResults(null);
      setSearchError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSearching(false);
    }
  }

  function clearSearch() {
    setQuery('');
    setResults(null);
    setSearchError(null);
  }

  return (
    <View style={[styles.screen, { backgroundColor: p.bg }]}>
      <View style={styles.greeting}>
        <Text style={[styles.hello, { color: p.muted }]}>{greeting(new Date().getHours())}</Text>
        <Text style={[styles.ask, { color: p.text }]}>Where are we hunting?</Text>
      </View>
      <View style={[styles.searchBar, { backgroundColor: p.card, borderColor: p.border }]}>
        <Ionicons name="search" size={18} color={p.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={search}
          returnKeyType="search"
          placeholder="Search any US beach or town"
          placeholderTextColor={p.muted}
          style={[styles.searchInput, { color: p.text }]}
          autoCorrect={false}
          accessibilityLabel="Search for a beach"
        />
        {searching ? <ActivityIndicator /> : query ? (
          <Pressable onPress={clearSearch} hitSlop={10} accessibilityLabel="Clear search">
            <Ionicons name="close-circle" size={18} color={p.muted} />
          </Pressable>
        ) : null}
      </View>

      {results || searchError ? (
        <View style={[styles.results, { backgroundColor: p.card, borderColor: p.border }]}>
          {searchError ? <Text style={{ color: p.errText, padding: 12 }}>{searchError}</Text> : null}
          {results && !results.length ? (
            <Text style={{ color: p.muted, padding: 12 }}>Nothing found. Try a town name, or tap the map.</Text>
          ) : null}
          {results?.map((r) => (
            <Pressable key={`${r.latitude},${r.longitude}`} onPress={() => { clearSearch(); addAt(r.latitude, r.longitude, r.name); }}
              style={[styles.result, { borderColor: p.border }]} accessibilityRole="button">
              <Ionicons name={r.kind === 'beach' ? 'umbrella-outline' : 'location-outline'} size={18} color={p.accent} />
              <Text style={{ color: p.text, flex: 1 }} numberOfLines={2}>{r.label}</Text>
              <Ionicons name="add-circle-outline" size={20} color={p.accent} />
            </Pressable>
          ))}
          {results?.length ? <Text style={[styles.attribution, { color: p.muted }]}>{attribution}</Text> : null}
        </View>
      ) : null}

      <View style={styles.map}>
        <BeachMap
          beaches={mapBeaches}
          savedIds={saved}
          selectedId={selectedId}
          onSelect={(id) => {
            setPending(null);
            setSelectedId(id);
          }}
          pending={pending}
          onMapPress={(latitude, longitude) => {
            setSelectedId(null);
            setPending({ latitude, longitude });
          }}
        />
      </View>

      <View style={styles.body}>
        <FreshnessBar status={list.status} downloadedAt={list.downloadedAt} error={list.error} onRetry={list.refresh} />

        {list.status === 'error' && !featured.length ? (
          <Card>
            <Text style={{ color: p.text, fontWeight: '600' }}>Couldn’t load beaches</Text>
            <Text style={{ color: p.muted, marginTop: 4 }}>
              {list.error} Check the backend address in Settings, then tap the bar above to try again.
            </Text>
          </Card>
        ) : null}

        {pending ? (
          <Card style={styles.selected}>
            <Ionicons name="location" size={22} color="#e8890c" />
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: p.text }]}>New spot</Text>
              <Text style={{ color: p.muted }}>{pending.latitude.toFixed(4)}, {pending.longitude.toFixed(4)}</Text>
            </View>
            <Pressable onPress={() => { addAt(pending.latitude, pending.longitude); setPending(null); }}
              style={[styles.button, { borderColor: p.accent, backgroundColor: p.accent }]} accessibilityRole="button">
              <Text style={{ color: '#1A1206', fontWeight: '600' }}>Add beach here</Text>
            </Pressable>
            <Pressable onPress={() => setPending(null)} hitSlop={10} accessibilityLabel="Cancel">
              <Ionicons name="close" size={20} color={p.muted} />
            </Pressable>
          </Card>
        ) : selected ? (
          <Card style={styles.selected}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: p.text }]}>{selected.name}</Text>
              {'noaa_station' in selected ? <Text style={{ color: p.muted }}>NOAA station {String(selected.noaa_station)}</Text> : null}
            </View>
            <Pressable
              onPress={() => toggleSaved(selected.id, { id: selected.id, name: selected.name, latitude: selected.latitude, longitude: selected.longitude })}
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
        ) : (
          <Text style={{ color: p.muted }}>Tap a pin for its forecast, or tap the coast to add your own spot.</Text>
        )}

        <Text style={[styles.heading, { color: p.text }]}>Your beaches</Text>
        <FlatList
          data={savedBeaches}
          keyExtractor={(b) => b.id}
          ListEmptyComponent={<Text style={{ color: p.muted }}>No beaches yet. Save one from the map and its best days show up here.</Text>}
          ListFooterComponent={!isPro && saved.length >= FREE_SAVED_BEACHES ? (
            <Text style={{ color: p.muted, fontSize: 12 }}>Free plan: 1 saved beach. Tidecut Pro saves as many as you like.</Text>
          ) : undefined}
          contentContainerStyle={{ gap: 12, paddingBottom: 24 }}
          renderItem={({ item }) => (
            <BeachTile id={item.id} name={item.name} unlocked={scoresUnlocked(isPro, saved, item.id)}
              onOpen={() => open(item.id)} onRemove={() => toggleSaved(item.id)} />
          )}
        />
      </View>
    </View>
  );
}

/** "Good morning" and friends, by the hour on the phone. */
function greeting(hour: number): string {
  if (hour < 5) return 'Up early? Good luck out there';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  greeting: { paddingHorizontal: 16, paddingTop: 14 },
  hello: { fontSize: 15, fontWeight: '700' },
  ask: { fontSize: 26, fontWeight: '900', letterSpacing: -0.5 },
  searchBar: { flexDirection: 'row', alignItems: 'center', gap: 8, margin: 12, marginBottom: 8, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, minHeight: 46 },
  searchInput: { flex: 1, fontSize: 16, paddingVertical: 10 },
  results: { marginHorizontal: 12, marginBottom: 8, borderRadius: 12, borderWidth: 1, overflow: 'hidden' },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  attribution: { fontSize: 11, padding: 8, textAlign: 'right' },
  map: { flex: 1, minHeight: 220 },
  body: { flex: 1, padding: 16, gap: 10 },
  selected: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { fontSize: 17, fontWeight: '600' },
  button: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, borderWidth: 1.5 },
  heading: { fontSize: 26, fontFamily: FONTS.display, letterSpacing: 0.8, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  rowIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  rowText: { flex: 1, fontSize: 16, fontWeight: '600' },
});
