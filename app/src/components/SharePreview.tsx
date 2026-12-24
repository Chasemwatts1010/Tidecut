// The share screen's frame: the card, any options, and the Share button.

import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type ReactNode, type RefObject } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { CAN_SHARE_IMAGES, shareCard } from '../lib/shareImage';
import type { CardRef } from './ShareCards';
import { usePalette } from './ui';
import { t } from '../lib/i18n';

export function SharePreview({ card, cardRef, message, options }: {
  card: ReactNode; cardRef: RefObject<CardRef | null>; message: string; options?: ReactNode;
}) {
  const p = usePalette();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function share() {
    setBusy(true);
    setError(null);
    try {
      await shareCard(cardRef, message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content}>
      <View style={styles.shadow}>{card}</View>
      {options}
      {CAN_SHARE_IMAGES ? (
        <Pressable onPress={share} disabled={busy} accessibilityRole="button"
          style={[styles.button, { backgroundColor: p.accent, opacity: busy ? 0.7 : 1 }]}>
          {busy ? <ActivityIndicator color="#1A1206" /> : <Ionicons name="share-outline" size={20} color="#1A1206" />}
          <Text style={styles.buttonText}>{t('Share')}</Text>
        </Pressable>
      ) : (
        <Text style={{ color: p.muted, textAlign: 'center' }}>{t('Sharing pictures works in the iPhone app.')}</Text>
      )}
      {error ? <Text style={{ color: p.errText, textAlign: 'center' }}>{error}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 16, alignItems: 'center' },
  shadow: { shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 6,
    borderRadius: 18 },
  button: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', padding: 16, borderRadius: 14,
    alignSelf: 'stretch' },
  buttonText: { color: '#1A1206', fontSize: 17, fontWeight: '700' },
});
