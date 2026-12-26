import { StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { formatDay, formatHeight, formatTime, ms, scoreLabel, type Units } from '../lib/forecast';
import { lowReasons } from '../lib/reasons';
import type { ScoredLow } from '../lib/types';
import { Card, ScoreBadge, scoreTier, usePalette } from './ui';
import { t } from '../lib/i18n';

export function LowTideCard({ low, units, highlight, timeZone, zone, showDay = true }: {
  low: ScoredLow; units: Units; highlight?: boolean;
  /** False under a day heading: the card shows just the time. */
  showDay?: boolean;
  /** The beach's IANA zone, and its short name when it differs from the phone's (e.g. "PST"). */
  timeZone?: string | null; zone?: string | null;
}) {
  const p = usePalette();
  const at = ms(low.time);
  return (
    <Card style={highlight ? { borderColor: p.accent, borderWidth: 2 } : undefined}>
      <View style={styles.head}>
        <ScoreBadge score={low.score} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: p.text }]}>
            {showDay ? `${formatDay(at, timeZone)} · ` : t('Low tide ')}{formatTime(at, timeZone)}{zone ? ` ${zone}` : ''}
          </Text>
          <Text style={{ color: p.muted }}>{t('{{scoreTier}} dig · {{scoreLabel}} · {{formatHeight}}{{v}}', { scoreTier: scoreTier(low.score), scoreLabel: scoreLabel(low.score), formatHeight: formatHeight(low.height_ft, units, 2), v: highlight ? t(' · best this week') : '' })}</Text>
        </View>
      </View>
      <View style={styles.reasons}>
        {lowReasons(low, units).map(({ points, text }, i) => {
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
