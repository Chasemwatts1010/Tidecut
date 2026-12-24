// The pictures that get shared: a find card and a beach's best-window card. Fixed size (4:5) and
// fixed colours in the Tidecut dig look (charcoal, gold, metal-tier scores), the same on every phone.

import Ionicons from '@expo/vector-icons/Ionicons';
import { forwardRef, type ComponentRef } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { FONTS, Text } from './Text';

import { OceanBackground, scoreGradient } from './Ocean';
import { scoreNeon, scoreTier } from './ui';
import type { BeachCardData, FindCardData } from '../lib/share';
import { t } from '../lib/i18n';

/** What a share card's ref points at (pass it to shareCard). */
export type CardRef = ComponentRef<typeof View>;

export const CARD_W = 340;
export const CARD_H = 425;

const NAVY = '#0B0D10';   // charcoal (name kept for the styles below)
const SAND = '#F2B33D';   // treasure gold
const ICON = require('../../assets/icon.png');

function Mark({ light, text = t('Found with Tidecut') }: { light?: boolean; text?: string }) {
  return (
    <View style={styles.mark}>
      <Image source={ICON} style={styles.markIcon} />
      <Text style={[styles.markText, { color: light ? '#fff' : '#F4EFE6' }]}>{text}</Text>
    </View>
  );
}

function Score({ score, size = 44 }: { score: number; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: 'rgba(11,13,16,0.8)',
      alignItems: 'center', justifyContent: 'center', borderWidth: Math.max(2, size / 16), borderColor: scoreNeon(score) }}>
      <Text style={{ color: scoreNeon(score), fontFamily: FONTS.display, fontSize: size * 0.6, lineHeight: size * 0.66,
        paddingTop: size * 0.06 }}>{score}</Text>
    </View>
  );
}

export const FindShareCard = forwardRef<CardRef, { data: FindCardData; photoUri: string | null }>(
  function FindShareCard({ data, photoUri }, ref) {
    return (
      <View ref={ref} collapsable={false} style={[styles.card, { backgroundColor: '#15181D' }]}>
        <View style={styles.photoBox}>
          {photoUri ? (
            <Image source={{ uri: photoUri }} style={StyleSheet.absoluteFill} resizeMode="cover" />
          ) : (
            <View style={[StyleSheet.absoluteFill, styles.noPhoto]}>
              <OceanBackground from="#1C1405" to="#9C6B12" height={238} />
              <Ionicons name="diamond-outline" size={72} color="rgba(255,240,210,0.9)" />
            </View>
          )}
          {data.score !== null ? (
            <View style={styles.scoreTag}>
              <Score score={data.score} size={40} />
              <Text style={styles.scoreTagText}>{t('{{tier}} DIG\nthat day', { tier: scoreTier(data.score).toUpperCase() })}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.findBody}>
          <Text style={styles.findTitle} numberOfLines={2}>{data.title}</Text>
          <Text style={styles.findMeta} numberOfLines={1}>
            {[data.beach, data.date].filter(Boolean).join(' · ')}
          </Text>
          <View style={styles.chips}>
            {data.depth ? <Chip icon="arrow-down" text={t('{{depth}} deep', { depth: data.depth })} /> : null}
            {data.location ? <Chip icon="location-outline" text={data.location} /> : null}
          </View>
          <View style={{ flex: 1 }} />
          <Mark />
        </View>
      </View>
    );
  },
);

function Chip({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }) {
  return (
    <View style={styles.chip}>
      <Ionicons name={icon} size={13} color="#1A1206" />
      <Text style={styles.chipText}>{text}</Text>
    </View>
  );
}

export const BeachShareCard = forwardRef<CardRef, { data: BeachCardData }>(function BeachShareCard({ data }, ref) {
  return (
    <View ref={ref} collapsable={false} style={[styles.card, { backgroundColor: NAVY, padding: 22 }]}>
      <OceanBackground {...scoreGradient(data.score)} height={425} />
      <Text style={[styles.kicker, { color: scoreNeon(data.score) }]}>{t('{{tier}} DIG THIS WEEK', { tier: scoreTier(data.score).toUpperCase() })}</Text>
      <Text style={styles.beachName} numberOfLines={2}>{data.beach}</Text>
      <View style={styles.beachRow}>
        <Score score={data.score} size={76} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.beachLabel, { color: scoreNeon(data.score) }]}>{data.label}</Text>
          <Text style={styles.beachDay}>{data.day}</Text>
        </View>
      </View>
      <Text style={styles.beachWindow}>{data.window}</Text>
      <Text style={styles.beachLow}>{data.low}</Text>
      {data.reason ? <Text style={styles.beachReason} numberOfLines={3}>{data.reason}</Text> : null}
      <View style={{ flex: 1 }} />
      <View style={styles.sandLine} />
      <Mark light text="Forecast by Tidecut" />
    </View>
  );
});

const styles = StyleSheet.create({
  card: { width: CARD_W, height: CARD_H, borderRadius: 18, overflow: 'hidden' },
  photoBox: { height: 238, backgroundColor: NAVY },
  noPhoto: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#3A2A0C' },
  scoreTag: { position: 'absolute', top: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: 'rgba(11,13,16,0.82)', borderRadius: 26, paddingVertical: 4, paddingLeft: 4, paddingRight: 10 },
  scoreTagText: { color: '#fff', fontSize: 11, fontWeight: '600', lineHeight: 13 },
  findBody: { flex: 1, padding: 16, gap: 4 },
  findTitle: { color: '#F4EFE6', fontSize: 30, fontFamily: FONTS.display, letterSpacing: 0.6 },
  findMeta: { color: '#9C9585', fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: SAND, borderRadius: 12,
    paddingHorizontal: 9, paddingVertical: 4 },
  chipText: { color: '#1A1206', fontSize: 12, fontWeight: '700' },
  mark: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  markIcon: { width: 24, height: 24, borderRadius: 6 },
  markText: { fontSize: 13, fontWeight: '700' },
  kicker: { color: SAND, fontSize: 12, fontWeight: '800', letterSpacing: 1.2 },
  beachName: { color: '#fff', fontSize: 38, lineHeight: 40, fontFamily: FONTS.display, letterSpacing: 0.8, marginTop: 6 },
  beachRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 18 },
  beachLabel: { color: SAND, fontSize: 15, fontWeight: '700' },
  beachDay: { color: '#fff', fontSize: 22, fontWeight: '800' },
  beachWindow: { color: '#fff', fontSize: 40, lineHeight: 42, fontFamily: FONTS.display, letterSpacing: 0.5, marginTop: 14 },
  beachLow: { color: 'rgba(255,248,235,0.8)', fontSize: 14, marginTop: 2 },
  beachReason: { color: 'rgba(255,255,255,0.9)', fontSize: 14, marginTop: 12, fontStyle: 'italic' },
  sandLine: { height: 4, backgroundColor: SAND, borderRadius: 2, marginBottom: 12, width: 56 },
});
