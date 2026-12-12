// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { describe, expect, it } from 'vitest';
import type { TrackManifest } from '@glidecomp/engine';
import { fmtGlide, nextTurnpointTarget, signedFigure } from './readout';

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

describe('fmtGlide', () => {
  it('prints the glide ratio, a dash when not flying and ∞ when level or climbing', () => {
    expect(fmtGlide(10, -1)).toBe('10.0');
    expect(fmtGlide(0.5, -1)).toBe('—');
    expect(fmtGlide(10, 0)).toBe('∞');
    expect(fmtGlide(50, -1)).toBe('∞');
  });
});

describe('nextTurnpointTarget', () => {
  const frame = { latOfZ: (z: number) => -z, lonOfX: (x: number) => x };
  const manifest = {
    task: {
      sssIndex: 1,
      turnpoints: [
        { name: 'TO', lat: 0, lon: 0, alt: 1000 },
        { name: 'SSS', lat: 1, lon: 1, alt: 900 },
        { name: '', lat: 2, lon: 2, alt: 800 },
        { name: 'Goal', lat: 3, lon: 3 },
      ],
      optimizedPath: [undefined, undefined, { x: 5, z: -6 }],
    },
    pilots: [{ reached: [{ tp: 1, t: 100 }, { tp: 2, t: 200 }] }],
  } as unknown as Pick<TrackManifest, 'task' | 'pilots'>;

  it('aims at the start before anything is reached', () => {
    expect(nextTurnpointTarget(manifest, frame, 0, 50)).toEqual({ name: 'SSS', lat: 1, lon: 1, altitude: 900 });
  });

  it('then the turnpoint after the last one reached, on the optimised line', () => {
    expect(nextTurnpointTarget(manifest, frame, 0, 150)).toEqual({ name: 'TP3', lat: 6, lon: 5, altitude: 800 });
  });

  it('is null for a turnpoint with no altitude, or past the last', () => {
    expect(nextTurnpointTarget(manifest, frame, 0, 250)).toBeNull();
  });
});
