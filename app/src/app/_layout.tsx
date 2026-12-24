import { DarkTheme, Stack, ThemeProvider, type ErrorBoundaryProps } from 'expo-router';
import {
  Nunito_400Regular, Nunito_400Regular_Italic, Nunito_500Medium, Nunito_600SemiBold, Nunito_700Bold, Nunito_800ExtraBold,
  Nunito_900Black, useFonts,
} from '@expo-google-fonts/nunito';
import { BebasNeue_400Regular } from '@expo-google-fonts/bebas-neue';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import { usePalette } from '../components/ui';
import { OCEAN, OceanBackground } from '../components/Ocean';
import { FONTS } from '../components/Text';

import { NotificationRouter } from '../components/NotificationRouter';
import { AccountSync } from '../lib/account/AccountSync';
import { AuthProvider } from '../lib/account/AuthContext';
import { AppStateProvider } from '../lib/AppState';
import { FindsProvider } from '../lib/finds/FindsContext';
import { ProProvider } from '../lib/pro/ProContext';
import { t, useTranslation } from '../lib/i18n';

// Keep the splash screen up until the typeface has loaded, so text never jumps fonts.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

/**
 * If a screen throws while drawing, show a way out instead of closing the app.
 * (Expo Router uses this for every route under the root layout.)
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <View style={{ flex: 1, backgroundColor: OCEAN.deep, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 12 }}>
      <Text style={{ color: '#FFF8EB', fontSize: 22, fontWeight: '800', textAlign: 'center' }}>{t('Something went wrong')}</Text>
      <Text style={{ color: 'rgba(255,248,235,0.7)', textAlign: 'center' }}>{t('Your beaches and finds are safe. {{message}}', { message: error.message })}</Text>
      <Pressable onPress={retry} accessibilityRole="button"
        style={{ backgroundColor: '#F2B33D', borderRadius: 12, paddingHorizontal: 24, paddingVertical: 12, marginTop: 8 }}>
        <Text style={{ color: '#1A1206', fontWeight: '900', fontSize: 16 }}>{t('Try again')}</Text>
      </Pressable>
    </View>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Nunito_400Regular, Nunito_400Regular_Italic, Nunito_500Medium, Nunito_600SemiBold, Nunito_700Bold,
    Nunito_800ExtraBold, Nunito_900Black, BebasNeue_400Regular,
  });
  const fontsReady = fontsLoaded || !!fontError;
  useEffect(() => {
    if (fontsReady) SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsReady]);
  const p = usePalette();
  // Redraw everything in the new language when it changes (screens use the plain t()).
  const { i18n } = useTranslation();
  const base = DarkTheme;
  const theme = { ...base, colors: { ...base.colors, primary: p.accent, background: p.bg, card: p.card, text: p.text, border: p.border } };
  if (!fontsReady) return null;
  return (
    <ThemeProvider value={theme}>
      <AppStateProvider>
        <AuthProvider>
          <ProProvider>
            <FindsProvider>
              <StatusBar style="light" />
              <AccountSync />
              {Platform.OS !== 'web' ? <NotificationRouter /> : null}
              <Stack key={i18n.language} screenOptions={{
                headerStyle: { backgroundColor: p.brand },
      headerBackground: () => <OceanBackground from={p.bg} to={OCEAN.navy} waves={false} height={100} />,
                headerTintColor: p.onBrand,
                headerTitleStyle: { fontFamily: FONTS.display, fontSize: 24 },
                headerBackTitleStyle: { fontFamily: FONTS.semibold },
                headerShadowVisible: false,
                contentStyle: { backgroundColor: p.bg },
              }}>
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                <Stack.Screen name="beach/[id]" options={{ title: '', headerBackTitle: t('Beaches') }} />
                <Stack.Screen name="beach/new" options={{ title: t('Add a beach'), presentation: 'modal' }} />
                <Stack.Screen name="beach/facing" options={{ title: t('Beach direction'), presentation: 'modal' }} />
                <Stack.Screen name="finds/new" options={{ title: t('Log a find'), presentation: 'modal' }} />
                <Stack.Screen name="finds/[id]" options={{ title: '', headerBackTitle: t('Finds') }} />
                <Stack.Screen name="scan/index" options={{ title: t('Identify a find'), headerBackTitle: t('Back') }} />
                <Stack.Screen name="scan/[id]" options={{ title: t('Scan result'), headerBackTitle: t('Back') }} />
                <Stack.Screen name="insights" options={{ title: t('Your insights'), headerBackTitle: t('Finds') }} />
                <Stack.Screen name="paywall" options={{ title: '', presentation: 'modal' }} />
                <Stack.Screen name="share/find/[id]" options={{ title: t('Share'), presentation: 'modal' }} />
                <Stack.Screen name="share/beach/[id]" options={{ title: t('Share'), presentation: 'modal' }} />
                <Stack.Screen name="onboarding" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
                <Stack.Screen name="settings" options={{ title: t('Settings'), headerBackTitle: t('Back') }} />
                <Stack.Screen name="language" options={{ title: t('Language'), headerBackTitle: t('Settings') }} />
                <Stack.Screen name="account/delete" options={{ title: t('Delete account'), presentation: 'modal' }} />
              </Stack>
            </FindsProvider>
          </ProProvider>
        </AuthProvider>
      </AppStateProvider>
    </ThemeProvider>
  );
}
