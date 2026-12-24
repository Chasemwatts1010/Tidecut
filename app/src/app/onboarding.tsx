// First-launch intro, a few short steps:
//   1. About you: a name to greet with, what they hunt, how long they've been at it (all optional)
//   2. Home beach: nearest first if they share their location
//   3. How Tidecut works: the score in three bands, the tabs, and a tip picked for them
//   4. Pro (skipped for Pro members)
// Shown once (settings.onboarded); Settings (gear, top left) → About → "Show the intro again" replays it.
// It asks for nothing up front: location only if the person taps "Use my location".

import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Location from 'expo-location';
import { router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FONTS, Text, TextInput } from '../components/Text';

import { SceneBanner } from '../components/BeachScene';
import { OCEAN, OceanBackground } from '../components/Ocean';
import { ScoreBadge } from '../components/ui';
import { useAppState } from '../lib/AppState';
import { getPosition, LocationError, type Position } from '../lib/finds/location';
import {
  cleanName, EXPERIENCE_OPTIONS, HUNT_OPTIONS, milesLabel, nearestFirst, personalTip, SCORE_BANDS,
} from '../lib/onboarding';
import { openPaywall } from '../lib/pro/openPaywall';
import { PRO_FEATURES } from '../lib/pro/plan';
import { usePro } from '../lib/pro/ProContext';
import { useSaveBeach } from '../lib/pro/useSaveBeach';
import { t, tk } from '../lib/i18n';
import type { Experience, HuntTarget } from '../lib/storage';
import { useBeachList } from '../lib/useOfflineData';

const ICON = require('../../assets/icon.png');
/** With a location, the nearest few beaches are plenty to choose from. */
const NEAREST_SHOWN = 6;

const C = {
  text: '#F4EFE6', muted: 'rgba(244,239,230,0.72)', card: 'rgba(255,255,255,0.07)',
  border: 'rgba(255,255,255,0.16)', gold: OCEAN.sand, onGold: '#1A1206', err: '#ffb4b4',
};

const TABS = [
  { icon: 'map-marker-radius', title: tk('Beaches'), text: tk('Your beaches and their best dig times this week.') },
  { icon: 'map', title: tk('Map'), text: tk('Every beach on a map. Tap the coast to add your own spot.') },
  { icon: 'treasure-chest', title: tk('Finds'), text: tk('Log what you dig up with a photo and the spot. Not sure what it is? Tap “Identify a find”.') },
  { icon: 'account-circle', title: tk('Profile'), text: tk('Your account, Tidecut Pro and your name on shared finds. Settings is the gear, top left.') },
] as const;

export default function OnboardingScreen() {
  const { saved, settings, updateSettings } = useAppState();
  const saveBeach = useSaveBeach();
  const { isPro } = usePro();
  const list = useBeachList();
  const scroll = useRef<ScrollViewInstance>(null);
  const pages = isPro ? 3 : 4;
  const [page, setPage] = useState(0);

  // About you (prefilled on a replay)
  const [name, setName] = useState(settings.name ?? '');
  const [hunting, setHunting] = useState<HuntTarget[]>(settings.hunting ?? []);
  const [experience, setExperience] = useState<Experience | undefined>(settings.experience);
  const first = cleanName(name);

  // Home beach
  const [pos, setPos] = useState<Position | null>(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  // Nothing is picked for them: they tap the beach they want (or pick later).
  const [home, setHome] = useState<string | null>(saved[0] ?? null);
  const allRows = nearestFirst(list.data ?? [], pos);
  const rows = pos ? allRows.slice(0, NEAREST_SHOWN) : allRows;
  const homeName = allRows.find((r) => r.beach.id === home)?.beach.name;

  // If the person already allowed location (a replay, or a reinstall), sort nearest first
  // without asking anything.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    Location.getForegroundPermissionsAsync()
      .then((perm) => (perm.status === 'granted' ? locate() : undefined))
      .catch(() => undefined);
  }, []);

  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [page]);

  async function locate() {
    setLocating(true);
    setLocError(null);
    try {
      const here = await getPosition();
      setPos(here);
    } catch (e) {
      setLocError(e instanceof LocationError ? e.message : t('Couldn’t get your location.'));
    } finally {
      setLocating(false);
    }
  }

  function toggleHunt(id: HuntTarget) {
    setHunting((h) => (h.includes(id) ? h.filter((x) => x !== id) : [...h, id]));
  }

  function saveAboutYou() {
    updateSettings({ name: first || undefined, hunting, experience });
  }

  /** False if the free plan is full and the paywall opened instead. */
  function saveHome(): boolean {
    // A replay with the home beach already saved changes nothing.
    if (!home || saved.includes(home)) return true;
    return saveBeach(home);
  }

  function finish(then?: 'pro') {
    updateSettings({ onboarded: true, name: first || undefined, hunting, experience });
    if (router.canGoBack()) router.back();
    else router.replace('/');
    if (then === 'pro') setTimeout(() => openPaywall('settings'), 350);
  }

  const next = () => setPage((n) => Math.min(pages - 1, n + 1));
  const back = () => setPage((n) => Math.max(0, n - 1));
  const last = page === pages - 1;

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: OCEAN.deep }]} edges={['top', 'bottom']}>
      <OceanBackground from={OCEAN.deep} to={OCEAN.navy} height={900} />
      <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />

      <View style={styles.topBar}>
        {page > 0 ? (
          <Pressable onPress={back} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('Back')} style={styles.topBtn}>
            <Ionicons name="chevron-back" size={22} color={C.text} />
            <Text style={styles.topText}>{t('Back')}</Text>
          </Pressable>
        ) : <View style={styles.topBtn} />}
        <Text style={styles.step} accessibilityRole="text">{t('Step {{n}} of {{total}}', { n: page + 1, total: pages })}</Text>
        <Pressable onPress={() => finish()} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('Skip the intro')}
          style={[styles.topBtn, { justifyContent: 'flex-end' }]}>
          <Text style={styles.topText}>{t('Skip')}</Text>
        </Pressable>
      </View>
      <View style={styles.progress} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[styles.progressFill, { width: `${((page + 1) / pages) * 100}%` }]} />
      </View>

      <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {page === 0 ? (
          <>
            <SceneBanner mood="day" height={190} style={{ marginBottom: 6 }}>
              <Image source={ICON} style={[styles.icon, { marginBottom: 40 }]} accessibilityIgnoresInvertColors />
            </SceneBanner>
            <Text style={styles.title} accessibilityRole="header">{t('Welcome to Tidecut')}</Text>
            <Text style={styles.body}>
              {t('We’ll tell you the best time to hunt your beach. Three quick questions so it fits you. All optional.')}
            </Text>

            <Text style={styles.label}>{t('What should we call you?')}</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder={t('Your first name')}
              placeholderTextColor={C.muted}
              style={styles.input}
              autoCapitalize="words"
              autoComplete="given-name"
              textContentType="givenName"
              returnKeyType="done"
              maxLength={24}
              accessibilityLabel={t('Your first name')}
            />

            <Text style={styles.label}>{t('What do you hunt for?')}</Text>
            <Text style={styles.hint}>{t('Pick any.')}</Text>
            <View style={styles.chips}>
              {HUNT_OPTIONS.map((o) => {
                const on = hunting.includes(o.id);
                return (
                  <Pressable key={o.id} onPress={() => toggleHunt(o.id)} accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }} style={[styles.chip, on && styles.chipOn]}>
                    <MaterialCommunityIcons name={o.icon as never} size={20} color={on ? C.onGold : C.gold} />
                    <Text style={[styles.chipText, on && { color: C.onGold }]}>{t(o.label)}</Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.label}>{t('How long have you been detecting?')}</Text>
            <View style={styles.chips}>
              {EXPERIENCE_OPTIONS.map((o) => {
                const on = experience === o.id;
                return (
                  <Pressable key={o.id} onPress={() => setExperience(on ? undefined : o.id)} accessibilityRole="radio"
                    accessibilityState={{ selected: on }} style={[styles.chip, on && styles.chipOn]}>
                    <Text style={[styles.chipText, on && { color: C.onGold }]}>{t(o.label)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : page === 1 ? (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {first ? t('Where do you hunt most, {{name}}?', { name: first }) : t('Where do you hunt most?')}
            </Text>
            <Text style={styles.body}>
              {t('Tap your home beach to save it. Not sure yet? Skip it. You can pick any beach later.')}
            </Text>
            {Platform.OS !== 'web' ? (
              <Pressable onPress={locate} disabled={locating} accessibilityRole="button"
                style={[styles.outline, pos && { opacity: 0.85 }]}>
                {locating ? <ActivityIndicator color={C.gold} /> : <Ionicons name="locate" size={20} color={C.gold} />}
                <Text style={styles.outlineText}>{pos ? t('Showing beaches near you') : t('Find beaches near me')}</Text>
              </Pressable>
            ) : null}
            {locError ? <Text style={{ color: C.err }}>{locError}</Text> : null}
            {list.data === null && list.status !== 'error' ? <ActivityIndicator color={C.gold} style={{ marginTop: 20 }} /> : null}
            {list.status === 'error' && !list.data ? (
              <Text style={styles.body}>{t('Couldn’t load beaches right now. You can pick one later from the Beaches tab.')}</Text>
            ) : null}
            <View style={{ gap: 10 }}>
              {rows.map(({ beach, miles }, i) => {
                const on = home === beach.id;
                return (
                  <Pressable key={beach.id} onPress={() => setHome(on ? null : beach.id)} accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`${beach.name}${miles !== null ? `, ${milesLabel(miles, settings.units)}` : ''}`}
                    style={[styles.choice, on && { borderColor: C.gold, backgroundColor: 'rgba(242,179,61,0.12)' }]}>
                    <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={26} color={on ? C.gold : C.muted} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.choiceTitle}>{beach.name}</Text>
                      {miles !== null ? (
                        <Text style={styles.hint}>{milesLabel(miles, settings.units)}{i === 0 ? ` · ${t('closest')}` : ''}</Text>
                      ) : null}
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.note}>
              <Ionicons name="search" size={18} color={C.muted} />
              <Text style={[styles.hint, { flex: 1 }]}>
                {t('Don’t see yours? Skip this, then search any beach or town from the Beaches tab.')}
              </Text>
            </View>
          </>
        ) : page === 2 ? (
          <>
            <Text style={styles.title} accessibilityRole="header">{t('How Tidecut works')}</Text>
            <Text style={styles.body}>
              {t('Every low tide gets a dig score from 1 to 10. It mixes how low the tide drops, how much surf cut the sand, the wind, and daylight.')}
            </Text>
            <View style={styles.glass}>
              {SCORE_BANDS.map((b) => (
                <View key={b.title} style={styles.row}>
                  <ScoreBadge score={b.score} size={44} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.choiceTitle}>{t(b.title)}</Text>
                    <Text style={styles.hint}>{t(b.text)}</Text>
                  </View>
                </View>
              ))}
            </View>

            <Text style={styles.label}>{t('Getting around')}</Text>
            <View style={styles.glass}>
              {TABS.map((tab) => (
                <View key={tab.title} style={styles.row}>
                  <View style={styles.tabIcon}>
                    <MaterialCommunityIcons name={tab.icon} size={22} color={C.gold} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.choiceTitle}>{t(tab.title)}</Text>
                    <Text style={styles.hint}>{t(tab.text)}</Text>
                  </View>
                </View>
              ))}
            </View>

            <View style={[styles.glass, styles.tip]}>
              <Ionicons name="bulb" size={22} color={C.gold} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.choiceTitle, { color: C.gold }]}>{first ? t('A tip for you, {{name}}', { name: first }) : t('A tip for you')}</Text>
                <Text style={styles.hint}>{personalTip(experience, hunting)}</Text>
              </View>
            </View>
            <Text style={styles.small}>{t('Scores are forecasts and can’t promise finds. Always follow local detecting rules.')}</Text>
          </>
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header">{t('Want more beaches?')}</Text>
            <Text style={styles.body}>
              {t('Free covers one beach’s scores, tide charts everywhere, your finds log and 3 scans a month. Pro adds:')}
            </Text>
            <View style={styles.glass}>
              {PRO_FEATURES.map((f) => (
                <View key={f.title} style={styles.row}>
                  <Ionicons name={f.icon} size={24} color={C.gold} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.choiceTitle}>{t(f.title)}</Text>
                    <Text style={styles.hint}>{t(f.text)}</Text>
                  </View>
                </View>
              ))}
            </View>
            <Text style={styles.small}>{t('You can try Pro free for 3 days, or decide later from Settings.')}</Text>
          </>
        )}
      </ScrollView>

      <View style={styles.footer}>
        {page === 0 ? (
          <Primary label={first ? t('Nice to meet you, {{name}}', { name: first }) : t('Continue')} onPress={() => { saveAboutYou(); next(); }} />
        ) : page === 1 ? (
          <Primary
            label={homeName ? t('Save {{beach}}', { beach: homeName }) : t('I’ll pick one later')}
            onPress={() => { if (saveHome()) next(); }}
          />
        ) : !last ? (
          <Primary label={t('Got it')} onPress={next} />
        ) : isPro ? null : (
          <>
            <Primary label={t('Try Pro free for 3 days')} onPress={() => finish('pro')} />
            <Pressable onPress={() => finish()} accessibilityRole="button" style={styles.secondary}>
              <Text style={styles.secondaryText}>{t('Start with Free')}</Text>
            </Pressable>
          </>
        )}
        {last && isPro ? <Primary label={first ? t('Let’s go, {{name}}', { name: first }) : t('Start hunting')} onPress={() => finish()} /> : null}
        {page === 1 && home ? (
          <Pressable onPress={() => { setHome(null); next(); }} accessibilityRole="button" style={styles.secondary}>
            <Text style={styles.secondaryText}>{t('I’ll pick later')}</Text>
          </Pressable>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

function Primary({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button"
      style={({ pressed }) => [styles.primary, pressed && { opacity: 0.85 }]}>
      <Text style={styles.primaryText} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 },
  topBtn: { flexDirection: 'row', alignItems: 'center', gap: 2, minWidth: 76, minHeight: 44 },
  topText: { color: C.text, fontSize: 16, fontFamily: FONTS.bold },
  step: { color: C.muted, fontSize: 14, fontFamily: FONTS.bold },
  progress: { height: 4, marginHorizontal: 20, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: C.gold },
  content: { padding: 20, gap: 14, paddingBottom: 32 },
  icon: { width: 72, height: 72, borderRadius: 18 },
  title: { color: C.text, fontSize: 30, fontFamily: FONTS.black, letterSpacing: -0.5, lineHeight: 36 },
  body: { color: C.muted, fontSize: 17, lineHeight: 24 },
  label: { color: C.text, fontSize: 18, fontFamily: FONTS.extrabold, marginTop: 10 },
  hint: { color: C.muted, fontSize: 15, lineHeight: 21 },
  small: { color: C.muted, fontSize: 13, lineHeight: 18 },
  input: {
    color: C.text, fontSize: 18, paddingHorizontal: 16, paddingVertical: 14, borderRadius: 14,
    borderWidth: 1.5, borderColor: C.border, backgroundColor: C.card, minHeight: 52,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, minHeight: 48,
    borderRadius: 24, borderWidth: 1.5, borderColor: C.border, backgroundColor: C.card,
  },
  chipOn: { backgroundColor: C.gold, borderColor: C.gold },
  chipText: { color: C.text, fontSize: 16, fontFamily: FONTS.bold },
  outline: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 52,
    borderRadius: 14, borderWidth: 1.5, borderColor: C.gold,
  },
  outlineText: { color: C.gold, fontSize: 16, fontFamily: FONTS.bold },
  choice: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, minHeight: 64, borderRadius: 14,
    borderWidth: 2, borderColor: C.border, backgroundColor: C.card,
  },
  choiceTitle: { color: C.text, fontSize: 17, fontFamily: FONTS.bold },
  note: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginTop: 4 },
  glass: { backgroundColor: C.card, borderRadius: 18, padding: 16, gap: 16, borderWidth: 1, borderColor: C.border },
  row: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  tabIcon: {
    width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'rgba(242,179,61,0.12)',
  },
  tip: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, borderColor: 'rgba(242,179,61,0.4)' },
  footer: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12, gap: 2 },
  primary: { minHeight: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, backgroundColor: C.gold },
  primaryText: { color: C.onGold, fontSize: 18, fontFamily: FONTS.extrabold },
  secondary: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: C.muted, fontSize: 16, fontFamily: FONTS.bold },
});
