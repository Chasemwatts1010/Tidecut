// Shows a find-scanner result. Order matters: a safety alert always comes first, in red.

import Ionicons from '@expo/vector-icons/Ionicons';
import * as Linking from 'expo-linking';
import { Image, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { useMoney } from '../lib/currency';
import { openPaywall } from '../lib/pro/openPaywall';
import { usePro } from '../lib/pro/ProContext';
import type { ScanResult } from '../lib/scanner/types';
import { scanValue } from '../lib/valuation';
import { Card, usePalette } from './ui';
import { t } from '../lib/i18n';

const CONFIDENCE = {
  high: { label: 'High confidence', color: '#1F8A70' },
  medium: { label: 'Medium confidence', color: '#A86B12' },
  low: { label: 'Low confidence', color: '#C53030' },
} as const;

const CATEGORY_LABEL: Record<ScanResult['category'], string> = {
  coin: 'Coin',
  jewelry: 'Jewelry',
  relic: 'Relic',
  'modern trash': 'Modern trash',
  ordnance: 'Possible ordnance',
  unknown: 'Unknown',
};

export function ScanResultView({ result, thumb }: { result: ScanResult; thumb?: string | null }) {
  const p = usePalette();
  const money = useMoney();
  // Estimates are in dollars: elsewhere, show the converted range, then the original note.
  const range = scanValue(result);
  const valueText = money.converted && range && range.high > 0
    ? `${money.range(range)} (${result.value_estimate})` : result.value_estimate;
  const conf = CONFIDENCE[result.confidence];
  const { isPro } = usePro();

  return (
    <View style={{ gap: 12 }}>
      {result.safety_alert ? (
        <View style={styles.alert} accessibilityRole="alert">
          <View style={styles.alertHead}>
            <Ionicons name="warning" size={26} color="#fff" />
            <Text style={styles.alertTitle}>{t('Safety alert')}</Text>
          </View>
          <Text style={styles.alertText}>{result.safety_alert}</Text>
          {Platform.OS !== 'web' ? (
            <Pressable onPress={() => Linking.openURL('tel:911')} style={styles.callButton} accessibilityRole="button">
              <Ionicons name="call" size={18} color="#b91c1c" />
              <Text style={styles.callText}>{t('Call 911')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <Card style={{ gap: 10 }}>
        <View style={styles.idRow}>
          {thumb ? <Image source={{ uri: thumb }} style={styles.thumb} /> : null}
          <View style={{ flex: 1, gap: 6 }}>
            <Text style={[styles.category, { color: p.muted }]}>{CATEGORY_LABEL[result.category].toUpperCase()}</Text>
            <Text style={[styles.identification, { color: p.text }]}>{result.identification}</Text>
            <View style={[styles.badge, { backgroundColor: conf.color }]}>
              <Text style={styles.badgeText}>{conf.label}</Text>
            </View>
          </View>
        </View>
        <Text style={{ color: p.text, lineHeight: 21 }}>{result.details}</Text>
      </Card>

      <Card style={{ gap: 12 }}>
        <Fact icon="time-outline" label={t('Likely age')} value={result.likely_age} />
        <Fact icon="cube-outline" label={t('Likely material')} value={result.likely_material} />
        {isPro ? (
          <Fact icon="pricetag-outline" label={t('Value')} value={valueText} />
        ) : (
          <Pressable onPress={() => openPaywall('value')} accessibilityRole="button" accessibilityLabel={t('See its value with Tidecut Pro')}>
            <Fact icon="lock-closed-outline" label={t('Value')} value="See what it could be worth with Tidecut Pro" />
          </Pressable>
        )}
      </Card>

      {result.alternatives.length ? (
        <Card style={{ gap: 6 }}>
          <Text style={[styles.heading, { color: p.text }]}>{t('Could also be')}</Text>
          {result.alternatives.map((a) => (
            <Text key={a} style={{ color: p.text }}>• {a}</Text>
          ))}
        </Card>
      ) : null}

      <Card style={{ gap: 6 }}>
        <Text style={[styles.heading, { color: p.text }]}>{t('Cleaning')}</Text>
        <Text style={{ color: p.text, lineHeight: 21 }}>{result.cleaning_advice}</Text>
      </Card>

      {result.legal_note ? (
        <View style={[styles.note, { backgroundColor: p.warnBg }]}>
          <Ionicons name="document-text-outline" size={20} color={p.warnText} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: p.warnText, fontWeight: '700' }}>{t('Check the rules')}</Text>
            <Text style={{ color: p.warnText, lineHeight: 20 }}>{result.legal_note}</Text>
          </View>
        </View>
      ) : null}

      <Card style={{ gap: 6 }}>
        <View style={styles.inline}>
          <Ionicons name="camera-outline" size={18} color={p.accent} />
          <Text style={[styles.heading, { color: p.text }]}>{t('For a better ID')}</Text>
        </View>
        <Text style={{ color: p.text, lineHeight: 21 }}>{result.better_photo_tips}</Text>
      </Card>

      <Text style={{ color: p.muted, fontSize: 12, textAlign: 'center' }}>{t('AI identification from photos can be wrong. For anything valuable, get a professional appraisal.')}</Text>
    </View>
  );
}

function Fact({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }) {
  const p = usePalette();
  return (
    <View style={styles.fact}>
      <Ionicons name={icon} size={18} color={p.muted} style={{ marginTop: 1 }} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: p.muted, fontSize: 13 }}>{label}</Text>
        <Text style={{ color: p.text, lineHeight: 21 }}>{value}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  alert: { backgroundColor: '#b91c1c', borderRadius: 14, padding: 16, gap: 10 },
  alertHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  alertTitle: { color: '#fff', fontSize: 20, fontWeight: '800' },
  alertText: { color: '#fff', fontSize: 17, lineHeight: 24, fontWeight: '600' },
  callButton: {
    flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center',
    backgroundColor: '#fff', borderRadius: 10, padding: 12,
  },
  callText: { color: '#b91c1c', fontWeight: '800', fontSize: 17 },
  idRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  thumb: { width: 72, height: 72, borderRadius: 10 },
  category: { fontSize: 12, fontWeight: '700', letterSpacing: 0.5 },
  identification: { fontSize: 22, fontWeight: '800', lineHeight: 28 },
  badge: { alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  heading: { fontSize: 16, fontWeight: '700' },
  fact: { flexDirection: 'row', gap: 10 },
  note: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: 14 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
