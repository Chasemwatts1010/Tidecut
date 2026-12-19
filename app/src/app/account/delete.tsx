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

const WHAT_GOES = [
  'Every find and marked spot, with its photos',
  'Your saved beaches and the directions you set',
  'Your find scan history and scan count',
  'Your account, and its link to Sign in with Apple',
];

export default function DeleteAccountScreen() {
  const p = usePalette();
  const auth = useAuth();
  const pro = usePro();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (await confirmAsync('Delete your account?', 'Everything listed here is deleted for good. This can’t be undone.', 'Delete')) {
      await run();
    }
  }

  async function run() {
    setBusy(true);
    setError(null);
    try {
      await auth.deleteAccount();
      await notify('Account deleted', 'Your data was deleted. You can keep using Tidecut as a new guest.');
      router.dismissAll();
    } catch (e) {
      setError(e instanceof ApiError ? `${e.message} Nothing was deleted; try again.` : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content}>
      <Text style={[styles.title, { color: p.text }]}>Delete your Tidecut account</Text>
      <Card style={{ gap: 10 }}>
        <Text style={{ color: p.text, fontWeight: '600' }}>This deletes, from Tidecut’s server and this phone:</Text>
        {WHAT_GOES.map((w) => (
          <View key={w} style={styles.row}>
            <Ionicons name="trash-outline" size={18} color={p.errText} />
            <Text style={{ color: p.text, flex: 1 }}>{w}</Text>
          </View>
        ))}
        <Text style={{ color: p.muted, fontSize: 13 }}>
          Beaches you added stay in Tidecut for others, without any link to you.
        </Text>
      </Card>

      <Card style={{ gap: 8 }}>
        <Text style={{ color: p.text, fontWeight: '600' }}>Your Tidecut Pro subscription</Text>
        <Text style={{ color: p.muted }}>
          Deleting your account doesn’t cancel a subscription: Apple bills it. To stop it, cancel it in your Apple ID’s
          subscriptions{pro.isPro ? ', below,' : ''} before or after deleting.
        </Text>
        {pro.isPro ? (
          <Pressable onPress={pro.manageSubscription} accessibilityRole="button">
            <Text style={{ color: p.accent, fontWeight: '600' }}>Manage subscription</Text>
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
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.buttonText}>Delete my account</Text>}
      </Pressable>
      {!auth.token ? <Text style={{ color: p.muted, textAlign: 'center' }}>Deleting needs a connection.</Text> : null}
      <Pressable onPress={() => router.back()} accessibilityRole="button" style={{ alignItems: 'center', padding: 10 }}>
        <Text style={{ color: p.accent, fontWeight: '600' }}>Keep my account</Text>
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
