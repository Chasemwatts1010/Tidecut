// Profile tab: who you are in Tidecut. Your name and stats, Tidecut Pro, your account
// (guest or Sign in with Apple) and how you appear on shared finds. Settings is the gear, top left.

import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AccountCard } from '../../components/AccountCard';
import { CommunityCard } from '../../components/CommunityCard';
import { BeachScene } from '../../components/BeachScene';
import { FONTS, Text, TextInput } from '../../components/Text';
import { Card, usePalette } from '../../components/ui';
import { useAppState } from '../../lib/AppState';
import { useFinds } from '../../lib/finds/FindsContext';
import { cleanName } from '../../lib/onboarding';
import { openPaywall } from '../../lib/pro/openPaywall';
import { usePro } from '../../lib/pro/ProContext';
import { appLocale, t } from '../../lib/i18n';

export default function ProfileScreen() {
  const p = usePalette();
  const { settings, updateSettings, saved } = useAppState();
  const { finds } = useFinds();
  const pro = usePro();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [restoring, setRestoring] = useState(false);

  const name = settings.name?.trim() || null;
  const realFinds = finds.filter((f) => f.kind !== 'spot');
  const sharedCount = realFinds.filter((f) => f.shared).length;

  function saveName() {
    updateSettings({ name: cleanName(draft) || undefined });
    setEditing(false);
  }

  async function restore() {
    setRestoring(true);
    const r = await pro.restore();
    setRestoring(false);
    Alert.alert(r.restored ? 'Purchases restored' : 'Nothing restored',
      r.restored ? t('Tidecut Pro is active on this iPhone.') : r.message ?? t('No active Tidecut Pro subscription was found.'));
  }

  const sub = pro.subscription;
  const endDate = sub?.expiresAt ? new Date(sub.expiresAt).toLocaleDateString(appLocale(), { month: 'long', day: 'numeric', year: 'numeric' }) : null;
  const proLine = !pro.isPro
    ? t('Free plan: scores for 1 saved beach, tide charts, finds log, 3 find scans a month.')
    : !sub || !endDate
      ? t('Everything in Pro is unlocked: community finds, every beach, unlimited scans, alerts and insights.')
      : sub.inTrial
        ? t('Free trial{{v}}.', { v: sub.willRenew ? t(', then your subscription starts on {{endDate}}', { endDate: endDate }) : t(' ends on {{endDate}}', { endDate: endDate }) })
        : sub.willRenew ? t('Renews on {{endDate}}.', { endDate: endDate }) : t('Ends on {{endDate}}. It won’t renew.', { endDate: endDate });

  return (
    <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <View style={styles.hero}>
        <BeachScene mood="sunset" height={340} leftPalm={0.42} rightPalm={0.42} sky={false} />
        <View style={styles.heroRow}>
          <View style={[styles.avatar, { borderColor: p.accent }]}>
            {name ? <Text style={styles.initial}>{name[0].toUpperCase()}</Text> : <Ionicons name="person" size={34} color={p.accent} />}
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            {editing ? (
              <View style={styles.nameEdit}>
                <TextInput value={draft} onChangeText={setDraft} autoFocus maxLength={24} placeholder={t('Your first name')}
                  placeholderTextColor="rgba(255,248,235,0.5)" onSubmitEditing={saveName} returnKeyType="done"
                  style={styles.nameInput} accessibilityLabel={t('Your name')} />
                <Pressable onPress={saveName} hitSlop={8} accessibilityRole="button">
                  <Text style={{ color: p.accent, fontWeight: '900' }}>{t('Save')}</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => { setDraft(name ?? ''); setEditing(true); }} accessibilityRole="button"
                accessibilityLabel={name ? t('Your name, {{name}}. Edit', { name: name }) : t('Add your name')} style={styles.nameRow}>
                <Text style={styles.name} numberOfLines={1}>{name ?? t('Add your name')}</Text>
                <Ionicons name="pencil" size={16} color="rgba(255,248,235,0.7)" />
              </Pressable>
            )}
            <View style={[styles.plan, { backgroundColor: pro.isPro ? p.accent : 'rgba(255,255,255,0.14)' }]}>
              {pro.isPro ? <Ionicons name="star" size={12} color={p.onAccent} /> : null}
              <Text style={{ color: pro.isPro ? p.onAccent : '#FFF8EB', fontWeight: '900', fontSize: 12, letterSpacing: 1 }}>
                {pro.isPro ? t('TIDECUT PRO') : t('FREE PLAN')}
              </Text>
            </View>
          </View>
        </View>
        <View style={styles.stats}>
          {([
            [saved.length, saved.length === 1 ? t('BEACH') : t('BEACHES')],
            [realFinds.length, realFinds.length === 1 ? t('FIND') : t('FINDS')],
            [sharedCount, t('SHARED')],
          ] as const).map(([n, label], i) => (
            <View key={label} style={[styles.stat, i > 0 && styles.statBorder]}>
              <Text style={styles.statNum}>{n}</Text>
              <Text style={styles.statLabel}>{label}</Text>
            </View>
          ))}
        </View>
      </View>

      <View style={styles.body}>
        <Pressable onPress={() => router.push('/insights')} accessibilityRole="button">
          <Card style={styles.linkRow}>
            <Ionicons name="analytics" size={22} color={p.accent} />
            <Text style={{ color: p.text, fontWeight: '800', fontSize: 16, flex: 1 }}>{t('Your insights')}</Text>
            {!pro.isPro ? <Ionicons name="lock-closed" size={16} color={p.muted} /> : null}
            <Ionicons name="chevron-forward" size={20} color={p.muted} />
          </Card>
        </Pressable>

        <Text style={[styles.section, { color: p.muted }]}>{t('TIDECUT PRO')}</Text>
        <Card style={{ gap: 10 }}>
          <View style={styles.row}>
            <Text style={{ color: p.text, fontSize: 16, fontWeight: '700' }}>{pro.isPro ? t('Tidecut Pro') : t('Free')}</Text>
            {pro.isPro ? <Text style={{ color: p.tide, fontWeight: '700' }}>{t('Active')}</Text> : null}
          </View>
          <Text style={{ color: p.muted }}>{proLine}</Text>
          {sub?.billingIssue ? (
            <Text style={{ color: p.warnText }}>{t('Apple couldn’t take your last payment. Update your payment method to keep Pro.')}</Text>
          ) : null}
          {pro.isPro ? (
            <Pressable onPress={pro.manageSubscription} disabled={pro.status === 'unavailable'} accessibilityRole="button">
              <Text style={{ color: p.accent, fontWeight: '700' }}>{t('Manage subscription')}</Text>
            </Pressable>
          ) : (
            <Pressable onPress={() => openPaywall('settings')} style={[styles.button, { backgroundColor: p.accent }]} accessibilityRole="button">
              <Text style={{ color: p.onAccent, fontWeight: '800', fontSize: 16 }}>{t('See Tidecut Pro')}</Text>
            </Pressable>
          )}
          <Pressable onPress={restore} disabled={restoring || pro.status === 'unavailable'} accessibilityRole="button">
            {restoring ? <ActivityIndicator style={{ alignSelf: 'flex-start' }} /> : (
              <Text style={{ color: pro.status === 'unavailable' ? p.muted : p.accent, fontWeight: '700' }}>{t('Restore purchases')}</Text>
            )}
          </Pressable>
          {pro.status === 'unavailable' || pro.status === 'error' ? (
            <Text style={{ color: p.muted, fontSize: 12 }}>{pro.statusMessage}</Text>
          ) : null}
        </Card>

        <Text style={[styles.section, { color: p.muted }]}>{t('ACCOUNT')}</Text>
        <AccountCard />

        <Text style={[styles.section, { color: p.muted }]}>{t('COMMUNITY')}</Text>
        <CommunityCard />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingBottom: 40 },
  hero: { overflow: 'hidden', paddingHorizontal: 16, paddingTop: 22, paddingBottom: 72, borderBottomLeftRadius: 28, borderBottomRightRadius: 28 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  avatar: { width: 72, height: 72, borderRadius: 36, borderWidth: 2.5, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.3)' },
  initial: { color: '#F2B33D', fontSize: 40, fontFamily: FONTS.display, lineHeight: 44 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { color: '#FFF8EB', fontSize: 34, lineHeight: 38, fontFamily: FONTS.display, letterSpacing: 0.6, flexShrink: 1 },
  nameEdit: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  nameInput: {
    flex: 1, color: '#FFF8EB', fontSize: 18, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10,
    borderWidth: 1, borderColor: 'rgba(255,248,235,0.3)', backgroundColor: 'rgba(0,0,0,0.25)',
  },
  plan: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  stats: { flexDirection: 'row', marginTop: 20 },
  stat: { flex: 1, alignItems: 'center' },
  statBorder: { borderLeftWidth: 1, borderLeftColor: 'rgba(255,248,235,0.2)' },
  statNum: { color: '#FFF8EB', fontSize: 32, lineHeight: 34, fontFamily: FONTS.display },
  statLabel: { color: 'rgba(255,248,235,0.7)', fontSize: 11, fontWeight: '900', letterSpacing: 1.2 },
  body: { padding: 16, gap: 8 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  section: { fontSize: 12, fontWeight: '800', letterSpacing: 1, marginTop: 14, marginLeft: 4 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  button: { borderRadius: 10, padding: 13, alignItems: 'center' },
});
