// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { describe, expect, it } from 'vitest';
import { signedFigure } from './readout';

describe('signedFigure', () => {
  it('prints a loss with a true minus, the same width as the plus', () => {
    expect(signedFigure('-1.4')).toBe('−1.4');
    expect(signedFigure('-787')).toBe('−787');
  });

  it('keeps the plus on a gain', () => {
    expect(signedFigure('+2.4')).toBe('+2.4');
  });

  it('gives a reading that rounds to zero no sign', () => {
    expect(signedFigure('-0.0')).toBe('0.0');
    expect(signedFigure('+0.0')).toBe('0.0');
    expect(signedFigure('-0')).toBe('0');
    expect(signedFigure('0.0')).toBe('0.0');
  });

  it('leaves an unsigned figure alone', () => {
    expect(signedFigure('1656')).toBe('1656');
    expect(signedFigure('10.1')).toBe('10.1');
  });
});
