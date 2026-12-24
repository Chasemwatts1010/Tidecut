// "Hot right now": beaches where the most finds were shared in the last 30 days.
// Pro sees the list; free users see one row that explains it.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { useAppState } from '../lib/AppState';
import { useAuth } from '../lib/account/AuthContext';
import { agoLabel, getHotBeaches, type HotBeach } from '../lib/community';
import { openPaywall } from '../lib/pro/openPaywall';
import { usePro } from '../lib/pro/ProContext';
import { FONTS, Text } from './Text';
import { Card, useNow, usePalette } from './ui';
import { t } from '../lib/i18n';

export function HotBeaches() {
  const p = usePalette();
  const { isPro } = usePro();
  const { token } = useAuth();
  const { settings } = useAppState();
  const now = useNow();
  const [beaches, setBeaches] = useState<HotBeach[] | null>(null);

  useEffect(() => {
    if (!isPro || !token) return;
    let cancelled = false;
    getHotBeaches(settings.backendUrl, token)
      .then((b) => !cancelled && setBeaches(b))
      .catch(() => !cancelled && setBeaches([]));
    return () => { cancelled = true; };
  }, [isPro, token, settings.backendUrl]);

  const title = (
    <View style={styles.head}>
      <Ionicons name="flame" size={22} color="#FF8A3D" />
      <Text style={[styles.heading, { color: p.text }]} accessibilityRole="header">{t('Hot right now')}</Text>
    </View>
  );

  if (!isPro) {
    return (
      <View style={{ gap: 8 }}>
        {title}
        <Pressable onPress={() => openPaywall('community')} accessibilityRole="button">
          <Card style={styles.teaser}>
            <View style={[styles.flame, { backgroundColor: 'rgba(255,138,61,0.14)' }]}>
              <Ionicons name="people" size={22} color="#FF8A3D" />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: p.text, fontWeight: '800' }}>{t('See where hunters are finding the most')}</Text>
              <Text style={{ color: p.muted, fontSize: 13 }}>{t('Hot beaches and everyone’s shared finds come with Pro.')}</Text>
            </View>
            <Ionicons name="lock-closed" size={18} color={p.accent} />
          </Card>
        </Pressable>
      </View>
    );
  }

  if (!beaches || beaches.length === 0) return null; // nothing shared nearby yet: keep the page simple

  return (
    <View style={{ gap: 8 }}>
      {title}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingRight: 4 }}>
        {beaches.map((b, i) => (
          <Pressable key={b.beach_id} accessibilityRole="button"
            accessibilityLabel={t('{{name}}, {{count}} finds shared', { name: b.name, count: b.count })}
            onPress={() => router.push({ pathname: '/beach/[id]', params: { id: b.beach_id } })}>
            <Card style={[styles.tile, i === 0 ? { borderColor: '#FF8A3D' } : null]}>
              <Text style={[styles.rank, { color: i === 0 ? '#FF8A3D' : p.muted }]}>#{i + 1}</Text>
              <Text style={{ color: p.text, fontWeight: '800', fontSize: 15 }} numberOfLines={2}>{b.name}</Text>
              <Text style={{ color: p.accent, fontWeight: '900', fontSize: 20, fontFamily: FONTS.black }}>{b.count}</Text>
              <Text style={{ color: p.muted, fontSize: 12 }}>{t('finds · last {{ago}}', { count: b.count, ago: agoLabel(b.last_found_at, now).toLowerCase() })}</Text>
            </Card>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  heading: { fontSize: 28, fontFamily: FONTS.display, letterSpacing: 0.8 },
  teaser: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  flame: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  tile: { width: 150, gap: 2, padding: 12 },
  rank: { fontFamily: FONTS.display, fontSize: 18, letterSpacing: 0.5 },
});
