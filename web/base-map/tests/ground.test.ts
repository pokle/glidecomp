import { describe, expect, test } from 'bun:test';
import { groundOf } from '../src/ground';

const tp = (lat: number, lon: number, radius = 1000) => ({ radius, waypoint: { lat, lon } });
const task = (reach: [number, number, number, number] | null = null) => ({
  turnpoints: [tp(-36.2, 147.9), tp(-36.3, 148), tp(-36.2, 148.1)],
  reach,
});

describe('groundOf', () => {
  test('is the routes and the flights', () => {
    const routes = groundOf([task()])!;
    expect(routes.south).toBeCloseTo(-36.309, 3);
    expect(routes.north).toBeCloseTo(-36.191, 3);
    const flown = groundOf([task([-37, 147, -36, 149])])!;
    expect(flown).toEqual({ south: -37, west: 147, north: -36, east: 149 });
  });

  test('takes in the waypoints only without a route, or when asked', () => {
    const far = [{ lat: -34, lon: 146 }];
    expect(groundOf([task()], far)!.north).toBeLessThan(-36);
    expect(groundOf([], far)).toEqual({ south: -34, north: -34, west: 146, east: 146 });
    expect(groundOf([task()], far, true)!.north).toBe(-34);
    expect(groundOf([])).toBeNull();
  });

  test('leaves out a place typed wrongly on the other side of the world', () => {
    const slip = task();
    slip.turnpoints[1].waypoint.lat = 36.3;
    expect(groundOf([slip])!.north).toBeLessThan(-36);
  });

  test('a start drawn as a circle round a country says nothing', () => {
    const wide = { turnpoints: [tp(-36.2, 147.9), tp(-36.3, 148, 400_000)], reach: null };
    expect(groundOf([wide])!.west).toBeGreaterThan(147);
  });
});
