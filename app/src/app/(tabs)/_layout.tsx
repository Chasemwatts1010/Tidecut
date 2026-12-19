import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Redirect, Tabs } from 'expo-router';

import { usePalette } from '../../components/ui';
import { OCEAN, OceanBackground } from '../../components/Ocean';
import { FONTS } from '../../components/Text';
import { useAppState } from '../../lib/AppState';
import { needsOnboarding } from '../../lib/onboarding';

export default function TabsLayout() {
  const { ready, settings, saved } = useAppState();
  const p = usePalette();
  // First launch: the intro, once. Wait until settings are read so returning users never see a flash of it.
  if (ready && needsOnboarding(settings.onboarded, saved.length)) return <Redirect href="/onboarding" />;
  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: p.brand },
      headerBackground: () => <OceanBackground from={p.bg} to={OCEAN.navy} waves={false} height={100} />,
      headerTintColor: p.onBrand,
      headerTitleStyle: { fontFamily: FONTS.display, fontSize: 34, letterSpacing: 1 },
      headerTitleAlign: 'left',
      headerShadowVisible: false,
      tabBarActiveTintColor: p.accent,
      tabBarInactiveTintColor: p.muted,
      tabBarStyle: { backgroundColor: '#08090B', borderTopColor: p.border },
      tabBarLabelStyle: { fontFamily: FONTS.bold },
      sceneStyle: { backgroundColor: p.bg },
    }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Beaches',
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'map' : 'map-outline'} color={color as string} size={size} />,
        }}
      />
      <Tabs.Screen
        name="finds"
        options={{
          title: 'Finds',
          tabBarIcon: ({ color, size, focused }) => <MaterialCommunityIcons name={focused ? 'treasure-chest' : 'treasure-chest-outline'} color={color as string} size={size + 2} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'settings' : 'settings-outline'} color={color as string} size={size} />,
        }}
      />
    </Tabs>
  );
}
