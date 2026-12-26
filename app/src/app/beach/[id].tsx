// Screen 2: one beach. Best window this week, 7-day tide & surf chart, every low tide with reasons.

import { Stack, router, useLocalSearchParams } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useRef } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { FONTS, Text } from '../../components/Text';

import { CommunityFinds } from '../../components/CommunityFinds';
import { LowTideCard } from '../../components/LowTideCard';
import { TideChart } from '../../components/TideChart';
import { Card, FreshnessBar, ScoreBadge, scoreNeon, scoreTier, useNow, usePalette } from '../../components/ui';
import { useAppState } from '../../lib/AppState';
import { facingLabel } from '../../lib/facing';
import {
  bestWindow, dayName, daylightSpans, forecastUpdatedAt, formatHeight, formatTime, groupByDay, ms, shortDate, whenLabel,
  scoreLabel, sourceWarnings,
} from '../../lib/forecast';
import { openPaywall } from '../../lib/pro/openPaywall';
import { FREE_SAVED_BEACHES, scoresUnlocked } from '../../lib/pro/plan';
import { usePro } from '../../lib/pro/ProContext';
import { useSaveBeach } from '../../lib/pro/useSaveBeach';
import { useBeachSnapshot } from '../../lib/useOfflineData';
import { zoneLabel } from '../../lib/zone';
import { OceanPanel, scoreGradient } from '../../components/Ocean';
import { t } from '../../lib/i18n';
import { lowReasons } from '../../lib/reasons';

export default function BeachScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const p = usePalette();
  const now = useNow();
  const { settings, saved, isSaved, facingFor, updateSettings } = useAppState();
  // Ticks "Check its best dig time" on the getting-started checklist.
  useEffect(() => {
    if (!settings.openedForecast) updateSettings({ openedForecast: true });
  }, [settings.openedForecast, updateSettings]);
  const { isPro } = usePro();
  const toggleSaved = useSaveBeach();
  // Free: scores for the first saved beach only. The tide chart is always free.
  const unlocked = scoresUnlocked(isPro, saved, id);
  const snap = useBeachSnapshot(id);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const cardY = useRef<Record<string, { y: number; day: string }>>({});
  const listY = useRef(0);
  const dayY = useRef<Record<string, number>>({});

  const s = snap.data;
  const view = useMemo(() => {
    if (!s) return null;
    const spans = daylightSpans(s.detail.sun);
    // Lows from a saved forecast may have passed; only show what's still ahead.
    const lows = s.scores.low_tides.filter((l) => ms(l.time) + 2 * 3600_000 >= now);
    const tzone = s.detail.beach.timezone ?? null;
    return {
      lows,
      days: groupByDay(lows, tzone).map((d) => ({ ...d, top: Math.max(...d.items.map((l) => l.score)) })),
      best: bestWindow(lows, spans, now, settings.daylightOnly),
      warnings: sourceWarnings(s.scores.sources),
      forecastAt: forecastUpdatedAt(s.scores.sources),
    };
  }, [s, now, settings.daylightOnly]);
  const heroTint = view?.best ? scoreNeon(view.best.low.score) : p.accent;

  const name = s?.detail.beach.name ?? id;
  const info = s ? { id, name, latitude: s.detail.beach.latitude, longitude: s.detail.beach.longitude } : undefined;
  const station = s?.detail.beach.station ?? null;
  const modelTides = station?.source === 'model' || s?.detail.beach.noaa_station === 'model';
  const defaultFacing = s ? (s.detail.beach.facing_default_deg ?? s.detail.beach.facing_deg) : null;
  const facing = facingFor(id) ?? defaultFacing;
  // The beach's own clock. `zone` names it ("PST") only when it differs from the phone's.
  const tz = s?.detail.beach.timezone ?? null;
  const zone = zoneLabel(tz, now);
  const timesNote = zone
    ? t('Times are local to the beach ({{zone}}).', { zone: zone })
    : tz ? t('Times are local to the beach.') : t('Times are in your phone’s time zone.');

  return (
    <>
      <Stack.Screen
        options={{
          title: name,
          headerRight: () => (
            <Pressable onPress={() => toggleSaved(id, info)} hitSlop={10} accessibilityRole="button">
              <Text style={{ color: isSaved(id) ? p.sand : p.onBrand, fontSize: 16, fontWeight: '700' }}>{isSaved(id) ? t('Saved ★') : t('Save ☆')}</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView
        ref={scrollRef}
        style={{ backgroundColor: p.bg }}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={snap.status === 'refreshing'} onRefresh={snap.refresh} />}
      >
        <FreshnessBar status={snap.status} downloadedAt={snap.downloadedAt} error={snap.error}
          onRetry={snap.refresh} forecastAt={view?.forecastAt} />

        {snap.status === 'error' && !s ? (
          <Card>
            <Text style={{ color: p.text, fontWeight: '600' }}>{t('No forecast for this beach yet')}</Text>
            <Text style={{ color: p.muted, marginTop: 4 }}>{t('{{error}} Once it downloads, it’s saved on your phone for offline use.', { error: snap.error })}</Text>
          </Card>
        ) : null}


        {view?.warnings.length ? (
          <View style={[styles.warn, { backgroundColor: p.warnBg }]}>
            {view.warnings.map((w) => <Text key={w} style={{ color: p.warnText }}>⚠︎ {w}</Text>)}
          </View>
        ) : null}

        {s && view && !unlocked ? (
          <Card style={{ gap: 10, borderColor: p.accent, borderWidth: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="lock-closed" size={18} color={p.accent} />
              <Text style={[styles.lockTitle, { color: p.text }]}>{t('Scores for this beach are in Tidecut Pro')}</Text>
            </View>
            <Text style={{ color: p.muted }}>
              {saved.length < FREE_SAVED_BEACHES
                ? t('Save this beach to see its scores and best window for free. Tidecut Pro adds scores for every beach.')
                : t('The free plan includes scores for {{FREE_SAVED_BEACHES}} saved beach. Tidecut Pro adds every beach, plus unlimited find scans.', { FREE_SAVED_BEACHES: FREE_SAVED_BEACHES })}
            </Text>
            {saved.length < FREE_SAVED_BEACHES ? (
              <Pressable onPress={() => toggleSaved(id)} style={[styles.lockButton, { backgroundColor: p.accent }]} accessibilityRole="button">
                <Text style={styles.lockButtonText}>{t('Save this beach')}</Text>
              </Pressable>
            ) : (
              <Pressable onPress={() => openPaywall('scores')} style={[styles.lockButton, { backgroundColor: p.accent }]} accessibilityRole="button">
                <Text style={styles.lockButtonText}>{t('See Tidecut Pro')}</Text>
              </Pressable>
            )}
          </Card>
        ) : null}

        {s && view && !unlocked ? (
          <>
            <Text style={[styles.h2, { color: p.text }]}>{t('The week ahead')}</Text>
            <Card style={{ paddingHorizontal: 6 }}>
              <TideChart tides={s.detail.tides} marine={s.detail.marine_hourly} sun={s.detail.sun}
                lows={[]} best={null} units={settings.units} now={now} timeZone={tz} />
            </Card>
            <Text style={{ color: p.muted, fontSize: 12 }}>{t('{{timesNote}} Scroll the chart sideways.', { timesNote: timesNote })}</Text>
            {modelTides ? (
              <View style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
                <Ionicons name="information-circle-outline" size={16} color={p.warnText} style={{ marginTop: 1 }} />
                <Text style={{ color: p.warnText, fontSize: 12, flex: 1 }}>
                  {t('Estimated tides: there’s no tide station nearby, so times can be off by up to 30 minutes. Plan to arrive a little early.')}
                </Text>
              </View>
            ) : null}
          </>
        ) : null}

        {s && view && unlocked ? (
          <>
            <Text style={[styles.h2, { color: p.text }]}>{t('Best dig this week')}</Text>
            {view.best ? (
              <OceanPanel {...scoreGradient(view.best.low.score)}>
                <View style={styles.bestHead}>
                  <ScoreBadge score={view.best.low.score} size={72} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.heroLabel, { color: scoreNeon(view.best.low.score) }]}>{t('{{tier}} DIG · {{label}}', { tier: scoreTier(view.best.low.score).toUpperCase(), label: scoreLabel(view.best.low.score).toUpperCase() })}</Text>
                    <Text style={[styles.bestDay, { color: p.onBrand }]}>
                      {dayName(ms(view.best.low.time), now, tz)} · {shortDate(ms(view.best.low.time), tz)}
                    </Text>
                    <View style={[styles.whenPill, { backgroundColor: 'rgba(255,255,255,0.14)' }]}>
                      <Text style={styles.whenPillText}>{whenLabel(ms(view.best.low.time), now, tz).toUpperCase()}</Text>
                    </View>
                  </View>
                </View>
                <Text style={[styles.bestTime, { color: p.onBrand }]}>
                  {formatTime(view.best.start, tz)} – {formatTime(view.best.end, tz)}
                </Text>
                <Text style={{ color: p.onBrandMuted }}>{t('Low tide {{formatTime}}, {{formatHeight}}{{v}}{{v2}}', { formatTime: formatTime(ms(view.best.low.time), tz), formatHeight: formatHeight(view.best.low.height_ft, settings.units, 2), v: zone ? t(' · times in {{zone}}', { zone: zone }) : '', v2: view.best.daylight === false ? t(' · at night') : '' })}</Text>
                <View style={[styles.heroReasons, { borderColor: 'rgba(255,255,255,0.14)' }]}>
                  {lowReasons(view.best.low, settings.units).map((r, i) => (
                    <View key={i} style={styles.heroReason}>
                      <Ionicons name="checkmark-circle" size={16} color={heroTint} style={{ marginTop: 2 }} />
                      <Text style={{ color: p.onBrand, flex: 1, lineHeight: 20 }}>{r.text}</Text>
                    </View>
                  ))}
                </View>
                <Pressable onPress={() => router.push({ pathname: '/share/beach/[id]', params: { id } })}
                  accessibilityRole="button" style={[styles.heroShare, { backgroundColor: p.accent }]}>
                  <Ionicons name="share-outline" size={18} color={p.onAccent} />
                  <Text style={{ color: p.onAccent, fontWeight: '800' }}>{t('Share this dig')}</Text>
                </Pressable>
                {settings.daylightOnly && view.best.daylight === false ? (
                  <Text style={{ color: p.onBrandMuted, marginTop: 8, fontSize: 12 }}>{t('No daylight low tides this week, so this one is at night.')}</Text>
                ) : null}
              </OceanPanel>
            ) : (
              <Card><Text style={{ color: p.muted }}>{t('No upcoming low tides in this forecast. Pull down to refresh.')}</Text></Card>
            )}

            <Text style={[styles.h2, { color: p.text }]}>{t('Day by day')}</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.strip}>
              {view.days.map((d) => {
                const isBest = view.best ? d.items.some((l) => l.time === view.best!.low.time) : false;
                return (
                  <Pressable key={d.key} accessibilityRole="button"
                    accessibilityLabel={t('{{dayName}}, best score {{top}}', { dayName: dayName(d.t, now, tz), top: d.top })}
                    onPress={() => {
                      const y = dayY.current[d.key];
                      if (y !== undefined) scrollRef.current?.scrollTo({ y: listY.current + y - 8, animated: true });
                    }}
                    style={[styles.dayChip, { backgroundColor: p.card, borderColor: isBest ? scoreNeon(d.top) : p.border }]}>
                    <Text style={[styles.dayChipName, { color: p.text }]}>{dayName(d.t, now, tz, true)}</Text>
                    <Text style={{ color: p.muted, fontSize: 12 }}>{shortDate(d.t, tz)}</Text>
                    <ScoreBadge score={d.top} size={40} />
                    <Text style={{ color: scoreNeon(d.top), fontSize: 11, fontWeight: '800' }}>{scoreTier(d.top).toUpperCase()}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Text style={{ color: p.muted, fontSize: 12 }}>{t('Each day’s best low tide. Tap a day for the details.')}</Text>

            <Text style={[styles.h2, { color: p.text }]}>{t('The week ahead')}</Text>
            <Card style={{ paddingHorizontal: 6 }}>
              <TideChart
                tides={s.detail.tides}
                marine={s.detail.marine_hourly}
                sun={s.detail.sun}
                lows={view.lows}
                best={view.best}
                units={settings.units}
                now={now}
                timeZone={tz}
                onSelectLow={(when) => {
                  const c = cardY.current[when];
                  const dy = c ? dayY.current[c.day] : undefined;
                  if (c && dy !== undefined) scrollRef.current?.scrollTo({ y: listY.current + dy + c.y - 8, animated: true });
                }}
              />
            </Card>
            <Text style={{ color: p.muted, fontSize: 12 }}>{t('{{timesNote}} Scroll the chart sideways; tap a score to jump to it below.', { timesNote: timesNote })}</Text>

            <CommunityFinds beachId={id} />

            <Text style={[styles.h2, { color: p.text }]}>{t('Every low tide')}</Text>
            <View style={{ gap: 18 }} onLayout={(e) => (listY.current = e.nativeEvent.layout.y)}>
              {view.days.map((d) => (
                <View key={d.key} style={{ gap: 10 }} onLayout={(e) => (dayY.current[d.key] = e.nativeEvent.layout.y)}>
                  <View style={styles.dayHead}>
                    <Text style={[styles.dayHeadName, { color: p.text }]}>{dayName(d.t, now, tz)}</Text>
                    <Text style={{ color: p.muted, fontSize: 15, fontWeight: '700' }}>{shortDate(d.t, tz)}</Text>
                  </View>
                  {d.items.map((l) => (
                    <View key={l.time} onLayout={(e) => (cardY.current[l.time] = { y: e.nativeEvent.layout.y, day: d.key })}>
                      <LowTideCard low={l} units={settings.units} highlight={view.best?.low.time === l.time}
                        timeZone={tz} zone={zone} showDay={false} />
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </>
        ) : null}
        {s ? (
          <>
          <Text style={[styles.h2, { color: p.text }]}>{t('About this forecast')}</Text>
          <Card style={{ gap: 8 }}>
            <View style={styles.infoRow}>
              <Ionicons name="water-outline" size={18} color={p.accent} />
              <Text style={{ color: p.text, flex: 1 }}>
                {station?.source === 'model' || s.detail.beach.noaa_station === 'model'
                  ? t('Tides from a global ocean model (no tide station nearby). Times can be off by up to half an hour.')
                  : t('Tides from NOAA station {{v}}{{v2}}', { v: station?.name ?? s.detail.beach.noaa_station, v2: station?.distance_mi != null ? t(', {{distance_mi}} mi away', { distance_mi: station.distance_mi }) : '' })}
              </Text>
            </View>
            {station?.far ? (
              <Text style={{ color: p.warnText }}>{t('⚠︎ That’s more than 15 miles from this beach, so tide times and heights here may be less accurate.')}</Text>
            ) : null}
            {facing != null ? (
              <View style={styles.infoRow}>
                <Ionicons name="navigate-outline" size={18} color={p.accent} style={{ transform: [{ rotate: `${facing - 45}deg` }] }} />
                <Text style={{ color: p.text, flex: 1 }}>{t('Faces {{facingLabel}}{{v}}', { facingLabel: facingLabel(facing), v: facingFor(id) != null ? t(' (your setting)') : '' })}</Text>
                <Pressable
                  onPress={() => router.push({
                    pathname: '/beach/facing',
                    params: { id, name, lat: String(s.detail.beach.latitude), lon: String(s.detail.beach.longitude),
                      deg: String(facing), defaultDeg: String(defaultFacing) },
                  })}
                  hitSlop={8} accessibilityRole="button">
                  <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Change')}</Text>
                </Pressable>
              </View>
            ) : null}
          </Card>
          </>
        ) : null}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  h2: { fontSize: 24, fontFamily: FONTS.display, letterSpacing: 0.8, marginTop: 10 },
  warn: { padding: 10, borderRadius: 10, gap: 4 },
  bestHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  bestDay: { fontSize: 22, fontWeight: '900' },
  whenPill: { alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 3, borderRadius: 10, marginTop: 6 },
  whenPillText: { color: '#fff', fontSize: 11, fontWeight: '900', letterSpacing: 1 },
  strip: { gap: 10, paddingVertical: 2 },
  dayChip: { width: 78, alignItems: 'center', gap: 4, paddingVertical: 12, borderRadius: 16, borderWidth: 2 },
  dayChipName: { fontSize: 15, fontWeight: '800' },
  dayHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginTop: 4 },
  dayHeadName: { fontSize: 22, fontWeight: '900' },
  bestTime: { fontSize: 50, lineHeight: 52, fontFamily: FONTS.display, marginTop: 16, letterSpacing: 0.5 },
  hero: { borderRadius: 20, padding: 20, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 }, elevation: 4 },
  heroLabel: { fontSize: 12, fontWeight: '800', letterSpacing: 1.2 },
  heroReasons: { marginTop: 14, paddingTop: 14, borderTopWidth: 1, gap: 8 },
  heroReason: { flexDirection: 'row', gap: 8 },
  heroShare: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 16,
    paddingVertical: 12, borderRadius: 12 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lockTitle: { fontSize: 16, fontWeight: '700', flex: 1 },
  lockButton: { borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  lockButtonText: { color: '#1A1206', fontWeight: '700', fontSize: 16 },
});
