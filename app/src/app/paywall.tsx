// Tidecut Pro paywall: what Pro adds, the plans (yearly or monthly) and trial, subscribe, and restore purchases.
// Price, trial length and period always come from the App Store product, never hard-coded,
// so the screen matches what Apple charges in every country.

import Ionicons from '@expo/vector-icons/Ionicons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Image, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/Text';

import { BeachScene } from '../components/BeachScene';
import { OCEAN } from '../components/Ocean';
import { Card, usePalette } from '../components/ui';
import { PRIVACY_URL, TERMS_URL } from '../lib/pro/config';
import {
  FREE_FEATURES, PAYWALL_HEADLINE, PRO_FEATURES, periodLabel, priceLabel, savingsPercent, trialDuration, trialLabel, type PaywallReason,
} from '../lib/pro/plan';
import { usePro } from '../lib/pro/ProContext';
import { t } from '../lib/i18n';

const APP_ICON = require('../../assets/icon.png');

const REASONS: PaywallReason[] = ['beaches', 'scores', 'scans', 'alerts', 'insights', 'community', 'value', 'settings'];

export default function PaywallScreen() {
  const p = usePalette();
  const params = useLocalSearchParams<{ reason?: string }>();
  const reason: PaywallReason = REASONS.includes(params.reason as PaywallReason) ? (params.reason as PaywallReason) : 'settings';
  const pro = usePro();
  const [busy, setBusy] = useState<'buy' | 'restore' | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const [picked, setPicked] = useState<string | null>(null);

  // Annual comes first, so it is selected until the user taps another plan.
  const plan = pro.plans.find((x) => x.pkg.identifier === picked) ?? pro.plans[0] ?? null;
  const product = plan?.pkg.product ?? null;
  const yearly = pro.plans.find((x) => x.pkg.product.subscriptionPeriod === 'P1Y')?.pkg.product;
  const monthly = pro.plans.find((x) => x.pkg.product.subscriptionPeriod === 'P1M')?.pkg.product;
  const savings = yearly && monthly ? savingsPercent(yearly.price, monthly.price) : null;
  const price = product ? priceLabel(product.priceString, product.subscriptionPeriod) : null;
  const period = periodLabel(product?.subscriptionPeriod) ?? t('period');
  const trial = plan?.trialEligible === false ? null : trialLabel(product?.introPrice);
  const trialFor = plan?.trialEligible === false ? null : trialDuration(product?.introPrice);
  // Unknown eligibility: mention the trial, but don't promise it on the button.
  const trialCertain = trial !== null && plan?.trialEligible === true;

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  async function buy() {
    if (!plan) return;
    setBusy('buy');
    setNotice(null);
    const r = await pro.purchase(plan.pkg);
    setBusy(null);
    if (r.outcome === 'purchased') {
      Alert.alert(t('Welcome to Tidecut Pro'), t('Community finds, every beach, unlimited find scans and alerts are unlocked.'), [{ text: t('OK'), onPress: close }]);
    } else if (r.outcome === 'pending') {
      setNotice({ ok: true, text: r.message ?? '' });
    } else if (r.outcome === 'failed') {
      setNotice({ ok: false, text: r.message ?? t('The purchase didn’t go through.') });
    }
  }

  async function restore() {
    setBusy('restore');
    setNotice(null);
    const r = await pro.restore();
    setBusy(null);
    if (r.restored) {
      Alert.alert(t('Purchases restored'), t('Tidecut Pro is active on this iPhone.'), [{ text: t('OK'), onPress: close }]);
    } else {
      setNotice({ ok: false, text: r.message ?? t('Nothing to restore.') });
    }
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: '',
          headerLeft: () => (
            <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('Close')}>
              <Ionicons name="close" size={26} color={p.onBrand} />
            </Pressable>
          ),
        }}
      />
      <ScrollView style={{ backgroundColor: p.bg }} contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <BeachScene mood="sunset" height={330} leftPalm={0.55} rightPalm={0.55} sky={false} />
          <Image source={APP_ICON} style={styles.appIcon} />
          <Text style={[styles.kicker, { color: OCEAN.sand }]}>{t('TIDECUT PRO')}</Text>
          <Text style={[styles.headline, styles.heroShadow, { color: '#fff' }]}>{t(PAYWALL_HEADLINE[reason])}</Text>
        </View>

        {pro.isPro ? (
          <Card style={{ gap: 10 }}>
            <View style={styles.row}>
              <Ionicons name="checkmark-circle" size={24} color="#F2B33D" />
              <Text style={[styles.feature, { color: p.text }]}>{t('You have Tidecut Pro')}</Text>
            </View>
            <Text style={{ color: p.muted }}>{t('Community finds, hot beaches, every beach, unlimited find scans, alerts and insights are unlocked.')}</Text>
            <Pressable onPress={pro.manageSubscription} accessibilityRole="button">
              <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Manage subscription')}</Text>
            </Pressable>
          </Card>
        ) : (
          <>
            <Card style={{ gap: 14 }}>
              {PRO_FEATURES.map((f) => (
                <View key={f.title} style={styles.row}>
                  <Ionicons name={f.icon} size={22} color={p.accent} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.feature, { color: p.text }]}>{t(f.title)}</Text>
                    <Text style={{ color: p.muted }}>{t(f.text)}</Text>
                  </View>
                </View>
              ))}
            </Card>

            <View style={{ gap: 4, paddingHorizontal: 4 }}>
              <Text style={[styles.small, { color: p.muted, fontWeight: '600' }]}>{t('ALWAYS FREE')}</Text>
              <Text style={[styles.small, { color: p.muted }]}>{FREE_FEATURES.map((f) => t(f)).join(' · ')}</Text>
            </View>

            {pro.status === 'loading' ? (
              <ActivityIndicator style={{ marginVertical: 20 }} />
            ) : product && price ? (
              <View style={{ gap: 10 }}>
                {pro.plans.length > 1 ? (
                  <View style={{ gap: 10 }} accessibilityRole="radiogroup">
                    {pro.plans.map((x) => {
                      const item = x.pkg.product;
                      const on = x.pkg.identifier === plan?.pkg.identifier;
                      const free = x.trialEligible === true ? trialLabel(item.introPrice) : null;
                      const isYearly = item === yearly;
                      return (
                        <Pressable key={x.pkg.identifier} onPress={() => { setPicked(x.pkg.identifier); setNotice(null); }}
                          disabled={busy !== null} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: busy !== null }}
                          style={[styles.plan, { backgroundColor: p.card, borderColor: on ? p.accent : p.border }]}>
                          <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={24} color={on ? p.accent : p.muted} />
                          <View style={{ flex: 1, gap: 2 }}>
                            <View style={styles.planHead}>
                              <Text style={[styles.feature, { color: p.text }]}>{isYearly ? t('Yearly') : item === monthly ? t('Monthly') : item.title}</Text>
                              {isYearly && savings ? (
                                <View style={[styles.save, { backgroundColor: p.accent }]}>
                                  <Text style={styles.saveText}>{t('Save {{percent}}%', { percent: savings })}</Text>
                                </View>
                              ) : null}
                            </View>
                            {free ? <Text style={{ color: p.muted }}>{free}</Text> : null}
                          </View>
                          <View style={{ alignItems: 'flex-end', gap: 2 }}>
                            <Text style={[styles.feature, { color: p.text }]}>{priceLabel(item.priceString, item.subscriptionPeriod)}</Text>
                            {isYearly && item.pricePerMonthString ? (
                              <Text style={[styles.small, { color: p.muted }]}>{t('about {{price}}/month', { price: item.pricePerMonthString })}</Text>
                            ) : null}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
                <Pressable onPress={buy} disabled={busy !== null} accessibilityRole="button"
                  style={[styles.cta, { backgroundColor: p.accent, opacity: busy ? 0.6 : 1 }]}>
                  {busy === 'buy' ? <ActivityIndicator color="#1A1206" /> : (
                    <Text style={styles.ctaText}>{trialCertain ? t('Start {{trial}}', { trial: trial }) : t('Subscribe for {{price}}', { price: price })}</Text>
                  )}
                </Pressable>
                <Text style={[styles.priceLine, { color: p.text }]}>{t('{{v}} Cancel anytime.', { v: trialFor ? t('Free for {{trialFor}}{{v}}, then {{price}}.', { trialFor: trialFor, v: trialCertain ? '' : t(' for new subscribers'), price: price }) : `${price}.` })}</Text>
              </View>
            ) : (
              <Card style={{ gap: 8 }}>
                <Text style={{ color: p.text, fontWeight: '600' }}>{t('Tidecut Pro isn’t available right now')}</Text>
                <Text style={{ color: p.muted }}>{pro.statusMessage ?? t('The App Store didn’t return the subscription. Try again in a moment.')}</Text>
                {pro.status !== 'unavailable' ? (
                  <Pressable onPress={pro.refresh} accessibilityRole="button">
                    <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Try again')}</Text>
                  </Pressable>
                ) : null}
              </Card>
            )}

            {notice ? (
              <View style={[styles.notice, { backgroundColor: notice.ok ? p.card : p.errBg }]}>
                <Text style={{ color: notice.ok ? p.text : p.errText }}>{notice.text}</Text>
              </View>
            ) : null}

            <Pressable onPress={restore} disabled={busy !== null || pro.status === 'unavailable'} accessibilityRole="button"
              style={styles.restore}>
              {busy === 'restore' ? <ActivityIndicator /> : (
                <Text style={{ color: pro.status === 'unavailable' ? p.muted : p.accent, fontWeight: '600', fontSize: 16 }}>{t('Restore purchases')}</Text>
              )}
            </Pressable>

            {product && price ? (
              <Text style={[styles.legal, { color: p.muted }]}>{t('{{v}}Tidecut Pro renews automatically every {{period}} at {{priceString}} unless auto-renew is turned off at least 24 hours before the end of the current period. Your account is charged for renewal within 24 hours before the period ends. Manage or cancel your subscription in your Apple ID’s App Store settings.', { v: trialFor
                  ? t('If you start the free trial, payment of {{priceString}} is charged to your Apple ID when the {{trialFor}} trial ends, unless you cancel before then. ', { priceString: product.priceString, trialFor: trialFor })
                  : t('Payment of {{priceString}} is charged to your Apple ID when you confirm the purchase. ', { priceString: product.priceString }), period: period, priceString: product.priceString })}</Text>
            ) : null}
          </>
        )}

        <View style={styles.links}>
          <Pressable onPress={() => Linking.openURL(TERMS_URL)} accessibilityRole="link">
            <Text style={[styles.link, { color: p.muted }]}>{t('Terms of Use')}</Text>
          </Pressable>
          <Pressable onPress={() => Linking.openURL(PRIVACY_URL)} accessibilityRole="link">
            <Text style={[styles.link, { color: p.muted }]}>{t('Privacy Policy')}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 16, paddingBottom: 48 },
  hero: { alignItems: 'center', gap: 8, marginBottom: 4, paddingTop: 28, paddingBottom: 96, paddingHorizontal: 20, borderRadius: 24, overflow: 'hidden' },
  heroShadow: { textShadowColor: 'rgba(0,0,0,0.4)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 8 },
  appIcon: { width: 76, height: 76, borderRadius: 18, marginBottom: 6 },
  badge: { width: 64, height: 64, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  kicker: { fontSize: 13, fontWeight: '800', letterSpacing: 1.2 },
  headline: { fontSize: 26, fontWeight: '900', textAlign: 'center', letterSpacing: -0.4 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  feature: { fontSize: 17, fontWeight: '700' },
  small: { fontSize: 13, lineHeight: 18 },
  plan: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 2, borderRadius: 14, padding: 14, minHeight: 68 },
  planHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  save: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  saveText: { color: '#1A1206', fontSize: 12, fontWeight: '800' },
  cta: { borderRadius: 14, paddingVertical: 16, alignItems: 'center', minHeight: 56, justifyContent: 'center' },
  ctaText: { color: '#1A1206', fontSize: 18, fontWeight: '700' },
  priceLine: { fontSize: 15, textAlign: 'center' },
  notice: { padding: 12, borderRadius: 10 },
  restore: { alignItems: 'center', paddingVertical: 10, minHeight: 44, justifyContent: 'center' },
  legal: { fontSize: 12, lineHeight: 17 },
  links: { flexDirection: 'row', justifyContent: 'center', gap: 24 },
  link: { fontSize: 13, textDecorationLine: 'underline' },
});
