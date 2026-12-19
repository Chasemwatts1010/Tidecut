import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Platform, useColorScheme } from 'react-native';

import { NotificationRouter } from '../components/NotificationRouter';
import { AccountSync } from '../lib/account/AccountSync';
import { AuthProvider } from '../lib/account/AuthContext';
import { AppStateProvider } from '../lib/AppState';
import { FindsProvider } from '../lib/finds/FindsContext';
import { ProProvider } from '../lib/pro/ProContext';

export default function RootLayout() {
  const dark = useColorScheme() === 'dark';
  return (
    <ThemeProvider value={dark ? DarkTheme : DefaultTheme}>
      <AppStateProvider>
        <AuthProvider>
          <ProProvider>
            <FindsProvider>
              <StatusBar style="auto" />
              <AccountSync />
              {Platform.OS !== 'web' ? <NotificationRouter /> : null}
              <Stack>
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
