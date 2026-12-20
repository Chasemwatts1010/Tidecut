import { agoLabel, categoryIcon, categoryLabel, categorySummary, isProRequired, milesAwayLabel, scopePlace } from './community';
import { ApiError } from './api';

describe('community helpers', () => {
  const now = Date.parse('2026-12-19T12:00:00Z');

  it('labels how long ago a find was shared', () => {
    expect(agoLabel('2026-12-19T12:00:00Z', now)).toBe('Just now');
    expect(agoLabel('2026-12-19T09:00:00Z', now)).toBe('3 h ago');
    expect(agoLabel('2026-12-18T10:00:00Z', now)).toBe('Yesterday');
    expect(agoLabel('2026-12-15T12:00:00Z', now)).toBe('4 days ago');
    expect(agoLabel('not a date', now)).toBe('Just now');
  });

  it('summarizes categories biggest first and skips zeros', () => {
    expect(categorySummary({ coin: 3, jewelry: 1, relic: 0, other: 2 })).toBe('3 coins, 2 other finds, 1 piece of jewelry');
    expect(categorySummary({ relic: 1 })).toBe('1 relic');
    expect(categorySummary({})).toBe('');
  });

  it('names categories, with a fallback', () => {
    expect(categoryLabel('coin')).toBe('Coin');
    expect(categoryLabel(null)).toBe('Find');
    expect(categoryIcon(undefined)).toBe('treasure-chest');
  });

  it('spots a Pro-required answer', () => {
    expect(isProRequired(new ApiError('Pro', false, 403))).toBe(true);
    expect(isProRequired(new ApiError('Nope', false, 500))).toBe(false);
    expect(isProRequired(new Error('x'))).toBe(false);
  });
});

describe('wider-area fallback wording', () => {
  test('says where the finds came from', () => {
    expect(scopePlace({ scope: 'beach', radius_mi: 3 })).toBe('near here');
    expect(scopePlace({ scope: 'area', radius_mi: 25 })).toBe('within 25 miles');
    expect(scopePlace({})).toBe('near here'); // older servers send no scope
    expect(scopePlace(null)).toBe('near here');
  });
  test('distance only for far finds', () => {
    expect(milesAwayLabel(12)).toBe('12 mi away');
    expect(milesAwayLabel(null)).toBeNull();
    expect(milesAwayLabel(undefined)).toBeNull();
  });
});
