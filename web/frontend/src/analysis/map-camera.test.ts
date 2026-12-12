import { describe, expect, it } from 'vitest';
import type { IGCFix } from '@glidecomp/engine';
import { trackBearingAt } from './map-camera';

/** A track flying north for `northS` seconds, then east, one fix every `stepS` seconds. */
function track(stepS: number, northS: number, totalS: number): IGCFix[] {
  const fixes = [];
  let lat = -36;
  let lon = 147;
  for (let t = 0; t <= totalS; t += stepS) {
    fixes.push({ time: new Date(t * 1000), latitude: lat, longitude: lon, gnssAltitude: 1000 } as IGCFix);
    if (t < northS) lat += 0.0001 * stepS;
    else lon += 0.0001 * stepS;
  }
  return fixes;
}

describe('trackBearingAt', () => {
  it('reads the heading 20 seconds ahead, whatever the logging interval', () => {
    // Fifteen seconds before the turn: 20 s on, the glider is already heading east.
    const oneSecond = track(1, 60, 120);
    const fiveSeconds = track(5, 60, 120);
    expect(trackBearingAt(oneSecond, 45)).toBeCloseTo(trackBearingAt(fiveSeconds, 9), 0);
    expect(trackBearingAt(oneSecond, 0)).toBeCloseTo(0, 0);
  });

  it('looks back a step at the end of the track', () => {
    const fixes = track(1, 60, 120);
    expect(trackBearingAt(fixes, fixes.length - 1)).toBeCloseTo(90, 0);
  });

  it('is 0 for a single fix', () => {
    expect(trackBearingAt(track(1, 0, 0), 0)).toBe(0);
  });
});
