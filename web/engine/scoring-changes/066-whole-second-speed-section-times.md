# Speed-section times are whole seconds (points move by up to 0.3)

FAI S7F 2026 §9.4: "The smallest unit for time measurement is one second."
GlideComp interpolates each crossing between the two fixes either side of the
cylinder edge, so a speed-section time used to carry a fraction of a second
into the speed fraction (§12.2) and into the best time (§9.4.1).

Now both ends of the speed section are rounded to the nearest second, and the
time is the difference between them:

    time = round(ESS crossing) − round(start)

The start is the gate taken in a gated race (already a whole second) or the
start crossing otherwise. Rounding each end rather than the difference means
the time is exactly the subtraction of the two clock times a reader sees, which
is also how AirScore publishes them: in the archive, AirScore's published
duration equals its ESS time minus its start time for 2,044 of 2,044 pilots.
Rounding to the nearest second, rather than truncating, adds no bias: a
truncated ESS time behind a gate start would give every pilot about half a
second.

Only the time is rounded. The crossings keep their interpolated instants for
everything else they feed: the leading coefficient, ESS arrival order and the
altitude checks.

Issue #586.

## Whose points move

Time points only, and only by fractions of a point. Measured with
`web/scripts/audit-scoring-change.ts`, before and after:

| | Archive (184 GAP tasks, 4,762 results) | Bundled (13 tasks, 329 results) |
|---|---|---|
| Pilot totals that move | 827 | 83 |
| Largest change for one pilot | 0.3 pt | 0.2 pt |
| Pilots moving more than 0.5 pt | 0 | 0 |
| Task rank changes, on whole points | 14 | 2 |
| Comp winner or podium changes | 0 | 0 |

The task rank changes are pilots moving into or out of a tie on whole points.
For example, Bright Open 2020 task 3: Ari Sahlstrom goes from 986 to 987 and
ties Wally Arcidiacono for third. Overall, one pilot in the whole archive moves
one place: David Gibbs, Bright Open 2022, from 36th to 37th. He was tied on 2,321
with Andrew Forbes, who gains a point; his own total does not change.

## What stays a deviation

§9.2.1 times a crossing at "the time at which the corresponding tracklog point
was recorded", not at an interpolated instant. AirScore does that. GlideComp
still interpolates, because the fix time costs a pilot with a slow logger up to
one logging interval. That is a separate decision, tracked in issue #971, and
described on `/scoring/gap` under "Smaller details".
