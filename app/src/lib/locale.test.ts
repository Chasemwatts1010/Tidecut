import { homeRegion, unitsForRegion } from './locale';

test('feet in the US, meters elsewhere', () => {
  expect(unitsForRegion('US')).toBe('ft');
  expect(unitsForRegion('fr')).toBe('m');
  expect(unitsForRegion('AU')).toBe('m');
});

test('the map opens on the phone’s country, or the world', () => {
  expect(homeRegion('AU').longitude).toBe(134);
  expect(homeRegion('ZZ').latitudeDelta).toBe(120);
  expect(homeRegion(null).latitudeDelta).toBe(120);
});
