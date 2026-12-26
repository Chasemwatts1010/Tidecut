// What a scan is doing while it runs. The server doesn't report progress, so the steps advance on a
// timer that matches how long each part usually takes; the last one stays open until the answer comes.

import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { t } from '../lib/i18n';
import { SCAN_STEPS, scanStep } from '../lib/scanSteps';
import { Text } from './Text';
import { usePalette } from './ui';

export function ScanProgress() {
  const p = usePalette();
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds((Date.now() - start) / 1000), 1000);
    return () => clearInterval(timer);
  }, []);
  const current = scanStep(seconds);
  return (
    <View style={{ gap: 10, alignSelf: 'stretch' }} accessibilityLiveRegion="polite">
      {SCAN_STEPS.map((s, i) => (
        <View key={s.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, opacity: i > current ? 0.4 : 1 }}>
          <View style={{ width: 22, alignItems: 'center' }}>
            {i < current ? <Ionicons name="checkmark-circle" size={20} color={p.accent} />
              : i === current ? <ActivityIndicator size="small" />
                : <Ionicons name="ellipse-outline" size={18} color={p.muted} />}
          </View>
          <Text style={{ color: i === current ? p.text : p.muted, fontWeight: i === current ? '700' : '400', flex: 1 }}>{t(s.label)}</Text>
        </View>
      ))}
      {seconds > 75 ? (
        <Text style={{ color: p.muted, fontSize: 13, textAlign: 'center' }}>{t('Still working. Rare finds take longer to research.')}</Text>
      ) : null}
    </View>
  );
}
