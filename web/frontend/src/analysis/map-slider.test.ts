import { describe, expect, it } from 'vitest';
import { sliderKeyValue } from './map-slider';

const RANGE = { min: 0, max: 100, step: 1, page: 10 };

describe('sliderKeyValue', () => {
  it('moves a step on the arrows, either way', () => {
    expect(sliderKeyValue('ArrowRight', 50, RANGE)).toBe(51);
    expect(sliderKeyValue('ArrowUp', 50, RANGE)).toBe(51);
    expect(sliderKeyValue('ArrowLeft', 50, RANGE)).toBe(49);
    expect(sliderKeyValue('ArrowDown', 50, RANGE)).toBe(49);
  });

  it('moves a page on Page Up and Page Down', () => {
    expect(sliderKeyValue('PageUp', 50, RANGE)).toBe(60);
    expect(sliderKeyValue('PageDown', 50, RANGE)).toBe(40);
  });

  it('goes to the ends on Home and End', () => {
    expect(sliderKeyValue('Home', 50, RANGE)).toBe(0);
    expect(sliderKeyValue('End', 50, RANGE)).toBe(100);
  });

  it('stops at the ends', () => {
    expect(sliderKeyValue('PageUp', 95, RANGE)).toBe(100);
    expect(sliderKeyValue('ArrowLeft', 0, RANGE)).toBe(0);
  });

  it('leaves other keys to the page', () => {
    expect(sliderKeyValue('Tab', 50, RANGE)).toBeNull();
    expect(sliderKeyValue('a', 50, RANGE)).toBeNull();
  });
});
