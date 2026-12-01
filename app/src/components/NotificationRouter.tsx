// Tapping a storm alert opens that beach. Also shows alerts that arrive while the app is open.

import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { beachFromNotification } from '../lib/alerts/push';

if (Platform.OS !== 'web') {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

export function NotificationRouter() {
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (!response) return;
    const id = response.notification.request.identifier;
    const beachId = beachFromNotification(response.notification.request.content.data);
    if (beachId && handled.current !== id) {
      handled.current = id;
      router.push({ pathname: '/beach/[id]', params: { id: beachId } });
    }
  }, [response]);
  return null;
}
