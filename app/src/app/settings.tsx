// Settings (gear in the top-left of every tab): alerts, display, server, offline data, about.
// Account, Tidecut Pro and the community name are on the Profile tab.

import Ionicons from '@expo/vector-icons/Ionicons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Share, StyleSheet, Switch, View } from 'react-native';
import { Text, TextInput } from '../components/Text';

import { StormAlertsCard } from '../components/StormAlertsCard';
import { Card, usePalette } from '../components/ui';
import { checkServer, normalizeBaseUrl } from '../lib/api';
import { languageInfo } from '../lib/i18n/languages';
import { useAppState } from '../lib/AppState';
import { useAuth } from '../lib/account/AuthContext';
import { DEFAULT_SERVER_URL, clearDownloads } from '../lib/storage';
import { PRIVACY_URL, TERMS_URL } from '../lib/pro/config';
import { t } from '../lib/i18n';

export default function SettingsScreen() {
  const p = usePalette();
  const { settings, updateSettings } = useAppState();
  const { user } = useAuth();
  const [url, setUrl] = useState(settings.backendUrl);
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  // When the saved address changes (e.g. finishes loading), show it in the box.
  const [shownFor, setShownFor] = useState(settings.backendUrl);
  if (shownFor !== settings.backendUrl) {
    setShownFor(settings.backendUrl);
    setUrl(settings.backendUrl);
  }

  const dirty = normalizeBaseUrl(url) !== settings.backendUrl;

  async function saveAndTest() {
    const clean = normalizeBaseUrl(url);
    setUrl(clean);
    updateSettings({ backendUrl: clean });
    setChecking(true);
    setCheck(null);
    try {
      setCheck({ ok: true, text: await checkServer(clean) });
    } catch (e) {
      setCheck({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setChecking(false);
    }
  }

  function confirmClear() {
    Alert.alert(t('Delete downloaded forecasts?'), t('Saved beaches and settings are kept. You will need a connection to see forecasts again.'), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Delete'), style: 'destructive', onPress: () => clearDownloads() },
    ]);
  }

  return (
    <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={[styles.section, { color: p.muted }]}>{t('STORM ALERTS')}</Text>
      <StormAlertsCard />

      <Text style={[styles.section, { color: p.muted }]}>{t('SERVER')}</Text>
      <Card style={{ gap: 10 }}>
        <Text style={[styles.label, { color: p.text }]}>{t('Server address')}</Text>
        <TextInput
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder={DEFAULT_SERVER_URL}
          placeholderTextColor={p.muted}
          style={[styles.input, { color: p.text, borderColor: p.border }]}
          onSubmitEditing={saveAndTest}
          returnKeyType="done"
        />
        <Pressable onPress={saveAndTest} disabled={checking}
          style={[styles.button, { backgroundColor: p.accent, opacity: checking ? 0.6 : 1 }]} accessibilityRole="button">
          <Text style={styles.buttonText}>{checking ? t('Checking…') : dirty ? t('Save & test connection') : t('Test connection')}</Text>
        </Pressable>
        {check ? <Text style={{ color: check.ok ? '#4FD1C5' : p.errText }}>{check.text}</Text> : null}
        {settings.backendUrl !== DEFAULT_SERVER_URL ? (
          <Pressable onPress={() => {
            setUrl(DEFAULT_SERVER_URL);
            updateSettings({ backendUrl: DEFAULT_SERVER_URL });
            setCheck(null);
          }} accessibilityRole="button">
            <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Use this app’s server ({{DEFAULT_SERVER_URL}})', { DEFAULT_SERVER_URL: DEFAULT_SERVER_URL })}</Text>
          </Pressable>
        ) : null}
        <Text style={{ color: p.muted, fontSize: 12 }}>{t('Normally leave this as it is. To use a server on your own computer instead, enter its network address (e.g. http://192.168.1.20:8000, not localhost) and keep both on the same Wi-Fi.')}</Text>
      </Card>

      <Text style={[styles.section, { color: p.muted }]}>{t('DISPLAY')}</Text>
      <Card style={{ gap: 14 }}>
        <Pressable onPress={() => router.push('/language')} accessibilityRole="button" style={styles.row}>
          <Text style={[styles.label, { color: p.text, flex: 1 }]}>{t('Language')}</Text>
          <Text style={{ color: p.muted }}>
            {!settings.language || settings.language === 'auto' ? t('Phone’s language') : languageInfo(settings.language).name}
          </Text>
          <Ionicons name="chevron-forward" size={18} color={p.muted} />
        </Pressable>
        <View style={styles.row}>
          <Text style={[styles.label, { color: p.text }]}>{t('Heights in')}</Text>
          <View style={[styles.segment, { borderColor: p.accent }]}>
            {(['ft', 'm'] as const).map((u) => (
              <Pressable key={u} onPress={() => updateSettings({ units: u })}
                style={[styles.segmentItem, settings.units === u && { backgroundColor: p.accent }]}
                accessibilityRole="button" accessibilityState={{ selected: settings.units === u }}>
                <Text style={{ color: settings.units === u ? '#1A1206' : p.accent, fontWeight: '600' }}>
                  {u === 'ft' ? t('Feet') : t('Meters')}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.label, { color: p.text }]}>{t('Best window: daylight only')}</Text>
            <Text style={{ color: p.muted, fontSize: 12 }}>{t('Skip night-time low tides when picking the best window.')}</Text>
          </View>
          <Switch value={settings.daylightOnly} onValueChange={(v) => updateSettings({ daylightOnly: v })} />
        </View>
      </Card>

      <Text style={[styles.section, { color: p.muted }]}>{t('OFFLINE DATA')}</Text>
      <Card style={{ gap: 8 }}>
        <Text style={{ color: p.muted }}>{t('Each beach’s latest forecast is saved on your phone, so it still opens without a connection.')}</Text>
        <Pressable onPress={confirmClear} accessibilityRole="button">
          <Text style={{ color: p.errText, fontWeight: '600' }}>{t('Delete downloaded forecasts')}</Text>
        </Pressable>
      </Card>

      <Text style={[styles.section, { color: p.muted }]}>{t('ABOUT')}</Text>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <Pressable onPress={() => router.push('/onboarding')} accessibilityRole="button" style={styles.aboutRow}>
          <Text style={[styles.label, { color: p.text, flex: 1 }]}>{t('Show the intro again')}</Text>
          <Ionicons name="chevron-forward" size={18} color={p.muted} />
        </Pressable>
        {[['Privacy Policy', PRIVACY_URL], [t('Terms of Use'), TERMS_URL]].map(([label, url]) => (
          <Pressable key={label} onPress={() => Linking.openURL(url)} accessibilityRole="link"
            style={[styles.aboutRow, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.border }]}>
            <Text style={[styles.label, { color: p.text, flex: 1 }]}>{label}</Text>
            <Ionicons name="open-outline" size={18} color={p.muted} />
          </Pressable>
        ))}
        {user ? (
          <Pressable onPress={() => Share.share({ message: user.id })} accessibilityRole="button"
            accessibilityLabel={t('Copy my account ID')}
            style={[styles.aboutRow, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.border, alignItems: 'flex-start' }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.label, { color: p.text }]}>{t('Copy my account ID')}</Text>
              <Text selectable style={{ color: p.muted, fontSize: 12 }}>{user.id}</Text>
              <Text style={{ color: p.muted, fontSize: 12 }}>{t('For support, or to look yourself up in RevenueCat.')}</Text>
            </View>
            <Ionicons name="copy-outline" size={18} color={p.muted} />
          </Pressable>
        ) : null}
        <Text style={{ color: p.muted, fontSize: 12, paddingVertical: 10 }}>{t('Scores and identifications are estimates and can’t promise finds. Always follow local detecting rules.')}</Text>
      </Card>

      <Text style={[styles.footer, { color: p.muted }]}>{t('Tidecut')} {Constants.expoConfig?.version ?? ''} · Tides: NOAA (US) and Open-Meteo (worldwide) · Waves & weather: Open-Meteo
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 8, paddingBottom: 40 },
  section: { fontSize: 12, fontWeight: '800', letterSpacing: 1, marginTop: 14, marginLeft: 4 },
  label: { fontSize: 16 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  button: { borderRadius: 8, padding: 12, alignItems: 'center' },
  buttonText: { color: '#1A1206', fontWeight: '600', fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  segment: { flexDirection: 'row', borderWidth: 1.5, borderRadius: 8, overflow: 'hidden' },
  segmentItem: { paddingHorizontal: 14, paddingVertical: 6 },
  footer: { fontSize: 12, textAlign: 'center', marginTop: 20 },
  aboutRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
});
