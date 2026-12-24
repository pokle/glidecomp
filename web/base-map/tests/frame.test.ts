import { describe, expect, test } from 'bun:test';
import { boundsOf, cylinderBounds, frameFor, frameHolds, frameServes, project, unionBounds, viewOf, type Bounds } from '../src/frame';

const CORRYONG: Bounds = { south: -36.4, west: 147.6, north: -35.9, east: 148.2 };

describe('frameFor', () => {
  test('holds what it is for, whatever shape that is', () => {
    const shapes: Bounds[] = [
      CORRYONG,
      { south: -36.4, west: 147.9, north: -35.4, east: 147.91 },
      { south: -36.2, west: 146, north: -36.19, east: 149 },
      { south: 45.8, west: 6.2, north: 45.8, east: 6.2 },
    ];
    for (const bounds of shapes) {
      const frame = frameFor(bounds);
      expect(frameHolds(frame, viewOf(frame, bounds))).toBe(true);
      expect(frameServes(frame, bounds)).toBe(true);
      expect(frame.width % 2).toBe(0);
      expect(frame.height % 2).toBe(0);
      expect(Math.max(frame.width, frame.height)).toBeLessThanOrEqual(1602);
      expect(frame.width * frame.height).toBeLessThanOrEqual(1_610_000);
      // Room to fill a box twice as wide as high, and one taller than wide.
      const v = viewOf(frame, bounds);
      expect(frame.width).toBeGreaterThanOrEqual(v.height * 2 - 2);
      expect(frame.height).toBeGreaterThanOrEqual(v.width / 0.8 - 2);
    }
  });

  test('never shows less than nine kilometres', () => {
    const frame = frameFor({ south: -36, west: 148, north: -36, east: 148 });
    expect(frame.width * frame.metresPerUnit).toBeGreaterThanOrEqual(8999);
  });
});

describe('project', () => {
  test('puts north up, east right, and the middle in the middle', () => {
    const frame = frameFor(CORRYONG);
    const mid = project(frame, frame.lat0, frame.lon0);
    expect(mid).toEqual({ x: frame.width / 2, y: frame.height / 2 });
    const ne = project(frame, frame.lat0 + 0.1, frame.lon0 + 0.1);
    expect(ne.x).toBeGreaterThan(mid.x);
    expect(ne.y).toBeLessThan(mid.y);
    // A tenth of a degree of latitude is about 11.1 km.
    expect((mid.y - ne.y) * frame.metresPerUnit).toBeCloseTo(11_100, -2);
  });
});

describe('frameServes', () => {
  const frame = frameFor(CORRYONG);

  test('a turnpoint moved a little costs nothing', () => {
    expect(frameServes(frame, { ...CORRYONG, north: -35.899 })).toBe(true);
  });

  test('ground that has left the picture needs another', () => {
    expect(frameServes(frame, { ...CORRYONG, east: 150 })).toBe(false);
  });

  test('a picture of far more ground than is used needs another', () => {
    expect(frameServes(frame, { south: -36.2, west: 147.85, north: -36.1, east: 147.95 })).toBe(false);
  });
});

describe('bounds', () => {
  test('of nothing is nothing, and what is not a number is left out', () => {
    expect(boundsOf([])).toBeNull();
    expect(boundsOf([{ lat: NaN, lon: 3 }])).toBeNull();
    expect(unionBounds(null, undefined)).toBeNull();
    expect(unionBounds(CORRYONG, null)).toEqual(CORRYONG);
  });

  test('a cylinder is as wide as it is high, in metres', () => {
    const b = cylinderBounds({ lat: -36, lon: 148 }, 1000);
    expect(b.north - b.south).toBeCloseTo(0.018, 3);
    expect(b.east - b.west).toBeCloseTo(0.0222, 3);
  });
});
