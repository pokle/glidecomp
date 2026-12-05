// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Small statistics helpers for task analysis.
 *
 * Spearman correlation is the task-analysis eval: each behavioural metric is
 * correlated against GAP rank to find which behaviours separate the
 * leaderboard. Ties get average ranks (the standard Spearman treatment), so a
 * field where many pilots share a value doesn't fabricate correlation.
 */

import { bearingFromComponents } from '../geo';

/**
 * Linear-interpolated percentile of an ASCENDING-sorted array.
 * `p` in [0, 100]. NaN for an empty array.
 */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return NaN;
  if (sorted.length === 1) return sorted[0];
  const pos = (Math.min(100, Math.max(0, p)) / 100) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Median of an UNSORTED array. NaN for empty. */
export function median(values: number[]): number {
  return percentile([...values].sort((a, b) => a - b), 50);
}

/** Arithmetic mean. NaN for empty. */
export function mean(values: number[]): number {
  if (values.length === 0) return NaN;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/**
 * 1-based ranks with ties given their average rank (Spearman tie treatment):
 * [10, 20, 20, 30] → [1, 2.5, 2.5, 4].
 */
export function rankWithTies(values: number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1].v === order[i].v) j++;
    const avgRank = (i + j) / 2 + 1; // 1-based average of positions i..j
    for (let k = i; k <= j; k++) ranks[order[k].i] = avgRank;
    i = j + 1;
  }
  return ranks;
}

/**
 * Pearson correlation of two parallel series (over the first
 * min(a.length, b.length) pairs). Returns NaN when fewer than 2 pairs or
 * either series is constant.
 */
export function pearson(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return NaN;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let cov = 0;
  let va = 0;
  let vb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - ma;
    const db = b[i] - mb;
    cov += da * db;
    va += da * da;
    vb += db * db;
  }
  if (va === 0 || vb === 0) return NaN;
  return cov / Math.sqrt(va * vb);
}

/**
 * Spearman rank correlation of two parallel series: Pearson correlation of
 * their tied ranks. Returns NaN when n < 3 or either series is constant.
 */
export function spearman(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return NaN;
  return pearson(rankWithTies(a.slice(0, n)), rankWithTies(b.slice(0, n)));
}

/**
 * What {@link spearmanNoiseFloor} answers where NO coefficient can clear the
 * floor: fewer than 5 pairs. With 4 pairs a perfect order turns up in 2 of
 * the 24 shuffles (8.3%), with 3 pairs in 2 of 6, so at α = 0.05 there is
 * nothing to pass.
 *
 * It is a finite number above 1 on purpose. |ρ| never exceeds 1, so every
 * reader's own test gives the right answer without knowing the rule:
 * `absRho >= floor` is false and `absRho < floor` is true. Infinity and NaN
 * would both be wrong somewhere: a report is stored as JSON, where each of
 * them becomes `null`, and `absRho >= null` is TRUE in JavaScript; and
 * `absRho < NaN` is false, which a reader that skips on "below the floor"
 * takes for a pass. It is not a critical value and must not be printed as
 * one.
 */
export const UNREACHABLE_NOISE_FLOOR = 2;

/** The largest n {@link spearmanNoiseFloor} answers exactly. */
export const SPEARMAN_EXACT_MAX_N = 18;

/**
 * The exact two-tailed α = 0.05 critical point of Spearman's ρ for n = 5..18,
 * as the largest Σd² that still passes (d = the difference between a pair's
 * two ranks; ρ = 1 − 6Σd² / (n(n² − 1))).
 *
 * DERIVED, not copied from a published table. The null distribution of ρ
 * with no ties is every one of the n! orderings, equally likely:
 *   - n = 3..12: by walking every permutation and counting each Σd²;
 *   - n = 3..20: by an exact count of the same integers over subsets of the
 *     ranks, which does not have to walk 6.4 × 10¹⁵ permutations. It agrees
 *     with the walk at every n both did.
 * The entry is the largest attainable Σd² = s with 2·P(Σd² ≤ s) ≤ 0.05, the
 * comparison made in whole numbers (40 × count ≤ n!). The floor is therefore
 * the SMALLEST ATTAINABLE |ρ| that shuffled ranks reach no more than 5% of
 * the time. field-stats.test.ts derives the rows again, so a wrong entry
 * fails there.
 *
 *    n  Σd²  exact floor  P(|ρ| ≥ floor)   t-approximation (replaced)
 *    5    0   1.0000      1.67%  (2/120)   0.8768
 *    6    4   0.8857      3.33%            0.8107
 *    7   12   0.7857      4.80%            0.7541
 *    8   22   0.7381      4.58%            0.7065
 *    9   36   0.7000      4.33%            0.6663
 *   10   58   0.6485      4.90%            0.6318
 *   11   84   0.6182      4.78%            0.6020
 *   12  118   0.5874      4.89%            0.5760
 *   13  160   0.5604      4.99%            0.5529
 *   14  210   0.5385      5.00%            0.5324
 *   15  268   0.5214      4.88%            0.5140
 *   16  338   0.5029      4.93%            0.4973
 *   17  418   0.4877      4.90%            0.4821
 *   18  512   0.4716      4.99%            0.4683
 *
 * The approximation was too LOW at every one of them, and badly so at the
 * small end: at n = 5 it let |ρ| = 0.9 through, which shuffled ranks reach
 * in 10 of 120 orderings (8.3%).
 */
const EXACT_CRITICAL_SUM_D2: Readonly<Record<number, number>> = {
  5: 0,
  6: 4,
  7: 12,
  8: 22,
  9: 36,
  10: 58,
  11: 84,
  12: 118,
  13: 160,
  14: 210,
  15: 268,
  16: 338,
  17: 418,
  18: 512,
};

/**
 * Two-tailed α = 0.05 critical |ρ| for a Spearman correlation of n pairs —
 * the "noise floor": shuffled ranks produce |ρ| this large no more than 5% of
 * the time, so an observed |ρ| below it is indistinguishable from luck. A
 * coefficient clears the floor when `absRho >= floor`.
 *
 *  - n < 5: {@link UNREACHABLE_NOISE_FLOOR}. Nothing can clear it.
 *  - n = 5..18: EXACT, from {@link EXACT_CRITICAL_SUM_D2}. At n = 5 the floor
 *    is 1: only a perfect order passes.
 *  - n ≥ 19: the t-approximation t = ρ·√((n−2)/(1−ρ²)) inverted at
 *    t₀.₉₇₅,ₙ₋₂ (Cornish–Fisher expansion for the t quantile). It is a
 *    little low: 0.4555 at n = 19 and 0.4438 at n = 20, where the exact
 *    values are 0.4596 and 0.4466. The hand-over is at 18 → 19 because that
 *    is where the join shows least: the floor steps down by 0.0161, the
 *    same as the exact step before it (17 → 18), and the approximation is
 *    within 0.005 of exact at both n checked past it. Handing over earlier
 *    puts a larger step at the join (0.046 after n = 10, 0.035 after
 *    n = 12).
 *
 * TIES. The exact rows assume no ties, in the metric's values or in the
 * ranks. A tied sample has a different null distribution, with fewer
 * distinct orderings, and no correction is made for it: the floor is then a
 * guide, not an exact test. At n = 5 the effect is plain: a sample with any
 * tie cannot reach |ρ| = 1, so it cannot pass.
 *
 * The exact floor is written (v − Σd²/2) / v with v = n(n² − 1)/12, not as
 * 1 − 6Σd²/(n(n² − 1)): the first is the same arithmetic {@link spearman}
 * does on tie-free ranks, to the last bit, so a coefficient that sits ON the
 * floor compares equal to it. The textbook form is one rounding step away at
 * many points, and at n = 5 that would turn a perfect order away.
 */
export function spearmanNoiseFloor(n: number): number {
  if (!(n >= 5)) return UNREACHABLE_NOISE_FLOOR;
  const criticalSumD2 = EXACT_CRITICAL_SUM_D2[n];
  if (criticalSumD2 !== undefined) {
    const v = (n * (n * n - 1)) / 12;
    return (v - criticalSumD2 / 2) / v;
  }
  const df = n - 2;
  // t quantile at 0.975 for df degrees of freedom.
  const z = 1.959964; // Φ⁻¹(0.975)
  const t =
    z +
    (z ** 3 + z) / (4 * df) +
    (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df * df) +
    (3 * z ** 7 + 19 * z ** 5 + 17 * z ** 3 - 15 * z) / (384 * df ** 3);
  return Math.min(1, t / Math.sqrt(df + t * t));
}

/** A wind sample for {@link circularMeanWind}: speed m/s, direction ° FROM. */
export interface WindSample {
  speed: number;
  direction: number;
}

/** Vector-averaged wind: speed (m/s), direction (° FROM), sample count. */
export interface MeanWind {
  speed: number;
  direction: number;
  n: number;
}

/**
 * Vector (u/v component) average of wind estimates. Averaging components
 * rather than angles keeps a 350°/10° pair from averaging to 180°, and lets
 * conflicting estimates cancel — a low mean speed over many samples honestly
 * reads as "light and variable". Null when no samples.
 */
export function circularMeanWind(samples: WindSample[]): MeanWind | null {
  if (samples.length === 0) return null;
  // Wind FROM `direction` blows TOWARD direction+180: velocity components
  // u (east) = -speed·sin(dir), v (north) = -speed·cos(dir).
  let u = 0;
  let v = 0;
  for (const s of samples) {
    const rad = (s.direction * Math.PI) / 180;
    u += -s.speed * Math.sin(rad);
    v += -s.speed * Math.cos(rad);
  }
  u /= samples.length;
  v /= samples.length;
  const speed = Math.hypot(u, v);
  const direction = bearingFromComponents(-u, -v);
  return { speed, direction, n: samples.length };
}

/**
 * The ONE combining policy for per-circle wind estimates, shared by every
 * surface that reports a wind (day.wind's tables and the thermal shapes), so
 * one report can never print two different winds for the same circles.
 *
 * Direction comes from the VECTOR mean ({@link circularMeanWind}), where the
 * scatter of individual estimates cancels. Speed comes from the MEDIAN of the
 * estimate magnitudes: a vector mean's length collapses toward zero as
 * directions scatter, so it answers "how consistent were the estimates", not
 * "how strong was the wind" — measured 5 km/h against a modelled 20 km/h on a
 * day the directions agreed to a degree was this bias, not a calm.
 *
 * Which estimates a caller feeds in (one per circle, or both estimator
 * methods pooled) is deliberately the caller's own rule — only the combining
 * is canonical here. Null when no samples.
 */
export function combineWindEstimates(samples: WindSample[]): MeanWind | null {
  const vector = circularMeanWind(samples);
  if (!vector) return null;
  const speeds = samples.map((s) => s.speed).sort((a, b) => a - b);
  return { speed: percentile(speeds, 50), direction: vector.direction, n: samples.length };
}

/**
 * Round percentages to integers that still sum to 100 (largest remainder).
 *
 * Rounding each part independently lets a three-way split display as 99% or
 * 101%, which reads as an arithmetic bug in a part-of-whole figure. Callers
 * pass parts that already sum to 100; anything else is returned floored with
 * the same remainder ordering, since there is no correct answer to spread.
 */
export function roundPercentagesToHundred(values: number[]): number[] {
  const out = values.map(Math.floor);
  let short = Math.round(values.reduce((a, b) => a + b, 0)) - out.reduce((a, b) => a + b, 0);
  const byRemainder = values
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);
  for (const { i } of byRemainder) {
    if (short <= 0) break;
    out[i]++;
    short--;
  }
  return out;
}
