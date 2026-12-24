// Share a beach's best window this week as a picture.

import { Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Text } from '../../../components/Text';

import { BeachShareCard, type CardRef } from '../../../components/ShareCards';
import { SharePreview } from '../../../components/SharePreview';
import { useNow, usePalette } from '../../../components/ui';
import { useAppState } from '../../../lib/AppState';
import { bestWindow, daylightSpans, ms } from '../../../lib/forecast';
import { beachCardData, shareMessage } from '../../../lib/share';
import { useBeachSnapshot } from '../../../lib/useOfflineData';
import { zoneLabel } from '../../../lib/zone';
import { t } from '../../../lib/i18n';

export default function ShareBeachScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const p = usePalette();
  const { settings } = useAppState();
  const snap = useBeachSnapshot(id);
  const now = useNow();
  const ref = useRef<CardRef>(null);
  const s = snap.data;

  const data = useMemo(() => {
    if (!s) return null;
    const lows = s.scores.low_tides.filter((l) => ms(l.time) + 2 * 3600_000 >= now);
    const best = bestWindow(lows, daylightSpans(s.detail.sun), now, settings.daylightOnly);
    if (!best) return null;
    const tz = s.detail.beach.timezone ?? null;
    return beachCardData(s.detail.beach.name, best, settings.units, tz, zoneLabel(tz, now));
  }, [s, now, settings.daylightOnly, settings.units]);

  return (
    <>
      <Stack.Screen options={{ title: t('Share best dig') }} />
      {data ? (
        <SharePreview cardRef={ref} message={shareMessage('beach', data)} card={<BeachShareCard ref={ref} data={data} />} />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: p.bg, padding: 24 }}>
          {s ? <Text style={{ color: p.muted }}>{t('No upcoming low tides to share yet.')}</Text> : <ActivityIndicator />}
        </View>
      )}
    </>
  );
}
