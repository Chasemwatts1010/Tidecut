// Change which way a beach faces. Kept on this phone; the beach's scores are recalculated with it.

import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { Text } from '../../components/Text';

import { FacingPicker } from '../../components/FacingPicker';
import { MiniMap } from '../../components/MiniMap';
import { Card, usePalette } from '../../components/ui';
import { useAppState } from '../../lib/AppState';
import { facingLabel, normalizeDeg } from '../../lib/facing';
import { t } from '../../lib/i18n';

export default function FacingScreen() {
  const params = useLocalSearchParams<{ id: string; name?: string; lat: string; lon: string; deg: string; defaultDeg: string }>();
  const p = usePalette();
  const { setFacing } = useAppState();
  const lat = Number(params.lat);
  const lon = Number(params.lon);
  const defaultDeg = normalizeDeg(Number(params.defaultDeg));
  const [deg, setDeg] = useState(normalizeDeg(Number(params.deg)));

  function save(value: number) {
    setFacing(params.id, normalizeDeg(value) === defaultDeg ? null : value);
    router.back();
  }

  return (
    <>
      <Stack.Screen options={{ title: params.name ? t('{{name}}: direction', { name: params.name }) : 'Beach direction' }} />
      <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content}>
        <Card style={{ gap: 12, alignItems: 'center' }}>
          <Text style={{ color: p.muted, textAlign: 'center' }}>{t('Point the arrow straight out to sea. Waves and wind from that direction count as onshore in the scores.')}</Text>
          <FacingPicker value={deg} onChange={setDeg}
            background={Number.isFinite(lat) && Number.isFinite(lon) ? <MiniMap latitude={lat} longitude={lon} /> : undefined} />
        </Card>
        <Pressable onPress={() => save(deg)} style={[styles.button, { backgroundColor: p.accent }]} accessibilityRole="button">
          <Text style={styles.buttonText}>{t('Save direction')}</Text>
        </Pressable>
        {deg !== defaultDeg ? (
          <Pressable onPress={() => setDeg(defaultDeg)} accessibilityRole="button" style={{ alignItems: 'center', padding: 8 }}>
            <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Reset to {{facingLabel}}', { facingLabel: facingLabel(defaultDeg) })}</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  button: { borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  buttonText: { color: '#1A1206', fontSize: 17, fontWeight: '700' },
});
