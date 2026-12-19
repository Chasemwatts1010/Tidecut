// Beach-local time: show a beach's tides on the beach's own clock, whatever zone the phone is in.
// The server gives each beach an IANA zone (e.g. "America/Los_Angeles"); null means unknown, and
// then the phone's own zone is used, as before.

const HOUR = 3_600_000;

/** The phone's IANA zone, or null if the platform can't say. */
export function phoneZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/** A zone name the platform accepts, or undefined (format in the phone's zone). */
export function usableZone(tz: string | null | undefined): string | undefined {
  if (!tz) return undefined;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return undefined;
  }
}

function parts(t: number, tz: string | undefined) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  });
  const o: Record<string, number> = {};
  for (const p of f.formatToParts(new Date(t))) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { y: o.year, mo: o.month, d: o.day, h: o.hour % 24, mi: o.minute, s: o.second };
}

/** Minutes the zone is ahead of UTC at time t (e.g. -300 for EST). */
export function offsetMinutes(t: number, tz: string | undefined): number {
  const p = parts(t, tz);
  const asUtc = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  return Math.round((asUtc - Math.floor(t / 1000) * 1000) / 60_000);
}

/** Short zone name at time t, e.g. "PST" or "GMT-7". */
export function zoneAbbr(t: number, tz: string | undefined): string {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' })
      .formatToParts(new Date(t)).find((p) => p.type === 'timeZoneName')?.value;
    return name ?? '';
  } catch {
    return '';
  }
}

/**
 * The label to show next to a beach's times, or null when the beach keeps the same clock as the
 * phone (same offset at time t) or its zone is unknown.
 */
export function zoneLabel(tz: string | null | undefined, t: number, phone: string | null = phoneZone()): string | null {
  const z = usableZone(tz);
  if (!z) return null;
  try {
    if (phone && offsetMinutes(t, z) === offsetMinutes(t, usableZone(phone))) return null;
  } catch {
    return null; // can't compare clocks on this platform: say nothing rather than something wrong
  }
  return zoneAbbr(t, z) || z;
}

/** The first local midnight after t in the zone, then every midnight up to `end` (DST-safe). */
export function midnightsBetween(start: number, end: number, tz: string | undefined): number[] {
  try {
    return midnightsIn(start, end, tz);
  } catch {
    return midnightsIn(start, end, undefined); // the phone's zone
  }
}

function midnightsIn(start: number, end: number, tz: string | undefined): number[] {
  const out: number[] = [];
  let p = parts(start, tz);
  for (let i = 0; i < 400; i++) {
    // Midnight of the next calendar day, as if UTC, then corrected by the offset there.
    const guess = Date.UTC(p.y, p.mo - 1, p.d + 1);
    let t = guess - offsetMinutes(guess, tz) * 60_000;
    t = guess - offsetMinutes(t, tz) * 60_000; // second pass: the offset at the real moment
    if (t >= end) break;
    out.push(t);
    p = parts(t + HOUR, tz);
  }
  return out;
}
