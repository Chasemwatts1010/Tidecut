// Add any beach in the world: from a map tap or a search result. Shows the nearest NOAA tide stations
// (with a warning past 15 miles) in the US, or the global tide model elsewhere, and lets the user name the beach and set the direction it faces.

import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../components/Text';

import { FacingPicker } from '../../components/FacingPicker';
import { MiniMap } from '../../components/MiniMap';
import { Card, usePalette } from '../../components/ui';
import { ApiError, addBeachRemote, lookupSpot } from '../../lib/api';
import { useAppState } from '../../lib/AppState';
import { openPaywall } from '../../lib/pro/openPaywall';
import { canSaveAnother } from '../../lib/pro/plan';
import { usePro } from '../../lib/pro/ProContext';
import { useAuth } from '../../lib/account/AuthContext';
import type { SpotLookup } from '../../lib/types';
import { t } from '../../lib/i18n';

export default function NewBeachScreen() {
  const params = useLocalSearchParams<{ lat: string; lon: string; name?: string }>();
  const lat = Number(params.lat);
  const lon = Number(params.lon);
  const p = usePalette();
  const { settings, saved, toggleSaved, setFacing } = useAppState();
  const { isPro } = usePro();
  const { token } = useAuth();

  const [spot, setSpot] = useState<SpotLookup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState(params.name ?? '');
  const [stationId, setStationId] = useState<string | null>(null);
  const [facing, setFacingValue] = useState(90);
  const [facingTouched, setFacingTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
    let cancelled = false;
    lookupSpot(settings.backendUrl, lat, lon)
      .then((s) => {
        if (cancelled) return;
        setSpot(s);
        setLoadError(null);
        setStationId((cur) => cur ?? s.stations[0]?.id ?? null);
        if (s.facing) setFacingValue(s.facing.deg);
        if (s.existing) setName((n) => n || s.existing!.name);
      })
      .catch((e) => !cancelled && setLoadError(e instanceof ApiError ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [lat, lon, settings.backendUrl, attempt]);

  const station = spot?.stations.find((s) => s.id === stationId) ?? null;
  const needsArrow = !!spot && !spot.facing && !facingTouched;
  const canSave = !!spot?.in_coverage && !!station && name.trim().length > 0 && !needsArrow && !saving;

  async function save() {
    if (!canSave || !station) return;
    if (!canSaveAnother(isPro, saved.length)) {
      openPaywall('beaches');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      if (!token) throw new ApiError(t('Adding a beach needs a connection. Try again when you have signal.'), true);
      const { beach } = await addBeachRemote(settings.backendUrl, token, {
        name: name.trim(), latitude: lat, longitude: lon, noaa_station: station.id, facing_deg: Math.round(facing) % 360,
      });
      // Keep this user's own direction, even if the beach was already added by someone else.
      setFacing(beach.id, beach.facing_deg === facing ? null : facing);
      toggleSaved(beach.id, { id: beach.id, name: beach.name, latitude: beach.latitude, longitude: beach.longitude });
      router.dismiss();
      router.push({ pathname: '/beach/[id]', params: { id: beach.id } });
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : String(e));
      setSaving(false);
    }
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return <Text style={{ padding: 20, color: p.text }}>{t('This spot has no coordinates.')}</Text>;
  }

  return (
    <>
      <Stack.Screen options={{ title: t('Add a beach') }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {!spot && !loadError ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" />
              <Text style={{ color: p.muted }}>{t('Finding the nearest tide stations…')}</Text>
            </View>
          ) : null}

          {loadError ? (
            <Card style={{ gap: 8 }}>
              <Text style={{ color: p.text, fontWeight: '600' }}>{t('Couldn’t check this spot')}</Text>
              <Text style={{ color: p.muted }}>{loadError}</Text>
              <Pressable onPress={() => setAttempt((n) => n + 1)} accessibilityRole="button">
                <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Try again')}</Text>
              </Pressable>
            </Card>
          ) : null}

          {spot && !spot.in_coverage ? (
            <Card style={{ gap: 6 }}>
              <Text style={{ color: p.text, fontWeight: '700' }}>{t('No tide predictions here')}</Text>
              <Text style={{ color: p.muted }}>{spot.coverage_message}</Text>
            </Card>
          ) : null}

          {spot?.in_coverage ? (
            <>
              <Text style={[styles.label, { color: p.text }]}>{t('Name')}</Text>
              <TextInput value={name} onChangeText={setName} placeholder={t('e.g. Cocoa Beach Pier')} maxLength={80}
                placeholderTextColor={p.muted} style={[styles.input, { color: p.text, borderColor: p.border, backgroundColor: p.card }]} />
              <Text style={{ color: p.muted, fontSize: 12 }}>{lat.toFixed(4)}, {lon.toFixed(4)}</Text>

              <Text style={[styles.label, { color: p.text }]}>{t('Tide station')}</Text>
              <Card style={{ gap: 2, paddingVertical: 6 }}>
                {spot.stations.map((s, i) => {
                  const selected = s.id === stationId;
                  return (
                    <Pressable key={s.id} onPress={() => setStationId(s.id)} style={styles.stationRow}
                      accessibilityRole="radio" accessibilityState={{ selected }}>
                      <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={22} color={p.accent} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ color: p.text, fontWeight: selected ? '700' : '400' }}>
                          {s.name}{s.state ? `, ${s.state}` : ''}{i === 0 ? t(' (nearest)') : ''}
                        </Text>
                        <Text style={{ color: s.far ? p.warnText : p.muted, fontSize: 13 }}>
                          {s.source === 'model' ? t('No tide station nearby: tides from an ocean model')
                            : t('{{distance_mi}} mi away · NOAA {{id}}', { distance_mi: s.distance_mi, id: s.id })}
                        </Text>
                      </View>
                      {s.far ? <Ionicons name="warning" size={18} color={p.warnText} /> : null}
                    </Pressable>
                  );
                })}
              </Card>
              {station?.source === 'model' && station.warning ? (
                <Text style={{ color: p.muted, fontSize: 13 }}>{station.warning}</Text>
              ) : null}
              {station?.far ? (
                <View style={[styles.warn, { backgroundColor: p.warnBg }]} accessibilityRole="alert">
                  <Ionicons name="warning" size={18} color={p.warnText} />
                  <Text style={{ color: p.warnText, flex: 1 }}>{t('This station is {{distance_mi}} miles away, more than 15 miles. Tide times and heights at this beach may be less accurate.', { distance_mi: station.distance_mi })}</Text>
                </View>
              ) : null}

              <Text style={[styles.label, { color: p.text }]}>{t('Which way does it face?')}</Text>
              <Card style={{ gap: 10, alignItems: 'center' }}>
                <Text style={{ color: p.muted, textAlign: 'center' }}>
                  {spot.facing
                    ? t('Estimated from the coastline. Drag the arrow if it doesn’t point straight out to sea.')
                    : t('Drag the arrow so it points straight out to sea.')}
                </Text>
                {spot.facing_note ? <Text style={{ color: p.warnText, textAlign: 'center' }}>{spot.facing_note}</Text> : null}
                <FacingPicker
                  value={facing}
                  onChange={(d) => {
                    setFacingValue(d);
                    setFacingTouched(true);
                  }}
                  background={<MiniMap latitude={lat} longitude={lon} />}
                />
                <Text style={{ color: p.muted, fontSize: 12, textAlign: 'center' }}>{t('Waves and wind coming from this direction count as onshore in the beach’s score. {{attribution}}.', { attribution: spot.attribution })}</Text>
              </Card>

              {spot.existing ? (
                <Text style={{ color: p.muted }}>{t('“{{name}}” is already in Tidecut {{where}}. If you keep the same tide station, you’ll share its forecast, with your own name and direction kept on this phone.', { name: spot.existing.name, where: spot.existing.distance_mi < 0.1 ? t('here') : t('{{distance_mi}} mi away', { distance_mi: spot.existing.distance_mi }) })}</Text>
              ) : null}

              {saveError ? (
                <View style={[styles.warn, { backgroundColor: p.errBg }]}>
                  <Text style={{ color: p.errText }}>{saveError}</Text>
                </View>
              ) : null}

              <Pressable onPress={save} disabled={!canSave} accessibilityRole="button"
                style={[styles.save, { backgroundColor: p.accent, opacity: canSave ? 1 : 0.5 }]}>
                {saving ? <ActivityIndicator color="#1A1206" /> : (
                  <Text style={styles.saveText}>
                    {needsArrow ? t('Set the direction first') : !canSaveAnother(isPro, saved.length) ? t('Save beach (Pro)') : t('Save beach')}
                  </Text>
                )}
              </Pressable>
              {saving ? <Text style={{ color: p.muted, textAlign: 'center' }}>{t('Downloading this beach’s forecast…')}</Text> : null}
              {!canSaveAnother(isPro, saved.length) ? (
                <Text style={{ color: p.muted, fontSize: 12, textAlign: 'center' }}>{t('The free plan includes 1 saved beach. Tidecut Pro saves as many as you like.')}</Text>
              ) : null}
            </>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 10, paddingBottom: 48 },
  center: { alignItems: 'center', gap: 10, paddingVertical: 40 },
  label: { fontSize: 16, fontWeight: '700', marginTop: 8 },
  input: { borderWidth: 1, borderRadius: 10, padding: 12, fontSize: 17 },
  stationRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  warn: { flexDirection: 'row', gap: 8, padding: 12, borderRadius: 10, alignItems: 'flex-start' },
  save: { borderRadius: 14, paddingVertical: 16, alignItems: 'center', marginTop: 8, minHeight: 56, justifyContent: 'center' },
  saveText: { color: '#1A1206', fontSize: 18, fontWeight: '700' },
});
