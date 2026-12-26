// Registering this phone for storm alerts (push notifications through Expo's push service).

import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { registerPushTokenRemote } from '../api';
import i18n, { t } from '../i18n';

export type PushSetup =
  | { status: 'registered'; pushToken: string }
  | { status: 'denied' }      // the user said no to notifications (change it in iOS Settings)
  | { status: 'undetermined' } // not asked yet
  | { status: 'unavailable'; message: string };

/** The EAS project this build belongs to; Expo push tokens are issued per project. */
function projectId(): string | null {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId ?? null;
}

export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

/**
 * Get this phone's push token and register it with the account.
 * `ask`: show the iOS permission prompt if the user hasn't been asked yet.
 */
export async function setUpStormAlerts(baseUrl: string, authToken: string, ask: boolean, units?: 'ft' | 'm'): Promise<PushSetup> {
  if (Platform.OS === 'web') return { status: 'unavailable', message: t('Storm alerts are sent to the iPhone app.') };
  let perm = await Notifications.getPermissionsAsync();
  if (!perm.granted && perm.canAskAgain && ask) perm = await Notifications.requestPermissionsAsync();
  if (!perm.granted) return perm.canAskAgain ? { status: 'undetermined' } : { status: 'denied' };
  const id = projectId();
  if (!id) {
    return { status: 'unavailable', message: t('This build isn’t linked to an EAS project yet, so it can’t receive push notifications.') };
  }
  let pushToken: string;
  try {
    pushToken = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data;
  } catch (e) {
    return { status: 'unavailable', message: t('Couldn’t set up notifications: {{v}}', { v: e instanceof Error ? e.message : String(e) }) };
  }
  await registerPushTokenRemote(baseUrl, authToken, pushToken, deviceTimeZone(), { language: i18n.language || 'en', units });
  return { status: 'registered', pushToken };
}

const BEACH_ALERTS = new Set(['storm_alert', 'great_window']);

/** The beach a tapped storm or great-window alert is about, if it is one. */
export function beachFromNotification(data: unknown): string | null {
  const d = data as { type?: unknown; beachId?: unknown } | null | undefined;
  return d && typeof d.type === 'string' && BEACH_ALERTS.has(d.type) && typeof d.beachId === 'string' && d.beachId ? d.beachId : null;
}
