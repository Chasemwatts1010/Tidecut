// Find scanner: 1-3 photos plus optional context → Claude's identification.

import Ionicons from '@expo/vector-icons/Ionicons';
import * as ImagePicker from 'expo-image-picker';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Image, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '../../components/Text';
import { randomUUID } from 'expo-crypto';

import { Card, usePalette } from '../../components/ui';
import { ScanError, fetchScanQuota, scanFind } from '../../lib/api';
import { useAppState } from '../../lib/AppState';
import { formatDayTime, ms } from '../../lib/forecast';
import { useFinds } from '../../lib/finds/FindsContext';
import { photoUri } from '../../lib/finds/photos';
import { makeThumb, prepareScanImage } from '../../lib/scanner/images';
import { LOCATION_TYPES, type LocationType, type SavedScan, type ScanQuota } from '../../lib/scanner/types';
import { openPaywall } from '../../lib/pro/openPaywall';
import { usePro } from '../../lib/pro/ProContext';
import { ScanProgress } from '../../components/ScanProgress';
import { useAuth } from '../../lib/account/AuthContext';
import { addScan, loadScans } from '../../lib/storage';
import { useKnownBeaches } from '../../lib/useOfflineData';
import { appLocale, t, tk } from '../../lib/i18n';

const MAX_PHOTOS = 3;
const LOCATION_LABEL: Record<LocationType, string> = {
  'ocean beach, wet sand': tk('Ocean beach, wet sand'),
  'ocean beach, dry sand': tk('Ocean beach, dry sand'),
  'lake beach': tk('Lake beach'),
  'farm field': tk('Farm field'),
  park: tk('Park'),
  other: tk('Other'),
};

interface Photo {
  uri: string;
  width?: number;
  height?: number;
}

function monthDay(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(appLocale(), { month: 'long', day: 'numeric' });
}

export default function ScanScreen() {
  const { findId } = useLocalSearchParams<{ findId?: string }>();
  const p = usePalette();
  const { settings, saved } = useAppState();
  const { isPro } = usePro();
  const { token } = useAuth();
  const { get } = useFinds();
  const beaches = useKnownBeaches();
  const find = findId ? get(findId) : undefined;
  const beachName = (id: string | null | undefined) => (id ? beaches.find((b) => b.id === id)?.name ?? null : null);
  const savedNames = saved.map((id) => beachName(id)).filter((n): n is string => !!n);

  const unit = settings.units === 'ft' ? 'in' : 'cm';
  const [photos, setPhotos] = useState<Photo[]>(() =>
    find?.photoFile ? [{ uri: photoUri(find.photoFile) }] : []);
  const [locationType, setLocationType] = useState<LocationType | null>(null);
  const [region, setRegion] = useState<string | null>(null); // null = not edited yet
  const [depth, setDepth] = useState(() =>
    find?.depthIn != null ? String(settings.units === 'ft' ? find.depthIn : Math.round(find.depthIn * 2.54)) : '');
  const [reading, setReading] = useState(find?.detectorReading ?? '');
  const [notes, setNotes] = useState(find?.notes ?? '');
  const [quota, setQuota] = useState<ScanQuota | null>(null);
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<SavedScan[]>([]);

  // Region: the find's beach, else the first saved beach, until the user types their own.
  const regionValue = region ?? beachName(find?.beachId) ?? savedNames[0] ?? '';

  const loadQuota = useCallback((isCancelled: () => boolean = () => false) => {
    if (!token) return;
    fetchScanQuota(settings.backendUrl, token)
      .then((q) => {
        if (isCancelled()) return;
        setQuota(q);
        setQuotaError(null);
      })
      .catch((e) => !isCancelled() && setQuotaError(e?.offline ? t('Scanning needs a connection.') : t('Couldn’t check your free scans.')));
  }, [settings.backendUrl, token]);

  useEffect(() => {
    let cancelled = false;
    loadScans().then((s) => !cancelled && setRecent(s));
    loadQuota(() => cancelled);
    return () => {
      cancelled = true;
    };
  }, [loadQuota, isPro]); // re-check when Pro changes, e.g. right after subscribing

  async function addPhotos(from: 'camera' | 'library') {
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) return;
    try {
      if (from === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          Alert.alert(t('Camera is off for Tidecut'), t('Allow camera access in Settings to take photos of finds.'));
          return;
        }
      }
      const result = from === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.9 })
        : await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ['images'], quality: 0.9, allowsMultipleSelection: room > 1, selectionLimit: room,
        });
      if (!result.canceled) {
        setPhotos((prev) => [...prev, ...result.assets.map((a) => ({ uri: a.uri, width: a.width, height: a.height }))]
          .slice(0, MAX_PHOTOS));
      }
    } catch (e) {
      Alert.alert(t('Couldn’t get the photo'), e instanceof Error ? e.message : String(e));
    }
  }

  // The server's answer decides: it checks Pro with RevenueCat itself.
  const unlimited = quota?.pro === true;
  const outOfScans = quota !== null && !unlimited && (quota.remaining ?? 0) <= 0;
  const canScan = photos.length > 0 && !scanning && !outOfScans;

  async function scan() {
    if (!canScan) return;
    setScanning(true);
    setError(null);
    try {
      const images = await Promise.all(photos.map((ph) => prepareScanImage(ph.uri, ph.width, ph.height)));
      const context = {
        location_type: locationType,
        region: regionValue.trim() || null,
        depth: depth.trim() ? `${depth.trim()} ${unit}` : null,
        target_id: reading.trim() || null,
        user_notes: notes.trim() || null,
      };
      if (!token) throw new ScanError(t('Scanning needs a connection. Try again when you have signal.'), true, null, null);
      const id = randomUUID();
      const thumb = await makeThumb(photos[0].uri);
      // The result is also saved in the account's scan history, so it follows the user.
      const { result, quota: q } = await scanFind(settings.backendUrl, token, images, context,
        { scan_id: id, find_id: findId ?? null, thumb });
      setQuota(q);
      const savedScan: SavedScan = {
        id,
        at: new Date().toISOString(),
        findId: findId ?? null,
        context,
        result,
        thumb,
        photoCount: photos.length,
      };
      await addScan(savedScan);
      router.replace({ pathname: '/scan/[id]', params: { id: savedScan.id } });
    } catch (e) {
      if (e instanceof ScanError) {
        if (e.quota) setQuota(e.quota);
        const notUsed = e.quota?.pro ? t('This scan wasn’t counted.') : t('Your free scan wasn’t used.');
        setError(e.status === 402 || e.offline || !e.status ? e.message : `${e.message} ${notUsed}`);
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
      setScanning(false);
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: t('Identify a find') }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <View style={[styles.quota, { backgroundColor: outOfScans ? p.warnBg : p.card, borderColor: p.border }]}>
            <Ionicons name="sparkles-outline" size={18} color={outOfScans ? p.warnText : p.accent} />
            <Text style={{ color: outOfScans ? p.warnText : p.text, flex: 1 }}>
              {quota
                ? unlimited
                  ? t('Unlimited scans with Tidecut Pro')
                  : outOfScans
                    ? t('You’ve used all {{limit}} free scans this month. More on {{monthDay}}.', { limit: quota.limit, monthDay: monthDay(quota.resets_on) })
                    : t('{{remaining}} of {{limit}} free scans left this month', { remaining: quota.remaining, limit: quota.limit })
                : quotaError ?? t('Checking your free scans…')}
            </Text>
          </View>
          {quota && !unlimited ? (
            <Pressable onPress={() => (isPro ? loadQuota() : openPaywall('scans'))} accessibilityRole="button"
              style={[styles.upgrade, outOfScans ? { backgroundColor: p.accent } : { borderColor: p.accent, borderWidth: 1.5 }]}>
              <Text style={{ color: outOfScans ? '#1A1206' : p.accent, fontWeight: '700' }}>
                {isPro ? t('Tidecut Pro is still being confirmed. Tap to check again') : t('Get unlimited scans with Tidecut Pro')}
              </Text>
            </Pressable>
          ) : null}

          {/* Photos */}
          <Card style={{ gap: 10 }}>
            <Text style={[styles.label, { color: p.text }]}>{t('Photos ({{length}}/{{MAX_PHOTOS}})', { length: photos.length, MAX_PHOTOS: MAX_PHOTOS })}</Text>
            <View style={styles.photoRow}>
              {photos.map((ph, i) => (
                <View key={`${ph.uri}-${i}`}>
                  <Image source={{ uri: ph.uri }} style={styles.photo} />
                  <Pressable onPress={() => setPhotos((prev) => prev.filter((_, j) => j !== i))} style={styles.remove}
                    accessibilityLabel={t('Remove photo {{v}}', { v: i + 1 })} hitSlop={6}>
                    <Ionicons name="close-circle" size={24} color="#fff" />
                  </Pressable>
                </View>
              ))}
            </View>
            {photos.length < MAX_PHOTOS ? (
              <View style={styles.buttons}>
                <Pressable onPress={() => addPhotos('camera')} style={[styles.outline, { borderColor: p.accent }]} accessibilityRole="button">
                  <Ionicons name="camera-outline" size={20} color={p.accent} />
                  <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Take photo')}</Text>
                </Pressable>
                <Pressable onPress={() => addPhotos('library')} style={[styles.outline, { borderColor: p.accent }]} accessibilityRole="button">
                  <Ionicons name="images-outline" size={20} color={p.accent} />
                  <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Choose')}</Text>
                </Pressable>
              </View>
            ) : null}
            <Text style={{ color: p.muted, fontSize: 12 }}>{t('Tip: shoot both sides, close up, with a coin or ruler for scale.')}</Text>
          </Card>

          {/* Context (all optional) */}
          <Card style={{ gap: 12 }}>
            <Text style={[styles.label, { color: p.text }]}>{t('Where was it found?')} <Text style={{ color: p.muted, fontWeight: '400' }}>{t('(optional)')}</Text></Text>
            <View style={styles.chips}>
              {LOCATION_TYPES.map((loc) => (
                <Chip key={loc} label={t(LOCATION_LABEL[loc])} selected={locationType === loc}
                  onPress={() => setLocationType(locationType === loc ? null : loc)} />
              ))}
            </View>

            <Field label={t('Region')}>
              <TextInput value={regionValue} onChangeText={setRegion} placeholder={t('e.g. Treasure Coast, Florida')} maxLength={200}
                placeholderTextColor={p.muted} style={[styles.input, { color: p.text, borderColor: p.border }]} />
              {savedNames.length > 1 ? (
                <View style={[styles.chips, { marginTop: 6 }]}>
                  {savedNames.map((n) => <Chip key={n} label={n} small selected={regionValue === n} onPress={() => setRegion(n)} />)}
                </View>
              ) : null}
            </Field>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Field label={t('Depth ({{unit}})', { unit: unit })}>
                  <TextInput value={depth} onChangeText={setDepth} keyboardType="decimal-pad" maxLength={10} placeholder={t('e.g. 6')}
                    placeholderTextColor={p.muted} style={[styles.input, { color: p.text, borderColor: p.border }]} />
                </Field>
              </View>
              <View style={{ flex: 2 }}>
                <Field label={t('Detector reading')}>
                  <TextInput value={reading} onChangeText={setReading} maxLength={200} placeholder={t('e.g. VDI 78')}
                    placeholderTextColor={p.muted} style={[styles.input, { color: p.text, borderColor: p.border }]} />
                </Field>
              </View>
            </View>
            <Field label={t('Notes')}>
              <TextInput value={notes} onChangeText={setNotes} multiline maxLength={2000}
                placeholder={t('Size, weight, markings, anything odd')} placeholderTextColor={p.muted}
                style={[styles.input, styles.notes, { color: p.text, borderColor: p.border }]} />
            </Field>
          </Card>

          {error ? (
            <View style={[styles.error, { backgroundColor: p.errBg }]}>
              <Text style={{ color: p.errText }}>{error}</Text>
            </View>
          ) : null}

          <Pressable onPress={scan} disabled={!canScan} accessibilityRole="button"
            style={[styles.scan, { backgroundColor: p.accent, opacity: canScan ? 1 : 0.5 }]}>
            <Ionicons name="search" size={20} color="#1A1206" />
            <Text style={styles.scanText}>{photos.length ? t('Identify') : t('Add a photo to start')}</Text>
          </Pressable>
          <Text style={{ color: p.muted, fontSize: 12, textAlign: 'center' }}>{t('Photos are sent through the Tidecut server to Anthropic’s Claude to identify the find. Tidecut keeps the result and a small thumbnail in your scan history, not the photos.')}</Text>

          {recent.length ? (
            <View style={{ gap: 8, marginTop: 8 }}>
              <Text style={[styles.label, { color: p.text }]}>{t('Recent scans')}</Text>
              {recent.slice(0, 10).map((s) => (
                <Pressable key={s.id} onPress={() => router.push({ pathname: '/scan/[id]', params: { id: s.id } })} accessibilityRole="button">
                  <Card style={styles.recent}>
                    {s.thumb ? <Image source={{ uri: s.thumb }} style={styles.recentThumb} /> : null}
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={{ color: p.text, fontWeight: '600' }}>
                        {s.result.safety_alert ? '⚠︎ ' : ''}{s.result.identification}
                      </Text>
                      <Text style={{ color: p.muted, fontSize: 13 }}>{t('{{formatDayTime}} · {{confidence}} confidence', { formatDayTime: formatDayTime(ms(s.at)), confidence: s.result.confidence })}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={p.muted} />
                  </Card>
                </Pressable>
              ))}
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal visible={scanning} transparent animationType="fade">
        <View style={styles.overlay}>
          <View style={[styles.overlayCard, { backgroundColor: p.card }]}>
            <Text style={{ color: p.text, fontSize: 17, fontWeight: '700' }}>{t('Identifying your find')}</Text>
            <ScanProgress />
            <Text style={{ color: p.muted, textAlign: 'center', fontSize: 13 }}>{t('This usually takes under a minute. Keep the app open.')}</Text>
          </View>
        </View>
      </Modal>
    </>
  );
}

function Chip({ label, selected, onPress, small }: { label: string; selected: boolean; onPress: () => void; small?: boolean }) {
  const p = usePalette();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }}
      style={[styles.chip, small && styles.chipSmall, { borderColor: p.accent, backgroundColor: selected ? p.accent : 'transparent' }]}>
      <Text style={{ color: selected ? '#fff' : p.accent, fontWeight: '600', fontSize: small ? 13 : 14 }}>{label}</Text>
    </Pressable>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  const p = usePalette();
  return (
    <View style={{ gap: 4 }}>
      <Text style={[styles.label, { color: p.text }]}>{label}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  upgrade: { borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14, alignItems: 'center' },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  quota: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  label: { fontSize: 15, fontWeight: '600' },
  photoRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  photo: { width: 96, height: 96, borderRadius: 10 },
  remove: { position: 'absolute', top: 4, right: 4 },
  buttons: { flexDirection: 'row', gap: 10 },
  outline: { flex: 1, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', padding: 10, borderRadius: 10, borderWidth: 1.5 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1.5 },
  chipSmall: { paddingHorizontal: 10, paddingVertical: 4 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  notes: { minHeight: 70, textAlignVertical: 'top' },
  error: { padding: 12, borderRadius: 10 },
  scan: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', padding: 14, borderRadius: 10 },
  scanText: { color: '#1A1206', fontWeight: '700', fontSize: 17 },
  recent: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10 },
  recentThumb: { width: 44, height: 44, borderRadius: 8 },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 32 },
  overlayCard: { borderRadius: 16, padding: 24, gap: 12, alignItems: 'center', width: '100%', maxWidth: 340 },
});
