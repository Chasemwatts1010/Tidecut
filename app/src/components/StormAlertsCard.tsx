// Settings → Storm alerts (Tidecut Pro): notifications on/off, and a switch per saved beach.

import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Switch, Text, View } from 'react-native';

import { useAuth } from '../lib/account/AuthContext';
import { setUpStormAlerts, type PushSetup } from '../lib/alerts/push';
import { useAppState } from '../lib/AppState';
import { openPaywall } from '../lib/pro/openPaywall';
import { usePro } from '../lib/pro/ProContext';
import { useKnownBeaches } from '../lib/useOfflineData';
import { Card, usePalette } from './ui';

export function StormAlertsCard() {
  const p = usePalette();
  const { isPro } = usePro();
  const { token } = useAuth();
  const app = useAppState();
  const known = useKnownBeaches();
  const [setup, setSetup] = useState<PushSetup | null>(null);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async (ask: boolean) => {
    if (!token) return;
    setBusy(true);
    try {
      setSetup(await setUpStormAlerts(app.settings.backendUrl, token, ask));
    } catch (e) {
      setSetup({ status: 'unavailable', message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }, [token, app.settings.backendUrl]);

  // See where things stand (and register this phone if notifications are already allowed),
  // without showing the permission prompt.
  useEffect(() => {
    if (!isPro || !token) return;
    let cancelled = false;
    setUpStormAlerts(app.settings.backendUrl, token, false)
      .then((r) => !cancelled && setSetup(r))
      .catch((e) => !cancelled && setSetup({ status: 'unavailable', message: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelled = true;
    };
  }, [isPro, token, app.settings.backendUrl]);

  const name = (id: string) => app.savedInfo[id]?.name ?? known.find((b) => b.id === id)?.name ?? id;

  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="thunderstorm-outline" size={20} color={p.accent} />
        <Text style={{ color: p.text, fontSize: 16, fontWeight: '600', flex: 1 }}>Storm alerts</Text>
        {!isPro ? <Ionicons name="lock-closed" size={16} color={p.muted} /> : null}
      </View>
      <Text style={{ color: p.muted }}>
        One notification per storm when the surf at a saved beach builds well above normal and then calms, with the best
        low tide to go out after it.
      </Text>

      {!isPro ? (
        <Pressable onPress={() => openPaywall('alerts')} accessibilityRole="button"
          style={{ backgroundColor: p.accent, borderRadius: 8, padding: 12, alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '600' }}>Get storm alerts with Pro</Text>
        </Pressable>
      ) : (!setup && token) || busy ? (
        <ActivityIndicator style={{ alignSelf: 'flex-start' }} />
      ) : setup?.status === 'undetermined' ? (
        <Pressable onPress={() => check(true)} accessibilityRole="button"
          style={{ backgroundColor: p.accent, borderRadius: 8, padding: 12, alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '600' }}>Turn on notifications</Text>
        </Pressable>
      ) : setup?.status === 'denied' ? (
        <Pressable onPress={() => Linking.openSettings()} accessibilityRole="button">
          <Text style={{ color: p.warnText }}>Notifications are off for Tidecut. Tap to open Settings and allow them.</Text>
        </Pressable>
      ) : setup?.status === 'unavailable' ? (
        <Text style={{ color: p.warnText }}>{setup.message}</Text>
      ) : null}

      {isPro ? (
        app.saved.length ? (
          <View style={{ gap: 4 }}>
            {app.saved.map((id) => (
              <View key={id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}>
                <Text style={{ color: p.text, flex: 1 }}>{name(id)}</Text>
                <Switch value={app.alertsOn(id)} onValueChange={(on) => {
                  app.setAlerts(id, on);
                  if (on && setup?.status === 'undetermined') check(true);
                }} accessibilityLabel={`Storm alerts for ${name(id)}`} />
              </View>
            ))}
          </View>
        ) : (
          <Text style={{ color: p.muted }}>Save a beach to get storm alerts for it.</Text>
        )
      ) : null}
    </Card>
  );
}
