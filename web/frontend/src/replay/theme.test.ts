import { describe, expect, it } from 'vitest';
import { isLightTheme } from './theme';

describe('isLightTheme', () => {
  it("follows the reader's choice, and the OS in Auto", () => {
    expect(isLightTheme('light', false)).toBe(true);
    expect(isLightTheme('dark', true)).toBe(false);
    expect(isLightTheme('system', true)).toBe(true);
    expect(isLightTheme('system', false)).toBe(false);
  });
});
