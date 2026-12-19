import { formatDay, formatTime } from './forecast';
import { midnightsBetween, offsetMinutes, usableZone, zoneAbbr, zoneLabel } from './zone';

const T = Date.UTC(2026, 11, 19, 20, 30); // Sat Dec 19 2026, 20:30 UTC

describe('beach-local time', () => {
  it('finds offsets', () => {
    expect(offsetMinutes(T, 'America/New_York')).toBe(-300);
    expect(offsetMinutes(T, 'America/Los_Angeles')).toBe(-480);
    expect(offsetMinutes(Date.UTC(2026, 6, 4, 12), 'America/Los_Angeles')).toBe(-420); // PDT
    expect(offsetMinutes(T, 'Pacific/Honolulu')).toBe(-600);
  });

  it('labels the zone only when it differs from the phone', () => {
    expect(zoneLabel('America/Los_Angeles', T, 'America/New_York')).toBe('PST');
    expect(zoneLabel('America/New_York', T, 'America/New_York')).toBeNull();
    // Different names, same clock: no label.
    expect(zoneLabel('America/Detroit', T, 'America/New_York')).toBeNull();
    expect(zoneLabel(null, T, 'America/New_York')).toBeNull();
    expect(zoneLabel('Not/AZone', T, 'America/New_York')).toBeNull();
    expect(zoneAbbr(T, 'America/Chicago')).toBe('CST');
    expect(usableZone('Not/AZone')).toBeUndefined();
  });

  it('formats on the beach clock', () => {
    expect(formatTime(T, 'America/New_York')).toMatch(/3:30\sPM/);
    expect(formatTime(T, 'America/Los_Angeles')).toMatch(/12:30\sPM/);
    // 20:30 UTC Dec 19 is already Dec 20 in Guam.
    expect(formatDay(T, 'Pacific/Guam')).toMatch(/Dec 20/);
    expect(formatDay(T, 'America/New_York')).toMatch(/Dec 19/);
  });

  it('finds local midnights, across a DST change', () => {
    const ny = midnightsBetween(T, T + 2 * 86_400_000, 'America/New_York');
    expect(ny).toEqual([Date.UTC(2026, 11, 20, 5), Date.UTC(2026, 11, 21, 5)]);
    // US clocks spring forward on Mar 8 2026: midnight goes from 05:00 UTC to 04:00 UTC.
    const start = Date.UTC(2026, 2, 7, 12);
    const spring = midnightsBetween(start, start + 2 * 86_400_000, 'America/New_York');
    expect(spring).toEqual([Date.UTC(2026, 2, 8, 5), Date.UTC(2026, 2, 9, 4)]);
  });
});
