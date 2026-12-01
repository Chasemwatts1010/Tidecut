// The direction a beach faces: a compass bearing (0 = north, 90 = east), looking out to sea.

const COMPASS_16 = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export function normalizeDeg(deg: number): number {
  return ((Math.round(deg) % 360) + 360) % 360;
}

/** 112 → "ESE". */
export function compassName(deg: number): string {
  return COMPASS_16[Math.round(normalizeDeg(deg) / 22.5) % 16];
}

/** "ESE (112°)" */
export function facingLabel(deg: number): string {
  return `${compassName(deg)} (${normalizeDeg(deg)}°)`;
}

/**
 * Bearing of a touch relative to the center of the compass.
 * dx is to the right, dy is DOWN (screen coordinates), so straight up is north (0°).
 */
export function bearingFromTouch(dx: number, dy: number): number {
  return normalizeDeg((Math.atan2(dx, -dy) * 180) / Math.PI);
}

/** Screen offset (dx right, dy down) of a point `radius` from the center at a bearing. */
export function pointAt(deg: number, radius: number): { x: number; y: number } {
  const r = (deg * Math.PI) / 180;
  return { x: Math.sin(r) * radius, y: -Math.cos(r) * radius };
}
