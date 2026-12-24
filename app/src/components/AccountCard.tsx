// Profile → Account: guest or Sign in with Apple, sign out, delete account.

import * as AppleAuthentication from 'expo-apple-authentication';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';
import { Text } from './Text';

import { ApiError } from '../lib/api';
import { confirmAsync } from '../lib/confirm';
import { UnsyncedChangesError, useAuth } from '../lib/account/AuthContext';
import { usePro } from '../lib/pro/ProContext';
import { Card, usePalette } from './ui';
import { t } from '../lib/i18n';

export function AccountCard() {
  const p = usePalette();
  const dark = true; // the app is always dark
  const auth = useAuth();
  const pro = usePro();
  const [busy, setBusy] = useState(false);

  async function signIn() {
    setBusy(true);
    try {
      const r = await auth.signInWithApple();
      if (!r) return; // cancelled
      if (r.guestWasPro) await pro.transferPurchases();
      Alert.alert(t('Signed in with Apple'), r.merged
        ? t('This phone’s finds, saved beaches and scans were added to your account.')
        : t('Your finds, saved beaches and scans are now kept in your account.'));
    } catch (e) {
      const msg = e instanceof UnsyncedChangesError || e instanceof ApiError || e instanceof Error ? e.message : String(e);
      Alert.alert(t('Couldn’t sign in'), msg);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    const sure = await confirmAsync(t('Sign out?'),
      t('Your data stays in your account. This phone starts fresh as a guest; sign in again to get it back.'), t('Sign out'));
    if (!sure) return;
    setBusy(true);
    const r = await auth.signOut();
    setBusy(false);
    if (r === 'unsynced' && await confirmAsync(t('Some finds haven’t uploaded'),
      t('Signing out now loses the changes that haven’t reached your account yet.'), t('Sign out anyway'))) {
      await auth.signOut(true);
    }
  }

  return (
    <Card style={{ gap: 10 }}>
      {auth.status === 'loading' ? (
        <ActivityIndicator style={{ alignSelf: 'flex-start' }} />
      ) : !auth.user ? (
        <Text style={{ color: p.muted }}>{t('You’re offline. Your account will be set up when you’re back online; everything you do is saved on this phone meanwhile.')}</Text>
      ) : auth.user.kind === 'guest' ? (
        <>
          <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }}>{t('Guest')}</Text>
          <Text style={{ color: p.muted }}>{t('Your finds, saved beaches and scans are kept in a guest account. Sign in with Apple to keep them if you replace your phone, and to use them on another iPhone. Nothing is lost when you sign in.')}</Text>
          {auth.appleAvailable ? (
            busy ? <ActivityIndicator /> : (
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
                buttonStyle={dark ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                cornerRadius={10}
                style={{ height: 48 }}
                onPress={signIn}
              />
            )
          ) : (
            <Text style={{ color: p.muted, fontSize: 12 }}>{t('Sign in with Apple is available in the iPhone app.')}</Text>
          )}
        </>
      ) : (
        <>
          <Text style={{ color: p.text, fontSize: 16, fontWeight: '600' }}>{t('Signed in with Apple')}</Text>
          {auth.user.email ? <Text style={{ color: p.muted }}>{auth.user.email}</Text> : null}
          <Text style={{ color: p.muted }}>{t('Your finds, saved beaches, scans and Tidecut Pro follow you to any iPhone you sign in on.')}</Text>
          <Pressable onPress={signOut} disabled={busy} accessibilityRole="button">
            {busy ? <ActivityIndicator style={{ alignSelf: 'flex-start' }} /> : (
              <Text style={{ color: p.accent, fontWeight: '600' }}>{t('Sign out')}</Text>
            )}
          </Pressable>
        </>
      )}
      {auth.user ? (
        <View style={{ borderTopWidth: 1, borderColor: p.border, paddingTop: 10 }}>
          <Pressable onPress={() => router.push('/account/delete')} accessibilityRole="button">
            <Text style={{ color: p.errText, fontWeight: '600' }}>{t('Delete my account')}</Text>
          </Pressable>
        </View>
      ) : null}
    </Card>
  );
}
