// Tidecut Pro settings that differ per build. Set them as EXPO_PUBLIC_ variables in app/.env.local
// (git-ignored) or in your EAS build profile. See app/README.md, "Tidecut Pro".

/**
 * RevenueCat's public Apple API key (starts with "appl_"). In Expo Go use the Test Store key
 * instead: Apple keys only work in a development or App Store build.
 * This key is meant to ship inside the app; it is not a secret.
 */
export const REVENUECAT_IOS_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? '';

/** Terms of Use. Apple's standard licence agreement unless you have your own. */
export const TERMS_URL =
  process.env.EXPO_PUBLIC_TERMS_URL || 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';

/** Privacy policy. App Review requires one for apps with subscriptions; there is no default. */
export const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL ?? '';
