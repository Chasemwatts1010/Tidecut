import { boxForRegion } from './api';

describe('boxForRegion', () => {
  it('gives the visible box when zoomed in', () => {
    const box = boxForRegion({ latitude: 43.45, longitude: -1.6, latitudeDelta: 0.3, longitudeDelta: 0.4 })!;
    expect(box.south).toBeCloseTo(43.3);
    expect(box.north).toBeCloseTo(43.6);
    expect(box.west).toBeCloseTo(-1.8);
    expect(box.east).toBeCloseTo(-1.4);
  });

  it('is null when zoomed out too far for beach pins', () => {
    expect(boxForRegion({ latitude: 20, longitude: 0, latitudeDelta: 140, longitudeDelta: 360 })).toBeNull();
    expect(boxForRegion({ latitude: 40, longitude: -5, latitudeDelta: 1, longitudeDelta: 3 })).toBeNull();
  });

  it('is null across the date line', () => {
    expect(boxForRegion({ latitude: -17, longitude: 179.8, latitudeDelta: 0.5, longitudeDelta: 0.8 })).toBeNull();
  });
});
