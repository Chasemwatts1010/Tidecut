// Choose the app's language: the phone's own (the default) or any language Tidecut speaks.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Alert, I18nManager, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Text } from '../components/Text';
import { Card, usePalette } from '../components/ui';
import { useAppState } from '../lib/AppState';
import { deviceLanguage, t } from '../lib/i18n';
import { LANGUAGES, languageInfo } from '../lib/i18n/languages';

export default function LanguageScreen() {
  const p = usePalette();
  const { settings, updateSettings } = useAppState();
  const current = settings.language ?? 'auto';
  const phone = languageInfo(deviceLanguage());

  const choose = (code: string) => {
    const wasRtl = I18nManager.isRTL;
    const willBeRtl = !!languageInfo(code === 'auto' ? deviceLanguage() : code).rtl;
    updateSettings({ language: code });
    if (wasRtl !== willBeRtl) {
      I18nManager.allowRTL(willBeRtl);
      I18nManager.forceRTL(willBeRtl);
      Alert.alert(t('Close and reopen Tidecut'), t('The layout switches direction the next time the app opens.'));
    }
    router.back();
  };

  const row = (code: string, title: string, subtitle: string | null, first = false) => (
    <Pressable key={code} onPress={() => choose(code)} accessibilityRole="radio"
      accessibilityState={{ selected: current === code }}
      style={[styles.row, !first && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.border }]}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: p.text, fontWeight: current === code ? '800' : '500', fontSize: 16 }}>{title}</Text>
        {subtitle ? <Text style={{ color: p.muted, fontSize: 13 }}>{subtitle}</Text> : null}
      </View>
      {current === code ? <Ionicons name="checkmark" size={20} color={p.accent} /> : null}
    </Pressable>
  );

  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 40 }}>
      <Card style={{ paddingVertical: 2 }}>
        {row('auto', t('Phone’s language'), phone.name, true)}
      </Card>
      <Card style={{ paddingVertical: 2 }}>
        {LANGUAGES.map((l, i) => row(l.code, l.name, l.name === l.english ? null : l.english, i === 0))}
      </Card>
      <Text style={{ color: p.muted, fontSize: 12, textAlign: 'center' }}>
        {t('Translations are new. If something reads oddly, tell us at Tide.cut1@gmail.com.')}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 10 },
});
