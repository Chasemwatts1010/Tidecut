// Small shared building blocks and the colour palette.

import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { formatDayTime, timeAgo } from '../lib/forecast';
import type { LoadStatus } from '../lib/useOfflineData';

export function usePalette() {
  return NIGHT;
}

// The Tidecut look: night ocean. Near-black water, glowing cyan tides, electric blue actions, gold highlights.
// One dark theme everywhere, so the charts and score colours always glow the same way.
const NIGHT = {
  dark: true,
  bg: '#050A14', card: '#0C1626', cardHi: '#13213A', text: '#F2F7FF', muted: '#8296B0', border: 'rgba(255,255,255,0.08)',
  accent: '#4F6BFF', accentBright: '#7A8CFF', tide: '#3EE7FF', tideFill: 'rgba(62,231,255,0.16)', surf: '#B26BFF',
  night: 'rgba(0,0,0,0.38)', warnBg: '#2E2310', warnText: '#FFCF6B', errBg: '#3B1320', errText: '#FF8FA3',
  /** Headers and hero panels. */
  brand: '#050A14', brandDeep: '#03060D', onBrand: '#ffffff', onBrandMuted: 'rgba(255,255,255,0.72)',
  sand: '#FFC857', accentSoft: 'rgba(79,107,255,0.16)', glow: '#3EE7FF',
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

/** Score colours that glow on the dark background (greens great, gold average, coral and red poor). */
export function scoreNeon(score: number): string {
  if (score >= 8) return '#2CFFA8';
  if (score >= 6) return '#A6F34B';
  if (score >= 5) return '#FFD23F';
  if (score >= 3) return '#FF8A3D';
  return '#FF4D6D';
}

/** A glowing ring with the score inside: dark centre, neon ring and number. */
export function ScoreBadge({ score, size = 40, ring }: { score: number; size?: number; ring?: string }) {
  const c = scoreNeon(score);
  return (
    <View style={[styles.badge, { width: size, height: size, borderRadius: size / 2, backgroundColor: 'rgba(5,10,20,0.72)',
      borderWidth: Math.max(2, size / 16), borderColor: ring ?? c, shadowColor: c }]}>
      <Text style={[styles.badgeText, { fontSize: size * 0.46, color: c }]}>{score}</Text>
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
        <Text style={[styles.barText, { color: p.muted }]}>Downloading forecast…</Text>
      </View>
    );
  }

  const offline = status === 'offline' || status === 'error';
  if (!offline) {
    // All good: one quiet line, not a box of timestamps.
    return (
      <Pressable onPress={onRetry} accessibilityRole="button" accessibilityHint="Downloads the latest forecast"
        style={styles.quiet} hitSlop={8}>
        {status === 'refreshing' ? <ActivityIndicator size="small" /> : <View style={[styles.dot, { backgroundColor: '#2CFFA8', shadowColor: '#2CFFA8', shadowOpacity: 0.9, shadowRadius: 6 }]} />}
        <Text style={[styles.quietText, { color: p.muted }]}>
          {status === 'refreshing' ? 'Checking the latest tides…' : when ? `Fresh forecast · updated ${timeAgo(when, now)}` : 'Not downloaded yet'}
        </Text>
      </Pressable>
    );
  }
  return (
    <Pressable
      onPress={onRetry}
      accessibilityRole="button"
      accessibilityHint="Downloads the latest forecast"
      style={[styles.bar, { backgroundColor: p.warnBg }]}
    >
      <Ionicons name="cloud-offline-outline" size={20} color={p.warnText} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.barText, { color: p.warnText }]}>
          {when ? `You’re offline. Showing the forecast from ${timeAgo(when, now)}.` : 'You’re offline, and there’s no saved forecast yet.'}
        </Text>
        <Text style={[styles.barSub, { color: p.warnText }]}>
          {error ? `${error} ` : ''}
          {when ? `Saved ${formatDayTime(when)}` : ''}
          {forecastAt ? ` · forecast from ${formatDayTime(forecastAt)}` : ''}
          {' · Tap to try again'}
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
  badgeText: { fontWeight: '900' },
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
