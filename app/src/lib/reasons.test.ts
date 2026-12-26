import { addTranslations, showLanguage } from './i18n';
import { lowReasons, type ReasonItem } from './reasons';

const low: { reasons: string[]; reason_items: ReasonItem[] } = {
  reasons: ['+2: One of the lowest low tides this week (-0.4 ft), exposing more beach.', 'Strong wind around low tide (22 mph).'],
  reason_items: [
    { points: 2, text: 'One of the lowest low tides this week ({{height_ft}}), exposing more beach.', params: { height_ft: -0.41 } },
    { points: 0, text: 'Strong wind around low tide ({{wind_mph}}).', params: { wind_mph: 22 } },
  ],
};

describe('score reasons', () => {
  afterEach(() => showLanguage('en'));

  it('fills in numbers in the user’s units', () => {
    expect(lowReasons(low, 'ft')).toEqual([
      { points: 2, text: 'One of the lowest low tides this week (-0.4 ft), exposing more beach.' },
      { points: null, text: 'Strong wind around low tide (22 mph).' },
    ]);
    const metric = lowReasons(low, 'm');
    expect(metric[0].text).toContain(' m)');
    expect(metric[1].text).toBe('Strong wind around low tide (35 km/h).');
  });

  it('translates the template', () => {
    addTranslations('fr', { 'Strong wind around low tide ({{wind_mph}}).': 'Vent fort à marée basse ({{wind_mph}}).' });
    showLanguage('fr');
    expect(lowReasons(low, 'm')[1].text).toBe('Vent fort à marée basse (35 km/h).');
  });

  it('falls back to the plain reasons from older servers', () => {
    expect(lowReasons({ reasons: low.reasons }, 'ft')[0]).toEqual({ points: 2, text: 'One of the lowest low tides this week (-0.4 ft), exposing more beach.' });
  });
});
