// First-launch intro, three pages: what the score means, pick a home beach, what Pro adds.
// Shown once (settings.onboarded); Settings → About → "Show the intro again" replays it.
// It asks for nothing up front: location only if the person taps "Use my location".

import Ionicons from '@expo/vector-icons/Ionicons';
import * as Location from 'expo-location';
import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/Text';
import { SafeAreaView } from 'react-native-safe-area-context';

import { OCEAN, OceanBackground } from '../components/Ocean';
import { ScoreBadge, usePalette } from '../components/ui';
import { useAppState } from '../lib/AppState';
import { getPosition, LocationError, type Position } from '../lib/finds/location';
import { milesLabel, nearestFirst, SCORE_BANDS } from '../lib/onboarding';
import { openPaywall } from '../lib/pro/openPaywall';
import { PRO_FEATURES } from '../lib/pro/plan';
import { usePro } from '../lib/pro/ProContext';
import { useSaveBeach } from '../lib/pro/useSaveBeach';
import { useBeachList } from '../lib/useOfflineData';

const PAGES = 3;
const ICON = require('../../assets/icon.png');

const ON_OCEAN = {
  bg: 'transparent', card: 'rgba(255,255,255,0.09)', text: '#ffffff', muted: 'rgba(255,255,255,0.74)',
  border: 'rgba(255,255,255,0.18)', accent: OCEAN.sand, errText: '#ffb4b4',
};

export default function OnboardingScreen() {
  // White on deep water, sand for highlights.
  const p = { ...usePalette(), ...ON_OCEAN };
  const { saved, updateSettings } = useAppState();
  const saveBeach = useSaveBeach();
  const { isPro } = usePro();
  const list = useBeachList();
  const [page, setPage] = useState(0);
  const [pos, setPos] = useState<Position | null>(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  // undefined: not chosen yet, so suggest the nearest beach once we know where the person is.
  const [picked, setHome] = useState<string | null | undefined>(saved[0]);

  const rows = nearestFirst(list.data ?? [], pos);
  const home = picked !== undefined ? picked : pos && rows.length ? rows[0].beach.id : null;

  // If the person already allowed location (a replay, or a reinstall), suggest the nearest beach
  // without asking anything.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    Location.getForegroundPermissionsAsync()
      .then((perm) => (perm.status === 'granted' ? locate() : undefined))
      .catch(() => undefined);
  }, []);

  async function locate() {
    setLocating(true);
    setLocError(null);
    try {
      const here = await getPosition();
      setPos(here);
      setHome(undefined); // suggest the nearest
    } catch (e) {
      setLocError(e instanceof LocationError ? e.message : 'Couldn’t get your location.');
    } finally {
      setLocating(false);
    }
  }

  /** False if the free plan is full and the paywall opened instead. */
  function saveHome(): boolean {
    // A replay with the home beach already saved changes nothing.
    if (!home || saved.includes(home)) return true;
    return saveBeach(home);
  }

  function finish(then?: 'pro' | 'search') {
    updateSettings({ onboarded: true });
    if (router.canGoBack()) router.back();
    else router.replace('/');
    if (then === 'pro') setTimeout(() => openPaywall('settings'), 350);
  }

  const next = () => setPage((n) => Math.min(PAGES - 1, n + 1));

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: OCEAN.deep }]} edges={['top', 'bottom']}>
      <OceanBackground from={OCEAN.deep} to={OCEAN.teal} height={800} />
      <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
      <View style={styles.topBar}>
        <View style={styles.dots} accessibilityLabel={`Page ${page + 1} of ${PAGES}`}>
          {Array.from({ length: PAGES }, (_, i) => (
            <View key={i} style={[styles.dot, { backgroundColor: i === page ? p.accent : p.border }]} />
          ))}
        </View>
        <Pressable onPress={() => finish()} hitSlop={12} accessibilityRole="button">
          <Text style={{ color: p.muted, fontWeight: '600' }}>Skip</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {page === 0 ? (
          <>
            <Image source={ICON} style={styles.icon} accessibilityIgnoresInvertColors />
            <Text style={[styles.kicker, { color: p.accent }]}>WELCOME TO TIDECUT</Text>
            <Text style={[styles.title, { color: p.text }]}>Every low tide gets a score from 1 to 10</Text>
            <Text style={[styles.body, { color: p.muted }]}>
              The score weighs how low the tide drops, how much surf has cut away the sand, the wind, and whether
              it’s daylight. Higher means more of the beach is exposed.
            </Text>
            <View style={[styles.glass, { gap: 14 }]}>
              {SCORE_BANDS.map((b) => (
                <View key={b.title} style={styles.row}>
                  <ScoreBadge score={b.score} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTitle, { color: p.text }]}>{b.title}</Text>
                    <Text style={{ color: p.muted }}>{b.text}</Text>
                  </View>
                </View>
              ))}
            </View>
            <Text style={[styles.small, { color: p.muted }]}>
              Scores are forecasts and can’t promise finds. Always follow local detecting rules.
            </Text>
          </>
        ) : page === 1 ? (
          <>
            <Text style={[styles.kicker, { color: p.accent }]}>YOUR HOME BEACH</Text>
            <Text style={[styles.title, { color: p.text }]}>Where do you hunt most?</Text>
            <Text style={[styles.body, { color: p.muted }]}>
              It goes at the top of your list. You can add any US beach later from the Beaches tab.
            </Text>
            {Platform.OS !== 'web' ? (
              <Pressable onPress={locate} disabled={locating} accessibilityRole="button"
                style={[styles.outline, { borderColor: p.accent }]}>
                {locating ? <ActivityIndicator color={p.accent} /> : <Ionicons name="locate" size={18} color={p.accent} />}
                <Text style={{ color: p.accent, fontWeight: '600' }}>{pos ? 'Nearest first' : 'Use my location'}</Text>
              </Pressable>
            ) : null}
            {locError ? <Text style={{ color: p.errText }}>{locError}</Text> : null}
            {list.data === null && list.status !== 'error' ? <ActivityIndicator style={{ marginTop: 20 }} /> : null}
            {list.status === 'error' && !list.data ? (
              <Text style={{ color: p.muted }}>Couldn’t load beaches. You can pick one later from the Beaches tab.</Text>
            ) : null}
            <View style={{ gap: 8 }}>
              {rows.map(({ beach, miles }, i) => {
                const on = home === beach.id;
                return (
                  <Pressable key={beach.id} onPress={() => setHome(on ? null : beach.id)} accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    style={[styles.choice, { backgroundColor: p.card, borderColor: on ? p.accent : p.border }]}>
                    <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? p.accent : p.muted} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.rowTitle, { color: p.text }]}>{beach.name}</Text>
                      {miles !== null ? (
                        <Text style={{ color: p.muted }}>{milesLabel(miles)}{i === 0 ? ' · nearest' : ''}</Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : (
          <>
            <Text style={[styles.kicker, { color: p.accent }]}>TIDECUT PRO</Text>
            <Text style={[styles.title, { color: p.text }]}>
              {isPro ? 'You have Tidecut Pro' : 'Hunt more beaches with Pro'}
            </Text>
            <Text style={[styles.body, { color: p.muted }]}>
              Free gives you scores for one beach, tide charts everywhere, your finds log and 3 find scans a month.
            </Text>
            <View style={[styles.glass, { gap: 14 }]}>
              {PRO_FEATURES.map((f) => (
                <View key={f.title} style={styles.row}>
                  <Ionicons name={f.icon} size={24} color={p.accent} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.rowTitle, { color: p.text }]}>{f.title}</Text>
                    <Text style={{ color: p.muted }}>{f.text}</Text>
                  </View>
                </View>
              ))}
            </View>
          </>
        )}
      </ScrollView>

      <View style={styles.footer}>
        {page === 0 ? (
          <Primary label="Next" onPress={next} />
        ) : page === 1 ? (
          <>
            <Primary label={home ? 'Save as home beach' : 'Next'} onPress={() => { if (saveHome()) next(); }} />
            {home ? (
              <Pressable onPress={next} accessibilityRole="button" style={styles.secondary}>
                <Text style={{ color: p.muted, fontWeight: '600' }}>Not now</Text>
              </Pressable>
            ) : null}
          </>
        ) : isPro ? (
          <Primary label="Start" onPress={() => finish()} />
        ) : (
          <>
            <Primary label="See Pro and the free trial" onPress={() => finish('pro')} />
            <Pressable onPress={() => finish()} accessibilityRole="button" style={styles.secondary}>
              <Text style={{ color: p.muted, fontWeight: '600' }}>Maybe later</Text>
            </Pressable>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

function Primary({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={[styles.primary, { backgroundColor: OCEAN.sand }]}>
      <Text style={styles.primaryText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 12 },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  content: { padding: 20, gap: 16, paddingBottom: 32 },
  kicker: { fontSize: 13, fontWeight: '800', letterSpacing: 1.4 },
  title: { fontSize: 32, fontWeight: '900', letterSpacing: -0.6, lineHeight: 38 },
  body: { fontSize: 16, lineHeight: 22 },
  small: { fontSize: 13 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  rowTitle: { fontSize: 16, fontWeight: '700' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 12, borderWidth: 2 },
  outline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 12, borderRadius: 12, borderWidth: 1.5 },
  footer: { paddingHorizontal: 20, paddingBottom: 12, gap: 4 },
  primary: { padding: 16, borderRadius: 14, alignItems: 'center' },
  primaryText: { color: OCEAN.deep, fontSize: 17, fontWeight: '800' },
  glass: { backgroundColor: 'rgba(255,255,255,0.09)', borderRadius: 18, padding: 16, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  icon: { width: 64, height: 64, borderRadius: 16, marginBottom: 4 },
  secondary: { padding: 12, alignItems: 'center' },
});
