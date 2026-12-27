// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { describe, expect, it } from 'vitest';
import { resolveToggleInitialState, toggleUrlParamValue } from './analysis-feature-toggles';

describe('resolveToggleInitialState', () => {
  it('treats on-by-default toggles as on unless explicitly 0', () => {
    expect(resolveToggleInitialState(null, true)).toBe(true);
    expect(resolveToggleInitialState('1', true)).toBe(true);
    expect(resolveToggleInitialState('0', true)).toBe(false);
  });

  it('treats off-by-default toggles as off unless explicitly 1', () => {
    expect(resolveToggleInitialState(null, false)).toBe(false);
    expect(resolveToggleInitialState('0', false)).toBe(false);
    expect(resolveToggleInitialState('1', false)).toBe(true);
  });
});

describe('toggleUrlParamValue', () => {
  it('omits the param when returning to the default state', () => {
    expect(toggleUrlParamValue(true, true)).toBeNull();
    expect(toggleUrlParamValue(false, true)).toBe('0');
    expect(toggleUrlParamValue(false, false)).toBeNull();
    expect(toggleUrlParamValue(true, false)).toBe('1');
  });
});
