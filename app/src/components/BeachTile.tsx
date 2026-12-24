// A saved beach on the Beaches tab: a big gradient card with its best window this week.

import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { FONTS, Text } from './Text';

import { useAppState } from '../lib/AppState';
import { bestWindow, dayName, daylightSpans, formatTime, ms, shortDate, whenLabel } from '../lib/forecast';
import { useBeachSnapshot } from '../lib/useOfflineData';
import { zoneLabel } from '../lib/zone';
import { PalmCorner } from './BeachScene';
import { OCEAN, OceanPanel, scoreGradient } from './Ocean';
import { ScoreBadge, scoreNeon, scoreTier, useNow } from './ui';
import { t } from '../lib/i18n';

export function BeachTile({ id, name, unlocked, onOpen, onRemove }: {
  id: string; name: string; unlocked: boolean; onOpen: () => void; onRemove: () => void;
}) {
  const { settings } = useAppState();
  const snap = useBeachSnapshot(id);
  const now = useNow();
  const s = snap.data;

  const best = useMemo(() => {
    if (!s || !unlocked) return null;
    const lows = s.scores.low_tides.filter((l) => ms(l.time) + 2 * 3600_000 >= now);
    return bestWindow(lows, daylightSpans(s.detail.sun), now, settings.daylightOnly);
  }, [s, unlocked, now, settings.daylightOnly]);
  const tz = s?.detail.beach.timezone ?? null;
  const zone = zoneLabel(tz, now);
  const g = scoreGradient(best ? best.low.score : null);

  return (
    <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={t('Open {{name}}', { name: name })}>
      <OceanPanel from={g.from} to={g.to} style={styles.tile}>
        <PalmCorner opacity={0.4} />
        <View style={styles.top}>
          <Text style={styles.name} numberOfLines={1}>{s?.detail.beach.name ?? name}</Text>
          <Pressable onPress={onRemove} hitSlop={12} accessibilityLabel={t('Remove {{name}}', { name: name })}>
            <Ionicons name="close" size={18} color="rgba(255,255,255,0.7)" />
          </Pressable>
        </View>
        {!unlocked ? (
          <View style={styles.row}>
            <View style={styles.lock}><Ionicons name="lock-closed" size={22} color={OCEAN.sand} /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>{t('TIDECUT PRO')}</Text>
              <Text style={styles.when}>{t('Unlock this beach’s scores')}</Text>
            </View>
          </View>
        ) : best ? (
          <View style={styles.row}>
            <ScoreBadge score={best.low.score} size={58} />
            <View style={{ flex: 1 }}>
              <View style={styles.labelRow}>
                <Text style={[styles.label, { color: scoreNeon(best.low.score) }]}>{t('BEST DIG · {{tier}}', { tier: scoreTier(best.low.score).toUpperCase() })}</Text>
                <View style={styles.pill}><Text style={styles.pillText}>{whenLabel(ms(best.low.time), now, tz).toUpperCase()}</Text></View>
              </View>
              <Text style={styles.when}>{dayName(ms(best.low.time), now, tz)} · {shortDate(ms(best.low.time), tz)}</Text>
              <Text style={styles.time}>
                {formatTime(best.start, tz)} – {formatTime(best.end, tz)}{zone ? ` ${zone}` : ''}
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={22} color="rgba(255,255,255,0.8)" />
          </View>
        ) : (
          <View style={styles.row}>
            {snap.status === 'loading' ? <ActivityIndicator color="#fff" /> : null}
            <Text style={styles.time}>{snap.status === 'loading' ? t('Reading the tides…') : t('No upcoming low tides yet')}</Text>
          </View>
        )}
      </OceanPanel>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: { padding: 18, gap: 14 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flex: 1, color: '#fff', fontSize: 28, fontFamily: FONTS.display, letterSpacing: 0.8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  label: { color: OCEAN.sand, fontSize: 11, fontWeight: '800', letterSpacing: 1.1 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  pill: { backgroundColor: 'rgba(255,255,255,0.16)', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 },
  pillText: { color: '#fff', fontSize: 10, fontWeight: '900', letterSpacing: 0.8 },
  when: { color: '#fff', fontSize: 19, fontWeight: '900', marginTop: 4 },
  time: { color: 'rgba(255,248,235,0.85)', fontSize: 15, fontWeight: '700', marginTop: 1 },
  lock: { width: 58, height: 58, borderRadius: 29, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
});
