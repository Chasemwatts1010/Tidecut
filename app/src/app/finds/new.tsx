// "Log a find": photo, GPS, date, beach, depth, detector reading, notes.
// Saves on the phone right away; uploading happens in the background.

import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as ImagePicker from 'expo-image-picker';
import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { Text, TextInput } from '../../components/Text';

import { Card, usePalette } from '../../components/ui';
import { useAppState } from '../../lib/AppState';
import { CATEGORIES } from '../../lib/community';
import type { FindCategory } from '../../lib/finds/types';
import { formatDayTime } from '../../lib/forecast';
import { newFindId, useFinds } from '../../lib/finds/FindsContext';
import { distanceKm, formatAccuracy, nearestBeach, parseDepth } from '../../lib/finds/geo';
import { getPosition, type Position } from '../../lib/finds/location';
import { storePhoto } from '../../lib/finds/photos';
import { useKnownBeaches } from '../../lib/useOfflineData';
import { t } from '../../lib/i18n';

interface PickedPhoto {
  uri: string;
  width?: number;
  height?: number;
}

export default function NewFindScreen() {
  const p = usePalette();
  const { settings, saved, updateSettings } = useAppState();
  const { add, update } = useFinds();
  const beaches = useKnownBeaches();

  const [id] = useState(newFindId);
  const [foundAt] = useState(() => new Date());
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [pos, setPos] = useState<Position | null>(null);
  const [posError, setPosError] = useState<string | null>(null);
  const [locating, setLocating] = useState(true);
  const [beachId, setBeachId] = useState<string | null>(null);
  const [beachTouched, setBeachTouched] = useState(false);
  const [depth, setDepth] = useState('');
  const [reading, setReading] = useState('');
  const [notes, setNotes] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<FindCategory | null>(null);
  const [shared, setShared] = useState(!!settings.shareFinds);
  const [saving, setSaving] = useState(false);

  async function locate() {
    setLocating(true);
    setPosError(null);
    try {
      setPos(await getPosition());
    } catch (e) {
      setPosError(e instanceof Error ? e.message : String(e));
    } finally {
      setLocating(false);
    }
  }

  // Start getting a GPS fix as soon as the screen opens.
  useEffect(() => {
    let cancelled = false;
    getPosition()
      .then((p) => !cancelled && setPos(p))
      .catch((e) => !cancelled && setPosError(e instanceof Error ? e.message : String(e)))
      .finally(() => !cancelled && setLocating(false));
    return () => {
      cancelled = true;
    };
  }, []);

  // Pre-select the nearest beach once we know where we are (unless the user picked one).
  const nearest = pos ? nearestBeach(pos.latitude, pos.longitude, beaches) : null;
  const chosenBeach = beachTouched ? beachId : nearest?.id ?? null;

  // Beach choices: the nearest, then saved beaches, then the rest by distance.
  const choices = [...beaches].sort((a, b) => {
    const rank = (x: typeof a) => (x.id === nearest?.id ? 0 : saved.includes(x.id) ? 1 : 2);
    const d = (x: typeof a) => (pos ? distanceKm(pos.latitude, pos.longitude, x.latitude, x.longitude) : 0);
    return rank(a) - rank(b) || d(a) - d(b);
  });

  async function pick(from: 'camera' | 'library') {
    try {
      if (from === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          Alert.alert(t('Camera is off for Tidecut'), t('Allow camera access in Settings to take photos of finds.'));
          return;
        }
      }
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.85 };
      const result = from === 'camera'
        ? await ImagePicker.launchCameraAsync(opts)
        : await ImagePicker.launchImageLibraryAsync(opts);
      if (!result.canceled && result.assets[0]) {
        const a = result.assets[0];
        setPhoto({ uri: a.uri, width: a.width, height: a.height });
      }
    } catch (e) {
      Alert.alert(t('Couldn’t get the photo'), e instanceof Error ? e.message : String(e));
    }
  }

  const depthValue = parseDepth(depth, settings.units);
  const depthInvalid = depthValue === 'invalid';

  // The community feed only fills up if people share, so ask once after a private save.
  function askToShare(findId: string) {
    Alert.alert(t('Share this find?'), t('Other hunters at this beach would see the photo, what it is and the conditions. Never your exact spot or your notes.'), [
      { text: t('Don’t ask again'), style: 'cancel', onPress: () => updateSettings({ noSharePrompt: true }) },
      { text: t('Not now') },
      { text: t('Share'), onPress: () => { update(findId, { shared: true }); updateSettings({ shareFinds: true }); } },
    ]);
  }

  async function save() {
    if (!pos || depthInvalid) return;
    setSaving(true);
    try {
      const photoFile = photo ? await storePhoto(photo.uri, id, photo.width, photo.height) : null;
      add({
        id,
        kind: 'find',
        foundAt: foundAt.toISOString(),
        latitude: pos.latitude,
        longitude: pos.longitude,
        accuracyM: pos.accuracyM,
        beachId: chosenBeach,
        depthIn: depthValue as number | null,
        detectorReading: reading.trim() || null,
        notes: notes.trim() || null,
        photoFile,
        title: title.trim() || null,
        category,
        shared,
      });
      if (shared !== !!settings.shareFinds) updateSettings({ shareFinds: shared });
      router.back();
      // Wait for the form to finish closing: iOS can't show an alert over a screen that is leaving.
      if (!shared && !settings.noSharePrompt) setTimeout(() => askToShare(id), 800);
    } catch (e) {
      Alert.alert(t('Couldn’t save the find'), e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  }

  const canSave = !!pos && !depthInvalid && !saving;

  return (
    <>
      <Stack.Screen
        options={{
          title: t('Log a find'),
          headerRight: () => (
            <Pressable onPress={save} disabled={!canSave} hitSlop={10} accessibilityRole="button">
              <Text style={{ color: canSave ? p.sand : p.onBrandMuted, fontSize: 17, fontWeight: '700' }}>
                {saving ? t('Saving…') : t('Save')}
              </Text>
            </Pressable>
          ),
        }}
      />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {/* Photo */}
          <Card style={{ gap: 10, padding: 10 }}>
            {photo ? (
              <View>
                <Image source={{ uri: photo.uri }} style={styles.photo} resizeMode="cover" />
                <Pressable onPress={() => setPhoto(null)} style={styles.removePhoto} accessibilityLabel={t('Remove photo')}>
                  <Ionicons name="close-circle" size={28} color="#fff" />
                </Pressable>
              </View>
            ) : null}
            <View style={styles.photoButtons}>
              <Pressable onPress={() => pick('camera')} style={[styles.photoBtn, { borderColor: p.accent }]} accessibilityRole="button">
                <Ionicons name="camera-outline" size={20} color={p.accent} />
                <Text style={{ color: p.accent, fontWeight: '600' }}>{photo ? t('Retake') : t('Take photo')}</Text>
              </Pressable>
              <Pressable onPress={() => pick('library')} style={[styles.photoBtn, { borderColor: p.accent }]} accessibilityRole="button">
                <Ionicons name="images-outline" size={20} color={p.accent} />
                <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Choose')}</Text>
              </Pressable>
            </View>
          </Card>

          {/* What it is */}
          <Card style={{ gap: 10 }}>
            <Field label={t('What did you find?')}>
              <TextInput value={title} onChangeText={setTitle} placeholder={t('e.g. 1964 silver dime')} maxLength={80}
                placeholderTextColor={p.muted} style={[styles.input, { color: p.text, borderColor: p.border }]} />
            </Field>
            <View style={styles.chips}>
              {CATEGORIES.map((c) => {
                const on = category === c.id;
                return (
                  <Pressable key={c.id} onPress={() => setCategory(on ? null : c.id)} accessibilityRole="button" accessibilityState={{ selected: on }}
                    style={[styles.chip, styles.catChip, { borderColor: p.accent, backgroundColor: on ? p.accent : 'transparent' }]}>
                    <MaterialCommunityIcons name={c.icon as never} size={16} color={on ? p.onAccent : p.accent} />
                    <Text style={{ color: on ? p.onAccent : p.accent, fontWeight: '700' }}>{c.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </Card>

          {/* Share with the community */}
          <Card style={{ gap: 6, borderColor: shared ? p.accent : p.border, borderWidth: 1 }}>
            <View style={styles.rowBetween}>
              <View style={[styles.inline, { flex: 1 }]}>
                <MaterialCommunityIcons name="account-group" size={20} color={p.accent} />
                <Text style={[styles.label, { color: p.text, flex: 1 }]}>{t('Share with the Tidecut community')}</Text>
              </View>
              <Switch value={shared} onValueChange={setShared} trackColor={{ true: p.accent, false: p.border }}
                thumbColor="#fff" accessibilityLabel={t('Share with the Tidecut community')} />
            </View>
            <Text style={{ color: p.muted, fontSize: 13, lineHeight: 18 }}>
              {shared
                ? t('Pro hunters near this beach will see the photo, what it is and the conditions. Never your exact spot or your notes.')
                : t('Off: only you can see this find.')}
            </Text>
          </Card>

          {/* Where & when */}
          <Card style={{ gap: 6 }}>
            <View style={styles.rowBetween}>
              <Text style={[styles.label, { color: p.text }]}>{t('Location')}</Text>
              <Pressable onPress={locate} disabled={locating} hitSlop={8} accessibilityRole="button">
                <Text style={{ color: p.accent, fontWeight: '600' }}>{locating ? t('Locating…') : t('Update')}</Text>
              </Pressable>
            </View>
            {locating && !pos ? (
              <View style={styles.inline}><ActivityIndicator size="small" /><Text style={{ color: p.muted }}>{t('Getting a GPS fix…')}</Text></View>
            ) : pos ? (
              <Text style={{ color: p.text }}>
                {pos.latitude.toFixed(5)}, {pos.longitude.toFixed(5)}{' '}
                <Text style={{ color: p.muted }}>({formatAccuracy(pos.accuracyM, settings.units)})</Text>
              </Text>
            ) : null}
            {posError ? <Text style={{ color: p.errText }}>{posError}</Text> : null}
            <Text style={{ color: p.muted }}>{formatDayTime(foundAt.getTime())}</Text>
          </Card>

          {/* Beach */}
          <Card style={{ gap: 8 }}>
            <Text style={[styles.label, { color: p.text }]}>{t('Beach')}</Text>
            <View style={styles.chips}>
              {choices.map((b) => (
                <Chip key={b.id} label={b.id === nearest?.id ? `${b.name} (here)` : b.name}
                  selected={chosenBeach === b.id} onPress={() => { setBeachTouched(true); setBeachId(b.id); }} />
              ))}
              <Chip label={t('Other / none')} selected={chosenBeach === null} onPress={() => { setBeachTouched(true); setBeachId(null); }} />
            </View>
          </Card>

          {/* Details */}
          <Card style={{ gap: 12 }}>
            <Field label={t('Depth ({{v}})', { v: settings.units === 'ft' ? t('inches') : 'cm' })} error={depthInvalid ? t('Enter a number, like 6') : null}>
              <TextInput value={depth} onChangeText={setDepth} keyboardType="decimal-pad" placeholder={settings.units === 'ft' ? 'e.g. 6' : 'e.g. 15'}
                placeholderTextColor={p.muted} style={[styles.input, { color: p.text, borderColor: depthInvalid ? p.errText : p.border }]} />
            </Field>
            <Field label={t('Detector reading')}>
              <TextInput value={reading} onChangeText={setReading} placeholder={t('e.g. VDI 78, high tone')} maxLength={200}
                placeholderTextColor={p.muted} style={[styles.input, { color: p.text, borderColor: p.border }]} />
            </Field>
            <Field label={t('Notes')}>
              <TextInput value={notes} onChangeText={setNotes} placeholder={t('What is it? Where on the beach?')} multiline maxLength={5000}
                placeholderTextColor={p.muted} style={[styles.input, styles.notes, { color: p.text, borderColor: p.border }]} />
            </Field>
          </Card>

          <Pressable onPress={save} disabled={!canSave} accessibilityRole="button"
            style={[styles.save, { backgroundColor: p.accent, opacity: canSave ? 1 : 0.5 }]}>
            <Text style={styles.saveText}>{saving ? t('Saving…') : pos ? t('Save find') : t('Waiting for location…')}</Text>
          </Pressable>
          <Text style={{ color: p.muted, fontSize: 12, textAlign: 'center' }}>{t('Saved on your phone right away, and uploaded when you have signal.')}</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }}
      style={[styles.chip, { borderColor: p.accent, backgroundColor: selected ? p.accent : 'transparent' }]}>
      <Text style={{ color: selected ? p.onAccent : p.accent, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}

function Field({ label, error, children }: { label: string; error?: string | null; children: React.ReactNode }) {
  const p = usePalette();
  return (
    <View style={{ gap: 4 }}>
      <Text style={[styles.label, { color: p.text }]}>{label}</Text>
      {children}
      {error ? <Text style={{ color: p.errText, fontSize: 12 }}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: 10 },
  removePhoto: { position: 'absolute', top: 8, right: 8 },
  photoButtons: { flexDirection: 'row', gap: 10 },
  photoBtn: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', padding: 10, borderRadius: 10, borderWidth: 1.5 },
  label: { fontSize: 15, fontWeight: '600' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  inline: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1.5 },
  catChip: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  notes: { minHeight: 90, textAlignVertical: 'top' },
  save: { borderRadius: 10, padding: 14, alignItems: 'center' },
  saveText: { color: '#1A1206', fontWeight: '700', fontSize: 17 },
});
