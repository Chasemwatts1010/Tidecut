// Small shared building blocks and the colour palette.

import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { FONTS, Text } from './Text';

import { formatDayTime, timeAgo } from '../lib/forecast';
import type { LoadStatus } from '../lib/useOfflineData';
import { t } from '../lib/i18n';

export function usePalette() {
  return NIGHT;
}

// The Tidecut look: a night dig. Charcoal like a field bag, warm white text, treasure gold for actions,
// sea teal for the tide. One dark theme everywhere.
const NIGHT = {
  dark: true,
  bg: '#0B0D10', card: '#15181D', cardHi: '#1D2128', text: '#F4EFE6', muted: '#9C9585', border: 'rgba(255,236,200,0.09)',
  accent: '#F2B33D', accentBright: '#FFD36B', tide: '#4FD1C5', tideFill: 'rgba(79,209,197,0.16)', surf: '#8FA3B8',
  night: 'rgba(0,0,0,0.42)', warnBg: '#2E2310', warnText: '#FFCF6B', errBg: '#3B1613', errText: '#FF9A8A',
  /** Headers and hero panels. */
  brand: '#0B0D10', brandDeep: '#060708', onBrand: '#ffffff', onBrandMuted: 'rgba(255,248,235,0.74)',
  sand: '#F2B33D', accentSoft: 'rgba(242,179,61,0.14)', glow: '#F2B33D',
  /** Text on a gold button. */
  onAccent: '#1A1206',
};
export type Palette = ReturnType<typeof usePalette>;

/** Re-render every minute so "x min ago" stays true. */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * Each score is a metal, the way detectorists rank a signal: 8-10 gold, 6-7 silver, 5 copper,
 * 3-4 iron, 1-2 trash (pull tabs). These are the colours of those metals.
 */
export function scoreNeon(score: number): string {
  if (score >= 8) return '#FFC83D';
  if (score >= 6) return '#D9E1EA';
  if (score >= 5) return '#E8834A';
  if (score >= 3) return '#9A8B7E';
  return '#E0524A';
}

/** The metal name for a score: Gold, Silver, Copper, Iron or Trash. */
export function scoreTier(score: number): string {
  if (score >= 8) return t('Gold');
  if (score >= 6) return t('Silver');
  if (score >= 5) return t('Copper');
  if (score >= 3) return t('Iron');
  return t('Trash');
}

/** A glowing ring with the score inside: dark centre, neon ring and number. */
export function ScoreBadge({ score, size = 40, ring }: { score: number; size?: number; ring?: string }) {
  const c = scoreNeon(score);
  return (
    <View style={[styles.badge, { width: size, height: size, borderRadius: size / 2, backgroundColor: 'rgba(5,10,20,0.72)',
      borderWidth: Math.max(2, size / 16), borderColor: ring ?? c, shadowColor: c }]}>
      <Text style={[styles.badgeText, { fontSize: size * 0.6, lineHeight: size * 0.66, color: c, paddingTop: size * 0.06 }]}>{score}</Text>
    </View>
  );
}

/**
 * "Updated 12 min ago" plus an offline / error notice. Always visible on data
 * screens so people know how old what they're looking at is.
 */
export function FreshnessBar({
  status, downloadedAt, error, onRetry, forecastAt,
}: {
  status: LoadStatus;
  downloadedAt: string | null;
  error: string | null;
  onRetry: () => void;
  forecastAt?: number | null;
}) {
  const p = usePalette();
  const now = useNow();
  const when = downloadedAt ? Date.parse(downloadedAt) : null;

  if (status === 'loading') {
    return (
      <View style={[styles.bar, { backgroundColor: p.accentSoft }]}>
        <ActivityIndicator size="small" />
        <Text style={[styles.barText, { color: p.muted }]}>{t('Downloading forecast…')}</Text>
      </View>
    );
  }

  const offline = status === 'offline' || status === 'error';
  if (!offline) {
    // All good: one quiet line, not a box of timestamps.
    return (
      <Pressable onPress={onRetry} accessibilityRole="button" accessibilityHint={t('Downloads the latest forecast')}
        style={styles.quiet} hitSlop={8}>
        {status === 'refreshing' ? <ActivityIndicator size="small" /> : <View style={[styles.dot, { backgroundColor: '#4FD1C5', shadowColor: '#4FD1C5', shadowOpacity: 0.9, shadowRadius: 6 }]} />}
        <Text style={[styles.quietText, { color: p.muted }]}>
          {status === 'refreshing' ? t('Checking the latest tides…') : when ? t('Fresh forecast · updated {{timeAgo}}', { timeAgo: timeAgo(when, now) }) : t('Not downloaded yet')}
        </Text>
      </Pressable>
    );
  }
  return (
    <Pressable
      onPress={onRetry}
      accessibilityRole="button"
      accessibilityHint={t('Downloads the latest forecast')}
      style={[styles.bar, { backgroundColor: p.warnBg }]}
    >
      <Ionicons name="cloud-offline-outline" size={20} color={p.warnText} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.barText, { color: p.warnText }]}>
          {when ? t('You’re offline. Showing the forecast from {{timeAgo}}.', { timeAgo: timeAgo(when, now) }) : t('You’re offline, and there’s no saved forecast yet.')}
        </Text>
        <Text style={[styles.barSub, { color: p.warnText }]}>
          {error ? `${error} ` : ''}
          {when ? t('Saved {{formatDayTime}}', { formatDayTime: formatDayTime(when) }) : ''}
          {forecastAt ? t(' · forecast from {{formatDayTime}}', { formatDayTime: formatDayTime(forecastAt) }) : ''}
          {t(' · Tap to try again')}
        </Text>
      </View>
    </Pressable>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: object }) {
  const p = usePalette();
  return (
    <View style={[styles.card, { borderWidth: 1, borderColor: p.border, backgroundColor: p.card }, style]}>
      {children}
    </View>
  );
}

/** A small all-caps label above a section or inside a hero panel. */
export function Kicker({ children, color }: { children: React.ReactNode; color?: string }) {
  const p = usePalette();
  return <Text style={[styles.kicker, { color: color ?? p.accent }]}>{children}</Text>;
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', justifyContent: 'center', shadowOpacity: 0.7,
    shadowRadius: 10, shadowOffset: { width: 0, height: 0 }, elevation: 4 },
  badgeText: { fontFamily: FONTS.display },
  kicker: { fontSize: 12, fontWeight: '800', letterSpacing: 1.1 },
  quiet: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 4, paddingVertical: 2 },
  quietText: { fontSize: 13, fontWeight: '600' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10,
    borderRadius: 12,
  },
  barText: { fontSize: 14, fontWeight: '600' },
  barSub: { fontSize: 12, marginTop: 2 },
  card: { borderRadius: 20, padding: 16 },
});
