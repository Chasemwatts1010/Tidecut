import { DEFAULT_SERVER_URL } from '../server';

// Tidecut Pro settings that differ per build. Set them as EXPO_PUBLIC_ variables in app/.env.local
// (git-ignored) or in your EAS build profile. See app/README.md, "Tidecut Pro".

/**
 * RevenueCat's public Apple API key (starts with "appl_"). In Expo Go use the Test Store key
 * instead: Apple keys only work in a development or App Store build.
 * This key is meant to ship inside the app; it is not a secret.
 */
export const REVENUECAT_IOS_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? '';

/**
 * Terms of Use and Privacy Policy: public pages on this build's server (GET /terms, /privacy;
 * the text is in legal/ at the repo root). Override with EXPO_PUBLIC_TERMS_URL /
 * EXPO_PUBLIC_PRIVACY_URL to host them elsewhere. The terms also point App Store users to
 * Apple's standard EULA.
 */
export const TERMS_URL = process.env.EXPO_PUBLIC_TERMS_URL || `${DEFAULT_SERVER_URL}/terms`;
export const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL || `${DEFAULT_SERVER_URL}/privacy`;
