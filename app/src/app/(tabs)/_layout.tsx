import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { Redirect, Tabs, router } from 'expo-router';
import { Pressable } from 'react-native';

import { usePalette } from '../../components/ui';
import { OCEAN, OceanBackground } from '../../components/Ocean';
import { FONTS } from '../../components/Text';
import { useAppState } from '../../lib/AppState';
import { needsOnboarding } from '../../lib/onboarding';
import { t } from '../../lib/i18n';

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
      // Like iOS's own tab bars: labels stay put with large text, so four tabs still fit.
      tabBarAllowFontScaling: false,
      sceneStyle: { backgroundColor: p.bg },
      // Settings lives behind the gear in the top-left corner of every tab.
      headerLeft: () => (
        <Pressable onPress={() => router.push('/settings')} hitSlop={12} accessibilityRole="button" accessibilityLabel={t('Settings')}
          style={{ marginLeft: 16, marginRight: 4, padding: 4 }}>
          <Ionicons name="settings-outline" size={24} color={p.onBrand} />
        </Pressable>
      ),
    }}>
      <Tabs.Screen
        name="index"
        options={{
          title: t('Beaches'),
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'umbrella' : 'umbrella-outline'} color={color as string} size={size} />,
        }}
      />
      <Tabs.Screen
        name="map"
        options={{
          title: t('Map'),
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'map' : 'map-outline'} color={color as string} size={size} />,
        }}
      />
      <Tabs.Screen
        name="finds"
        options={{
          title: t('Finds'),
          tabBarIcon: ({ color, size, focused }) => <MaterialCommunityIcons name={focused ? 'treasure-chest' : 'treasure-chest-outline'} color={color as string} size={size + 2} />,
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: t('Profile'),
          tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'person-circle' : 'person-circle-outline'} color={color as string} size={size + 2} />,
        }}
      />
    </Tabs>
  );
}
