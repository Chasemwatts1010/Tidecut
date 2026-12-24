// What finds could be worth (Tidecut Pro). Values come from each find's latest scan
// ("Identify this find"). Free users see a locked teaser that opens the paywall.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import type { Find } from '../lib/finds/types';
import { openPaywall } from '../lib/pro/openPaywall';
import { usePro } from '../lib/pro/ProContext';
import { useScans } from '../lib/useScans';
import { useMoney } from '../lib/currency';
import { collectionValue, findValue, latestScanByFind } from '../lib/valuation';
import { FONTS, Text } from './Text';
import { Card, usePalette } from './ui';
import { t } from '../lib/i18n';

const GREEN = '#7BD88F';

/** One find's estimated value, on its page. */
export function FindValueCard({ find }: { find: Find }) {
  const p = usePalette();
  const { isPro } = usePro();
  const scans = useScans();
  const value = findValue(find.id, latestScanByFind(scans));
  const money = useMoney();
  const identify = () => router.push({ pathname: '/scan', params: { findId: find.id } });

  if (!isPro) {
    return (
      <Pressable onPress={() => openPaywall('value')} accessibilityRole="button" accessibilityLabel={t('See what this find could be worth with Tidecut Pro')}>
        <Card style={styles.row}>
          <View style={[styles.icon, { backgroundColor: 'rgba(123,216,143,0.14)' }]}>
            <Ionicons name="cash-outline" size={22} color={GREEN} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: p.text, fontWeight: '800', fontSize: 16 }}>{t('What could it be worth?')}</Text>
            <Text style={{ color: p.muted, fontSize: 13 }}>{t('See an estimated value for every find with Pro.')}</Text>
          </View>
          <Ionicons name="lock-closed" size={18} color={p.accent} />
        </Card>
      </Pressable>
    );
  }

  if (!value) {
    return (
      <Pressable onPress={identify} accessibilityRole="button">
        <Card style={styles.row}>
          <View style={[styles.icon, { backgroundColor: 'rgba(123,216,143,0.14)' }]}>
            <Ionicons name="cash-outline" size={22} color={GREEN} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: p.text, fontWeight: '800', fontSize: 16 }}>{t('Estimated value')}</Text>
            <Text style={{ color: p.muted, fontSize: 13 }}>{t('Identify this find to see what it could be worth.')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={p.muted} />
        </Card>
      </Pressable>
    );
  }

  return (
    <Card style={styles.row}>
      <View style={[styles.icon, { backgroundColor: 'rgba(123,216,143,0.14)' }]}>
        <Ionicons name="cash" size={22} color={GREEN} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: p.muted, fontSize: 12, fontWeight: '800', letterSpacing: 1 }}>{t('ESTIMATED VALUE')}</Text>
        <Text style={styles.big}>{value.high === 0 ? t('Not much') : money.range(value)}</Text>
        <Text style={{ color: p.muted, fontSize: 12 }}>{t('From your scan. Condition and a real appraisal decide the true price.')}</Text>
      </View>
    </Card>
  );
}

/** The whole collection's estimated value, on the Finds tab. */
export function CollectionValueCard({ finds }: { finds: readonly Find[] }) {
  const p = usePalette();
  const { isPro } = usePro();
  const scans = useScans();
  const v = collectionValue(finds, scans);
  const money = useMoney();
  if (v.total === 0) return null;

  if (!isPro) {
    return (
      <Pressable onPress={() => openPaywall('value')} accessibilityRole="button"
        accessibilityLabel={t('See what your finds could be worth with Tidecut Pro')}>
        <Card style={[styles.row, { borderColor: 'rgba(123,216,143,0.35)' }]}>
          <View style={[styles.icon, { backgroundColor: 'rgba(123,216,143,0.14)' }]}>
            <Ionicons name="cash-outline" size={22} color={GREEN} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ color: p.text, fontWeight: '800', fontSize: 16 }}>{t('What are your finds worth?')}</Text>
            <Text style={{ color: p.muted, fontSize: 13 }}>{(v.total === 1 ? t('See your find’s estimated value with Pro.') : t('See the estimated value of your {{count}} finds with Pro.', { count: v.total }))}</Text>
          </View>
          <Ionicons name="lock-closed" size={18} color={p.accent} />
        </Card>
      </Pressable>
    );
  }

  return (
    <Card style={[styles.collection, { borderColor: 'rgba(123,216,143,0.35)' }]}>
      <View style={styles.row}>
        <Ionicons name="cash" size={20} color={GREEN} />
        <Text style={{ color: p.muted, fontSize: 12, fontWeight: '800', letterSpacing: 1, flex: 1 }}>{t('YOUR COLLECTION COULD BE WORTH')}</Text>
      </View>
      <Text style={styles.big}>{v.valued ? money.range(v) : '—'}</Text>
      <Text style={{ color: p.muted, fontSize: 13 }}>
        {v.valued === v.total
          ? t('Based on all {{count}} identified finds.', { count: v.total })
          : t('{{valued}} of {{total}} finds valued. Tap a find, then “Identify this find” to add the rest.', { valued: v.valued, total: v.total })}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  big: { color: GREEN, fontFamily: FONTS.display, fontSize: 34, lineHeight: 38, letterSpacing: 0.5 },
  collection: { gap: 2, borderWidth: 1 },
});
