import { describe, expect, it } from 'vitest';
import type { FlightEvent } from '@glidecomp/engine';
import { findNearestSegmentEvent } from './segment-pick';

const seg = (id: string, startIndex: number, endIndex: number) => ({
  segment: { startIndex, endIndex },
  sourceEvent: { id } as unknown as FlightEvent,
});

describe('findNearestSegmentEvent', () => {
  const candidates = [seg('a', 10, 20), seg('b', 40, 60)];

  it('picks the segment the fix is in', () => {
    expect(findNearestSegmentEvent(45, candidates)).toBe(candidates[1].sourceEvent);
  });

  it('else the segment with the nearest end', () => {
    expect(findNearestSegmentEvent(25, candidates)).toBe(candidates[0].sourceEvent);
    expect(findNearestSegmentEvent(35, candidates)).toBe(candidates[1].sourceEvent);
  });

  it('is null with nothing to pick', () => {
    expect(findNearestSegmentEvent(5, [])).toBeNull();
  });
});
