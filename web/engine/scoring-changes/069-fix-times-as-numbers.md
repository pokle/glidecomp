# Fix times stored as numbers (no points move)

A parsed fix's `time` is now a number, the epoch milliseconds of the B
record, instead of a `Date` object. The value is the same instant; only its
form changed. A task's tracklogs hold tens of thousands of fixes each, so this
removes one object per fix, and the `.getTime()` call that nearly every loop
made on it.

Times the engine reports (crossings, reachings, flight events, segment start
and end) are still `Date` objects, built from the fix's number.

On `corryong-cup-2026-open-t1` (33 tracks, 286,834 fixes), the parsed field
takes 18 MB of memory instead of 32 MB.

## Whose points move

Nobody's. `web/engine/cli/score-task.ts --comp` over all four bundled comps,
with task analysis, gives identical output before and after, both as text and
as JSON. Turnpoint sequences, flight events, circles, track-quality reports
and flight summaries for all 458 bundled tracks are identical too.
