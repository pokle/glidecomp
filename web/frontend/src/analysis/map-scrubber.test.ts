import { describe, expect, it } from 'vitest';
import type { IGCFix } from '@glidecomp/engine';
import type { LoadedTrack } from './map-provider';
import type { TrackStanding } from './field-scores';
import { alignTracks, getRankColor, nearestFixIndexAt } from './map-scrubber';

const fix = (s: number) => ({ time: new Date(s * 1000), latitude: 0, longitude: 0, gnssAltitude: 0 }) as IGCFix;

describe('getRankColor', () => {
  it('runs from orange for the leader to grey for last', () => {
    expect(getRankColor(1, 5)).toBe('#ff8c00');
    expect(getRankColor(5, 5)).toBe('#888888');
    expect(getRankColor(1, 1)).toBe('#ff8c00');
  });
});

describe('nearestFixIndexAt', () => {
  it('finds the fix closest in time, the first of a tie', () => {
    const fixes = [fix(0), fix(10), fix(20)];
    expect(nearestFixIndexAt(fixes, 14_000)).toBe(1);
    expect(nearestFixIndexAt(fixes, 15_000)).toBe(1);
    expect(nearestFixIndexAt(fixes, 99_000)).toBe(2);
    expect(nearestFixIndexAt([], 0)).toBe(0);
  });
});

describe('alignTracks', () => {
  const track = (filename: string, startS?: number) => ({
    filename,
    fixes: [fix(0), fix(100)],
    events: startS === undefined ? [] : [{ type: 'start_reaching', time: new Date(startS * 1000) }],
  }) as unknown as LoadedTrack;

  it("starts each track at the scorer's start, else its own start event, else its first fix", () => {
    const standings = [{ trackKey: 'a', sssTime: 30_000 }] as TrackStanding[];
    const [a, b, c] = alignTracks([track('a', 20), track('b', 20), track('c')], standings);
    expect([a.startTime, a.duration]).toEqual([30_000, 70_000]);
    expect([b.startTime, b.duration]).toEqual([20_000, 80_000]);
    expect([c.startTime, c.duration, c.trackIndex]).toEqual([0, 100_000, 2]);
  });
});
