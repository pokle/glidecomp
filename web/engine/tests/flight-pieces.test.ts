import { describe, it, expect } from 'bun:test';
import { readdirSync } from 'node:fs';
import { detectFlight } from '../src/event-detector';
import { cutFlight, type FlightPiece } from '../src/flight-pieces';
import { fixAltitude, parseIGC, type IGCFix } from '../src/igc-parser';

const COMP = `${import.meta.dir}/../../samples/comps/corryong-cup-2026-open-t1`;
const read = async (file: string) => parseIGC(await Bun.file(`${COMP}/${file}`).text()).fixes;
const durand = await read('durand_45515_050126.igc');

const kinds = (pieces: FlightPiece[]) => {
  const count: Record<string, number> = {};
  for (const { kind } of pieces) count[kind] = (count[kind] ?? 0) + 1;
  return count;
};

/** Each piece starts where the one before it ends, from the first fix to the last. */
function expectEndToEnd(pieces: FlightPiece[], fixes: IGCFix[]) {
  let reached = 0;
  for (const { from, to } of pieces) {
    expect(from).toBe(reached);
    expect(to).toBeGreaterThan(from);
    reached = to;
  }
  expect(reached).toBe(fixes.length - 1);
}

describe('cutFlight', () => {
  it('cuts every track of a task end to end, and keeps every climb and glide', async () => {
    const files = readdirSync(COMP).filter((f) => f.endsWith('.igc'));
    expect(files.length).toBeGreaterThan(20);
    for (const file of files) {
      const fixes = await read(file);
      if (fixes.length < 2) continue;
      const { pieces } = cutFlight(fixes);
      expectEndToEnd(pieces, fixes);
      const { climbs, glides } = detectFlight(fixes).segments;
      expect(pieces.filter((p) => 'climb' in p)).toHaveLength(climbs.length);
      expect(pieces.filter((p) => 'glide' in p)).toHaveLength(glides.length);
    }
  });

  it('tells a circling climb from a straight one, and a glide from circling down', () => {
    const { pieces, circlesShown } = cutFlight(durand);
    expect(circlesShown).toBe(true);
    expect(kinds(pieces)).toMatchObject({
      climb: 15,
      'straight-climb': 7,
      'short-climb': 22,
      glide: 18,
      circling: 7,
    });
    // Each climb goes up, whichever way it was flown.
    for (const p of pieces) {
      if (!('climb' in p)) continue;
      expect(fixAltitude(durand[p.to]!)).toBeGreaterThan(fixAltitude(durand[p.from]!));
    }
  });

  it('says nothing of circles from a logger too slow to show one', () => {
    const slow = durand.filter((_, i) => i % 10 === 0);
    const { pieces, circlesShown } = cutFlight(slow);
    expect(circlesShown).toBe(false);
    expect(Object.keys(kinds(pieces)).sort()).toEqual(['climb', 'glide', 'rest', 'short-climb']);
    expectEndToEnd(pieces, slow);
  });

  it("takes the reader's own detection settings", () => {
    const { pieces } = cutFlight(durand, { thermal: { minThermalDuration: 60 } });
    expect(kinds(pieces)['short-climb']).toBeUndefined();
    expectEndToEnd(pieces, durand);
  });

  it('leaves a track with no flight in it whole', () => {
    const still = durand.slice(0, 3).map((f) => ({ ...f, latitude: 0, longitude: 0 }));
    expect(cutFlight(still).pieces).toEqual([{ kind: 'rest', from: 0, to: 2 }]);
  });
});
