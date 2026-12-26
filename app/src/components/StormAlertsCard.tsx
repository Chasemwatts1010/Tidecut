// Settings → Storm alerts (Tidecut Pro): notifications on/off, great-window alerts (minimum score, quiet
// hours), and a switch per saved beach that covers both kinds of alert.

import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, Switch, View } from 'react-native';
import { Text } from './Text';

import { useAuth } from '../lib/account/AuthContext';
import { getAlertPrefsRemote, putAlertPrefsRemote, type AlertPrefs } from '../lib/api';
import {
  DEFAULT_QUIET, MIN_SCORE_RANGE, hourLabel, quietBlocksEvening, stepHour, stepScore,
} from '../lib/alerts/prefs';
import { setUpStormAlerts, type PushSetup } from '../lib/alerts/push';
import { useAppState } from '../lib/AppState';
import { openPaywall } from '../lib/pro/openPaywall';
import { usePro } from '../lib/pro/ProContext';
import { useKnownBeaches } from '../lib/useOfflineData';
import { Card, usePalette } from './ui';
import { t } from '../lib/i18n';

export function StormAlertsCard() {
  const p = usePalette();
  const { isPro } = usePro();
  const { token } = useAuth();
  const app = useAppState();
  const known = useKnownBeaches();
  const [setup, setSetup] = useState<PushSetup | null>(null);
  const [busy, setBusy] = useState(false);
  // Great-window settings live on the account; null until loaded (or if this server is too old).
  const [prefs, setPrefs] = useState<AlertPrefs | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  const check = useCallback(async (ask: boolean) => {
    if (!token) return;
    setBusy(true);
    try {
      setSetup(await setUpStormAlerts(app.settings.backendUrl, token, ask, app.settings.units));
    } catch (e) {
      setSetup({ status: 'unavailable', message: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }, [token, app.settings.backendUrl, app.settings.units]);

  // See where things stand (and register this phone if notifications are already allowed),
  // without showing the permission prompt. Runs again when the language or units change, so alerts follow.
  useEffect(() => {
    if (!isPro || !token) return;
    let cancelled = false;
    setUpStormAlerts(app.settings.backendUrl, token, false, app.settings.units)
      .then((r) => !cancelled && setSetup(r))
      .catch((e) => !cancelled && setSetup({ status: 'unavailable', message: e instanceof Error ? e.message : String(e) }));
    return () => {
      cancelled = true;
    };
  }, [isPro, token, app.settings.backendUrl, app.settings.units, app.settings.language]);

  // The newest settings, so quick taps build on each other, and a counter so only the reply to
  // the newest change is applied (an older reply arriving late can't undo a later tap).
  const latest = useRef<AlertPrefs | null>(null);
  const saved = useRef<AlertPrefs | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (!isPro || !token) return;
    let cancelled = false;
    getAlertPrefsRemote(app.settings.backendUrl, token)
      .then((r) => {
        if (cancelled) return;
        latest.current = saved.current = r;
        setPrefs(r);
      })
      .catch(() => !cancelled && setPrefs(null));
    return () => {
      cancelled = true;
    };
  }, [isPro, token, app.settings.backendUrl]);

  async function changePrefs(patch: Partial<AlertPrefs> | ((p: AlertPrefs) => Partial<AlertPrefs>)) {
    const current = latest.current;
    if (!current || !token) return;
    const next = { ...current, ...(typeof patch === 'function' ? patch(current) : patch) };
    latest.current = next;
    setPrefs(next); // show it right away; put it back if the server says no
    setPrefsError(null);
    const mine = ++seq.current;
    try {
      const stored = await putAlertPrefsRemote(app.settings.backendUrl, token, next);
      saved.current = stored;
      if (mine === seq.current) {
        latest.current = stored;
        setPrefs(stored);
      }
    } catch {
      if (mine === seq.current) {
        latest.current = saved.current;
        setPrefs(saved.current);
        setPrefsError(t('Couldn’t save that. Check your connection and try again.'));
      }
    }
  }

  const name = (id: string) => app.savedInfo[id]?.name ?? known.find((b) => b.id === id)?.name ?? id;

  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="thunderstorm-outline" size={20} color={p.accent} />
        <Text style={{ color: p.text, fontSize: 16, fontWeight: '600', flex: 1 }}>{t('Storm alerts')}</Text>
        {!isPro ? <Ionicons name="lock-closed" size={16} color={p.muted} /> : null}
      </View>
      <Text style={{ color: p.muted }}>{t('One notification per storm when the surf at a saved beach builds well above normal and then calms, with the best low tide to go out after it.')}</Text>

      {!isPro ? (
        <Pressable onPress={() => openPaywall('alerts')} accessibilityRole="button"
          style={{ backgroundColor: p.accent, borderRadius: 8, padding: 12, alignItems: 'center' }}>
          <Text style={{ color: '#1A1206', fontWeight: '600' }}>{t('Get storm alerts with Pro')}</Text>
        </Pressable>
      ) : (!setup && token) || busy ? (
        <ActivityIndicator style={{ alignSelf: 'flex-start' }} />
      ) : setup?.status === 'undetermined' ? (
        <Pressable onPress={() => check(true)} accessibilityRole="button"
          style={{ backgroundColor: p.accent, borderRadius: 8, padding: 12, alignItems: 'center' }}>
          <Text style={{ color: '#1A1206', fontWeight: '600' }}>{t('Turn on notifications')}</Text>
        </Pressable>
      ) : setup?.status === 'denied' ? (
        <Pressable onPress={() => Linking.openSettings()} accessibilityRole="button">
          <Text style={{ color: p.warnText }}>{t('Notifications are off for Tidecut. Tap to open Settings and allow them.')}</Text>
        </Pressable>
      ) : setup?.status === 'unavailable' ? (
        <Text style={{ color: p.warnText }}>{setup.message}</Text>
      ) : null}

      {isPro && prefs ? (
        <View style={{ gap: 8, borderTopWidth: 1, borderColor: p.border, paddingTop: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: p.text, fontWeight: '600' }}>{t('Great window alerts')}</Text>
              <Text style={{ color: p.muted, fontSize: 13 }}>{t('The evening before a daylight low tide that scores {{min_score}} or more. At most one a day per beach.', { min_score: prefs.min_score })}</Text>
            </View>
            <Switch value={prefs.great_windows} onValueChange={(on) => changePrefs({ great_windows: on })}
              accessibilityLabel={t('Great window alerts')} />
          </View>
          {prefs.great_windows ? (
            <>
              <Stepper label={t('Minimum score')} value={String(prefs.min_score)}
                onMinus={prefs.min_score > MIN_SCORE_RANGE.min ? () => changePrefs((c) => ({ min_score: stepScore(c.min_score, -1) })) : undefined}
                onPlus={prefs.min_score < MIN_SCORE_RANGE.max ? () => changePrefs((c) => ({ min_score: stepScore(c.min_score, 1) })) : undefined} />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={{ color: p.text, flex: 1 }}>{t('Quiet hours')}</Text>
                <Switch value={prefs.quiet_start !== null}
                  onValueChange={(on) => changePrefs(on ? { quiet_start: DEFAULT_QUIET.start, quiet_end: DEFAULT_QUIET.end }
                    : { quiet_start: null, quiet_end: null })}
                  accessibilityLabel={t('Quiet hours')} />
              </View>
              {prefs.quiet_start !== null && prefs.quiet_end !== null ? (
                <>
                  <Stepper label={t('From')} value={hourLabel(prefs.quiet_start)}
                    onMinus={() => changePrefs((c) => ({ quiet_start: stepHour(c.quiet_start ?? DEFAULT_QUIET.start, -1) }))}
                    onPlus={() => changePrefs((c) => ({ quiet_start: stepHour(c.quiet_start ?? DEFAULT_QUIET.start, 1) }))} />
                  <Stepper label={t('Until')} value={hourLabel(prefs.quiet_end)}
                    onMinus={() => changePrefs((c) => ({ quiet_end: stepHour(c.quiet_end ?? DEFAULT_QUIET.end, -1) }))}
                    onPlus={() => changePrefs((c) => ({ quiet_end: stepHour(c.quiet_end ?? DEFAULT_QUIET.end, 1) }))} />
                  {quietBlocksEvening(prefs) ? (
                    <Text style={{ color: p.warnText, fontSize: 13 }}>{t('Great window alerts go out between 5 and 10 PM, so these quiet hours block all of them.')}</Text>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
          {prefsError ? <Text style={{ color: p.errText, fontSize: 13 }}>{prefsError}</Text> : null}
        </View>
      ) : null}

      {isPro ? (
        app.saved.length ? (
          <View style={{ gap: 4, borderTopWidth: 1, borderColor: p.border, paddingTop: 10 }}>
            <Text style={{ color: p.muted, fontSize: 13 }}>{t('Alerts for each beach')}</Text>
            {app.saved.map((id) => (
              <View key={id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}>
                <Text style={{ color: p.text, flex: 1 }}>{name(id)}</Text>
                <Switch value={app.alertsOn(id)} onValueChange={(on) => {
                  app.setAlerts(id, on);
                  if (on && setup?.status === 'undetermined') check(true);
                }} accessibilityLabel={t('Alerts for {{name}}', { name: name(id) })} />
              </View>
            ))}
          </View>
        ) : (
          <Text style={{ color: p.muted }}>{t('Save a beach to get alerts for it.')}</Text>
        )
      ) : null}
    </Card>
  );
}

function Stepper({ label, value, onMinus, onPlus }: {
  label: string; value: string; onMinus?: () => void; onPlus?: () => void;
}) {
  const p = usePalette();
  const btn = (icon: 'remove' | 'add', onPress: (() => void) | undefined, a11y: string) => (
    <Pressable onPress={onPress} disabled={!onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={a11y}
      style={{ width: 34, height: 34, borderRadius: 17, borderWidth: 1.5, borderColor: onPress ? p.accent : p.border,
        alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={18} color={onPress ? p.accent : p.muted} />
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Text style={{ color: p.text, flex: 1 }}>{label}</Text>
      {btn('remove', onMinus, t('{{label}}: less', { label: label }))}
      <Text style={{ color: p.text, fontWeight: '600', minWidth: 52, textAlign: 'center' }}>{value}</Text>
      {btn('add', onPlus, t('{{label}}: more', { label: label }))}
    </View>
  );
}
