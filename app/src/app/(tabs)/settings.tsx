// Screen 3: settings.

import Constants from 'expo-constants';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { Card, usePalette } from '../../components/ui';
import { checkServer, normalizeBaseUrl } from '../../lib/api';
import { useAppState } from '../../lib/AppState';
import { clearDownloads } from '../../lib/storage';

export default function SettingsScreen() {
  const p = usePalette();
  const { settings, updateSettings } = useAppState();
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
    Alert.alert('Delete downloaded forecasts?', 'Saved beaches and settings are kept. You will need a connection to see forecasts again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => clearDownloads() },
    ]);
  }

  return (
    <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={[styles.section, { color: p.muted }]}>SERVER</Text>
      <Card style={{ gap: 10 }}>
        <Text style={[styles.label, { color: p.text }]}>Backend address</Text>
        <TextInput
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          placeholder="http://192.168.1.20:8000"
          placeholderTextColor={p.muted}
          style={[styles.input, { color: p.text, borderColor: p.border }]}
          onSubmitEditing={saveAndTest}
          returnKeyType="done"
        />
        <Pressable onPress={saveAndTest} disabled={checking}
          style={[styles.button, { backgroundColor: p.accent, opacity: checking ? 0.6 : 1 }]} accessibilityRole="button">
          <Text style={styles.buttonText}>{checking ? 'Checking…' : dirty ? 'Save & test connection' : 'Test connection'}</Text>
        </Pressable>
        {check ? <Text style={{ color: check.ok ? '#1a9850' : p.errText }}>{check.text}</Text> : null}
        <Text style={{ color: p.muted, fontSize: 12 }}>
          On a phone, use your computer’s network address (not localhost) and keep both on the same Wi-Fi.
        </Text>
      </Card>

      <Text style={[styles.section, { color: p.muted }]}>DISPLAY</Text>
      <Card style={{ gap: 14 }}>
        <View style={styles.row}>
          <Text style={[styles.label, { color: p.text }]}>Heights in</Text>
          <View style={[styles.segment, { borderColor: p.accent }]}>
            {(['ft', 'm'] as const).map((u) => (
              <Pressable key={u} onPress={() => updateSettings({ units: u })}
                style={[styles.segmentItem, settings.units === u && { backgroundColor: p.accent }]}
                accessibilityRole="button" accessibilityState={{ selected: settings.units === u }}>
                <Text style={{ color: settings.units === u ? '#fff' : p.accent, fontWeight: '600' }}>
                  {u === 'ft' ? 'Feet' : 'Meters'}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.label, { color: p.text }]}>Best window: daylight only</Text>
            <Text style={{ color: p.muted, fontSize: 12 }}>Skip night-time low tides when picking the best window.</Text>
          </View>
          <Switch value={settings.daylightOnly} onValueChange={(v) => updateSettings({ daylightOnly: v })} />
        </View>
      </Card>

      <Text style={[styles.section, { color: p.muted }]}>OFFLINE DATA</Text>
      <Card style={{ gap: 8 }}>
        <Text style={{ color: p.muted }}>
          Each beach’s latest forecast is saved on your phone, so it still opens without a connection.
        </Text>
        <Pressable onPress={confirmClear} accessibilityRole="button">
          <Text style={{ color: p.errText, fontWeight: '600' }}>Delete downloaded forecasts</Text>
        </Pressable>
      </Card>

      <Text style={[styles.footer, { color: p.muted }]}>
        Tidecut {Constants.expoConfig?.version ?? ''} · Tide predictions: NOAA · Waves & weather: Open-Meteo
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 8, paddingBottom: 40 },
  section: { fontSize: 12, fontWeight: '600', marginTop: 12, marginLeft: 4 },
  label: { fontSize: 16 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  button: { borderRadius: 8, padding: 12, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 16 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  segment: { flexDirection: 'row', borderWidth: 1.5, borderRadius: 8, overflow: 'hidden' },
  segmentItem: { paddingHorizontal: 14, paddingVertical: 6 },
  footer: { fontSize: 12, textAlign: 'center', marginTop: 20 },
});
