// Which server this build talks to by default. No imports, so anything can use it.

/** The old built-in address, for development (works in the iOS Simulator only). */
export const DEV_SERVER_URL = 'http://localhost:8000';

/**
 * The server this build talks to unless the user changes it in Settings: the hosted API
 * (e.g. https://tidecut-api.onrender.com), set at build time with EXPO_PUBLIC_API_URL
 * (app/.env.local or the EAS build profile). Without it, the local development server.
 */
export const DEFAULT_SERVER_URL = (process.env.EXPO_PUBLIC_API_URL || DEV_SERVER_URL).trim().replace(/\/+$/, '');
