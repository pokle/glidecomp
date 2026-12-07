import { describe, it, expect } from 'bun:test';
import { applyOfficialPenalty } from '../src/official-penalties';

// FAI S7F 2026 §13.5 (#265): finalScore = score × (1 − pct) − points,
// rounded to one decimal after both, floored at 0.
describe('applyOfficialPenalty', () => {
  it('takes a percentage of the score', () => {
    const r = applyOfficialPenalty(812.4, { percent: 10, points: 0 });
    expect(r.percentPoints).toBeCloseTo(81.24, 9);
    expect(r.finalScore).toBe(731.2);
  });

  it('applies the percentage before the points', () => {
    expect(applyOfficialPenalty(500, { percent: 10, points: 50 }).finalScore).toBe(400);
  });

  it('treats a negative value of either kind as a bonus', () => {
    expect(applyOfficialPenalty(500, { percent: -10, points: 0 }).finalScore).toBe(550);
    expect(applyOfficialPenalty(500, { percent: 0, points: -25 }).finalScore).toBe(525);
    expect(applyOfficialPenalty(500, { percent: 10, points: -25 }).finalScore).toBe(475);
  });

  it('floors the result at zero, and never caps a bonus', () => {
    expect(applyOfficialPenalty(100, { percent: 100, points: 0 }).finalScore).toBe(0);
    expect(applyOfficialPenalty(100, { percent: 50, points: 80 }).finalScore).toBe(0);
    expect(applyOfficialPenalty(0, { percent: 0, points: -30 }).finalScore).toBe(30);
    expect(applyOfficialPenalty(999.9, { percent: -100, points: 0 }).finalScore).toBe(1999.8);
  });

  // Every score before #265: no percentage. The result must be the old
  // formula's, digit for digit, so no published score moves.
  it('with no percentage, is exactly the old absolute-only formula', () => {
    for (let score = 0; score <= 1000; score += 7.3) {
      const s = Math.round(score * 10) / 10;
      for (const points of [0, 0.05, 1, 12.5, 33.35, -7.25, 250, 2000]) {
        const old = Math.max(0, Math.round((s - points) * 10) / 10);
        const r = applyOfficialPenalty(s, { percent: 0, points });
        expect(r.finalScore).toBe(old);
        expect(r.percentPoints).toBe(0);
      }
    }
  });
});
