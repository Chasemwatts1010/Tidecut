// Delete my account: removes everything the account owns, on the server and on this phone.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../components/Text';

import { Card, usePalette } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { useAuth } from '../../lib/account/AuthContext';
import { confirmAsync, notify } from '../../lib/confirm';
import { usePro } from '../../lib/pro/ProContext';
import { t, tk } from '../../lib/i18n';

const WHAT_GOES = [
  tk('Every find and marked spot, with its photos'),
  tk('Your saved beaches and the directions you set'),
  tk('Your find scan history and scan count'),
  tk('Your account, and its link to Sign in with Apple'),
];

export default function DeleteAccountScreen() {
  const p = usePalette();
  const auth = useAuth();
  const pro = usePro();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (await confirmAsync(t('Delete your account?'), t('Everything listed here is deleted for good. This can’t be undone.'), t('Delete'))) {
      await run();
    }
  }

  async function run() {
    setBusy(true);
    setError(null);
    try {
      await auth.deleteAccount();
      await notify(t('Account deleted'), t('Your data was deleted. You can keep using Tidecut as a new guest.'));
      router.dismissAll();
    } catch (e) {
      setError(e instanceof ApiError ? t('{{message}} Nothing was deleted; try again.', { message: e.message }) : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content}>
      <Text style={[styles.title, { color: p.text }]}>{t('Delete your Tidecut account')}</Text>
      <Card style={{ gap: 10 }}>
        <Text style={{ color: p.text, fontWeight: '600' }}>{t('This deletes, from Tidecut’s server and this phone:')}</Text>
        {WHAT_GOES.map((w) => (
          <View key={w} style={styles.row}>
            <Ionicons name="trash-outline" size={18} color={p.errText} />
            <Text style={{ color: p.text, flex: 1 }}>{t(w)}</Text>
          </View>
        ))}
        <Text style={{ color: p.muted, fontSize: 13 }}>{t('Beaches you added stay in Tidecut for others, without any link to you.')}</Text>
      </Card>

      <Card style={{ gap: 8 }}>
        <Text style={{ color: p.text, fontWeight: '600' }}>{t('Your Tidecut Pro subscription')}</Text>
        <Text style={{ color: p.muted }}>{t('Deleting your account doesn’t cancel a subscription: Apple bills it. To stop it, cancel it in your Apple ID’s subscriptions{{v}} before or after deleting.', { v: pro.isPro ? t(', below,') : '' })}</Text>
        {pro.isPro ? (
          <Pressable onPress={pro.manageSubscription} accessibilityRole="button">
            <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Manage subscription')}</Text>
          </Pressable>
        ) : null}
      </Card>

      {error ? (
        <View style={[styles.error, { backgroundColor: p.errBg }]}>
          <Text style={{ color: p.errText }}>{error}</Text>
        </View>
      ) : null}

      <Pressable onPress={confirm} disabled={busy || !auth.token} accessibilityRole="button"
        style={[styles.button, { backgroundColor: '#b91c1c', opacity: busy || !auth.token ? 0.6 : 1 }]}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>{t('Delete my account')}</Text>}
      </Pressable>
      {!auth.token ? <Text style={{ color: p.muted, textAlign: 'center' }}>{t('Deleting needs a connection.')}</Text> : null}
      <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ alignItems: 'center', padding: 10 }}>
        <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Keep my account')}</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: '800' },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  error: { padding: 12, borderRadius: 10 },
  button: { borderRadius: 12, paddingVertical: 16, alignItems: 'center', minHeight: 54, justifyContent: 'center' },
  buttonText: { color: '#fff', fontSize: 17, fontWeight: '700' },
});
