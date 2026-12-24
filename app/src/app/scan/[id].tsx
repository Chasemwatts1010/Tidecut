// A saved scan result. If it was run from a logged find, it can be added to that find's notes.

import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../components/Text';

import { ScanResultView } from '../../components/ScanResultView';
import { usePalette } from '../../components/ui';
import { formatDayTime, ms } from '../../lib/forecast';
import { useFinds } from '../../lib/finds/FindsContext';
import type { SavedScan } from '../../lib/scanner/types';
import { usePro } from '../../lib/pro/ProContext';
import { loadScans } from '../../lib/storage';
import { t } from '../../lib/i18n';

function summaryForNotes(s: SavedScan, withValue: boolean): string {
  const r = s.result;
  return [
    t('Scanner ({{confidence}} confidence): {{identification}}', { confidence: r.confidence, identification: r.identification }),
    r.likely_age !== 'unknown' ? t('Age: {{likely_age}}', { likely_age: r.likely_age }) : null,
    t('Material: {{likely_material}}', { likely_material: r.likely_material }),
    withValue ? t('Value: {{value_estimate}}', { value_estimate: r.value_estimate }) : null,
    r.safety_alert ? t('SAFETY: {{safety_alert}}', { safety_alert: r.safety_alert }) : null,
  ].filter(Boolean).join('\n');
}

export default function ScanResultScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const p = usePalette();
  const { get, update } = useFinds();
  const { isPro } = usePro();
  const [scan, setScan] = useState<SavedScan | null | undefined>(undefined);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    loadScans().then((list) => setScan(list.find((s) => s.id === id) ?? null));
  }, [id]);

  if (scan === undefined) {
    return <View style={[styles.center, { backgroundColor: p.bg }]}><ActivityIndicator /></View>;
  }
  if (scan === null) {
    return (
      <View style={[styles.center, { backgroundColor: p.bg }]}>
        <Stack.Screen options={{ title: t('Scan') }} />
        <Text style={{ color: p.muted }}>{t('This scan is no longer saved on this phone.')}</Text>
      </View>
    );
  }

  const find = scan.findId ? get(scan.findId) : undefined;

  function addToNotes() {
    if (!find) return;
    const summary = summaryForNotes(scan!, isPro);
    update(find.id, { notes: find.notes ? `${find.notes}\n\n${summary}` : summary });
    setAdded(true);
  }

  return (
    <>
      <Stack.Screen options={{ title: t('Scan result') }} />
      <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content}>
        <ScanResultView result={scan.result} thumb={scan.thumb} />

        {find ? (
          <Pressable onPress={addToNotes} disabled={added} accessibilityRole="button"
            style={[styles.button, { backgroundColor: added ? p.card : p.accent, borderColor: p.accent }]}>
            <Text style={{ color: added ? p.accent : '#fff', fontWeight: '700', fontSize: 16 }}>
              {added ? t('✓ Added to this find’s notes') : t('Add to this find’s notes')}
            </Text>
          </Pressable>
        ) : null}
        <Pressable onPress={() => router.replace(scan.findId ? { pathname: '/scan', params: { findId: scan.findId } } : '/scan')}
          style={[styles.button, { borderColor: p.accent }]} accessibilityRole="button">
          <Text style={{ color: p.accent, fontWeight: '700', fontSize: 16 }}>{t('Scan again with better photos')}</Text>
        </Pressable>
        <Text style={{ color: p.muted, fontSize: 12, textAlign: 'center' }}>{t('Scanned {{when}} from {{count}} photos', { when: formatDayTime(ms(scan.at)), count: scan.photoCount })}</Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  button: { borderRadius: 10, padding: 14, alignItems: 'center', borderWidth: 1.5 },
});
