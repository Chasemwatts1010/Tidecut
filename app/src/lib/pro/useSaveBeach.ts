// Save / unsave a beach. Free users can save one, and switch it once every 7 days;
// saving another (or switching sooner) explains why and offers the paywall.

import { useCallback } from 'react';

import { useAppState } from '../AppState';
import { confirmAsync } from '../confirm';
import type { SavedBeachInfo } from '../storage';
import { openPaywall } from './openPaywall';
import { canSaveAnother, FREE_SWAP_DAYS, freeSwapAllowedAt, nextFreePick } from './plan';
import { usePro } from './ProContext';
import { appLocale, t } from '../i18n';

/** Returns false if the paywall (or the weekly-switch note) showed instead of saving. */
export function useSaveBeach(): (id: string, info?: SavedBeachInfo) => boolean {
  const { saved, toggleSaved, settings, updateSettings } = useAppState();
  const { isPro } = usePro();
  return useCallback((id: string, info?: SavedBeachInfo) => {
    if (saved.includes(id)) {
      if (isPro) toggleSaved(id, info);
      else {
        // Removing the free beach starts the wait for a new one, so say so first.
        confirmAsync(
          t('Remove this beach?'),
          t('On the free plan you can switch beaches once every {{FREE_SWAP_DAYS}} days, so you may need to wait to pick a new one.', { FREE_SWAP_DAYS: FREE_SWAP_DAYS }),
          t('Remove'),
        ).then((ok) => { if (ok) toggleSaved(id, info); });
      }
      return true;
    }
    if (!canSaveAnother(isPro, saved.length)) {
      openPaywall('beaches');
      return false;
    }
    if (!isPro) {
      const now = Date.now();
      const allowedAt = freeSwapAllowedAt(settings.freeBeach, id, now);
      if (allowedAt !== null) {
        const day = new Date(allowedAt).toLocaleDateString(appLocale(), { weekday: 'long', month: 'short', day: 'numeric' });
        confirmAsync(
          t('Your free beach is set for this week'),
          t('On the free plan you can switch beaches once every {{FREE_SWAP_DAYS}} days. You can pick a new one on {{day}}. ', { FREE_SWAP_DAYS: FREE_SWAP_DAYS, day: day })
            + t('Tidecut Pro lets you save every beach you hunt.'),
          t('See Pro'), false,
        ).then((ok) => { if (ok) openPaywall('beaches'); });
        return false;
      }
      updateSettings({ freeBeach: nextFreePick(settings.freeBeach, id, now) });
    }
    toggleSaved(id, info);
    return true;
  }, [saved, isPro, toggleSaved, settings.freeBeach, updateSettings]);
}
