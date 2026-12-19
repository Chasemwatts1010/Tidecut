import { milesLabel, nearestFirst, needsOnboarding } from './onboarding';

describe('onboarding', () => {
  it('shows only to new installs', () => {
    expect(needsOnboarding(undefined, 0)).toBe(true);
    expect(needsOnboarding(false, 0)).toBe(true);
    expect(needsOnboarding(true, 0)).toBe(false);
    // an older install that already saved a beach skips it
    expect(needsOnboarding(undefined, 1)).toBe(false);
  });

  const beaches = [
    { id: 'palm', latitude: 26.7056, longitude: -80.0364 },
    { id: 'vero', latitude: 27.6386, longitude: -80.3561 },
    { id: 'hb', latitude: 33.6553, longitude: -118.0053 },
  ];

  it('sorts nearest first with miles', () => {
    const rows = nearestFirst(beaches, { latitude: 27.6, longitude: -80.4 });
    expect(rows.map((r) => r.beach.id)).toEqual(['vero', 'palm', 'hb']);
    expect(rows[0].miles).toBeLessThan(5);
    expect(rows[1].miles).toBeGreaterThan(55);
  });

  it('keeps the order without a position', () => {
    const rows = nearestFirst(beaches, null);
    expect(rows.map((r) => r.beach.id)).toEqual(['palm', 'vero', 'hb']);
    expect(rows[0].miles).toBeNull();
  });

  it('labels distance', () => {
    expect(milesLabel(null)).toBeNull();
    expect(milesLabel(0.4)).toBe('Under 1 mi away');
    expect(milesLabel(12.4)).toBe('12 mi away');
    expect(milesLabel(2234)).toBe('2230 mi away');
  });
});
