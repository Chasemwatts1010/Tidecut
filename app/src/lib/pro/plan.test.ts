import { canSaveAnother, periodLabel, priceLabel, scoresUnlocked, trialDuration, trialLabel } from './plan';

describe('free vs Pro limits', () => {
  it('free users see scores only for their first saved beach', () => {
    expect(scoresUnlocked(false, ['vero', 'sebastian'], 'vero')).toBe(true);
    expect(scoresUnlocked(false, ['vero', 'sebastian'], 'sebastian')).toBe(false);
    expect(scoresUnlocked(false, ['vero'], 'not-saved')).toBe(false);
    expect(scoresUnlocked(false, [], 'vero')).toBe(false);
  });

  it('Pro users see scores for every beach, saved or not', () => {
    expect(scoresUnlocked(true, [], 'anything')).toBe(true);
    expect(scoresUnlocked(true, ['vero', 'sebastian'], 'sebastian')).toBe(true);
  });

  it('free users can save one beach; Pro users any number', () => {
    expect(canSaveAnother(false, 0)).toBe(true);
    expect(canSaveAnother(false, 1)).toBe(false);
    expect(canSaveAnother(true, 25)).toBe(true);
  });
});

describe('price wording', () => {
  it('reads subscription periods', () => {
    expect(periodLabel('P1Y')).toBe('year');
    expect(periodLabel('P1M')).toBe('month');
    expect(periodLabel('P3M')).toBe('3 months');
    expect(periodLabel('P1W')).toBe('week');
    expect(periodLabel(null)).toBeNull();
    expect(periodLabel('garbage')).toBeNull();
  });

  it('formats the price per period', () => {
    expect(priceLabel('$39.99', 'P1Y')).toBe('$39.99/year');
    expect(priceLabel('$9.99', 'P3M')).toBe('$9.99 every 3 months');
    expect(priceLabel('$39.99', null)).toBe('$39.99');
  });

  it('describes a free trial only when the intro offer is free', () => {
    expect(trialLabel({ price: 0, periodUnit: 'DAY', periodNumberOfUnits: 3 })).toBe('3-day free trial');
    expect(trialLabel({ price: 0, periodUnit: 'WEEK', periodNumberOfUnits: 1 })).toBe('1-week free trial');
    expect(trialLabel({ price: 0.99, periodUnit: 'MONTH', periodNumberOfUnits: 1 })).toBeNull();
    expect(trialLabel(null)).toBeNull();
    expect(trialDuration({ price: 0, periodUnit: 'DAY', periodNumberOfUnits: 3 })).toBe('3 days');
    expect(trialDuration({ price: 0, periodUnit: 'WEEK', periodNumberOfUnits: 1 })).toBe('1 week');
    expect(trialDuration({ price: 1.99, periodUnit: 'DAY', periodNumberOfUnits: 3 })).toBeNull();
  });
});
