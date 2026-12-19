// Which server this build talks to by default. No imports, so anything can use it.

/** The local development server (works in the iOS Simulator). */
export const DEV_SERVER_URL = 'http://localhost:8000';

/** The hosted API on Render (render.yaml's tidecut-api service). */
export const HOSTED_SERVER_URL = 'https://tidecut-api.onrender.com';

/**
 * The default server: EXPO_PUBLIC_API_URL if the build sets it (app/.env.local or eas.json),
 * otherwise the hosted API in release builds and the local server in development.
 */
export function pickDefaultServer(fromEnv: string | undefined, isDev: boolean): string {
  return (fromEnv || (isDev ? DEV_SERVER_URL : HOSTED_SERVER_URL)).trim().replace(/\/+$/, '');
}

export const DEFAULT_SERVER_URL = pickDefaultServer(
  process.env.EXPO_PUBLIC_API_URL,
  typeof __DEV__ !== 'undefined' && __DEV__,
);
