// Small shared building blocks and the colour palette.

import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useColorScheme, View } from 'react-native';

import { formatDayTime, scoreColor, timeAgo } from '../lib/forecast';
import type { LoadStatus } from '../lib/useOfflineData';

export function usePalette() {
  const dark = useColorScheme() === 'dark';
  return dark
    ? { bg: '#0d1117', card: '#161b22', text: '#e6edf3', muted: '#8b949e', border: '#30363d',
        accent: '#4aa3ff', tide: '#4aa3ff', tideFill: 'rgba(74,163,255,0.18)', surf: '#a78bfa',
        night: 'rgba(255,255,255,0.05)', warnBg: '#3a2a10', warnText: '#f5c26b', errBg: '#3b1518', errText: '#ff9b9b' }
    : { bg: '#f4f6f8', card: '#ffffff', text: '#14202b', muted: '#5b6b7a', border: '#dde3e9',
        accent: '#0a6ccf', tide: '#0a6ccf', tideFill: 'rgba(10,108,207,0.12)', surf: '#7c5cd6',
        night: 'rgba(20,32,43,0.06)', warnBg: '#fff4dc', warnText: '#7a5200', errBg: '#fde7e7', errText: '#9b1c1c' };
}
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

export function ScoreBadge({ score, size = 40 }: { score: number; size?: number }) {
  return (
    <View style={[styles.badge, { width: size, height: size, borderRadius: size / 2, backgroundColor: scoreColor(score) }]}>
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
      <View style={[styles.bar, { backgroundColor: p.card, borderColor: p.border }]}>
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
      style={[styles.bar, { backgroundColor: offline ? p.warnBg : p.card, borderColor: p.border }]}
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
  return <View style={[styles.card, { backgroundColor: p.card, borderColor: p.border }, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#fff', fontWeight: '700' },
  bar: {
    flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10,
    borderRadius: 10, borderWidth: StyleSheet.hairlineWidth,
  },
  barText: { fontSize: 14, fontWeight: '600' },
  barSub: { fontSize: 12, marginTop: 2 },
  card: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
});
