// Share a find as a picture. Exact GPS stays off the card unless the person turns it on.

import { Stack, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Switch, View } from 'react-native';
import { Text } from '../../../components/Text';

import { FindShareCard, type CardRef } from '../../../components/ShareCards';
import { SharePreview } from '../../../components/SharePreview';
import { Card, usePalette } from '../../../components/ui';
import { useAppState } from '../../../lib/AppState';
import { useFinds } from '../../../lib/finds/FindsContext';
import { photoUri } from '../../../lib/finds/photos';
import { findCardData, shareMessage } from '../../../lib/share';
import { useKnownBeaches } from '../../../lib/useOfflineData';
import { t } from '../../../lib/i18n';

export default function ShareFindScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const p = usePalette();
  const { settings } = useAppState();
  const { get } = useFinds();
  const beaches = useKnownBeaches();
  const ref = useRef<CardRef>(null);
  const [withLocation, setWithLocation] = useState(false);
  const find = get(id);

  if (!find) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: p.bg }}>
        <Stack.Screen options={{ title: t('Share') }} />
        <Text style={{ color: p.muted }}>{t('This find was deleted.')}</Text>
      </View>
    );
  }
  const beach = find.beachId ? beaches.find((b) => b.id === find.beachId)?.name ?? null : null;
  const data = findCardData(find, beach, settings.units, withLocation);
  let uri: string | null = null;
  try {
    uri = find.photoFile ? photoUri(find.photoFile) : null;
  } catch {
    uri = null;
  }

  return (
    <>
      <Stack.Screen options={{ title: t('Share find') }} />
      <SharePreview
        cardRef={ref}
        message={shareMessage('find', data)}
        card={<FindShareCard ref={ref} data={data} photoUri={uri} />}
        options={
          <Card style={{ alignSelf: 'stretch', gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ color: p.text, flex: 1, fontSize: 16 }}>{t('Show exact location')}</Text>
              <Switch value={withLocation} onValueChange={setWithLocation} accessibilityLabel={t('Show exact location')} />
            </View>
            <Text style={{ color: p.muted, fontSize: 13 }}>
              {withLocation
                ? t('The card shows where you found it, to about 30 ft. Anyone who sees it can find your spot.')
                : t('Off: the card names the beach only, so nobody can find your spot.')}
            </Text>
          </Card>
        }
      />
    </>
  );
}
