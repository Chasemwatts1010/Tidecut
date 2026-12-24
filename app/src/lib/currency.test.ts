import { formatMoney, formatMoneyRange, pickCurrency } from './currency';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);


test('formats dollars and converts to other currencies', () => {
  expect(formatMoney(5, 'USD', 1, 'en-US')).toBe('$5');
  expect(formatMoney(0.25, 'USD', 1, 'en-US')).toBe('$0.25');
  expect(formatMoney(10, 'EUR', 0.92, 'en-US')).toBe('€9');
  expect(formatMoney(10, 'JPY', 151.3, 'en-US')).toBe('¥1,513');
  expect(formatMoneyRange({ low: 5, high: 8 }, 'GBP', 0.79, 'en-US')).toBe('£4–£6');
  expect(formatMoneyRange({ low: 5, high: 5 }, 'USD', 1, 'en-US')).toBe('$5');
});

test('falls back to dollars when the phone’s currency has no rate', () => {
  const rates = { rates: { EUR: 0.92 }, updated: '' };
  expect(pickCurrency(rates, 'eur')).toEqual({ currency: 'EUR', rate: 0.92 });
  expect(pickCurrency(rates, 'XYZ')).toEqual({ currency: 'USD', rate: 1 });
  expect(pickCurrency(null, 'EUR')).toEqual({ currency: 'USD', rate: 1 });
});
