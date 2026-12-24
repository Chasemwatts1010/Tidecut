// One find or marked spot: photo, map, details, upload status; edit notes, get directions, delete.

import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Linking from 'expo-linking';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Image, Platform, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { Text, TextInput } from '../../components/Text';

import { FindValueCard } from '../../components/FindValue';
import { FindsMap } from '../../components/FindsMap';
import { findSyncLabel } from '../../components/SyncBadge';
import { Card, usePalette } from '../../components/ui';
import { useAppState } from '../../lib/AppState';
import { CATEGORIES, categoryIcon, categoryLabel } from '../../lib/community';
import { formatDayTime, formatHeight, formatWind, ms } from '../../lib/forecast';
import { useFinds } from '../../lib/finds/FindsContext';
import { formatAccuracy, formatDepth } from '../../lib/finds/geo';
import { photoUri } from '../../lib/finds/photos';
import { lowTideOffset } from '../../lib/insights';
import { openPaywall } from '../../lib/pro/openPaywall';
import { usePro } from '../../lib/pro/ProContext';
import { useKnownBeaches } from '../../lib/useOfflineData';
import { t } from '../../lib/i18n';

export default function FindDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const p = usePalette();
  const { settings } = useAppState();
  const { get, update, remove, syncNow } = useFinds();
  const { isPro } = usePro();
  const beaches = useKnownBeaches();
  const find = get(id);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  if (!find) {
    return (
      <View style={[styles.empty, { backgroundColor: p.bg }]}>
        <Stack.Screen options={{ title: '' }} />
        <Text style={{ color: p.muted }}>{t('This find was deleted.')}</Text>
      </View>
    );
  }

  const isSpot = find.kind === 'spot';
  const uri = find.photoFile ? photoUri(find.photoFile) : null;
  const beach = find.beachId ? beaches.find((b) => b.id === find.beachId)?.name ?? find.beachId : null;
  const sync = findSyncLabel(find);

  function confirmDelete() {
    const what = isSpot ? 'spot' : 'find';
    const go = () => {
      remove(find!.id);
      router.back();
    };
    if (Platform.OS === 'web') {
      go();
      return;
    }
    Alert.alert(t('Delete this {{what}}?', { what: what }), t('It’s removed from this phone and from the server.'), [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Delete'), style: 'destructive', onPress: go },
    ]);
  }

  function directions() {
    const label = encodeURIComponent(isSpot ? 'Marked spot' : 'Find');
    Linking.openURL(`https://maps.apple.com/?ll=${find!.latitude},${find!.longitude}&q=${label}`);
  }

  const rows: [string, string | null][] = [
    ['When', formatDayTime(ms(find.foundAt))],
    ['Beach', beach],
    ['Location', `${find.latitude.toFixed(5)}, ${find.longitude.toFixed(5)} (${formatAccuracy(find.accuracyM, settings.units)})`],
    ['Depth', find.depthIn !== null ? formatDepth(find.depthIn, settings.units) : null],
    ['Detector', find.detectorReading],
  ];
  // Conditions then (worked out by the server). Shown to Pro; free users see that they exist.
  const c = find.conditions;
  const condRows: [string, string | null][] = c ? [
    ['Score', c.score !== null ? `${c.score}/10 (${lowTideOffset(c.hours_from_low) ?? 'nearest low tide'})` : null],
    ['Tide', c.tide_ft !== null ? formatHeight(c.tide_ft, settings.units, 1) : null],
    ['Surf', c.surf_ft !== null ? `${formatHeight(c.surf_ft, settings.units, 1)}${c.surf_peak_ft !== null
      ? t(', peak {{formatHeight}} in the 3 days before', { formatHeight: formatHeight(c.surf_peak_ft, settings.units, 0) }) : ''}` : null],
    ['Wind', c.wind_mph !== null ? formatWind(c.wind_mph, settings.units) : null],
  ] : [];

  return (
    <>
      <Stack.Screen options={{
        title: isSpot ? 'Marked spot' : 'Find',
        headerRight: isSpot ? undefined : () => (
          <Pressable onPress={() => router.push({ pathname: '/share/find/[id]', params: { id: find.id } })}
            hitSlop={10} accessibilityRole="button" accessibilityLabel={t('Share this find')}>
            <Ionicons name="share-outline" size={22} color={p.onBrand} />
          </Pressable>
        ),
      }} />
      <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content}>
        {uri ? <Image source={{ uri }} style={styles.photo} resizeMode="cover" accessibilityLabel={t('Photo of the find')} /> : null}

        {!isSpot ? (
          <Card style={{ gap: 10 }}>
            <View style={styles.titleRow}>
              <View style={[styles.catBadge, { backgroundColor: p.cardHi }]}>
                <MaterialCommunityIcons name={categoryIcon(find.category) as never} size={22} color={p.accent} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ color: p.text, fontSize: 18, fontWeight: '800' }} numberOfLines={2}>
                  {find.title || categoryLabel(find.category)}
                </Text>
                <Text style={{ color: p.muted, fontSize: 13 }}>{beach ?? t('Find')} · {formatDayTime(ms(find.foundAt))}</Text>
              </View>
            </View>
            <View style={styles.chips}>
              {CATEGORIES.map((cat) => {
                const on = find.category === cat.id;
                return (
                  <Pressable key={cat.id} onPress={() => update(find.id, { category: on ? null : cat.id })}
                    accessibilityRole="button" accessibilityState={{ selected: on }}
                    style={[styles.chip, { borderColor: p.accent, backgroundColor: on ? p.accent : 'transparent' }]}>
                    <Text style={{ color: on ? p.onAccent : p.accent, fontWeight: '700', fontSize: 13 }}>{cat.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={[styles.rowBetween, { borderTopWidth: 1, borderTopColor: p.border, paddingTop: 10 }]}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={{ color: p.text, fontWeight: '700' }}>{t('Shared with the community')}</Text>
                <Text style={{ color: p.muted, fontSize: 12, lineHeight: 17 }}>
                  {find.shared ? t('Pro hunters nearby see the photo, what it is and the conditions. Never your exact spot or notes.')
                    : t('Only you can see this find.')}
                </Text>
              </View>
              <Switch value={!!find.shared} onValueChange={(v) => update(find.id, { shared: v })}
                trackColor={{ true: p.accent, false: p.border }} thumbColor="#fff" accessibilityLabel={t('Share with the community')} />
            </View>
          </Card>
        ) : null}

        {!isSpot ? <FindValueCard find={find} /> : null}

        {!isSpot ? (
          <Pressable onPress={() => router.push({ pathname: '/scan', params: { findId: find.id } })}
            style={[styles.button, { borderColor: p.accent, backgroundColor: p.accent }]} accessibilityRole="button">
            <Ionicons name="search" size={18} color="#1A1206" />
            <Text style={{ color: '#1A1206', fontWeight: '700' }}>{t('Identify this find')}</Text>
          </Pressable>
        ) : null}

        <View style={styles.map}>
          <FindsMap finds={[find]} onOpen={() => {}} />
        </View>
        <Pressable onPress={directions} style={[styles.button, { borderColor: p.accent }]} accessibilityRole="button">
          <Ionicons name="navigate-outline" size={18} color={p.accent} />
          <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Open in Maps')}</Text>
        </Pressable>

        <Card style={{ gap: 8 }}>
          {rows.filter(([, v]) => v).map(([k, v]) => (
            <View key={k} style={styles.row}>
              <Text style={[styles.key, { color: p.muted }]}>{k}</Text>
              <Text style={[styles.value, { color: p.text }]}>{v}</Text>
            </View>
          ))}
        </Card>

        {!isSpot && condRows.some(([, v]) => v) ? (
          <Card style={{ gap: 8 }}>
            <Text style={{ color: p.text, fontWeight: '600', fontSize: 15 }}>{t('Conditions then')}</Text>
            {isPro ? condRows.filter(([, v]) => v).map(([k, v]) => (
              <View key={k} style={styles.row}>
                <Text style={[styles.key, { color: p.muted }]}>{k}</Text>
                <Text style={[styles.value, { color: p.text }]}>{v}</Text>
              </View>
            )) : (
              <Pressable onPress={() => openPaywall('insights')} accessibilityRole="button">
                <Text style={{ color: p.accent }}>{t('See the score, tide and surf this find came at with Tidecut Pro')}</Text>
              </Pressable>
            )}
          </Card>
        ) : null}

        <Card style={{ gap: 8 }}>
          <View style={styles.rowBetween}>
            <Text style={{ color: p.text, fontWeight: '600', fontSize: 15 }}>{t('Notes')}</Text>
            {editing ? (
              <View style={{ flexDirection: 'row', gap: 16 }}>
                <Pressable onPress={() => setEditing(false)} hitSlop={8}><Text style={{ color: p.muted, fontWeight: '600' }}>{t('Cancel')}</Text></Pressable>
                <Pressable onPress={() => { update(find.id, { notes: draft.trim() || null }); setEditing(false); }} hitSlop={8}>
                  <Text style={{ color: p.accent, fontWeight: '700' }}>{t('Save')}</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => { setDraft(find.notes ?? ''); setEditing(true); }} hitSlop={8} accessibilityRole="button">
                <Text style={{ color: p.accent, fontWeight: '600' }}>{find.notes ? t('Edit') : t('Add')}</Text>
              </Pressable>
            )}
          </View>
          {editing ? (
            <TextInput value={draft} onChangeText={setDraft} multiline autoFocus maxLength={5000}
              style={[styles.input, { color: p.text, borderColor: p.border }]} />
          ) : (
            <Text style={{ color: find.notes ? p.text : p.muted }}>{find.notes ?? t('No notes.')}</Text>
          )}
        </Card>

        <Pressable onPress={syncNow} accessibilityRole="button">
          <Card style={styles.syncRow}>
            <Ionicons name={sync.done ? 'cloud-done-outline' : 'cloud-upload-outline'} size={20}
              color={sync.done ? '#4FD1C5' : p.warnText} />
            <Text style={{ color: sync.done ? p.text : p.warnText, flex: 1 }}>{sync.text}</Text>
            {!sync.done ? <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Retry')}</Text> : null}
          </Card>
        </Pressable>

        <Pressable onPress={confirmDelete} style={styles.delete} accessibilityRole="button">
          <Text style={{ color: p.errText, fontWeight: '600' }}>{(isSpot ? t('Delete spot') : t('Delete find'))}</Text>
        </Pressable>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  photo: { width: '100%', aspectRatio: 4 / 3, borderRadius: 12 },
  map: { height: 180, borderRadius: 12, overflow: 'hidden' },
  button: { flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', padding: 10, borderRadius: 10, borderWidth: 1.5 },
  row: { flexDirection: 'row', gap: 12 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  key: { width: 80 },
  titleRow: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  catBadge: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14, borderWidth: 1.5 },
  value: { flex: 1 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16, minHeight: 90, textAlignVertical: 'top' },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  delete: { alignItems: 'center', padding: 12 },
});
