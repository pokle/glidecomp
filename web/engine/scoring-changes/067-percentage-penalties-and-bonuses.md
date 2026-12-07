# Percentage penalties and bonuses (no existing score changes)

FAI S7F 2026 §13.5 states a penalty in one of two ways: a number of points
("100 points"), or a percentage of the pilot's score for the task ("10% of the
pilot's score in the task"). A negative value of either is a bonus, "for some
actions like helping a pilot in distress".

    finalScore = score × (1 − percentagePenalty)
    finalScore = score − absolutePenalty

GlideComp took points only. A scorekeeper who gave a 10% penalty had to work
out the points by hand, and the record then showed the points, not the 10%.

Now a pilot's penalty on a task can be a percentage, a number of points, or
both, and either can be a bonus. They are applied in §13.5's order: jump the
gun (hang gliding only, already inside the engine's score), then the
percentage, then the points. The score is then rounded to one decimal place
and floored at zero:

    final = max(0, round(score × (1 − percent / 100) − points, 1 dp))

The floor applies to the result, so it stops a penalty taking a score below 0
and never limits a bonus. The arithmetic is `applyOfficialPenalty()` in
`web/engine/src/official-penalties.ts`, which the backend calls and which is
now a scoring root. The pilot's report card prints the substitution, for
example "10% of 812.4 pts = 81.24 pts taken off".

Issue #265.

## Whose points move

Only pilots a scorekeeper gives a percentage penalty, or a bonus, from now on.
No existing score changes:

- Every existing penalty has no percentage (the new column defaults to 0),
  and with no percentage the formula is the old one digit for digit. A unit
  test checks this over a grid of scores and penalties.
- `web/scripts/audit-scoring-change.ts` over the archive (184 GAP tasks)
  gives byte-identical output before and after: 0 pilot totals move. The
  archive holds no official penalties at all.

Because this file is a new scoring root, the engine generation rolls and
every competition recomputes once. The recompute gives the same scores.
