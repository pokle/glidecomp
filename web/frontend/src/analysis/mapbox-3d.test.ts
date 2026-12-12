import { describe, expect, it } from 'vitest';
import type { Threebox, ThreeboxLine } from 'threebox-plugin';
import { addOverlayLine } from './mapbox-3d';

describe('addOverlayLine', () => {
  it('draws the line over the terrain, and adds it to the scene', () => {
    const added: unknown[] = [];
    const line = { material: { depthTest: true } } as unknown as ThreeboxLine;
    const tb = { line: () => line, add: (o: unknown) => added.push(o) } as unknown as Threebox;
    expect(addOverlayLine(tb, { geometry: [[147, -36, 1000], [147, -36, 1030]] })).toBe(line);
    expect(line.material.depthTest).toBe(false);
    expect(added).toEqual([line]);
  });
});
