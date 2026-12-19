// Small shared building blocks and the colour palette.

import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { formatDayTime, scoreColor, timeAgo } from '../lib/forecast';
import type { LoadStatus } from '../lib/useOfflineData';

export function usePalette() {
  const dark = useColorScheme() === 'dark';
  return dark ? DARK : LIGHT;
}

// The Tidecut look: deep ocean navy (the app icon), sand, and clean white cards.
const LIGHT = {
  dark: false,
  bg: '#EDF2F7', card: '#ffffff', text: '#0F2236', muted: '#5A6B7D', border: '#E0E7EE',
  accent: '#0A6CCF', tide: '#0A6CCF', tideFill: 'rgba(10,108,207,0.12)', surf: '#7c5cd6',
  night: 'rgba(15,34,54,0.06)', warnBg: '#fff4dc', warnText: '#7a5200', errBg: '#fde7e7', errText: '#9b1c1c',
  /** Headers and hero panels. */
  brand: '#0B3B66', brandDeep: '#082C4D', onBrand: '#ffffff', onBrandMuted: 'rgba(255,255,255,0.72)',
  sand: '#F2D49B', accentSoft: 'rgba(10,108,207,0.10)',
};
const DARK: typeof LIGHT = {
  dark: true,
  bg: '#07131F', card: '#0F2133', text: '#E6EEF6', muted: '#8DA0B3', border: '#1E3448',
  accent: '#4AA8FF', tide: '#4AA8FF', tideFill: 'rgba(74,168,255,0.18)', surf: '#a78bfa',
  night: 'rgba(255,255,255,0.05)', warnBg: '#3a2a10', warnText: '#f5c26b', errBg: '#3b1518', errText: '#ff9b9b',
  brand: '#0C2C4C', brandDeep: '#071E35', onBrand: '#ffffff', onBrandMuted: 'rgba(255,255,255,0.7)',
  sand: '#E9C98A', accentSoft: 'rgba(74,168,255,0.14)',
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

export function ScoreBadge({ score, size = 40, ring }: { score: number; size?: number; ring?: string }) {
  return (
    <View style={[styles.badge, { width: size, height: size, borderRadius: size / 2, backgroundColor: scoreColor(score),
      borderWidth: Math.max(2, size / 22), borderColor: ring ?? 'rgba(255,255,255,0.9)' }]}>
      <Text style={[styles.badgeText, { fontSize: size * 0.45 }]}>{score}</Text>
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
  return (
    <Pressable
      onPress={onRetry}
      accessibilityRole="button"
      accessibilityHint="Downloads the latest forecast"
      style={[styles.bar, { backgroundColor: offline ? p.warnBg : p.accentSoft }]}
    >
      {status === 'refreshing' ? <ActivityIndicator size="small" /> : null}
      <View style={{ flex: 1 }}>
        <Text style={[styles.barText, { color: offline ? p.warnText : p.text }]}>
          {offline
            ? when
              ? `Offline: showing forecast downloaded ${timeAgo(when, now)}`
              : "Offline: no saved forecast yet"
            : when
              ? `Updated ${timeAgo(when, now)}`
              : 'Not downloaded yet'}
        </Text>
        <Text style={[styles.barSub, { color: offline ? p.warnText : p.muted }]}>
          {offline && error ? `${error} ` : ''}
          {when ? `Downloaded ${formatDayTime(when)}` : ''}
          {forecastAt ? ` · forecast data from ${formatDayTime(forecastAt)}` : ''}
          {' · Tap to refresh'}
        </Text>
      </View>
    </Pressable>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: object }) {
  const p = usePalette();
  return (
    <View style={[styles.card, p.dark ? { borderWidth: StyleSheet.hairlineWidth, borderColor: p.border } : styles.lift,
      { backgroundColor: p.card }, style]}>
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
  badge: { alignItems: 'center', justifyContent: 'center', shadowColor: '#0B3B66', shadowOpacity: 0.18,
    shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  badgeText: { color: '#fff', fontWeight: '800' },
  kicker: { fontSize: 12, fontWeight: '800', letterSpacing: 1.1 },
  lift: { shadowColor: '#0B3B66', shadowOpacity: 0.08, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10,
    borderRadius: 12,
  },
  barText: { fontSize: 14, fontWeight: '600' },
  barSub: { fontSize: 12, marginTop: 2 },
  card: { borderRadius: 16, padding: 16 },
});
