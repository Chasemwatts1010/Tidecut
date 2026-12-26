import { AUTO_PICK_MILES, boxAround, cleanName, gettingStarted, greeting, mergeNearby, milesLabel, nearestFirst, needsOnboarding, personalTip } from './onboarding';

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

  it('greets by name when there is one', () => {
    expect(greeting(8)).toBe('Good morning');
    expect(greeting(8, '  Sam  ')).toBe('Good morning, Sam');
    expect(greeting(14, '')).toBe('Good afternoon');
    expect(greeting(20, 'Alex')).toBe('Good evening, Alex');
    expect(greeting(3, 'Jo')).toBe('Up early, Jo');
  });

  it('cleans names', () => {
    expect(cleanName(undefined)).toBe('');
    expect(cleanName(' Mary\n Ann ')).toBe('Mary Ann');
    expect(cleanName('x'.repeat(40))).toHaveLength(24);
  });

  it('picks a tip from what they told us', () => {
    expect(personalTip('new', ['coins'])).toMatch(/New to it/);
    expect(personalTip('some', ['jewelry'])).toMatch(/Jewelry/);
    expect(personalTip('some', ['coins'])).toMatch(/coins and relics/);
    expect(personalTip(undefined, undefined)).toMatch(/night before/);
  });

  it('tracks the getting-started steps', () => {
    const none = gettingStarted({ savedCount: 0, findCount: 0 });
    expect(none.map((s) => s.done)).toEqual([false, false, false]);
    const some = gettingStarted({ savedCount: 1, openedForecast: true, findCount: 0 });
    expect(some.map((s) => s.done)).toEqual([true, true, false]);
  });
});

describe('nearby beaches for the home-beach step', () => {
  const here = { latitude: 43.70, longitude: 7.27 }; // Nice, France
  const own = [{ id: 'vero', name: 'Vero Beach', latitude: 27.64, longitude: -80.36 }];

  it('puts a map beach near them ahead of a far Tidecut beach, and drops duplicates', () => {
    const nearby = [
      { id: 'osm:way/1', name: 'Plage de Nice', latitude: 43.69, longitude: 7.26 },
      { id: 'osm:way/2', name: 'Vero again', latitude: 27.6401, longitude: -80.3601 },
    ];
    const rows = mergeNearby(own, nearby, here);
    expect(rows.map((r) => r.beach.id)).toEqual(['osm:way/1', 'vero']);
    expect(rows[0].discovered).toBe(true);
    expect(rows[0].miles).toBeLessThan(AUTO_PICK_MILES);
    expect(rows[1].miles).toBeGreaterThan(4000);
  });

  it('makes a search box that stays on the map', () => {
    const box = boxAround(here, 0.35);
    expect(box.south).toBeCloseTo(43.35);
    expect(box.north).toBeCloseTo(44.05);
    expect(box.west).toBeCloseTo(6.92);
    expect(box.east).toBeCloseTo(7.62);
    expect(boxAround({ latitude: 89.9, longitude: 179.9 }, 0.5)).toMatchObject({ north: 90, east: 180 });
  });
});
