// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCameraSaver } from './camera-saver';

describe('createCameraSaver', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('saves once, after the last move settles', () => {
    const save = vi.fn();
    const saver = createCameraSaver(save, { enabled: true, delayMs: 5000 });
    saver.moved();
    vi.advanceTimersByTime(4000);
    saver.moved();
    vi.advanceTimersByTime(4000);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('flush saves a pending camera at once, and only once', () => {
    const save = vi.fn();
    const saver = createCameraSaver(save, { enabled: true, delayMs: 5000 });
    saver.moved();
    saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    saver.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('never saves when off', () => {
    const save = vi.fn();
    const saver = createCameraSaver(save, { enabled: false, delayMs: 5000 });
    saver.moved();
    vi.advanceTimersByTime(10_000);
    saver.flush();
    expect(save).not.toHaveBeenCalled();
  });
});
