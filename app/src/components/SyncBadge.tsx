import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './Text';

import { timeAgo } from '../lib/forecast';
import { useFinds } from '../lib/finds/FindsContext';
import type { Find } from '../lib/finds/types';
import { useNow, usePalette } from './ui';
import { t } from '../lib/i18n';

/** "All 12 synced" / "3 waiting to sync: no signal" bar. Tap to sync now. */
export function SyncBar() {
  const p = usePalette();
  const now = useNow();
  const { pending, status, syncNow, finds } = useFinds();

  let text: string;
  let sub = '';
  let warn = false;
  if (status.state === 'syncing') {
    text = t('Uploading {{pending}}…', { pending: pending });
  } else if (pending === 0) {
    text = finds.length ? t('All {{length}} saved to the server', { length: finds.length }) : t('Nothing logged yet');
    if (status.state === 'idle' && status.at) sub = t('Checked {{timeAgo}}', { timeAgo: timeAgo(Date.parse(status.at), now) });
  } else {
    warn = true;
    text = t('{{pending}} saved on this phone, waiting to upload', { pending: pending });
    sub = status.state === 'offline' || status.state === 'error'
      ? t('{{message}} Will retry when you have signal.', { message: status.message })
      : t('Will upload when you have signal.');
  }

  return (
    <Pressable onPress={syncNow} accessibilityRole="button" accessibilityHint={t('Uploads now')}
      style={[styles.bar, { backgroundColor: warn ? p.warnBg : p.card, borderColor: p.border }]}>
      {status.state === 'syncing' ? <ActivityIndicator size="small" /> : null}
      <View style={{ flex: 1 }}>
        <Text style={{ color: warn ? p.warnText : p.text, fontWeight: '600' }}>{text}</Text>
        <Text style={{ color: warn ? p.warnText : p.muted, fontSize: 12 }}>{t('{{v}}Tap to sync now', { v: sub ? `${sub} · ` : '' })}</Text>
      </View>
    </Pressable>
  );
}

/** Small per-find status for lists and the detail screen. */
export function findSyncLabel(f: Find): { text: string; done: boolean } {
  if (f.sync.data === 'synced' && f.sync.photo !== 'pending') return { text: 'Uploaded', done: true };
  if (f.sync.lastError) return { text: t('Not uploaded yet: {{lastError}}', { lastError: f.sync.lastError }), done: false };
  if (f.sync.data === 'synced') return { text: t('Photo waiting to upload'), done: false };
  return { text: t('Saved on phone, waiting to upload'), done: false };
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth },
});
