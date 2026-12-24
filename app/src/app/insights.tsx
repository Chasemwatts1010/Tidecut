// Personal insights (Tidecut Pro): the conditions your finds came at, your best beaches, finds by score.

import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router } from 'expo-router';
import { useId, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { FONTS, Text } from '../components/Text';
import Svg, { Defs, Line, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';

import { OCEAN, OceanPanel } from '../components/Ocean';
import { Card, scoreNeon, usePalette, type Palette } from '../components/ui';
import { useFinds } from '../lib/finds/FindsContext';
import { computeInsights, MIN_FINDS } from '../lib/insights';
import { openPaywall } from '../lib/pro/openPaywall';
import { usePro } from '../lib/pro/ProContext';
import { useKnownBeaches } from '../lib/useOfflineData';
import { t } from '../lib/i18n';

export default function InsightsScreen() {
  const p = usePalette();
  const { isPro } = usePro();
  const { finds } = useFinds();
  const beaches = useKnownBeaches();
  const r = computeInsights(finds, (id) => beaches.find((b) => b.id === id)?.name);

  return (
    <>
      <Stack.Screen options={{ title: t('Your insights') }} />
      <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content}>
        {!isPro ? (
          <Card style={{ gap: 10 }}>
            <Text style={[styles.h2, { color: p.text }]}>{t('See what your finds have in common')}</Text>
            <Text style={{ color: p.muted }}>{t('Tidecut Pro shows the score, tide and surf each find came at, sums up the conditions you do best in, and ranks your most productive beaches.')}</Text>
            <Pressable onPress={() => openPaywall('insights')} accessibilityRole="button"
              style={[styles.button, { backgroundColor: p.accent }]}>
              <Text style={styles.buttonText}>{t('See insights with Pro')}</Text>
            </Pressable>
          </Card>
        ) : !r.ready ? (
          <Card style={{ gap: 8, alignItems: 'center', paddingVertical: 24 }}>
            <Ionicons name="analytics-outline" size={40} color={p.accent} />
            <Text style={[styles.h2, { color: p.text, textAlign: 'center' }]}>
              {r.finds === 0 ? t('Your insights start with your first find') : t('{{count}} more finds to go', { count: r.needed })}
            </Text>
            <Text style={{ color: p.muted, textAlign: 'center' }}>{t('Log {{MIN_FINDS}} finds and Tidecut will show the scores, tides and surf you find things in, and your best beaches. You’ve logged {{finds}} so far. Happy hunting!', { MIN_FINDS: MIN_FINDS, finds: r.finds })}</Text>
            <Pressable onPress={() => router.push('/finds/new')} accessibilityRole="button"
              style={[styles.button, { backgroundColor: p.accent, alignSelf: 'stretch' }]}>
              <Text style={styles.buttonText}>{t('Log a find')}</Text>
            </Pressable>
          </Card>
        ) : (
          <>
            <OceanPanel style={{ gap: 8 }} from={OCEAN.deep} to={OCEAN.teal}>
              <Text style={[styles.kicker, { color: p.sand }]}>{t('YOUR BEST CONDITIONS')}</Text>
              <Text style={[styles.headline, { color: p.onBrand }]}>
                {r.headline ?? t('Conditions are still being worked out for your finds.')}
              </Text>
              {r.avgHoursFromLow !== null ? (
                <Text style={{ color: p.onBrandMuted }}>{t('On average you find things {{avgHoursFromLow}} h from low tide.', { avgHoursFromLow: r.avgHoursFromLow })}</Text>
              ) : null}
              {r.afterBigSurf ? (
                <Text style={{ color: p.onBrandMuted }}>{t('{{afterBigSurf}} of your {{finds}} finds came after big surf (6 ft or more in the 3 days before).', { afterBigSurf: r.afterBigSurf, finds: r.finds })}</Text>
              ) : null}
              {r.known < r.finds ? (
                <Text style={{ color: p.onBrandMuted, fontSize: 12, marginTop: 4 }}>{t('Conditions are known for {{known}} of {{finds}} finds. Finds older than two weeks when first uploaded, or not at a beach, don’t have them.', { known: r.known, finds: r.finds })}</Text>
              ) : null}
            </OceanPanel>

            <Text style={[styles.h2, { color: p.text }]}>{t('Finds by score')}</Text>
            <Card>
              {r.known ? (
                <ScoreBars counts={r.byScore} p={p} />
              ) : (
                <Text style={{ color: p.muted }}>{t('No scores yet. They show up here once Tidecut has worked out the conditions for your finds.')}</Text>
              )}
            </Card>

            <Text style={[styles.h2, { color: p.text }]}>{t('Most productive beaches')}</Text>
            <Card style={{ gap: 0, paddingVertical: 4 }}>
              {r.beaches.map((b, i) => (
                <View key={b.beachId ?? 'none'} style={[styles.beachRow,
                  i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.border }]}>
                  <Text style={[styles.rank, { color: p.muted }]}>{i + 1}</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: p.text, fontWeight: '600', fontSize: 16 }}>{b.name}</Text>
                    <Text style={{ color: p.muted }}>
                      {t('{{count}} finds', { count: b.finds })}
                      {b.avgScore !== null ? t(' · average score {{avgScore}}', { avgScore: b.avgScore }) : ''}
                    </Text>
                  </View>
                </View>
              ))}
            </Card>
          </>
        )}
      </ScrollView>
    </>
  );
}

/** One series; each bar glows in its score's colour (the score is on the axis too); tap a bar for its count. */
function ScoreBars({ counts, p }: { counts: number[]; p: Palette }) {
  const [picked, setPicked] = useState<number | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const W = 320, H = 190, LEFT = 8, BOTTOM = 22, TOP = 18;
  const max = Math.max(1, ...counts);
  const slot = (W - LEFT) / 10;
  const barW = slot - 2 * 4; // 4px each side: wider than the 2px minimum gap
  const plotH = H - BOTTOM - TOP;
  const top = counts.indexOf(max);
  const focus = picked ?? top;

  function bar(i: number) {
    const h = counts[i] ? Math.max(3, (counts[i] / max) * plotH) : 0;
    const x = LEFT + i * slot + 4, y = H - BOTTOM - h, r = Math.min(6, barW / 2, h);
    // Rounded top corners, square base anchored to the baseline.
    return `M${x},${H - BOTTOM} V${y + r} Q${x},${y} ${x + r},${y} H${x + barW - r} Q${x + barW},${y} ${x + barW},${y + r} V${H - BOTTOM} Z`;
  }

  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: p.muted, fontSize: 13 }} accessibilityLiveRegion="polite">{t('{{count}} finds at score {{score}}{{note}}. Tap a bar to see its count.', { count: counts[focus], score: focus + 1, note: picked === null ? t(' (your most common)') : '' })}</Text>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} accessibilityLabel={
        t('Finds by score: {{join}}', { join: counts.map((c, i) => `${i + 1}: ${c}`).join(', ') })}>
        <Defs>
          {counts.map((_, i) => (
            <LinearGradient key={`g${i}`} id={`sb${uid}${i}`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={scoreNeon(i + 1)} />
              <Stop offset="1" stopColor={scoreNeon(i + 1)} stopOpacity={0.25} />
            </LinearGradient>
          ))}
        </Defs>
        {counts.map((_, i) => (
          <Rect key={`t${i}`} x={LEFT + i * slot + 4} y={TOP} width={barW} height={plotH} rx={6} fill="rgba(255,255,255,0.035)" />
        ))}
        <Line x1={LEFT} x2={W} y1={H - BOTTOM} y2={H - BOTTOM} stroke={p.border} strokeWidth={1} />
        {counts.map((c, i) => (
          <Path key={`b${i}`} d={bar(i)} fill={`url(#sb${uid}${i})`} opacity={picked === null || picked === i ? 1 : 0.35} />
        ))}
        {counts[focus] ? (
          <SvgText x={LEFT + focus * slot + slot / 2} y={H - BOTTOM - (counts[focus] / max) * plotH - 7}
            fontSize={14} fontFamily={FONTS.black} fill={scoreNeon(focus + 1)} textAnchor="middle">{counts[focus]}</SvgText>
        ) : null}
        {counts.map((_, i) => (
          <SvgText key={`l${i}`} x={LEFT + i * slot + slot / 2} y={H - 6} fontSize={11} fontFamily={FONTS.extrabold}
            fill={i === focus ? p.text : p.muted} textAnchor="middle">{i + 1}</SvgText>
        ))}
      </Svg>
      {/* Hit targets: the whole column, taller and wider than the bar. */}
      <View style={[StyleSheet.absoluteFill, { flexDirection: 'row', marginLeft: `${(LEFT / W) * 100}%`, top: 24 }]}>
        {counts.map((c, i) => (
          <Pressable key={i} style={{ flex: 1 }} onPress={() => setPicked(picked === i ? null : i)}
            accessibilityRole="button" accessibilityLabel={t('Score {{score}}: {{count}} finds', { score: i + 1, count: c })} />
        ))}
      </View>
      <Text style={{ color: p.muted, fontSize: 12, textAlign: 'center' }}>{t('Score of the nearest low tide')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 10, paddingBottom: 40 },
  h2: { fontSize: 24, fontFamily: FONTS.display, letterSpacing: 0.8, marginTop: 10 },
  kicker: { fontSize: 12, fontWeight: '700', letterSpacing: 1 },
  headline: { fontSize: 22, fontWeight: '800', lineHeight: 28 },
  hero: { borderRadius: 20, padding: 20, gap: 8, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 }, elevation: 4 },
  button: { borderRadius: 10, padding: 14, alignItems: 'center', marginTop: 6 },
  buttonText: { color: '#1A1206', fontWeight: '700', fontSize: 16 },
  beachRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  rank: { fontSize: 18, fontWeight: '700', width: 20, textAlign: 'center' },
});
