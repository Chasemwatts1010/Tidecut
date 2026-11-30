// Screen 2: one beach. Best window this week, 7-day tide & surf chart, every low tide with reasons.

import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';

import { LowTideCard } from '../../components/LowTideCard';
import { TideChart } from '../../components/TideChart';
import { Card, FreshnessBar, ScoreBadge, useNow, usePalette } from '../../components/ui';
import { useAppState } from '../../lib/AppState';
import {
  bestWindow, daylightSpans, forecastUpdatedAt, formatDay, formatHeight, formatTime, ms,
  scoreLabel, sourceWarnings, splitReason,
} from '../../lib/forecast';
import { useBeachSnapshot } from '../../lib/useOfflineData';

export default function BeachScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const p = usePalette();
  const now = useNow();
  const { settings, isSaved, toggleSaved } = useAppState();
  const snap = useBeachSnapshot(id);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const cardY = useRef<Record<string, number>>({});
  const listY = useRef(0);

  const s = snap.data;
  const view = useMemo(() => {
    if (!s) return null;
    const spans = daylightSpans(s.detail.sun);
    // Lows from a saved forecast may have passed; only show what's still ahead.
    const lows = s.scores.low_tides.filter((l) => ms(l.time) + 2 * 3600_000 >= now);
    return {
      lows,
      best: bestWindow(lows, spans, now, settings.daylightOnly),
      warnings: sourceWarnings(s.scores.sources),
      forecastAt: forecastUpdatedAt(s.scores.sources),
    };
  }, [s, now, settings.daylightOnly]);

  const name = s?.detail.beach.name ?? id;

  return (
    <>
      <Stack.Screen
        options={{
          title: name,
          headerRight: () => (
            <Pressable onPress={() => toggleSaved(id)} hitSlop={10} accessibilityRole="button">
              <Text style={{ color: p.accent, fontSize: 16, fontWeight: '600' }}>{isSaved(id) ? 'Saved ★' : 'Save ☆'}</Text>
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
            <Text style={{ color: p.text, fontWeight: '600' }}>No forecast for this beach yet</Text>
            <Text style={{ color: p.muted, marginTop: 4 }}>
              {snap.error} Once it downloads, it’s saved on your phone for offline use.
            </Text>
          </Card>
        ) : null}

        {view?.warnings.length ? (
          <View style={[styles.warn, { backgroundColor: p.warnBg }]}>
            {view.warnings.map((w) => <Text key={w} style={{ color: p.warnText }}>⚠︎ {w}</Text>)}
          </View>
        ) : null}

        {s && view ? (
          <>
            <Text style={[styles.h2, { color: p.text }]}>Best window this week</Text>
            {view.best ? (
              <Card style={{ borderColor: p.accent, borderWidth: 2 }}>
                <View style={styles.bestHead}>
                  <ScoreBadge score={view.best.low.score} size={56} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.bestDay, { color: p.text }]}>{formatDay(ms(view.best.low.time))}</Text>
                    <Text style={[styles.bestTime, { color: p.text }]}>
                      {formatTime(view.best.start)} – {formatTime(view.best.end)}
                    </Text>
                    <Text style={{ color: p.muted }}>
                      {scoreLabel(view.best.low.score)} · low tide {formatTime(ms(view.best.low.time))},{' '}
                      {formatHeight(view.best.low.height_ft, settings.units, 2)}
                      {view.best.daylight === false ? ' · at night' : ''}
                    </Text>
                  </View>
                </View>
                <View style={{ marginTop: 10, gap: 4 }}>
                  {view.best.low.reasons.map((r, i) => (
                    <Text key={i} style={{ color: p.text }}>• {splitReason(r).text}</Text>
                  ))}
                </View>
                {settings.daylightOnly && view.best.daylight === false ? (
                  <Text style={{ color: p.muted, marginTop: 8, fontSize: 12 }}>No daylight low tides this week, so this one is at night.</Text>
                ) : null}
              </Card>
            ) : (
              <Card><Text style={{ color: p.muted }}>No upcoming low tides in this forecast. Pull down to refresh.</Text></Card>
            )}

            <Text style={[styles.h2, { color: p.text }]}>Tide & surf, next 7 days</Text>
            <Card style={{ paddingHorizontal: 6 }}>
              <TideChart
                tides={s.detail.tides}
                marine={s.detail.marine_hourly}
                sun={s.detail.sun}
                lows={view.lows}
                best={view.best}
                units={settings.units}
                now={now}
                onSelectLow={(t) => {
                  const y = cardY.current[t];
                  if (y !== undefined) scrollRef.current?.scrollTo({ y: listY.current + y - 8, animated: true });
                }}
              />
            </Card>
            <Text style={{ color: p.muted, fontSize: 12 }}>
              Times are in your phone’s time zone. Scroll the chart sideways; tap a score to jump to it below.
            </Text>

            <Text style={[styles.h2, { color: p.text }]}>Every low tide ({view.lows.length})</Text>
            <View style={{ gap: 10 }} onLayout={(e) => (listY.current = e.nativeEvent.layout.y)}>
              {view.lows.map((l) => (
                <View key={l.time} onLayout={(e) => (cardY.current[l.time] = e.nativeEvent.layout.y)}>
                  <LowTideCard low={l} units={settings.units} highlight={view.best?.low.time === l.time} />
                </View>
              ))}
            </View>
          </>
        ) : null}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  h2: { fontSize: 18, fontWeight: '700', marginTop: 6 },
  warn: { padding: 10, borderRadius: 10, gap: 4 },
  bestHead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  bestDay: { fontSize: 15, fontWeight: '600' },
  bestTime: { fontSize: 22, fontWeight: '700' },
});
