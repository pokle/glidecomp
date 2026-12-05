import { describe, it, expect } from 'bun:test';
import {
  percentile,
  median,
  mean,
  rankWithTies,
  spearman,
  circularMeanWind,
  spearmanNoiseFloor,
  correlationVerdict,
  roundPercentagesToHundred,
  MIN_CORRELATION_N,
} from '../src/analysis';
import {
  combineWindEstimates,
  pearson,
  SPEARMAN_EXACT_MAX_N,
  SPEARMAN_TIE_EXACT_MAX_N,
  UNREACHABLE_NOISE_FLOOR,
  spearmanExactCriticalNumerator,
  spearmanNoiseFloorFor,
} from '../src/analysis/stats';

describe('percentile', () => {
  it('interpolates linearly on a sorted array', () => {
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4], 0)).toBe(1);
    expect(percentile([1, 2, 3, 4], 100)).toBe(4);
    expect(percentile([1, 2, 3, 4], 10)).toBeCloseTo(1.3, 10);
  });

  it('handles empty and single-element arrays', () => {
    expect(percentile([], 50)).toBeNaN();
    expect(percentile([7], 90)).toBe(7);
  });
});

describe('median / mean', () => {
  it('median of unsorted input', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it('mean', () => {
    expect(mean([1, 2, 3])).toBe(2);
    expect(mean([])).toBeNaN();
  });
});

describe('rankWithTies', () => {
  it('assigns average ranks to ties', () => {
    expect(rankWithTies([10, 20, 20, 30])).toEqual([1, 2.5, 2.5, 4]);
  });

  it('ranks a strictly increasing series 1..n', () => {
    expect(rankWithTies([5, 10, 15])).toEqual([1, 2, 3]);
  });

  it('all-equal series gets the shared average rank', () => {
    expect(rankWithTies([7, 7, 7])).toEqual([2, 2, 2]);
  });
});

describe('pearson', () => {
  it('is ±1 for exact linear relations', () => {
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 10);
    expect(pearson([1, 2, 3], [6, 4, 2])).toBeCloseTo(-1, 10);
  });

  it('matches a hand-computed case', () => {
    // deviations a: [-1,0,1], b: [-1,1,0] → Σab = 1, Σa² = Σb² = 2 → r = 1/2.
    expect(pearson([1, 2, 3], [1, 3, 2])).toBeCloseTo(0.5, 10);
  });

  it('is NaN for n < 2 or a constant series', () => {
    expect(pearson([1], [2])).toBeNaN();
    expect(pearson([3, 3, 3], [1, 2, 3])).toBeNaN();
  });
});

describe('spearman', () => {
  it('is 1 for a monotonic increasing relation', () => {
    expect(spearman([1, 2, 3, 4, 5], [10, 20, 30, 40, 50])).toBeCloseTo(1, 10);
  });

  it('is -1 for a monotonic decreasing relation', () => {
    expect(spearman([1, 2, 3, 4, 5], [50, 40, 30, 20, 10])).toBeCloseTo(-1, 10);
  });

  it('matches a hand-computed non-monotonic case', () => {
    // ranks a: [1,2,3,4], ranks b: [2,1,4,3] → d = [-1,1,-1,1], Σd² = 4
    // ρ = 1 − 6·4 / (4·15) = 0.6
    expect(spearman([10, 20, 30, 40], [5, 3, 9, 7])).toBeCloseTo(0.6, 10);
  });

  it('handles ties via average ranks', () => {
    const rho = spearman([1, 2, 2, 3], [1, 2, 3, 4]);
    expect(isFinite(rho)).toBe(true);
    expect(rho).toBeGreaterThan(0.8);
  });

  it('is NaN for n < 3', () => {
    expect(spearman([1, 2], [3, 4])).toBeNaN();
  });

  it('is NaN when a series is constant', () => {
    expect(spearman([5, 5, 5, 5], [1, 2, 3, 4])).toBeNaN();
  });
});

describe('circularMeanWind', () => {
  it('averages across the 0°/360° wrap', () => {
    const w = circularMeanWind([
      { speed: 5, direction: 350 },
      { speed: 5, direction: 10 },
    ]);
    expect(w).not.toBeNull();
    expect(w!.n).toBe(2);
    // Symmetric about north: direction 0, speed 5·cos(10°).
    expect(Math.min(w!.direction, 360 - w!.direction)).toBeCloseTo(0, 6);
    expect(w!.speed).toBeCloseTo(5 * Math.cos((10 * Math.PI) / 180), 6);
  });

  it('lets opposing estimates cancel', () => {
    const w = circularMeanWind([
      { speed: 5, direction: 0 },
      { speed: 5, direction: 180 },
    ]);
    expect(w!.speed).toBeCloseTo(0, 6);
  });

  it('returns null for no samples', () => {
    expect(circularMeanWind([])).toBeNull();
  });
});

describe('combineWindEstimates', () => {
  it('takes the median magnitude but the vector-mean direction', () => {
    // Directions scatter ±60° about north: the vector mean's LENGTH collapses
    // (5·cos 60° = 2.5) but the median magnitude holds the measured 5 m/s.
    const samples = [
      { speed: 5, direction: 300 },
      { speed: 5, direction: 0 },
      { speed: 5, direction: 60 },
    ];
    const w = combineWindEstimates(samples)!;
    expect(w.speed).toBeCloseTo(5, 6);
    expect(Math.min(w.direction, 360 - w.direction)).toBeCloseTo(0, 6);
    expect(w.n).toBe(3);
    // …and the vector mean is what it is: consistency, not strength.
    expect(circularMeanWind(samples)!.speed).toBeLessThan(4);
  });

  it('agrees with the vector mean when every estimate agrees', () => {
    const samples = [
      { speed: 4, direction: 90 },
      { speed: 4, direction: 90 },
    ];
    const w = combineWindEstimates(samples)!;
    expect(w.speed).toBeCloseTo(4, 6);
    expect(w.direction).toBeCloseTo(90, 6);
  });

  it('returns null for no samples', () => {
    expect(combineWindEstimates([])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The noise floor: exact for small n, derived here a second time
// ---------------------------------------------------------------------------

/**
 * The null distribution of Spearman's ρ with no ties, by walking every one
 * of the n! permutations: counts[S] is how many have Σd² = S. This is the
 * definition, with nothing clever in it.
 */
function sumD2CountsByEnumeration(n: number): number[] {
  const max = (n * (n * n - 1)) / 3;
  const counts = new Array<number>(max + 1).fill(0);
  const used = new Array<boolean>(n).fill(false);
  const walk = (pos: number, s: number): void => {
    if (pos === n) {
      counts[s]++;
      return;
    }
    for (let v = 0; v < n; v++) {
      if (used[v]) continue;
      used[v] = true;
      walk(pos + 1, s + (pos - v) * (pos - v));
      used[v] = false;
    }
  };
  walk(0, 0);
  return counts;
}

/**
 * The same counts without the walk, so it reaches n the walk cannot in a
 * unit test: f[mask][s] is the number of ways to put the ranks in `mask` on
 * the first popcount(mask) positions with a partial Σd² of s. Exact in a
 * double while n! < 2⁵³ (n ≤ 18).
 */
function sumD2CountsBySubsets(n: number): number[] {
  const max = (n * (n * n - 1)) / 3;
  let layer = new Map<number, Float64Array>();
  const start = new Float64Array(max + 1);
  start[0] = 1;
  layer.set(0, start);
  for (let pos = 0; pos < n; pos++) {
    const next = new Map<number, Float64Array>();
    for (const [mask, ways] of layer) {
      for (let v = 0; v < n; v++) {
        if (mask & (1 << v)) continue;
        const d2 = (pos - v) * (pos - v);
        let out = next.get(mask | (1 << v));
        if (!out) next.set(mask | (1 << v), (out = new Float64Array(max + 1)));
        for (let s = 0; s + d2 <= max; s++) if (ways[s] !== 0) out[s + d2] += ways[s];
      }
    }
    layer = next;
  }
  return Array.from(layer.get((1 << n) - 1)!);
}

const factorial = (n: number): number => (n <= 1 ? 1 : n * factorial(n - 1));

/**
 * The critical point from a null distribution: the largest ATTAINABLE Σd² = s
 * with 2·P(Σd² ≤ s) ≤ 0.05, or null when not even a perfect order is that
 * rare. The two tails are mirror images (reversing an order maps S to
 * max − S), so the two-tailed chance of |ρ| at least this large is twice the
 * lower tail. The comparison is in whole numbers: 40·count ≤ n!.
 */
function criticalSumD2(counts: number[]): number | null {
  const total = counts.reduce((a, c) => a + c, 0);
  let cumulative = 0;
  let critical: number | null = null;
  for (let s = 0; s * 2 < counts.length - 1; s++) {
    if (counts[s] === 0) continue;
    cumulative += counts[s];
    if (40 * cumulative <= total) critical = s;
    else break;
  }
  return critical;
}

/** The floor a critical Σd² stands for, as ρ = 1 − 6Σd² / (n(n² − 1)). */
const rhoAt = (n: number, sumD2: number): number => 1 - (6 * sumD2) / (n * (n * n - 1));

/** An order of 0..n−1 with Σd² = target against 0..n−1, or null if none. */
function findOrder(n: number, target: number): number[] | null {
  const order: number[] = [];
  const used = new Array<boolean>(n).fill(false);
  const walk = (s: number): boolean => {
    if (s > target) return false;
    if (order.length === n) return s === target;
    for (let v = 0; v < n; v++) {
      if (used[v]) continue;
      used[v] = true;
      order.push(v);
      if (walk(s + (order.length - 1 - v) ** 2)) return true;
      order.pop();
      used[v] = false;
    }
    return false;
  };
  return walk(0) ? order : null;
}

/**
 * A tie-free pair of samples whose ranks differ by exactly Σd² = target. The
 * order is a reversed run of k at the front (worth k(k² − 1)/3), then up to
 * seven places searched for the rest, then places left in order.
 */
function samplesWithSumD2(n: number, target: number): { x: number[]; y: number[] } {
  const reversedRun = (k: number) => (k * (k * k - 1)) / 3;
  for (let k = n; k >= 0; k--) {
    if (k === 1 || reversedRun(k) > target) continue;
    const searched = Math.min(7, n - k);
    const middle = findOrder(searched, target - reversedRun(k));
    if (!middle) continue;
    const order = [
      ...Array.from({ length: k }, (_, i) => k - 1 - i),
      ...middle.map((v) => v + k),
      ...Array.from({ length: n - k - searched }, (_, i) => k + searched + i),
    ];
    // Values on scales of their own: only their order may matter.
    return {
      x: order.map((rank) => 40 + rank * 3.7),
      y: order.map((_, i) => 1_000 + i * 0.013),
    };
  }
  throw new Error(`no order of ${n} with Σd² = ${target}`);
}

describe('spearmanNoiseFloor', () => {
  it('gives the figure the reading notes rest on', () => {
    // The legend on the analysis pages (ReadingNotes.tsx) and the CLI footnote
    // (report.ts) both say that with 5 pilots the two orders "must match ...
    // almost exactly". That is this function's 1 at n = 5; change the table
    // and the sentence changes with it. 10 and 30 are the worked examples the
    // field-analysis doc quotes.
    expect(spearmanNoiseFloor(5)).toBe(1);
    expect(spearmanNoiseFloor(10).toFixed(2)).toBe('0.65');
    expect(spearmanNoiseFloor(30).toFixed(2)).toBe('0.36');
  });

  it('has no floor a coefficient can clear below five pairs', () => {
    // A perfect order of 4 turns up in 2 of 24 shuffles, of 3 in 2 of 6.
    expect(criticalSumD2(sumD2CountsByEnumeration(3))).toBeNull();
    expect(criticalSumD2(sumD2CountsByEnumeration(4))).toBeNull();
    expect(sumD2CountsByEnumeration(4)[0] * 2).toBe(2);
    for (const n of [0, 1, 2, 3, 4, Number.NaN]) {
      expect(spearmanNoiseFloor(n)).toBe(UNREACHABLE_NOISE_FLOOR);
    }
    expect(UNREACHABLE_NOISE_FLOOR).toBeGreaterThan(1);
  });

  /**
   * A report is stored as JSON. Infinity and NaN both come back as null, and
   * `0.9 >= null` is true in JavaScript, so the answer for "nothing can
   * pass" has to be a number that survives the round trip.
   */
  it('gives an answer for n < 5 that every reader gets right, after JSON too', () => {
    const stored = JSON.parse(JSON.stringify({ noiseFloor: spearmanNoiseFloor(4) })) as {
      noiseFloor: number;
    };
    expect(stored.noiseFloor).toBe(UNREACHABLE_NOISE_FLOOR);
    // The two ways the code base asks "did it clear the floor?".
    expect(1 >= stored.noiseFloor).toBe(false);
    expect(1 < stored.noiseFloor).toBe(true);
  });

  it('is exact where every permutation can be walked (n = 5..9)', () => {
    const expected: Record<number, number> = { 5: 0, 6: 4, 7: 12, 8: 22, 9: 36 };
    for (let n = 5; n <= 9; n++) {
      const counts = sumD2CountsByEnumeration(n);
      expect(counts.reduce((a, c) => a + c, 0)).toBe(factorial(n));
      const critical = criticalSumD2(counts);
      expect(critical).toBe(expected[n]);
      expect(spearmanNoiseFloor(n)).toBeCloseTo(rhoAt(n, critical!), 12);
    }
    // n = 5: only a perfect order passes (2 of 120), and one swap does not
    // (ρ = 0.9 or better, in either direction: 10 of 120).
    const five = sumD2CountsByEnumeration(5);
    expect(five[0] * 2).toBe(2);
    expect((five[0] + five[2]) * 2).toBe(10);
    expect(spearmanNoiseFloor(5)).toBe(1);
  });

  it('is exact where the subset count reaches (n = 5..14), which agrees with the walk', () => {
    for (let n = 3; n <= 9; n++) {
      expect(sumD2CountsBySubsets(n)).toEqual(sumD2CountsByEnumeration(n));
    }
    for (let n = 5; n <= 14; n++) {
      const critical = criticalSumD2(sumD2CountsBySubsets(n));
      expect(critical).not.toBeNull();
      expect(spearmanNoiseFloor(n)).toBeCloseTo(rhoAt(n, critical!), 12);
    }
  });

  it('pins the rows too slow to derive here (n = 15..18)', () => {
    // From the same two derivations, run once outside the test suite.
    expect(spearmanNoiseFloor(15)).toBeCloseTo(rhoAt(15, 268), 12);
    expect(spearmanNoiseFloor(16)).toBeCloseTo(rhoAt(16, 338), 12);
    expect(spearmanNoiseFloor(17)).toBeCloseTo(rhoAt(17, 418), 12);
    expect(spearmanNoiseFloor(18)).toBeCloseTo(rhoAt(18, 512), 12);
    expect(SPEARMAN_EXACT_MAX_N).toBe(18);
  });

  it('reads as the published two-tailed α = 0.05 values to three decimals', () => {
    const shown = (n: number) => spearmanNoiseFloor(n).toFixed(3);
    expect([5, 6, 7, 8, 9, 10, 11, 12].map(shown)).toEqual([
      '1.000', '0.886', '0.786', '0.738', '0.700', '0.648', '0.618', '0.587',
    ]);
    expect([13, 14, 15, 16, 17, 18].map(shown)).toEqual([
      '0.560', '0.538', '0.521', '0.503', '0.488', '0.472',
    ]);
  });

  /**
   * The floor is the smallest attainable |ρ| that passes, so a coefficient
   * can sit exactly ON it, and `>=` must then say yes. spearman() and the
   * floor do the same arithmetic to the last bit on tie-free ranks; if either
   * changes, a perfect order of five stops passing, and this test says so.
   */
  it('passes a coefficient that sits on the floor, and not the next one down', () => {
    for (let n = 5; n <= SPEARMAN_EXACT_MAX_N; n++) {
      const floor = spearmanNoiseFloor(n);
      const critical = Math.round(((1 - floor) * n * (n * n - 1)) / 6);
      const on = samplesWithSumD2(n, critical);
      expect(spearman(on.x, on.y)).toBe(floor);
      expect(Math.abs(spearman(on.x, on.y)) >= floor).toBe(true);
      // The mirror image, for the other tail.
      expect(spearman(on.x.map((v) => -v), on.y)).toBe(-floor);
      // Σd² is always even without ties: the next attainable value is +2.
      const under = samplesWithSumD2(n, critical + 2);
      expect(spearman(under.x, under.y)).toBeLessThan(floor);
      expect(spearman(under.x, under.y)).toBeCloseTo(rhoAt(n, critical + 2), 12);
    }
  });

  it('hands over to the approximation at 19 without a step that shows', () => {
    // Exact values past the table, from the same derivation: the
    // approximation is a little low, by less than 0.005.
    const exact19 = rhoAt(19, 616);
    const exact20 = rhoAt(20, 736);
    expect(exact19 - spearmanNoiseFloor(19)).toBeGreaterThan(0);
    expect(exact19 - spearmanNoiseFloor(19)).toBeLessThan(0.005);
    expect(exact20 - spearmanNoiseFloor(20)).toBeGreaterThan(0);
    expect(exact20 - spearmanNoiseFloor(20)).toBeLessThan(0.005);
    // The step across the join is no larger than the exact step before it.
    const join = spearmanNoiseFloor(18) - spearmanNoiseFloor(19);
    const before = spearmanNoiseFloor(17) - spearmanNoiseFloor(18);
    expect(join).toBeGreaterThan(0);
    expect(join).toBeLessThanOrEqual(before);
  });

  it('tracks the published values above the table within a few percent', () => {
    // Exact table values: n=20 → 0.447, n=30 → 0.362.
    expect(spearmanNoiseFloor(20)).toBeGreaterThan(0.42);
    expect(spearmanNoiseFloor(20)).toBeLessThan(0.46);
    expect(spearmanNoiseFloor(30)).toBeGreaterThan(0.34);
    expect(spearmanNoiseFloor(30)).toBeLessThan(0.38);
  });

  it('shrinks monotonically with n from 5 up and stays in (0, 1]', () => {
    let prev = 1.01;
    for (let n = 5; n <= 200; n++) {
      const f = spearmanNoiseFloor(n);
      expect(f).toBeGreaterThan(0);
      expect(f).toBeLessThanOrEqual(1);
      expect(f).toBeLessThan(prev);
      prev = f;
    }
  });
});

describe('correlationVerdict', () => {
  it('brands sub-floor coefficients "within noise" whatever their magnitude', () => {
    // |ρ| = 0.55 would read "strong" on thresholds alone, but at n = 10 the
    // floor is ~0.63 — shuffled ranks do this well routinely.
    expect(correlationVerdict(0.55, 10)).toBe('within noise');
    expect(correlationVerdict(0.55, 30)).toBe('strong');
  });
  it('applies the magnitude conventions only above the floor', () => {
    expect(correlationVerdict(0.72, 10)).toBe('strong');
    expect(correlationVerdict(0.4, 30)).toBe('moderate');
    expect(correlationVerdict(0.25, 100)).toBe('weak');
    expect(correlationVerdict(0.15, 100)).toBe('within noise');
  });
  it('small samples stay "n too small" regardless of ρ', () => {
    expect(MIN_CORRELATION_N).toBe(5);
    expect(correlationVerdict(1, 4)).toBe('n too small');
    expect(correlationVerdict(1, 3)).toBe('n too small');
    expect(correlationVerdict(0, 4)).toBe('n too small');
  });

  /**
   * From 5 pilots a verdict is given, and the exact floor decides it. Each
   * pair is the smallest attainable |ρ| that passes and the next one down.
   * The old approximate floor passed the second of every pair but n = 7's.
   */
  it('gives a verdict from n = 5, on the exact floor', () => {
    // n = 5: only a perfect order (2 of 120 orderings).
    expect(correlationVerdict(1, 5)).toBe('strong');
    expect(correlationVerdict(0.9, 5)).toBe('within noise');
    // n = 6: 31/35 = 0.886 passes, 29/35 = 0.829 does not.
    expect(correlationVerdict(spearmanNoiseFloor(6), 6)).toBe('strong');
    expect(correlationVerdict(0.886, 6)).toBe('strong');
    expect(correlationVerdict(0.829, 6)).toBe('within noise');
    // n = 7: 22/28 = 0.786 passes, 21/28 = 0.75 does not.
    expect(correlationVerdict(spearmanNoiseFloor(7), 7)).toBe('strong');
    expect(correlationVerdict(0.786, 7)).toBe('strong');
    expect(correlationVerdict(0.75, 7)).toBe('within noise');
    // n = 8: 62/84 = 0.738 passes, 60/84 = 0.714 does not.
    expect(correlationVerdict(spearmanNoiseFloor(8), 8)).toBe('strong');
    expect(correlationVerdict(0.739, 8)).toBe('strong');
    expect(correlationVerdict(0.714, 8)).toBe('within noise');
  });

  it('judges real samples of five: a perfect order passes, one swap does not', () => {
    const ranks = [1, 2, 3, 4, 5];
    const perfect = spearman([10, 20, 30, 40, 50], ranks);
    expect(correlationVerdict(Math.abs(perfect), 5)).toBe('strong');
    const reversed = spearman([50, 40, 30, 20, 10], ranks);
    expect(correlationVerdict(Math.abs(reversed), 5)).toBe('strong');
    const oneSwap = spearman([10, 30, 20, 40, 50], ranks);
    expect(oneSwap).toBeCloseTo(0.9, 12);
    expect(correlationVerdict(Math.abs(oneSwap), 5)).toBe('within noise');
    // The table assumes no ties. A tied sample of five cannot reach 1.
    const tied = spearman([10, 20, 20, 40, 50], ranks);
    expect(Math.abs(tied)).toBeLessThan(1);
    expect(correlationVerdict(Math.abs(tied), 5)).toBe('within noise');
  });
});

describe('roundPercentagesToHundred', () => {
  it('keeps a three-way split summing to 100 where naive rounding would not', () => {
    // The real Corryong Task 3 (Open) split: independent rounding gives
    // 38 + 23 + 40 = 101.
    expect(roundPercentagesToHundred([37.6, 23.4, 39.0])).toEqual([38, 23, 39]);
    // ...and the 99 case: 33.3 each rounds down three times.
    expect(roundPercentagesToHundred([33.4, 33.3, 33.3])).toEqual([34, 33, 33]);
  });

  it('gives the spare point to the largest remainder', () => {
    expect(roundPercentagesToHundred([50.6, 49.4])).toEqual([51, 49]);
    expect(roundPercentagesToHundred([0.7, 99.3])).toEqual([1, 99]);
  });

  it('passes exact integers through untouched', () => {
    expect(roundPercentagesToHundred([40, 40, 20])).toEqual([40, 40, 20]);
    expect(roundPercentagesToHundred([100, 0, 0])).toEqual([100, 0, 0]);
  });

  it('handles an all-zero split (no airborne time) without inventing a point', () => {
    expect(roundPercentagesToHundred([0, 0, 0])).toEqual([0, 0, 0]);
  });
});

/**
 * A small sample with ties has its own null distribution. The tie-free table
 * says a tied sample of 5 can never pass (it cannot reach |ρ| = 1); the
 * exact count over its own orderings says otherwise.
 */
describe('spearmanNoiseFloorFor: the exact floor of a tied small sample', () => {
  /** Every ordering of `b` against `a`, by brute force over index permutations. */
  function allRhos(a: number[], b: number[]): number[] {
    const out: number[] = [];
    const idx = a.map((_, i) => i);
    const permute = (k: number): void => {
      if (k === idx.length) {
        out.push(spearman(a, idx.map((i) => b[i])));
        return;
      }
      for (let i = k; i < idx.length; i++) {
        [idx[k], idx[i]] = [idx[i], idx[k]];
        permute(k + 1);
        [idx[k], idx[i]] = [idx[i], idx[k]];
      }
    };
    permute(0);
    return out;
  }
  /** The two-tailed share of orderings that do as well as `observed`. */
  const pValue = (a: number[], b: number[], observed: number) => {
    const rhos = allRhos(a, b);
    return rhos.filter((r) => Math.abs(r) >= Math.abs(observed) - 1e-12).length / rhos.length;
  };

  it('gives exactly the table when there is no tie', () => {
    for (let n = 5; n <= SPEARMAN_TIE_EXACT_MAX_N; n++) {
      const order = Array.from({ length: n }, (_, i) => i + 1);
      const shuffled = [...order].reverse();
      expect(spearmanNoiseFloorFor(order, shuffled)).toBe(spearmanNoiseFloor(n));
      // And the walk itself agrees with the table: its critical numerator,
      // read as ρ, is the tabulated floor.
      const doubled = order.map((r) => 2 * r);
      const critical = spearmanExactCriticalNumerator(doubled, doubled)!;
      const sum = doubled.reduce((p, q) => p + q, 0);
      const sumSq = doubled.reduce((p, q) => p + q * q, 0);
      expect(critical / (n * sumSq - sum * sum)).toBeCloseTo(spearmanNoiseFloor(n), 12);
    }
  });

  it('lets five pilots with one tied pair pass at ρ = 0.975 (4 of 120 orderings)', () => {
    // Mean percentiles with one tie, against ranks 1..5.
    const values = [90, 70, 70, 40, 10];
    const ranks = [1, 2, 3, 4, 5];
    const rho = spearman(values, ranks);
    expect(Math.abs(rho)).toBeCloseTo(0.9747, 4);
    expect(pValue(values, ranks, rho)).toBe(4 / 120);
    const floor = spearmanNoiseFloorFor(values, ranks);
    expect(Math.abs(rho) >= floor).toBe(true);
    expect(floor).toBeCloseTo(0.9747, 4);
    expect(correlationVerdict(Math.abs(rho), 5, floor)).toBe('strong');
    // By n alone it could never pass.
    expect(correlationVerdict(Math.abs(rho), 5)).toBe('within noise');

    // The next best order of the same sample does not pass.
    const worse = [70, 90, 70, 40, 10];
    const worseRho = Math.abs(spearman(worse, ranks));
    expect(worseRho).toBeLessThan(Math.abs(rho));
    expect(pValue(worse, ranks, worseRho)).toBeGreaterThan(0.05);
    expect(worseRho >= spearmanNoiseFloorFor(worse, ranks)).toBe(false);
  });

  it('agrees with a brute-force p-value on every ordering of tied samples, n = 5..7', () => {
    const samples: Array<[number[], number[]]> = [
      [[1, 2, 2, 4, 5], [1, 2, 3, 4, 5]],
      [[1, 1, 3, 3, 5], [1, 2, 3, 4, 5]],
      [[1, 2, 2, 4, 5], [1, 1, 3, 4, 5]],
      [[1, 2, 2, 2, 5, 6], [1, 2, 3, 4, 5, 6]],
      [[1, 2, 3, 3, 5, 6, 7], [1, 2, 3, 4, 4, 6, 7]],
    ];
    for (const [a, b] of samples) {
      const idx = a.map((_, i) => i);
      let checked = 0;
      const permute = (k: number): void => {
        if (k === idx.length) {
          const bb = idx.map((i) => b[i]);
          const rho = spearman(a, bb);
          const passes = pValue(a, b, rho) <= 0.05;
          expect(Math.abs(rho) >= spearmanNoiseFloorFor(a, bb)).toBe(passes);
          checked++;
          return;
        }
        for (let i = k; i < idx.length; i++) {
          [idx[k], idx[i]] = [idx[i], idx[k]];
          permute(k + 1);
          [idx[k], idx[i]] = [idx[i], idx[k]];
        }
      };
      // Every ordering at n = 5; a slice of them above, where a full
      // cross-check is n!² work.
      if (a.length === 5) permute(0);
      else {
        for (let shift = 0; shift < a.length; shift++) {
          const bb = b.map((_, i) => b[(i + shift) % b.length]);
          const rho = spearman(a, bb);
          expect(Math.abs(rho) >= spearmanNoiseFloorFor(a, bb)).toBe(pValue(a, b, rho) <= 0.05);
          checked++;
        }
        const rho = spearman(a, b);
        expect(Math.abs(rho) >= spearmanNoiseFloorFor(a, b)).toBe(true);
      }
      expect(checked).toBeGreaterThan(0);
    }
  });

  it('says nothing can pass where the ties leave no rare ordering', () => {
    // Two values only: the best split turns up far more often than 5%.
    const floor = spearmanNoiseFloorFor([1, 1, 1, 2, 2], [1, 2, 3, 4, 5]);
    expect(floor).toBe(UNREACHABLE_NOISE_FLOOR);
  });

  it('keeps the tie-free floor below 5 pairs and above the limit', () => {
    expect(spearmanNoiseFloorFor([1, 1, 2, 3], [1, 2, 3, 4])).toBe(UNREACHABLE_NOISE_FLOOR);
    const n = SPEARMAN_TIE_EXACT_MAX_N + 1;
    const tied = Array.from({ length: n }, (_, i) => (i < 2 ? 1 : i));
    const ranks = Array.from({ length: n }, (_, i) => i + 1);
    expect(spearmanNoiseFloorFor(tied, ranks)).toBe(spearmanNoiseFloor(n));
  });

  it('survives a round trip through JSON: the stored floor still decides the same', () => {
    const values = [90, 70, 70, 40, 10];
    const ranks = [1, 2, 3, 4, 5];
    const stored = JSON.parse(
      JSON.stringify({ rho: spearman(values, ranks), floor: spearmanNoiseFloorFor(values, ranks) }),
    ) as { rho: number; floor: number };
    expect(Math.abs(stored.rho) >= stored.floor).toBe(true);
  });
});
