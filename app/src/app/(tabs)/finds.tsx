// Finds tab: "Log a find" / "Mark spot", a map of past finds, and the full history.

import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '../../components/Text';

import { FindsMap } from '../../components/FindsMap';
import { SyncBar, findSyncLabel } from '../../components/SyncBadge';
import { Card, usePalette } from '../../components/ui';
import { categoryIcon, categoryLabel } from '../../lib/community';
import { useAppState } from '../../lib/AppState';
import { formatDayTime, ms } from '../../lib/forecast';
import { SceneBanner } from '../../components/BeachScene';
import { CollectionValueCard } from '../../components/FindValue';
import { newFindId, useFinds } from '../../lib/finds/FindsContext';
import { formatAccuracy, formatDepth, nearestBeach } from '../../lib/finds/geo';
import { getPosition } from '../../lib/finds/location';
import { usePro } from '../../lib/pro/ProContext';
import { photoUri } from '../../lib/finds/photos';
import type { Find } from '../../lib/finds/types';
import { useKnownBeaches } from '../../lib/useOfflineData';
import { t } from '../../lib/i18n';

export default function FindsScreen() {
  const p = usePalette();
  const { settings } = useAppState();
  const { finds, add } = useFinds();
  const { isPro } = usePro();
  const beaches = useKnownBeaches();
  const [marking, setMarking] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string; id?: string } | null>(null);
  const [filter, setFilter] = useState<'all' | 'find' | 'spot'>('all');

  const shown = filter === 'all' ? finds : finds.filter((f) => f.kind === filter);
  const beachName = (id: string | null) => (id ? beaches.find((b) => b.id === id)?.name ?? id : null);
  const open = (id: string) => router.push({ pathname: '/finds/[id]', params: { id } });

  async function markSpot() {
    setMarking(true);
    setNotice(null);
    try {
      const pos = await getPosition();
      const f = add({
        id: newFindId(),
        kind: 'spot',
        foundAt: new Date().toISOString(),
        ...pos,
        beachId: nearestBeach(pos.latitude, pos.longitude, beaches)?.id ?? null,
        depthIn: null,
        detectorReading: null,
        notes: null,
      });
      setNotice({ ok: true, text: t('Spot saved ({{formatAccuracy}}). Tap to add a note.', { formatAccuracy: formatAccuracy(pos.accuracyM, settings.units) }), id: f.id });
    } catch (e) {
      setNotice({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setMarking(false);
    }
  }

  return (
    <View style={[styles.screen, { backgroundColor: p.bg }]}>
      <View style={styles.map}>
        <FindsMap finds={shown} onOpen={open} />
      </View>

      <View style={styles.actions}>
        <Pressable onPress={() => router.push('/finds/new')} accessibilityRole="button"
          style={[styles.primary, { backgroundColor: p.accent }]}>
          <Ionicons name="camera" size={18} color="#1A1206" />
          <Text style={styles.primaryText}>{t('Log a find')}</Text>
        </Pressable>
        <Pressable onPress={markSpot} disabled={marking} accessibilityRole="button"
          style={[styles.secondary, { borderColor: p.accent, opacity: marking ? 0.6 : 1 }]}>
          {marking ? <ActivityIndicator size="small" /> : <Ionicons name="location" size={18} color={p.accent} />}
          <Text style={[styles.secondaryText, { color: p.accent }]}>{marking ? t('Getting GPS…') : t('Mark spot')}</Text>
        </Pressable>
      </View>
      <Pressable onPress={() => router.push('/scan')} accessibilityRole="button"
        style={[styles.identify, { borderColor: p.border, backgroundColor: p.card }]}>
        <Ionicons name="search" size={18} color={p.accent} />
        <Text style={{ color: p.text, fontWeight: '600', flex: 1 }}>{t('Identify a find from photos')}</Text>
        <Ionicons name="chevron-forward" size={18} color={p.muted} />
      </Pressable>
      <Pressable onPress={() => router.push('/insights')} accessibilityRole="button"
        style={[styles.identify, { borderColor: p.border, backgroundColor: p.card }]}>
        <Ionicons name="analytics-outline" size={18} color={p.accent} />
        <Text style={{ color: p.text, fontWeight: '600', flex: 1 }}>{t('Your insights')}</Text>
        {!isPro ? <Ionicons name="lock-closed" size={14} color={p.muted} /> : null}
        <Ionicons name="chevron-forward" size={18} color={p.muted} />
      </Pressable>

      <FlatList
        data={shown}
        keyExtractor={(f) => f.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            {notice ? (
              <Pressable disabled={!notice.id} onPress={() => notice.id && open(notice.id)}
                style={[styles.notice, { backgroundColor: notice.ok ? p.card : p.errBg, borderColor: p.border }]}>
                <Text style={{ color: notice.ok ? p.text : p.errText }}>{notice.ok ? '✓ ' : ''}{notice.text}</Text>
              </Pressable>
            ) : null}
            <CollectionValueCard finds={finds} />
            <SyncBar />
            <View style={styles.filters}>
              {(['all', 'find', 'spot'] as const).map((k) => (
                <Pressable key={k} onPress={() => setFilter(k)} accessibilityRole="button" accessibilityState={{ selected: filter === k }}
                  style={[styles.chip, { borderColor: p.accent, backgroundColor: filter === k ? p.accent : 'transparent' }]}>
                  <Text style={{ color: filter === k ? '#1A1206' : p.accent, fontWeight: '600' }}>
                    {k === 'all' ? t('All ({{length}})', { length: finds.length }) : k === 'find' ? t('Finds') : t('Spots')}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        }
        ListEmptyComponent={
          finds.length ? (
            <Text style={{ color: p.muted, textAlign: 'center', marginTop: 12 }}>{t('Nothing here.')}</Text>
          ) : (
            <View style={{ gap: 10, marginTop: 4 }}>
              <SceneBanner mood="day" height={150} />
              <Text style={{ color: p.text, textAlign: 'center', fontWeight: '800', fontSize: 17 }}>{t('Your treasure chest is empty')}</Text>
              <Text style={{ color: p.muted, textAlign: 'center' }}>{t('Tap “Log a find” when you dig something up. Finds and spots save here, even without signal.')}</Text>
            </View>
          )
        }
        renderItem={({ item }) => (
          <FindRow find={item} beach={beachName(item.beachId)} units={settings.units} onPress={() => open(item.id)} />
        )}
      />
    </View>
  );
}

function FindRow({ find, beach, units, onPress }: { find: Find; beach: string | null; units: 'ft' | 'm'; onPress: () => void }) {
  const p = usePalette();
  const sync = findSyncLabel(find);
  const uri = find.photoFile ? photoUri(find.photoFile) : null;
  const title = find.kind === 'spot' ? 'Marked spot' : find.title || find.notes?.split('\n')[0] || categoryLabel(find.category);
  const details = [
    beach,
    find.depthIn !== null ? formatDepth(find.depthIn, units) : null,
    find.detectorReading,
  ].filter(Boolean).join(' · ');
  return (
    <Pressable onPress={onPress} accessibilityRole="button">
      <Card style={styles.row}>
        {uri ? (
          <Image source={{ uri }} style={styles.thumb} />
        ) : (
          <View style={[styles.thumb, styles.thumbEmpty, { backgroundColor: find.kind === 'spot' ? p.tide : p.accent }]}>
            <MaterialCommunityIcons name={find.kind === 'spot' ? 'map-marker-radius' : categoryIcon(find.category) as never} size={24} color={p.onAccent} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ color: p.text, fontWeight: '600', fontSize: 16 }}>{title}</Text>
          <Text style={{ color: p.muted }}>
            {formatDayTime(ms(find.foundAt))}
            {find.shared ? <Text style={{ color: p.accent, fontWeight: '700' }}> {t('· Shared')}</Text> : null}
          </Text>
          {details ? <Text numberOfLines={1} style={{ color: p.muted }}>{details}</Text> : null}
        </View>
        <Ionicons
          name={sync.done ? 'cloud-done-outline' : 'cloud-upload-outline'}
          size={20}
          color={sync.done ? '#4FD1C5' : p.warnText}
          accessibilityLabel={sync.text}
        />
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  map: { height: 260 },
  actions: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 12 },
  primary: { flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', padding: 12, borderRadius: 10 },
  primaryText: { color: '#1A1206', fontWeight: '700', fontSize: 16 },
  secondary: { flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', padding: 12, borderRadius: 10, borderWidth: 1.5 },
  secondaryText: { fontWeight: '700', fontSize: 16 },
  identify: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginTop: 10, padding: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  list: { padding: 16, gap: 10, paddingBottom: 32 },
  notice: { padding: 10, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
  filters: { flexDirection: 'row', gap: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1.5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 10 },
  thumb: { width: 56, height: 56, borderRadius: 8 },
  thumbEmpty: { alignItems: 'center', justifyContent: 'center' },
});
