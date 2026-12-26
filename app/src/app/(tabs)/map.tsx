// Map tab: the whole world. Featured beaches and yours are pinned; zoom in on any coast and the
// beaches OpenStreetMap knows by name appear as blue pins, ready to add. Or tap the coast to add
// your own spot. The map fills the screen; the choice sits on top of it.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import type MapView from 'react-native-maps';
import type { Region } from 'react-native-maps';

import { BeachMap, regionFor, WORLD_REGION, type MapBeach } from '../../components/BeachMap';
import { boxForRegion, discoverBeaches, type DiscoveredBeach } from '../../lib/api';
import { distanceKm } from '../../lib/finds/geo';
import { homeRegion } from '../../lib/locale';
import { Text } from '../../components/Text';
import { Card, usePalette } from '../../components/ui';
import { useAppState } from '../../lib/AppState';
import { useSaveBeach } from '../../lib/pro/useSaveBeach';
import { useBeachList } from '../../lib/useOfflineData';
import { t } from '../../lib/i18n';

export default function MapScreen() {
  const p = usePalette();
  const { saved, savedInfo, isSaved, settings } = useAppState();
  const toggleSaved = useSaveBeach();
  const featured = useBeachList().data ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pending, setPending] = useState<{ latitude: number; longitude: number } | null>(null);

  const mapBeaches: MapBeach[] = [
    ...featured,
    ...Object.values(savedInfo).filter((b) => !featured.some((f) => f.id === b.id)),
  ];
  const selected = mapBeaches.find((b) => b.id === selectedId) ?? null;

  // Open on the user's own beaches, else on the phone's country; never on the featured list alone.
  const mapRef = useRef<MapView | null>(null);
  const [initialRegion] = useState<Region>(() => {
    const mine = Object.values(savedInfo);
    return mine.length ? regionFor(mine) : homeRegion();
  });

  // Ask once to share location; if allowed, fly there (zoomed in enough for beach pins) and show the dot.
  const [located, setLocated] = useState(false);
  const goToMe = async (ask: boolean) => {
    try {
      let perm = await Location.getForegroundPermissionsAsync();
      if (perm.status !== 'granted' && ask && perm.canAskAgain) perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        if (ask && !perm.canAskAgain) {
          Alert.alert(t('Location is off'), t('To jump to where you are, allow location for Tidecut in Settings > Privacy > Location Services.'));
        }
        return;
      }
      setLocated(true);
      const last = await Location.getLastKnownPositionAsync();
      const pos = last ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      mapRef.current?.animateToRegion(
        { latitude: pos.coords.latitude, longitude: pos.coords.longitude, latitudeDelta: 0.6, longitudeDelta: 0.6 }, 700,
      );
    } catch {
      // No fix right now: stay where the map is.
    }
  };
  const goToMeRef = useRef(goToMe);
  useEffect(() => {
    // iOS asks only the first time; after that this just recenters if allowed.
    const timer = setTimeout(() => void goToMeRef.current(true), 300);
    return () => clearTimeout(timer);
  }, []);

  // Beaches on OpenStreetMap in view, fetched once the map stops moving.
  const [region, setRegion] = useState<Region>(initialRegion);
  const [found, setFound] = useState<DiscoveredBeach[]>([]);
  const [loading, setLoading] = useState(false);
  const [pinsFailed, setPinsFailed] = useState(false);
  const [picked, setPicked] = useState<DiscoveredBeach | null>(null);
  const box = boxForRegion(region);
  const boxKey = box ? [box.south, box.west, box.north, box.east].map((v) => v.toFixed(2)).join(',') : null;
  useEffect(() => {
    if (!box) return;
    let live = true;
    const timer = setTimeout(() => {
      setLoading(true);
      discoverBeaches(settings.backendUrl, box)
        .then((r) => { if (live) { setFound(r.beaches); setPinsFailed(false); } })
        .catch(() => { if (live) setPinsFailed(true); })
        .finally(() => { if (live) setLoading(false); });
    }, 350);
    return () => { live = false; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxKey, settings.backendUrl]);
  // Hide blue pins that sit on a beach already in Tidecut.
  const discovered = useMemo(
    () => (box ? found : []).filter((d) => !mapBeaches.some((b) => distanceKm(b.latitude, b.longitude, d.latitude, d.longitude) < 0.5)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [found, boxKey, mapBeaches.length],
  );

  const open = (id: string) => router.push({ pathname: '/beach/[id]', params: { id } });
  const addAt = (latitude: number, longitude: number, name?: string) =>
    router.push({ pathname: '/beach/new', params: { lat: String(latitude), lon: String(longitude), ...(name ? { name } : {}) } });
  const clear = () => { setSelectedId(null); setPending(null); setPicked(null); };

  return (
    <View style={[styles.screen, { backgroundColor: p.bg }]}>
      <BeachMap
        beaches={mapBeaches}
        savedIds={saved}
        selectedId={selectedId}
        onSelect={(id) => { clear(); setSelectedId(id); }}
        pending={pending}
        onMapPress={(latitude, longitude) => { clear(); setPending({ latitude, longitude }); }}
        discovered={discovered}
        onSelectDiscovered={(b) => { clear(); setPicked(b); }}
        onRegionChange={setRegion}
        initialRegion={initialRegion}
        mapRef={mapRef}
        showsUserLocation={located}
      />

      {!pending && !selected && !picked ? (
        <View style={[styles.hint, { backgroundColor: 'rgba(11,13,16,0.88)', borderColor: p.border }]} pointerEvents="none">
          <Ionicons name={box && pinsFailed ? 'cloud-offline-outline' : box ? 'hand-left-outline' : 'search'} size={18} color={p.accent} />
          <Text style={{ color: p.text, flex: 1, fontSize: 14 }}>
            {box && pinsFailed
              ? t('Can’t load beaches here right now. Your saved beaches still work, and you can tap the coast to add a spot.')
              : box
              ? t('Tap a pin to see its forecast or add it, or tap the coast to add your own spot.')
              : t('Zoom in on any coast in the world to see its beaches.')}
          </Text>
          {loading ? <ActivityIndicator size="small" color={p.accent} /> : null}
        </View>
      ) : null}

      <Pressable
        onPress={() => mapRef.current?.animateToRegion(WORLD_REGION, 600)}
        style={[styles.globe, { backgroundColor: 'rgba(11,13,16,0.88)', borderColor: p.border }]}
        accessibilityRole="button" accessibilityLabel={t('Show the whole world')}>
        <Ionicons name="globe-outline" size={22} color={p.accent} />
      </Pressable>
      <Pressable
        onPress={() => void goToMe(true)}
        style={[styles.globe, { top: 130, backgroundColor: 'rgba(11,13,16,0.88)', borderColor: p.border }]}
        accessibilityRole="button" accessibilityLabel={t('Go to my location')}>
        <Ionicons name="navigate-outline" size={21} color={p.accent} />
      </Pressable>

      {picked ? (
        <Card style={[styles.sheet, styles.row]}>
          <Ionicons name="location" size={26} color="#2f8fd8" />
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: p.text }]} numberOfLines={2}>{picked.name}</Text>
            <Text style={{ color: p.muted, fontSize: 13 }}>{t('From OpenStreetMap')}</Text>
          </View>
          <Pressable onPress={() => { addAt(picked.latitude, picked.longitude, picked.name); setPicked(null); }}
            style={[styles.button, { borderColor: p.accent, backgroundColor: p.accent }]} accessibilityRole="button">
            <Text style={{ color: p.onAccent, fontWeight: '800' }}>{t('Add beach')}</Text>
          </Pressable>
          <Pressable onPress={() => setPicked(null)} hitSlop={12} accessibilityLabel={t('Cancel')}>
            <Ionicons name="close" size={22} color={p.muted} />
          </Pressable>
        </Card>
      ) : pending ? (
        <Card style={[styles.sheet, styles.row]}>
          <Ionicons name="location" size={26} color="#e8890c" />
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: p.text }]}>{t('New spot')}</Text>
            <Text style={{ color: p.muted }}>{pending.latitude.toFixed(4)}, {pending.longitude.toFixed(4)}</Text>
          </View>
          <Pressable onPress={() => { addAt(pending.latitude, pending.longitude); setPending(null); }}
            style={[styles.button, { borderColor: p.accent, backgroundColor: p.accent }]} accessibilityRole="button">
            <Text style={{ color: p.onAccent, fontWeight: '800' }}>{t('Add beach here')}</Text>
          </Pressable>
          <Pressable onPress={() => setPending(null)} hitSlop={12} accessibilityLabel={t('Cancel')}>
            <Ionicons name="close" size={22} color={p.muted} />
          </Pressable>
        </Card>
      ) : selected ? (
        <Card style={[styles.sheet, { gap: 12 }]}>
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: p.text }]} numberOfLines={1}>{selected.name}</Text>
              {'noaa_station' in selected ? <Text style={{ color: p.muted }}>{t('NOAA station {{station}}', { station: String(selected.noaa_station) })}</Text> : null}
            </View>
            <Pressable onPress={() => setSelectedId(null)} hitSlop={12} accessibilityLabel={t('Close')}>
              <Ionicons name="close" size={22} color={p.muted} />
            </Pressable>
          </View>
          <View style={styles.row}>
            <Pressable
              onPress={() => toggleSaved(selected.id, { id: selected.id, name: selected.name, latitude: selected.latitude, longitude: selected.longitude })}
              style={[styles.button, styles.grow, { borderColor: p.accent, backgroundColor: isSaved(selected.id) ? p.accent : 'transparent' }]}
              accessibilityRole="button">
              <Ionicons name={isSaved(selected.id) ? 'star' : 'star-outline'} size={16} color={isSaved(selected.id) ? p.onAccent : p.accent} />
              <Text style={{ color: isSaved(selected.id) ? p.onAccent : p.accent, fontWeight: '800' }}>
                {isSaved(selected.id) ? t('Saved') : t('Save')}
              </Text>
            </Pressable>
            <Pressable onPress={() => open(selected.id)} style={[styles.button, styles.grow, { borderColor: p.accent }]} accessibilityRole="button">
              <Text style={{ color: p.accent, fontWeight: '800' }}>{t('See forecast')}</Text>
              <Ionicons name="chevron-forward" size={16} color={p.accent} />
            </Pressable>
          </View>
        </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  hint: {
    position: 'absolute', top: 12, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1,
  },
  sheet: { position: 'absolute', left: 12, right: 12, bottom: 12 },
  globe: {
    position: 'absolute', right: 12, top: 76, width: 46, height: 46, borderRadius: 23, borderWidth: 1,
    alignItems: 'center', justifyContent: 'center',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 18, fontWeight: '800' },
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingHorizontal: 16, minHeight: 46, borderRadius: 23, borderWidth: 1.5,
  },
  grow: { flex: 1 },
});
