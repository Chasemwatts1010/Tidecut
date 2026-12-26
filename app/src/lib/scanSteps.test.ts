import { SCAN_STEPS, scanStep } from './scanSteps';

describe('scan progress', () => {
  it('advances through the steps and stays on the last', () => {
    expect(scanStep(0)).toBe(0);
    expect(scanStep(7)).toBe(1);
    expect(scanStep(20)).toBe(2);
    expect(scanStep(500)).toBe(SCAN_STEPS.length - 1);
  });
});
