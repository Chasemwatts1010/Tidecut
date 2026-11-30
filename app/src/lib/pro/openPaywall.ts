import { router } from 'expo-router';

import type { PaywallReason } from './plan';

export function openPaywall(reason: PaywallReason): void {
  router.push({ pathname: '/paywall', params: { reason } });
}
