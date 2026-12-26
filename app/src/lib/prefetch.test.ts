import { needsRefresh, PREFETCH_MAX_AGE_MS } from './prefetch';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

describe('saved-beach prefetch', () => {
  const now = Date.parse('2026-12-26T12:00:00Z');
  it('downloads missing, old or unreadable copies only', () => {
    expect(needsRefresh(null, now)).toBe(true);
    expect(needsRefresh('garbage', now)).toBe(true);
    expect(needsRefresh(new Date(now - PREFETCH_MAX_AGE_MS - 1).toISOString(), now)).toBe(true);
    expect(needsRefresh(new Date(now - 60_000).toISOString(), now)).toBe(false);
  });
});
