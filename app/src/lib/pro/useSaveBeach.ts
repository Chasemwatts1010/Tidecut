// Save / unsave a beach. Free users can save one; saving another opens the paywall.

import { useCallback } from 'react';

import { useAppState } from '../AppState';
import { openPaywall } from './openPaywall';
import { canSaveAnother } from './plan';
import { usePro } from './ProContext';

export function useSaveBeach(): (id: string) => void {
  const { saved, toggleSaved } = useAppState();
  const { isPro } = usePro();
  return useCallback((id: string) => {
    if (!saved.includes(id) && !canSaveAnother(isPro, saved.length)) {
      openPaywall('beaches');
      return;
    }
    toggleSaved(id);
  }, [saved, isPro, toggleSaved]);
}
