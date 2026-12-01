// Save / unsave a beach. Free users can save one; saving another opens the paywall.

import { useCallback } from 'react';

import { useAppState } from '../AppState';
import type { SavedBeachInfo } from '../storage';
import { openPaywall } from './openPaywall';
import { canSaveAnother } from './plan';
import { usePro } from './ProContext';

/** Returns false if the paywall opened instead of saving. */
export function useSaveBeach(): (id: string, info?: SavedBeachInfo) => boolean {
  const { saved, toggleSaved } = useAppState();
  const { isPro } = usePro();
  return useCallback((id: string, info?: SavedBeachInfo) => {
    if (!saved.includes(id) && !canSaveAnother(isPro, saved.length)) {
      openPaywall('beaches');
      return false;
    }
    toggleSaved(id, info);
    return true;
  }, [saved, isPro, toggleSaved]);
}
