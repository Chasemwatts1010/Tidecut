// The Terms of Use and Privacy Policy links point at this build's server unless overridden.

const ORIGINAL = { ...process.env };

function config(env: Record<string, string | undefined>) {
  for (const k of ['EXPO_PUBLIC_API_URL', 'EXPO_PUBLIC_TERMS_URL', 'EXPO_PUBLIC_PRIVACY_URL']) delete process.env[k];
  Object.assign(process.env, env);
  let mod: typeof import('./config') | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('./config');
  });
  return mod!;
}

afterAll(() => {
  process.env = ORIGINAL;
});

it('uses the hosted server’s /terms and /privacy pages', () => {
  const c = config({ EXPO_PUBLIC_API_URL: 'https://tidecut-api.onrender.com' });
  expect(c.TERMS_URL).toBe('https://tidecut-api.onrender.com/terms');
  expect(c.PRIVACY_URL).toBe('https://tidecut-api.onrender.com/privacy');
});

it('can point somewhere else', () => {
  const c = config({ EXPO_PUBLIC_PRIVACY_URL: 'https://example.com/privacy' });
  expect(c.PRIVACY_URL).toBe('https://example.com/privacy');
  expect(c.TERMS_URL).toBe('http://localhost:8000/terms');
});
