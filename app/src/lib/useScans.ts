// The scans saved on this phone, reloaded whenever the screen comes into view
// (so a value appears as soon as you come back from identifying a find).

import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import type { SavedScan } from './scanner/types';
import { loadScans } from './storage';

export function useScans(): SavedScan[] {
  const [scans, setScans] = useState<SavedScan[]>([]);
  useFocusEffect(useCallback(() => {
    let cancelled = false;
    loadScans().then((s) => !cancelled && setScans(s)).catch(() => {});
    return () => { cancelled = true; };
  }, []));
  return scans;
}
