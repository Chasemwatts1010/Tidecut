// Settings → Community: the name other hunters see on shared finds, and unblocking.

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Switch, View } from 'react-native';

import { useAppState } from '../lib/AppState';
import { useAuth } from '../lib/account/AuthContext';
import { getCommunityProfile, putCommunityProfile, unblockAll, type CommunityProfile } from '../lib/community';
import { Text, TextInput } from './Text';
import { Card, usePalette } from './ui';

export function CommunityCard() {
  const p = usePalette();
  const { token } = useAuth();
  const { settings, updateSettings } = useAppState();
  const url = settings.backendUrl;
  const [profile, setProfile] = useState<CommunityProfile | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const fetchProfile = useCallback(() => (token ? getCommunityProfile(url, token) : Promise.reject(new Error('Not signed in.'))), [token, url]);
  const show = useCallback((pr: CommunityProfile) => { setProfile(pr); setName(pr.display_name ?? ''); }, []);
  const load = () => fetchProfile().then(show, () => setProfile(null));
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetchProfile().then((pr) => !cancelled && show(pr), () => !cancelled && setProfile(null));
    return () => { cancelled = true; };
  }, [token, fetchProfile, show]);

  if (!token) return null;

  const trimmed = name.trim();
  const changed = trimmed !== (profile?.display_name ?? '');
  const valid = trimmed.length >= 2 && trimmed.length <= 24;

  async function save() {
    if (!token || !valid) return;
    setBusy(true);
    setMsg(null);
    try {
      setProfile(await putCommunityProfile(url, token, trimmed));
      setMsg({ ok: true, text: 'Saved.' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  function unblock() {
    const go = async () => {
      if (!token) return;
      await unblockAll(url, token).catch(() => {});
      await load();
    };
    if (Platform.OS === 'web') { void go(); return; }
    Alert.alert('Unblock everyone?', 'You’ll see finds from hunters you blocked again.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Unblock', onPress: () => void go() },
    ]);
  }

  return (
    <Card style={{ gap: 10 }}>
      <Text style={[styles.label, { color: p.text }]}>Your name on shared finds</Text>
      <View style={styles.row}>
        <TextInput value={name} onChangeText={setName} maxLength={24} placeholder={profile?.default_name ?? 'A Tidecut hunter'}
          placeholderTextColor={p.muted} autoCapitalize="words"
          style={[styles.input, { color: p.text, borderColor: p.border, flex: 1 }]} />
        <Pressable onPress={save} disabled={!changed || !valid || busy} accessibilityRole="button"
          style={[styles.save, { backgroundColor: p.accent, opacity: changed && valid && !busy ? 1 : 0.4 }]}>
          {busy ? <ActivityIndicator color={p.onAccent} /> : <Text style={{ color: p.onAccent, fontWeight: '800' }}>Save</Text>}
        </Pressable>
      </View>
      {msg ? <Text style={{ color: msg.ok ? p.muted : p.errText, fontSize: 12 }}>{msg.text}</Text> : null}
      <Text style={{ color: p.muted, fontSize: 13, lineHeight: 18 }}>
        {profile ? `You’ve shared ${profile.shared_count} ${profile.shared_count === 1 ? 'find' : 'finds'}. ` : ''}
        Shared finds show the photo, what it is and the conditions to Pro hunters nearby, never your exact spot or notes.
      </Text>
      <View style={styles.row}>
        <Text style={{ color: p.text, flex: 1 }}>Share new finds by default</Text>
        <Switch value={!!settings.shareFinds} onValueChange={(v) => updateSettings({ shareFinds: v })}
          trackColor={{ true: p.accent, false: p.border }} thumbColor="#fff" accessibilityLabel="Share new finds by default" />
      </View>
      {profile && profile.blocked_count > 0 ? (
        <Pressable onPress={unblock} accessibilityRole="button">
          <Text style={{ color: p.accent, fontWeight: '600' }}>
            Unblock {profile.blocked_count} {profile.blocked_count === 1 ? 'hunter' : 'hunters'}
          </Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: 15, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: { borderWidth: 1, borderRadius: 8, padding: 10, fontSize: 16 },
  save: { borderRadius: 8, paddingHorizontal: 16, paddingVertical: 11, minWidth: 64, alignItems: 'center' },
});
