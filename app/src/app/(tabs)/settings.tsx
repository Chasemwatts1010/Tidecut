// Screen 3: settings.

import Ionicons from '@expo/vector-icons/Ionicons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { Text, TextInput } from '../../components/Text';

import { AccountCard } from '../../components/AccountCard';
import { CommunityCard } from '../../components/CommunityCard';
import { StormAlertsCard } from '../../components/StormAlertsCard';
import { Card, usePalette } from '../../components/ui';
import { checkServer, normalizeBaseUrl } from '../../lib/api';
import { useAppState } from '../../lib/AppState';
import { DEFAULT_SERVER_URL, clearDownloads } from '../../lib/storage';
import { PRIVACY_URL, TERMS_URL } from '../../lib/pro/config';
import { openPaywall } from '../../lib/pro/openPaywall';
import { usePro } from '../../lib/pro/ProContext';

export default function SettingsScreen() {
  const p = usePalette();
  const { settings, updateSettings } = useAppState();
  const [url, setUrl] = useState(settings.backendUrl);
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const pro = usePro();
  const [restoring, setRestoring] = useState(false);

  async function restore() {
    setRestoring(true);
    const r = await pro.restore();
    setRestoring(false);
    Alert.alert(r.restored ? 'Purchases restored' : 'Nothing restored',
      r.restored ? 'Tidecut Pro is active on this iPhone.' : r.message ?? 'No active Tidecut Pro subscription was found.');
  }

  const sub = pro.subscription;
  const endDate = sub?.expiresAt ? new Date(sub.expiresAt).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' }) : null;
  const proLine = !pro.isPro
    ? 'Free plan: scores for 1 saved beach, tide charts, finds log, 3 find scans a month.'
    : !sub || !endDate
      ? 'Everything in Pro is unlocked: every beach, unlimited scans, alerts and insights.'
      : sub.inTrial
        ? `Free trial${sub.willRenew ? `, then your subscription starts on ${endDate}` : ` ends on ${endDate}`}.`
        : sub.willRenew ? `Renews on ${endDate}.` : `Ends on ${endDate}. It won’t renew.`;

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
      <Text style={[styles.section, { color: p.muted }]}>ACCOUNT</Text>
      <AccountCard />

      <Text style={[styles.section, { color: p.muted }]}>TIDECUT PRO</Text>
      <Card style={{ gap: 10 }}>
        <View style={styles.row}>
          <Text style={[styles.label, { color: p.text, fontWeight: '600' }]}>{pro.isPro ? 'Tidecut Pro' : 'Free'}</Text>
          {pro.isPro ? <Text style={{ color: '#4FD1C5', fontWeight: '600' }}>Active</Text> : null}
        </View>
        <Text style={{ color: p.muted }}>{proLine}</Text>
        {sub?.billingIssue ? (
          <Text style={{ color: p.warnText }}>Apple couldn’t take your last payment. Update your payment method to keep Pro.</Text>
        ) : null}
        {pro.isPro ? (
          <Pressable onPress={pro.manageSubscription} disabled={pro.status === 'unavailable'} accessibilityRole="button">
            <Text style={{ color: p.accent, fontWeight: '600' }}>Manage subscription</Text>
          </Pressable>
        ) : (
          <Pressable onPress={() => openPaywall('settings')} style={[styles.button, { backgroundColor: p.accent }]} accessibilityRole="button">
            <Text style={styles.buttonText}>See Tidecut Pro</Text>
          </Pressable>
        )}
        <Pressable onPress={restore} disabled={restoring || pro.status === 'unavailable'} accessibilityRole="button">
          {restoring ? <ActivityIndicator style={{ alignSelf: 'flex-start' }} /> : (
            <Text style={{ color: pro.status === 'unavailable' ? p.muted : p.accent, fontWeight: '600' }}>Restore purchases</Text>
          )}
        </Pressable>
        {pro.status === 'unavailable' || pro.status === 'error' ? (
          <Text style={{ color: p.muted, fontSize: 12 }}>{pro.statusMessage}</Text>
        ) : null}
      </Card>

      <Text style={[styles.section, { color: p.muted }]}>COMMUNITY</Text>
      <CommunityCard />

      <Text style={[styles.section, { color: p.muted }]}>STORM ALERTS</Text>
      <StormAlertsCard />

      <Text style={[styles.section, { color: p.muted }]}>SERVER</Text>
      <Card style={{ gap: 10 }}>
        <Text style={[styles.label, { color: p.text }]}>Server address</Text>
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
          <Text style={styles.buttonText}>{checking ? 'Checking…' : dirty ? 'Save & test connection' : 'Test connection'}</Text>
        </Pressable>
        {check ? <Text style={{ color: check.ok ? '#4FD1C5' : p.errText }}>{check.text}</Text> : null}
        {settings.backendUrl !== DEFAULT_SERVER_URL ? (
          <Pressable onPress={() => {
            setUrl(DEFAULT_SERVER_URL);
            updateSettings({ backendUrl: DEFAULT_SERVER_URL });
            setCheck(null);
          }} accessibilityRole="button">
            <Text style={{ color: p.accent, fontWeight: '600' }}>Use this app’s server ({DEFAULT_SERVER_URL})</Text>
          </Pressable>
        ) : null}
        <Text style={{ color: p.muted, fontSize: 12 }}>
          Normally leave this as it is. To use a server on your own computer instead, enter its network address
          (e.g. http://192.168.1.20:8000, not localhost) and keep both on the same Wi-Fi.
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
                <Text style={{ color: settings.units === u ? '#1A1206' : p.accent, fontWeight: '600' }}>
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

      <Text style={[styles.section, { color: p.muted }]}>ABOUT</Text>
      <Card style={{ gap: 0, paddingVertical: 4 }}>
        <Pressable onPress={() => router.push('/onboarding')} accessibilityRole="button" style={styles.aboutRow}>
          <Text style={[styles.label, { color: p.text, flex: 1 }]}>Show the intro again</Text>
          <Ionicons name="chevron-forward" size={18} color={p.muted} />
        </Pressable>
        {[['Privacy Policy', PRIVACY_URL], ['Terms of Use', TERMS_URL]].map(([label, url]) => (
          <Pressable key={label} onPress={() => Linking.openURL(url)} accessibilityRole="link"
            style={[styles.aboutRow, { borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.border }]}>
            <Text style={[styles.label, { color: p.text, flex: 1 }]}>{label}</Text>
            <Ionicons name="open-outline" size={18} color={p.muted} />
          </Pressable>
        ))}
        <Text style={{ color: p.muted, fontSize: 12, paddingVertical: 10 }}>
          Scores and identifications are estimates and can’t promise finds. Always follow local detecting rules.
        </Text>
      </Card>

      <Text style={[styles.footer, { color: p.muted }]}>
        Tidecut {Constants.expoConfig?.version ?? ''} · Tide predictions: NOAA · Waves & weather: Open-Meteo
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
