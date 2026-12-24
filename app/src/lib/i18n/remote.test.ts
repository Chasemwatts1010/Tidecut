import i18n, { addTranslations, resolveLanguage, showLanguage, t } from './index';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

describe('translations from the server', () => {
  afterAll(() => showLanguage('en'));

  it('resolves any App Store language, and unknown ones to English', () => {
    expect(resolveLanguage('ja')).toBe('ja');
    expect(resolveLanguage('xx')).toBe('en');
  });

  it('shows added strings, English for the rest, and fills missing plural forms', () => {
    addTranslations('ru', {
      'Where are we hunting?': 'Где ищем?',
      '{{count}} beach_one': '{{count}} пляж',
      '{{count}} beach_other': '{{count}} пляжа',
    });
    showLanguage('ru');
    expect(i18n.language).toBe('ru');
    expect(t('Where are we hunting?')).toBe('Где ищем?');
    expect(t('Not translated yet')).toBe('Not translated yet');
    expect(t('{{count}} beach', { count: 1 })).toBe('1 пляж');
    expect(t('{{count}} beach', { count: 5 })).toBe('5 пляжа'); // "many" falls back to "other"
  });
});
