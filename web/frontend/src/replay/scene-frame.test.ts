import { describe, expect, it } from 'vitest';
import { metresPerDegree } from '@glidecomp/engine';
import { sceneFrame } from './scene-frame';

describe('sceneFrame', () => {
  const lat0 = -36.2;
  const lon0 = 147.9;
  const frame = sceneFrame({ origin: { lat0, lon0 }, ...metresPerDegree(lat0) });

  it('puts the origin at 0, east at +x and north at −z', () => {
    expect(frame.toX(lon0)).toBe(0);
    expect(frame.toZ(lat0)).toBe(0);
    expect(frame.toX(lon0 + 0.01)).toBeGreaterThan(0);
    expect(frame.toZ(lat0 + 0.01)).toBeLessThan(0);
  });

  it('takes a point there and back', () => {
    const x = frame.toX(148.05);
    const z = frame.toZ(-36.4);
    expect(frame.lonOfX(x)).toBeCloseTo(148.05, 10);
    expect(frame.latOfZ(z)).toBeCloseTo(-36.4, 10);
  });
});
