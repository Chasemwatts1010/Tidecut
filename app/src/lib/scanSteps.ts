// The steps a scan shows while it runs (see components/ScanProgress).

import { tk } from './i18n';

export const SCAN_STEPS = [
  { at: 0, label: tk('Looking closely at your photos') },
  { at: 6, label: tk('Working out what it is') },
  { at: 16, label: tk('Checking today’s metal prices') },
  { at: 28, label: tk('Comparing recent sales') },
  { at: 42, label: tk('Writing up what we found') },
] as const;

/** The step under way after `seconds`. */
export function scanStep(seconds: number): number {
  let i = 0;
  SCAN_STEPS.forEach((s, n) => { if (seconds >= s.at) i = n; });
  return i;
}
