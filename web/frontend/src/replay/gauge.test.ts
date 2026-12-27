import { describe, expect, it } from 'vitest';
import { VARIO_MAX } from './flight-scene';
import { gaugeAngle } from './gauge';

describe('gaugeAngle', () => {
  it('sweeps the top half of the dial, left to right', () => {
    expect(gaugeAngle(-VARIO_MAX)).toBeCloseTo(Math.PI);
    expect(gaugeAngle(0)).toBeCloseTo(1.5 * Math.PI);
    expect(gaugeAngle(VARIO_MAX)).toBeCloseTo(2 * Math.PI);
  });

  it('rests at the end beyond the range', () => {
    expect(gaugeAngle(VARIO_MAX * 3)).toBeCloseTo(2 * Math.PI);
    expect(gaugeAngle(-VARIO_MAX * 3)).toBeCloseTo(Math.PI);
  });
});
