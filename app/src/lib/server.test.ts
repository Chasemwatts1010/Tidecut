// Which server the app talks to: this build's default (EXPO_PUBLIC_API_URL), or the user's choice.

import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const ORIGINAL = process.env.EXPO_PUBLIC_API_URL;

function storageWith(url: string | undefined) {
  if (url === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = url;
  let mod: typeof import('./storage') | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('./storage');
  });
  return mod!;
}

beforeEach(() => AsyncStorage.clear());
afterAll(() => {
  if (ORIGINAL === undefined) delete process.env.EXPO_PUBLIC_API_URL;
  else process.env.EXPO_PUBLIC_API_URL = ORIGINAL;
});

it('uses the hosted server set at build time', async () => {
  const s = storageWith('https://tidecut-api.onrender.com/');
  expect(s.DEFAULT_SERVER_URL).toBe('https://tidecut-api.onrender.com');
  expect((await s.loadSettings()).backendUrl).toBe('https://tidecut-api.onrender.com');
});

it('falls back to the local development server', async () => {
  const s = storageWith(undefined);
  expect((await s.loadSettings()).backendUrl).toBe('http://localhost:8000');
});

it('moves a phone off the old development default, but keeps an address the user chose', async () => {
  const s = storageWith('https://tidecut-api.onrender.com');
  await s.saveSettings({ ...s.DEFAULT_SETTINGS, backendUrl: 'http://localhost:8000' });
  expect((await s.loadSettings()).backendUrl).toBe('https://tidecut-api.onrender.com');
  await s.saveSettings({ ...s.DEFAULT_SETTINGS, backendUrl: 'http://192.168.1.20:8000' });
  expect((await s.loadSettings()).backendUrl).toBe('http://192.168.1.20:8000');
});

it('release builds use the hosted server, development builds the local one', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { pickDefaultServer, HOSTED_SERVER_URL } = require('./server');
  expect(pickDefaultServer(undefined, false)).toBe(HOSTED_SERVER_URL);
  expect(HOSTED_SERVER_URL).toBe('https://tidecut-api.onrender.com');
  expect(pickDefaultServer('', true)).toBe('http://localhost:8000');
  expect(pickDefaultServer(' https://api.tidecut.app/ ', false)).toBe('https://api.tidecut.app');
});
