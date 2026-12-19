import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import {
  Nunito_400Regular, Nunito_400Regular_Italic, Nunito_500Medium, Nunito_600SemiBold, Nunito_700Bold, Nunito_800ExtraBold,
  Nunito_900Black, useFonts,
} from '@expo-google-fonts/nunito';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform, useColorScheme } from 'react-native';

import { usePalette } from '../components/ui';
import { OCEAN, OceanBackground } from '../components/Ocean';
import { FONTS } from '../components/Text';

import { NotificationRouter } from '../components/NotificationRouter';
import { AccountSync } from '../lib/account/AccountSync';
import { AuthProvider } from '../lib/account/AuthContext';
import { AppStateProvider } from '../lib/AppState';
import { FindsProvider } from '../lib/finds/FindsContext';
import { ProProvider } from '../lib/pro/ProContext';

// Keep the splash screen up until the typeface has loaded, so text never jumps fonts.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Nunito_400Regular, Nunito_400Regular_Italic, Nunito_500Medium, Nunito_600SemiBold, Nunito_700Bold,
    Nunito_800ExtraBold, Nunito_900Black,
  });
  const fontsReady = fontsLoaded || !!fontError;
  useEffect(() => {
    if (fontsReady) SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsReady]);
  const dark = useColorScheme() === 'dark';
  const p = usePalette();
  const base = dark ? DarkTheme : DefaultTheme;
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
              <Stack screenOptions={{
                headerStyle: { backgroundColor: p.brand },
      headerBackground: () => <OceanBackground from={OCEAN.deep} to={OCEAN.blue} waves={false} height={100} />,
                headerTintColor: p.onBrand,
                headerTitleStyle: { fontFamily: FONTS.extrabold },
                headerBackTitleStyle: { fontFamily: FONTS.semibold },
                headerShadowVisible: false,
                contentStyle: { backgroundColor: p.bg },
              }}>
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                <Stack.Screen name="beach/[id]" options={{ title: '', headerBackTitle: 'Beaches' }} />
                <Stack.Screen name="beach/new" options={{ title: 'Add a beach', presentation: 'modal' }} />
                <Stack.Screen name="beach/facing" options={{ title: 'Beach direction', presentation: 'modal' }} />
                <Stack.Screen name="finds/new" options={{ title: 'Log a find', presentation: 'modal' }} />
                <Stack.Screen name="finds/[id]" options={{ title: '', headerBackTitle: 'Finds' }} />
                <Stack.Screen name="scan/index" options={{ title: 'Identify a find', headerBackTitle: 'Back' }} />
                <Stack.Screen name="scan/[id]" options={{ title: 'Scan result', headerBackTitle: 'Back' }} />
                <Stack.Screen name="insights" options={{ title: 'Your insights', headerBackTitle: 'Finds' }} />
                <Stack.Screen name="paywall" options={{ title: '', presentation: 'modal' }} />
                <Stack.Screen name="share/find/[id]" options={{ title: 'Share', presentation: 'modal' }} />
                <Stack.Screen name="share/beach/[id]" options={{ title: 'Share', presentation: 'modal' }} />
                <Stack.Screen name="onboarding" options={{ headerShown: false, presentation: 'fullScreenModal', gestureEnabled: false }} />
                <Stack.Screen name="account/delete" options={{ title: 'Delete account', presentation: 'modal' }} />
              </Stack>
            </FindsProvider>
          </ProProvider>
        </AuthProvider>
      </AppStateProvider>
    </ThemeProvider>
  );
}
