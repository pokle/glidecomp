import { describe, expect, it } from 'vitest';
import { nextWidthPreset } from './sidebar';

describe('nextWidthPreset', () => {
  it('steps a click down through half, a third and closed, then back to half', () => {
    expect(nextWidthPreset(0.8)).toBe(1 / 2);
    expect(nextWidthPreset(0.5)).toBe(1 / 3);
    expect(nextWidthPreset(1 / 3)).toBe(0);
    expect(nextWidthPreset(0)).toBe(1 / 2);
  });

  it('counts a width within 0.03 of a preset as on it', () => {
    expect(nextWidthPreset(0.52)).toBe(1 / 3);
    expect(nextWidthPreset(0.54)).toBe(1 / 2);
    expect(nextWidthPreset(0.02)).toBe(1 / 2);
  });
});
