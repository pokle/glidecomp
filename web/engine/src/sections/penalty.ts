/**
 * The penalty section: the jump-the-gun deduction (FAI S7F §13.3) with its
 * division printed, and any penalty or bonus an official applied after
 * scoring (§13.5): a percentage of the score, then a number of points.
 */

import { DEFAULT_GAP_PARAMETERS } from '../gap-scoring';
import type {
  ScoreExplanationItem,
  ScoreExplanationSection,
} from '../score-explanation-types';
import {
  fmtPoints,
  duration,
  trimZeros,
  reconcileDecimals,
} from '../score-explanation-format';

/** The fields of a published entry that carry an official's penalty. */
export interface OfficialPenaltyFields {
  penalty_points: number;
  penalty_percent?: number;
  penalty_percent_of?: number | null;
}

/**
 * What the percentage took off (negative: added), from the published
 * figures: `score × percent / 100`, the arithmetic of
 * official-penalties.ts. 0 when there is none, and 0 on a payload that
 * names a percentage but not the score it was taken from — the caller then
 * cannot do the arithmetic, and says so rather than guessing.
 */
export function percentPenaltyPoints(e: OfficialPenaltyFields): number {
  const pct = e.penalty_percent ?? 0;
  if (!pct || e.penalty_percent_of == null) return 0;
  return (e.penalty_percent_of * pct) / 100;
}

/** A percentage, or a percentage's points, as printed: at most 3 decimals,
 * trailing zeros dropped ("10", "12.5", "81.24"). */
export function fmtExact(n: number): string {
  return trimZeros(Math.abs(n).toFixed(3), 0);
}

export function buildPenaltySection(
  entry: OfficialPenaltyFields & {
    penalty_reason: string | null;
    early_start_seconds?: number | null;
    jump_the_gun_penalty?: number | null;
  },
  jumpTheGunFactor = DEFAULT_GAP_PARAMETERS.jumpTheGunFactor,
): ScoreExplanationSection | null {
  const unit = 'pts';
  const jtg = entry.jump_the_gun_penalty ?? 0;
  const pct = entry.penalty_percent ?? 0;
  if (entry.penalty_points === 0 && pct === 0 && jtg === 0) return null;
  const items: ScoreExplanationItem[] = [];
  if (jtg > 0) {
    const secs = entry.early_start_seconds ?? 0;
    // The penalty is exactly secondsEarly ÷ factor — print the seconds with
    // enough decimals that the division visibly holds (73.6 s ÷ 2 = 36.8,
    // never a contradictory "74 s ÷ 2 = 36.8").
    const { decimals, reconciles } = reconcileDecimals(
      0, 2, jtg,
      (d) => Number(secs.toFixed(d)) / jumpTheGunFactor,
    );
    items.push({
      id: 'jump-the-gun',
      text: `Jump the gun (FAI S7F §13.3): started ${duration(secs)} before the first start gate. The complete flight is scored, with 1 penalty point per ${jumpTheGunFactor} seconds early; the total never drops below the minimum-distance score.`,
      value: `−${fmtPoints(jtg)} pts`,
      detail: `${trimZeros(secs.toFixed(decimals), 0)} s early ÷ ${jumpTheGunFactor} s per point ${reconciles ? '=' : '≈'} ${fmtPoints(jtg)} points`,
      emphasis: 'warning',
    });
  }
  const auditNote = 'See the competition audit log for who applied it and when.';
  const byScorer = (bonus: boolean) =>
    bonus ? 'Bonus applied by the scorer.' : 'Penalty applied by the scorer.';
  if (pct !== 0) {
    const isBonus = pct < 0;
    const of = entry.penalty_percent_of;
    const pp = percentPenaltyPoints(entry);
    const sign = isBonus ? '+' : '−';
    items.push({
      id: 'penalty-percent',
      text: entry.penalty_reason || byScorer(isBonus),
      // Report card rule (a): the inputs and the substituted arithmetic. A
      // payload without the score it was taken from can say only the rate.
      value: of == null ? `${sign}${fmtExact(pct)}%` : `${sign}${fmtExact(pp)} ${unit}`,
      detail:
        (of == null
          ? `${fmtExact(pct)}% of the score ${isBonus ? 'added' : 'taken off'}`
          : `${fmtExact(pct)}% of ${fmtPoints(of)} ${unit} = ${fmtExact(pp)} ${unit} ${isBonus ? 'added' : 'taken off'}`) +
        `, before any ${isBonus ? 'bonus' : 'penalty'} in points (FAI S7F §13.5). ${auditNote}`,
      emphasis: isBonus ? 'normal' : 'warning',
    });
  }
  if (entry.penalty_points !== 0) {
    const isBonus = entry.penalty_points < 0;
    items.push({
      id: 'penalty',
      // One reason covers both kinds; the percentage's line already gave it.
      text:
        pct !== 0
          ? isBonus
            ? 'Bonus points, added after the percentage.'
            : 'Penalty points, taken off after the percentage.'
          : entry.penalty_reason || byScorer(isBonus),
      value: `${isBonus ? '+' : '−'}${Math.abs(entry.penalty_points)} ${unit}`,
      detail: `Applied after scoring. ${auditNote}`,
      emphasis: isBonus ? 'normal' : 'warning',
    });
  }
  const isBonusOnly =
    jtg === 0 && entry.penalty_points <= 0 && pct <= 0;
  return {
    id: 'penalty',
    title: isBonusOnly ? 'Bonus' : 'Penalty',
    points: -(entry.penalty_points + percentPenaltyPoints(entry) + jtg),
    items,
  };
}
