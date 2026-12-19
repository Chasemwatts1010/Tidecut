import { StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { formatDay, formatHeight, formatTime, ms, scoreLabel, splitReason, type Units } from '../lib/forecast';
import type { ScoredLow } from '../lib/types';
import { Card, ScoreBadge, scoreTier, usePalette } from './ui';

export function LowTideCard({ low, units, highlight, timeZone, zone, showDay = true }: {
  low: ScoredLow; units: Units; highlight?: boolean;
  /** False under a day heading: the card shows just the time. */
  showDay?: boolean;
  /** The beach's IANA zone, and its short name when it differs from the phone's (e.g. "PST"). */
  timeZone?: string | null; zone?: string | null;
}) {
  const p = usePalette();
  const t = ms(low.time);
  return (
    <Card style={highlight ? { borderColor: p.accent, borderWidth: 2 } : undefined}>
      <View style={styles.head}>
        <ScoreBadge score={low.score} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: p.text }]}>
            {showDay ? `${formatDay(t, timeZone)} · ` : 'Low tide '}{formatTime(t, timeZone)}{zone ? ` ${zone}` : ''}
          </Text>
          <Text style={{ color: p.muted }}>
            {scoreTier(low.score)} dig · {scoreLabel(low.score)} · {formatHeight(low.height_ft, units, 2)}
            {highlight ? ' · best this week' : ''}
          </Text>
        </View>
      </View>
      <View style={styles.reasons}>
        {low.reasons.map((r, i) => {
          const { points, text } = splitReason(r);
          const color = points === null ? p.muted : points > 0 ? '#FFC83D' : '#E0524A';
          return (
            <View key={i} style={styles.reason}>
              <Text style={[styles.points, { color }]}>{points === null ? '•' : points > 0 ? `+${points}` : points}</Text>
              <Text style={[styles.reasonText, { color: p.text }]}>{text}</Text>
            </View>
          );
        })}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  title: { fontSize: 16, fontWeight: '600' },
  reasons: { marginTop: 10, gap: 6 },
  reason: { flexDirection: 'row', gap: 8 },
  points: { width: 26, fontWeight: '700', textAlign: 'right' },
  reasonText: { flex: 1, fontSize: 14, lineHeight: 19 },
});
