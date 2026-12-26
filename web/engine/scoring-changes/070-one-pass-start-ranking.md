# Candidate starts ranked in one pass (no points move)

In a race with several start gates, a time trial or a race without gates, the
engine tries every crossing of the start cylinder and keeps the one that leads
furthest (S7F 2026 §6.3.1, step 8 of `resolveTurnpointSequence`). To compare
them it takes a cheap measure of the distance left, over the fixes after each
start. It used to scan the track once per crossing. It now works out the least
distance from each fix onwards once, and looks each start up.

Two other searches became quicker in the same way: the first crossing of a
turnpoint after the one before it, and the time windows of the take-off and
landing detector. The crossings that cannot reach a turnpoint (outside its
altitude limits, or inward on an exit cylinder) are set aside once per track.
All of it relies on fixes and crossings being in time order.

The distance that scores is still the exact §9.3 measurement, unchanged.

## Whose points move

Nobody's. `web/engine/cli/score-task.ts --comp` over all four bundled comps,
with task analysis, gives identical output before and after, both as text and
as JSON. On 15,000 generated tracks, over tasks with one gate, several gates
and none, altitude limits, time trials, deadlines and stopped tasks, the
turnpoint sequences and the take-off and landing are identical too.
