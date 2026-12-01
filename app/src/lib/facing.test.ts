import { bearingFromTouch, compassName, facingLabel, normalizeDeg, pointAt } from './facing';

describe('facing helpers', () => {
  it('normalizes and names directions', () => {
    expect(normalizeDeg(-10)).toBe(350);
    expect(normalizeDeg(360)).toBe(0);
    expect(normalizeDeg(359.6)).toBe(0);
    expect([0, 90, 112, 135, 180, 202.5, 270, 349].map(compassName))
      .toEqual(['N', 'E', 'ESE', 'SE', 'S', 'SSW', 'W', 'N']);
    expect(facingLabel(112.4)).toBe('ESE (112°)');
  });

  it('turns a drag on the compass into a bearing (screen y grows downward)', () => {
    expect(bearingFromTouch(0, -50)).toBe(0); // straight up: north
    expect(bearingFromTouch(50, 0)).toBe(90); // right: east
    expect(bearingFromTouch(0, 50)).toBe(180); // down: south
    expect(bearingFromTouch(-50, 0)).toBe(270); // left: west
    expect(bearingFromTouch(50, -50)).toBe(45);
  });

  it('places the arrow tip back where the finger is', () => {
    for (const deg of [0, 45, 90, 200, 315]) {
      const { x, y } = pointAt(deg, 80);
      expect(bearingFromTouch(x, y)).toBe(deg);
      expect(Math.hypot(x, y)).toBeCloseTo(80);
    }
  });
});
