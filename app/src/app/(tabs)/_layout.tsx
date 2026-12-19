import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, Tabs } from 'expo-router';

import { useAppState } from '../../lib/AppState';
import { needsOnboarding } from '../../lib/onboarding';

export default function TabsLayout() {
  const { ready, settings, saved } = useAppState();
  // First launch: the intro, once. Wait until settings are read so returning users never see a flash of it.
  if (ready && needsOnboarding(settings.onboarded, saved.length)) return <Redirect href="/onboarding" />;
  return (
    <Tabs>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Beaches',
          tabBarIcon: ({ color, size }) => <Ionicons name="map-outline" color={color as string} size={size} />,
        }}
      />
      <Tabs.Screen
        name="finds"
        options={{
          title: 'Finds',
          tabBarIcon: ({ color, size }) => <Ionicons name="diamond-outline" color={color as string} size={size} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, size }) => <Ionicons name="settings-outline" color={color as string} size={size} />,
        }}
      />
    </Tabs>
  );
}
