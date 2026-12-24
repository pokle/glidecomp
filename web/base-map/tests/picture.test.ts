import { describe, expect, test } from 'bun:test';
import Pbf from 'pbf';
import { frameFor } from '../src/frame';
import { halve, paintMapPicture, type Pixels } from '../src/picture';
import type { BaseMapSource } from '../src/tiles';

const frame = frameFor({ south: -36.4, west: 147.7, north: -36, east: 148.2 });

const empty: BaseMapSource = {
  maxTerrainZoom: 15,
  maxVectorZoom: 11,
  terrain: async () => null,
  vector: async () => null,
};

const at = (p: Pixels, x: number, y: number) => [...p.data.subarray((y * p.width + x) * 4, (y * p.width + x) * 4 + 4)];

/** A vector tile holding one water feature of these square lakes, in tile
 * units of 4096: [left, top, size]. Clockwise, as an outer ring is wound. */
function lakesTile(lakes: Array<[number, number, number]>): Uint8Array {
  const zigzag = (n: number) => (n << 1) ^ (n >> 31);
  const geometry: number[] = [];
  let cx = 0;
  let cy = 0;
  const to = (x: number, y: number) => {
    geometry.push(zigzag(x - cx), zigzag(y - cy));
    cx = x;
    cy = y;
  };
  for (const [x, y, s] of lakes) {
    geometry.push((1 << 3) | 1);
    to(x, y);
    geometry.push((3 << 3) | 2);
    to(x + s, y);
    to(x + s, y + s);
    to(x, y + s);
    geometry.push((1 << 3) | 7);
  }
  const pbf = new Pbf();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeVarintField(15, 2);
    layer.writeStringField(1, 'water');
    layer.writeMessage(2, (__, feature) => {
      feature.writeVarintField(3, 3);
      feature.writePackedVarint(4, geometry);
    }, null);
    layer.writeVarintField(5, 4096);
  }, null);
  return pbf.finish();
}

describe('paintMapPicture', () => {
  test('is the size of its frame, opaque, and plain where there is nothing', async () => {
    const { pixels, towns } = await paintMapPicture(frame, empty);
    expect([pixels.width, pixels.height]).toEqual([frame.width, frame.height]);
    expect(towns).toEqual([]);
    expect(new Set(new Uint32Array(pixels.data.buffer)).size).toBe(1);
    expect(at(pixels, 0, 0)[3]).toBe(255);
  });

  test('paints every lake of a feature that holds several', async () => {
    let asked: [number, number] | undefined;
    const { pixels } = await paintMapPicture(frame, {
      ...empty,
      // One tile, near the middle of the frame, with a lake at its top left
      // and another at its bottom right.
      vector: async (_z, x, y) => {
        asked ??= [x + 2, y + 1];
        return x === asked[0] && y === asked[1] ? lakesTile([[200, 200, 1000], [2800, 2800, 1000]]) : null;
      },
    });
    const ground = at(pixels, 0, 0).join();
    const wet: Array<[number, number]> = [];
    for (let y = 0; y < pixels.height; y += 4) {
      for (let x = 0; x < pixels.width; x += 4) if (at(pixels, x, y).join() !== ground) wet.push([x, y]);
    }
    const mid = [...wet].sort((a, b) => a[1] - b[1]);
    const [top, bottom] = [mid[0], mid.at(-1)!];
    // Two lakes, corner to corner, with dry ground between them.
    expect(bottom[0]).toBeGreaterThan(top[0]);
    const between = [Math.round((top[0] + bottom[0]) / 2), Math.round((top[1] + bottom[1]) / 2)];
    expect(at(pixels, between[0], between[1]).join()).toBe(ground);
    const upper = wet.filter(([, y]) => y < between[1]).length;
    expect(upper / wet.length).toBeCloseTo(0.5, 1);
  });

  test('never keeps its map in the results record’s store', async () => {
    const maps = {
      build: 'x',
      get: () => Promise.reject(new Error('asked')),
      put: () => Promise.reject(new Error('asked')),
    };
    await paintMapPicture(frame, { ...empty, maps });
  });
});

test('halve averages each four pixels into one', () => {
  const data = new Uint8ClampedArray(4 * 2 * 4);
  for (let i = 0; i < 8; i++) data.set([i * 10, 100, 200, 255], i * 4);
  const half = halve({ width: 4, height: 2, data });
  expect([half.width, half.height]).toEqual([2, 1]);
  // Pixels 0, 1, 4 and 5; then 2, 3, 6 and 7.
  expect([...half.data]).toEqual([25, 100, 200, 255, 45, 100, 200, 255]);
});
