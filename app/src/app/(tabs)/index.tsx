// Screen 1: your beaches and their best dig times, search to add more, and hot beaches.
// One scrolling page. The map has its own tab. New users also see a short getting-started checklist.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { FONTS, Text, TextInput } from '../../components/Text';

import type { MapBeach } from '../../components/BeachMap';
import { BeachTile } from '../../components/BeachTile';
import { HotBeaches } from '../../components/HotBeaches';
import { BeachScene, SceneBanner, moodForHour } from '../../components/BeachScene';
import { Card, FreshnessBar, usePalette } from '../../components/ui';
import { ApiError, searchPlaces } from '../../lib/api';
import { useAppState } from '../../lib/AppState';
import { useFinds } from '../../lib/finds/FindsContext';
import { gettingStarted, greeting } from '../../lib/onboarding';
import { FREE_SAVED_BEACHES, scoresUnlocked } from '../../lib/pro/plan';
import { usePro } from '../../lib/pro/ProContext';
import { useSaveBeach } from '../../lib/pro/useSaveBeach';
import type { PlaceResult } from '../../lib/types';
import { useBeachList } from '../../lib/useOfflineData';
import { usePrefetchSavedBeaches } from '../../lib/prefetch';
import { t } from '../../lib/i18n';

export default function BeachesScreen() {
  const p = usePalette();
  const { saved, savedInfo, settings, updateSettings } = useAppState();
  const { finds } = useFinds();
  const { isPro } = usePro();
  const toggleSaved = useSaveBeach();
  const list = useBeachList();
  const featured = list.data ?? [];
  usePrefetchSavedBeaches();

  // Search
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PlaceResult[] | null>(null);
  const [attribution, setAttribution] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Names for saved beaches: the server's featured beaches plus beaches this user added.
  const mapBeaches: MapBeach[] = [
    ...featured,
    ...Object.values(savedInfo).filter((b) => !featured.some((f) => f.id === b.id)),
  ];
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

  const steps = gettingStarted({ savedCount: saved.length, openedForecast: settings.openedForecast, findCount: finds.length });
  const showChecklist = !settings.checklistDone && steps.some((st) => !st.done);
  const doneCount = steps.filter((st) => st.done).length;

  function runStep(id: 'beach' | 'forecast' | 'find') {
    if (id === 'beach') router.push('/map');
    else if (id === 'forecast' && saved[0]) open(saved[0]);
    else if (id === 'find') router.push('/finds/new');
  }

  return (
    <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.page}
      keyboardShouldPersistTaps="handled">
      <View style={styles.hero}>
        <BeachScene mood={moodForHour(new Date().getHours())} height={380} leftPalm={0.42} rightPalm={0.86} />
        <Text style={styles.hello}>{greeting(new Date().getHours(), settings.name).toUpperCase()}</Text>
        <Text style={styles.ask} accessibilityRole="header">{t('Where are we hunting?')}</Text>
        <View style={styles.searchBar}>
          <Ionicons name="search" size={20} color="rgba(255,248,235,0.7)" />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={search}
            returnKeyType="search"
            placeholder={t('Search any beach or town')}
            placeholderTextColor="rgba(255,248,235,0.6)"
            style={styles.searchInput}
            autoCorrect={false}
            accessibilityLabel={t('Search for a beach')}
          />
          {searching ? <ActivityIndicator color="#fff" /> : query ? (
            <Pressable onPress={clearSearch} hitSlop={12} accessibilityLabel={t('Clear search')}>
              <Ionicons name="close-circle" size={20} color="rgba(255,248,235,0.7)" />
            </Pressable>
          ) : null}
        </View>
        {saved.length || finds.length ? (
          <View style={styles.stats}>
            <View style={styles.stat}>
              <Text style={styles.statNum}>{saved.length}</Text>
              <Text style={styles.statLabel}>{saved.length === 1 ? t('BEACH') : t('BEACHES')}</Text>
            </View>
            <View style={styles.statDivider} />
            <View style={styles.stat}>
              <Text style={styles.statNum}>{finds.filter((f) => f.kind !== 'spot').length}</Text>
              <Text style={styles.statLabel}>{t('FINDS LOGGED')}</Text>
            </View>
          </View>
        ) : null}
      </View>

      {results || searchError ? (
        <View style={[styles.results, { backgroundColor: p.card, borderColor: p.border }]}>
          {searchError ? <Text style={{ color: p.errText, padding: 14 }}>{searchError}</Text> : null}
          {results && !results.length ? (
            <Text style={{ color: p.muted, padding: 14 }}>{t('Nothing found. Try a town name, or find it on the Map tab.')}</Text>
          ) : null}
          {results?.map((r) => (
            <Pressable key={`${r.latitude},${r.longitude}`} onPress={() => { clearSearch(); addAt(r.latitude, r.longitude, r.name); }}
              style={[styles.result, { borderColor: p.border }]} accessibilityRole="button" accessibilityLabel={t('Add {{label}}', { label: r.label })}>
              <Ionicons name={r.kind === 'beach' ? 'umbrella-outline' : 'location-outline'} size={20} color={p.accent} />
              <Text style={{ color: p.text, flex: 1, fontSize: 16 }} numberOfLines={2}>{r.label}</Text>
              <Ionicons name="add-circle" size={24} color={p.accent} />
            </Pressable>
          ))}
          {results?.length ? <Text style={[styles.attribution, { color: p.muted }]}>{attribution}</Text> : null}
        </View>
      ) : null}

      <View style={styles.section}>
        <FreshnessBar status={list.status} downloadedAt={list.downloadedAt} error={list.error} onRetry={list.refresh} />

        {showChecklist ? (
          <Card style={{ gap: 4 }}>
            <View style={styles.checkHead}>
              <Text style={[styles.checkTitle, { color: p.text }]}>{t('Getting started · {{doneCount}} of {{length}}', { doneCount: doneCount, length: steps.length })}</Text>
              <Pressable onPress={() => updateSettings({ checklistDone: true })} hitSlop={12}
                accessibilityRole="button" accessibilityLabel={t('Hide getting started')}>
                <Ionicons name="close" size={20} color={p.muted} />
              </Pressable>
            </View>
            {steps.map((st) => (
              <Pressable key={st.id} onPress={() => runStep(st.id)} disabled={st.done || (st.id === 'forecast' && !saved.length)}
                accessibilityRole="button" accessibilityState={{ checked: st.done }}
                style={styles.checkRow}>
                <Ionicons name={st.done ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={st.done ? p.tide : p.muted} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.checkStep, { color: st.done ? p.muted : p.text },
                    st.done && { textDecorationLine: 'line-through' }]}>{st.title}</Text>
                  {!st.done ? <Text style={{ color: p.muted }}>{st.text}</Text> : null}
                </View>
                {!st.done ? <Ionicons name="chevron-forward" size={20} color={p.muted} /> : null}
              </Pressable>
            ))}
          </Card>
        ) : null}

        <View style={styles.headRow}>
          <Text style={[styles.heading, { color: p.text, flex: 1 }]} accessibilityRole="header">{t('Your beaches')}</Text>
          {saved.length ? (
            <Pressable onPress={() => runStep('beach')} accessibilityRole="button" accessibilityLabel={t('Add a beach')}
              style={[styles.addBtn, { borderColor: p.accent }]}>
              <Ionicons name="add" size={18} color={p.accent} />
              <Text style={{ color: p.accent, fontWeight: '800' }}>{t('Add')}</Text>
            </Pressable>
          ) : null}
        </View>
        {list.status === 'error' && !featured.length ? (
          <Card>
            <Text style={{ color: p.text, fontWeight: '600' }}>{t('Couldn’t load beaches')}</Text>
            <Text style={{ color: p.muted, marginTop: 4 }}>{t('{{error}} Check your connection, then tap the bar above to try again.', { error: list.error })}</Text>
          </Card>
        ) : null}
        {savedBeaches.length ? (
          savedBeaches.map((item) => (
            <BeachTile key={item.id} id={item.id} name={item.name} unlocked={scoresUnlocked(isPro, saved, item.id)}
              onOpen={() => open(item.id)} onRemove={() => toggleSaved(item.id)} />
          ))
        ) : (
          <Card style={styles.empty}>
            <SceneBanner mood="day" height={130} style={{ alignSelf: 'stretch' }} />
            <Text style={[styles.emptyTitle, { color: p.text }]}>{t('No beaches yet')}</Text>
            <Text style={{ color: p.muted, textAlign: 'center' }}>{t('Search for your beach above, or pick one on the map. Its best dig times show up here.')}</Text>
            <Pressable onPress={() => runStep('beach')} accessibilityRole="button"
              style={[styles.bigButton, { backgroundColor: p.accent }]}>
              <Text style={{ color: p.onAccent, fontWeight: '800', fontSize: 16 }}>{t('Show me the map')}</Text>
            </Pressable>
          </Card>
        )}
        {!isPro && saved.length >= FREE_SAVED_BEACHES ? (
          <Text style={{ color: p.muted, fontSize: 13 }}>{t('Free plan: 1 saved beach. Tidecut Pro saves as many as you like.')}</Text>
        ) : null}

        <HotBeaches />

        <Pressable onPress={() => router.push('/map')} accessibilityRole="button">
          <Card style={styles.mapLink}>
            <View style={[styles.mapIcon, { backgroundColor: 'rgba(79,209,197,0.14)' }]}>
              <Ionicons name="map" size={22} color={p.tide} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ color: p.text, fontWeight: '800', fontSize: 16 }}>{t('Find more beaches on the map')}</Text>
              <Text style={{ color: p.muted, fontSize: 13 }}>{t('Tap a pin, or tap the coast to add your own spot.')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color={p.muted} />
          </Card>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  hero: { overflow: 'hidden', paddingHorizontal: 16, paddingTop: 22, paddingBottom: 74, borderBottomLeftRadius: 28, borderBottomRightRadius: 28 },
  hello: { color: '#F2B33D', fontSize: 15, fontWeight: '900', letterSpacing: 1.4, textShadowColor: 'rgba(0,0,0,0.35)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  ask: { color: '#FFF8EB', fontSize: 44, lineHeight: 46, fontFamily: FONTS.display, letterSpacing: 0.6, marginTop: 4, textShadowColor: 'rgba(0,0,0,0.35)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  searchBar: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14, paddingHorizontal: 14, borderRadius: 16,
    borderWidth: 1, borderColor: 'rgba(255,248,235,0.22)', backgroundColor: 'rgba(0,0,0,0.28)', minHeight: 52,
  },
  searchInput: { flex: 1, fontSize: 17, paddingVertical: 12, color: '#FFF8EB' },
  stats: { flexDirection: 'row', alignItems: 'center', marginTop: 16, gap: 18 },
  stat: { alignItems: 'flex-start' },
  statNum: { color: '#FFF8EB', fontSize: 32, lineHeight: 34, fontFamily: FONTS.display, textShadowColor: 'rgba(0,0,0,0.35)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  statLabel: { color: 'rgba(255,248,235,0.9)', fontSize: 11, fontWeight: '900', letterSpacing: 1.2, textShadowColor: 'rgba(0,0,0,0.35)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6 },
  statDivider: { width: 1, height: 34, backgroundColor: 'rgba(255,248,235,0.2)' },
  headRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14, minHeight: 40, borderRadius: 20, borderWidth: 1.5, marginBottom: 2 },
  results: { marginHorizontal: 16, marginTop: 10, borderRadius: 12, borderWidth: 1, overflow: 'hidden' },
  result: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, minHeight: 56, borderBottomWidth: StyleSheet.hairlineWidth },
  attribution: { fontSize: 11, padding: 8, textAlign: 'right' },
  section: { paddingHorizontal: 16, paddingTop: 8, gap: 12 },
  mapLink: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 8 },
  mapIcon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  heading: { fontSize: 28, fontFamily: FONTS.display, letterSpacing: 0.8, marginTop: 8 },
  checkHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 },
  checkTitle: { fontSize: 17, fontWeight: '800' },
  checkRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 6 },
  checkStep: { fontSize: 16, fontWeight: '700' },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 22 },
  emptyTitle: { fontSize: 18, fontWeight: '800' },
  bigButton: { marginTop: 6, paddingHorizontal: 22, minHeight: 48, borderRadius: 24, justifyContent: 'center' },
});
