import { describe, expect, it } from 'bun:test';
import { compassPoint } from '../src/compass';

describe('compassPoint', () => {
  it('names the 16 points', () => {
    expect(compassPoint(0)).toBe('N');
    expect(compassPoint(45)).toBe('NE');
    expect(compassPoint(90)).toBe('E');
    expect(compassPoint(180)).toBe('S');
    expect(compassPoint(270)).toBe('W');
    expect(compassPoint(337.5)).toBe('NNW');
  });

  it('wraps past 360 and below 0', () => {
    expect(compassPoint(359)).toBe('N');
    expect(compassPoint(360)).toBe('N');
    expect(compassPoint(-90)).toBe('W');
  });
});
