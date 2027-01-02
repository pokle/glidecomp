// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Version of the task-analysis metrics' observable behaviour.
 *
 * The competition API stores it on every materialized `task_analysis`
 * row and treats a mismatch as staleness, so a deploy that changes what a
 * metric measures rolls every stored report with no migration step —
 * recomputes then spread over organic traffic instead of stampeding.
 *
 * This is deliberately SEPARATE from SCORING_ENGINE_VERSION. The stored row
 * checks both: scoring changes move the GAP ranks every correlation is
 * measured against, and metric changes move the values. Bump this one
 * whenever a MetricComputer's compute() changes, a metric is added or
 * removed, or the shared foundation (context/resample/shared-thermals/
 * phase-partition/working-band/stats/evaluate) changes a number.
 *
 * Unlike SCORING_ENGINE_VERSION, which derives itself from a hash of the
 * scoring sources, this one is hand-maintained. These metrics are exploratory
 * and not a scoring input, so a missed bump costs a stale admin report rather
 * than a wrong score — not worth a second fingerprint closure to guard.
 */
// v1: initial release — 26 metrics across 6 families (day profile & wind,
//     climbing, gliding, decision-making, gaggle, race craft), each ranked
//     by Spearman correlation against GAP rank.
// v2: race.time_behind and race.leg_time_lost additionally emit extraSeries
//     (structured horserace/waterfall data for the UI's charts) alongside
//     their extraTables. No metric VALUE changed; the bump exists so stored
//     reports regain the new field on their next lazy revalidation.
// v3: day-profile & climbing hour/clock LABELS render in the competition's
//     time zone (FieldContext.timeZone) instead of always UTC. No metric
//     value changed — only the "HH:00 UTC" row/summary text — but the bump
//     rolls stored reports so their labels pick up the comp zone.
// v4: report tables emit times of day as machine-readable instants
//     (ReportCell `{ t: ISO }`) instead of pre-formatted "HH:00 UTC" strings,
//     and the two prose "by hour"/"takeoffs … UTC" summaries became tables —
//     so the consumer (web in comp time, CLI in the task's local time) renders
//     the zone. No metric value changed; the bump rolls stored reports onto
//     the new shape.
// v5: day.wind split into two tables — "Wind by hour" (time view: whole-task
//     total + per-hour) and "Wind by leg" (course view) — instead of one table
//     mixing hour and leg rows in a single "Scope" column. The leg table gains
//     a "When" column: a `{ from, to }` instant-range cell (new ReportCell
//     variant) showing the field's circling window for that leg. No metric
//     value changed; the bump rolls stored reports onto the new shape.
// v6: day.launch_timing "Best conditions" is now an hour RANGE (not a bare
//     hour-start instant) and ignores sparse hours (< 20% of the busiest
//     hour's climbs) when picking the best — a thin sliver right after launch
//     no longer wins and then reads as predating the earliest takeoff.
// v7: the day-profile metrics emit charting series alongside their tables —
//     day.wind → 'wind-hourly' + 'wind-legs', day.climb_by_hour →
//     'climb-hourly' (full p10/p25/median/p75/p90 fan), day.launch_timing →
//     'day-timing' (best hour, every takeoff, resolved start gates / launch
//     window / goal deadline) — feeding the UI's shared-time-axis day-profile
//     panel. No metric value changed; the bump rolls stored reports so they
//     regain the new series on their next lazy revalidation.
// v8: correlation verdicts are n-aware. Every MetricCorrelation carries the
//     α = 0.05 noise floor for its n (spearmanNoiseFloor), and a coefficient
//     under it earns the new verdict 'within noise' regardless of magnitude —
//     at n = 10 shuffled ranks routinely produce |ρ| ≈ 0.63, so the old
//     n-blind thresholds could brand luck "strong". ρ values are unchanged;
//     the bump rolls stored reports so their verdicts and noise floors
//     recompute on the next lazy revalidation.
// v9: two metrics made honest (explanation ↔ computation parity).
//     glide.track_efficiency now sums only NON-CLIMB path distance per leg —
//     it previously included every thermal circle, so it mostly re-measured
//     climb count while claiming line choice; values drop toward 1.0 and the
//     known constant offset from circling disappears. day.launch_timing is
//     renamed day.airtime_quality with direction 'neutral': the computed
//     quantity is the non-sinking airtime share (which launch timing feeds
//     but does not determine), and its old 'higher' prior flipped sign on
//     ~half of real tasks. The bump rolls stored reports onto the new
//     values/id on their next lazy revalidation.
// v10: gaggle.departure_winrate comparator validity. Stayers must (a) still
//     be in the gaggle at the snapshot after the split — a same-split
//     co-leaver is not a stayer — and (b) have reached the leaver's next
//     turnpoint AFTER the departure: on out-and-return tasks, outbound and
//     returning pilots share thermals while on different legs, and a
//     returner who tagged that turnpoint before the split decided the
//     "race" on course position, not on the departure. With typical 1–3
//     departures per pilot, one mislabelled outcome flipped a pilot between
//     0% and 100%. The bump rolls stored reports on lazy revalidation.
// v11: the basis reports a climb/glide/search phase SPLIT instead of
//     phaseCoveragePct. Coverage was 100% on every task by construction —
//     partitionPhases tiles takeoff→landing with no gaps or overlaps, so the
//     fact restated its own invariant (now guarded by the phase-partition
//     tests alone) rather than describing the day. The split is pooled over
//     the field: total seconds per phase / total phase seconds. No metric
//     value changed; the bump rolls stored reports so they carry the new
//     basis field on their next lazy revalidation. Consumers must tolerate
//     its absence — a v10 row is served stale while it revalidates.
// v12: tracklogs that fail a HARD data-quality check (engine
//     track-quality.ts) are excluded from the analysed field and listed in
//     the report's basis with the reason, alongside the manual-flight and
//     unreadable-track entries. Such a track corrupts far more than its own
//     row: the hour-bucketed metrics and the 'day-timing' series work in
//     ABSOLUTE instants, so one track ten days off its task stretched the
//     shared day-profile axis from ~5 hours to 262 (the resample grid was
//     already capped by MAX_GRID_HOURS, so the fault is in those metrics, not
//     the grid — fix the right layer), and its air polluted the wind and
//     working-band estimates. Every metric's n drops by the excluded pilots,
//     so the correlations move; the bump rolls stored reports onto the new
//     values on their next lazy revalidation.
// v13: the v11 basis field is renamed `phaseSplit` → `airtimeSplit` (type
//     FieldPhaseSplit → FieldAirtimeSplit), and both surfaces label it
//     "airtime split" with gerund phase names ("38% climbing"). "Phase" named
//     the partition rather than the measure, so nothing said the percentages
//     were of TIME — on a page this full of distance-derived metrics, a split
//     of distance is an equally plausible reading. No value changed; the bump
//     rolls stored reports onto the new field name, and v11/v12 rows render
//     without the split until they revalidate.
// v14: the basis gains `analysisWindow` (first takeoff → last landing, ISO
//     instants, zone rendered by the consumer) and both surfaces pair it with
//     the airtime total: "82 h (13:05–18:40 AEDT)". A bare total can't say
//     whether 80 hours was a long day or a crowded one. The grid step moves
//     out of the UI's basis box to the metric glossary — it is fixed at 10 s
//     for every task and comp, so it was permanent furniture saying nothing,
//     but it is still part of how the numbers were made and so still stated.
//     No metric value changed; the bump rolls stored reports so they gain the
//     window on their next lazy revalidation.
// v15: every metric renamed to say what it MEANS rather than how it is
//     computed (issue #454), and two metrics reshaped because no name could
//     rescue their units. Names now lead with the family's own vocabulary
//     ("Gliding wide of the optimal course line", "Climbing faster than the
//     pilots sharing the thermal") and carry no parenthesised explainer — a
//     name that needs a gloss in brackets is a name that has not landed. Each
//     explanation now opens with the insight in pilots' own words (coring,
//     topping out, marker, low save, speed to fly, dolphin flying, final
//     glide) before the method. The two reshaped metrics:
//       · decision.climbs_per_100km → decision.km_between_climbs. "Climbs per
//         100 km" made the reader do arithmetic to reach the question it was
//         answering — how far do you get between stops? That is now the value
//         itself, in km, direction 'higher'. Reciprocal, so |ρ| is unchanged
//         and the sign flips with the direction. Zero climbs after the start
//         is now null (a glide-out with nothing to measure) instead of 0,
//         which under the old 'lower is better' read as the BEST score.
//       · glide.track_efficiency → glide.extra_distance, a percentage EXCESS
//         over the optimised line (12% = flew 12% further than required)
//         instead of a bare ratio (1.12). Monotone linear, so ρ is unchanged.
//     The bump rolls stored reports onto the new labels/ids on their next lazy
//     revalidation.
// v16: glide.extra_distance stops counting SEARCH meander as line deviation.
//     Only a glide is measured at its full path length now; every other phase
//     (climb and search alike) contributes its entry-to-exit displacement.
//     This is the v9 fix finished — v9 removed circling path for exactly this
//     reason and left searching in, which turned out to be the larger half: a
//     scratching pilot's path runs 1.6–2.0× its own displacement and search
//     fills 17–44% of a leg, so most of the "extra distance" the metric
//     reported was hunting for lift (collinear with decision.search_fraction)
//     rather than the line choice the name promised. On Corryong 2021 open T1
//     the field's readings drop from 24–220% to 9–78% and |ρ| against rank
//     RISES 0.62 → 0.64: the removed distance was noise, not signal. Metric
//     values change, so the bump rolls stored reports on lazy revalidation.
//
//     Note for the record, since v15's shipped text said otherwise: the
//     metric's ZERO POINT was never offset. A pilot flown down
//     calculateOptimizedTaskLine scores 0.00%, and there is now a test that
//     says so ("reads 0% for a pilot who flies the optimizer's own line").
//     The ">1 even for a straight flier" offset noted in the plan doc is a
//     property of the synthetic TEST FIXTURE, whose reachings are pinned at
//     arbitrary east offsets instead of the optimizer's tag points — not of
//     the measurement. Absolute readings are meaningful.
// v17: day.wind's per-leg view carries the leg's FLOWN window beside its
//     circling window, plus the pilot count behind each. The two were
//     conflated: one window ("When") bounded the circle estimates, and the
//     Gantt drew it in the visual grammar of occupancy — so on Corryong 2026
//     open T1 the final leg into ESS drew at 16:28–16:30 while the leg before
//     it drew at 16:56–18:01, reading as the course flown out of order. Both
//     were right: the leaders glided KANGCK→CUDG without circling, and the
//     whole ESS-leg bar was ONE pilot's four circles over 112 seconds, shown
//     with the same weight as an 807-estimate leg. Legs now emit flownFrom/
//     flownTo/pilotsOnLeg (first entry → last exit, over pilots who started
//     and completed the leg, so the circling window always nests inside it)
//     and pilotsWithEstimates; the table splits "When" into "Flown" +
//     "Circling" with both counts. No wind value changed; the bump rolls
//     stored reports so they gain the windows on their next lazy
//     revalidation, and a v16 row renders with the circling window alone
//     until it does.
// v18: six metric LABELS rewritten to name the quantity the number is, rather
//     than to ask a question about it or to describe the behaviour in a
//     gerund clause — climb.time_to_core, climb.exit_decay,
//     climb.departure_band, glide.speed, glide.ld_vs_field and
//     glide.dolphin_fraction. Part of the Simplified Technical English pass
//     over the task analysis; the method text of every metric was rewritten
//     in the same change, but explanations are read live from the registry
//     and only labels are stored on the row. No metric value changed; the
//     bump rolls stored reports onto the new labels on their next lazy
//     revalidation, exactly as v3 and v15 did.
// v19: decision.altitude_floor is named, explained AND computed as the same
//     thing. It was labelled "How high the pilot commits to the next climb"
//     (Commit%) and explained as the height still in hand "at the moment they
//     commit to a climb", but the computation never looked at a climb: it swept
//     the 30 s-smoothed altitude trace for local minima with 100 m of
//     prominence either side. It is now "How low the pilot gets between climbs"
//     (Floor%), and it walks each consecutive PAIR of post-start climbs and
//     takes the lowest fix between them, keeping gaps that descended ≥ 100 m.
//     "Between climbs" is the loop bound rather than a property the prominence
//     sweep happened to produce, so the run out to the first climb, the glide to
//     goal and a sled run are excluded because nothing was climbed after them —
//     no smoothing, no prominence, and the reported low is a real fix altitude
//     instead of a 30 s mean that flattens a deep save upward.
//     Audited over the whole archive (184 tasks, 4,762 pilot-tasks). The two
//     definitions agree closely — Spearman 0.87 on pilot ordering, median 40.6%
//     of band against 38.2% — and separate the leaderboard equally: median |ρ|
//     0.43 against 0.40, stronger on 51% of tasks, a coin flip. The change is
//     made for explainability, not for signal. Coverage rises to 85.0% of
//     started pilots from 83.7%, but shifts WHICH pilots qualify: three climbs
//     are needed for two gaps where two dips used to do.
//     Direction also drops from 'higher' to 'neutral', the v9 treatment: over
//     147 archived tasks only 69% of ρ take the assumed sign, 16 are
//     wrong-signed at |ρ| ≥ 0.3, and two of those are large fields where it is
//     emphatic — Bright 2023 open T3 (85 pilots, ρ +0.73, top ten at 33% of
//     band against the bottom ten at 78%) and Bright 2024 open T2 (95 pilots,
//     ρ +0.52). Whether height in reserve pays is a property of the day, so the
//     sign is the finding, not a failure to match a prior.
//     Values move, so the bump rolls stored reports onto the new label,
//     direction and numbers on their next lazy revalidation.
// v20: the report gains an optional `thermals` field — shape summaries of the
//     task's shared thermals (altitude-banded cores, radii, sector lift roses,
//     sub-cores, lean and track-measured wind; point clouds stripped), from
//     analysis/thermal-shape.ts. Purely additive: no metric moves. The
//     bump rolls stored reports so they gain the field on their next lazy
//     revalidation instead of appearing thermal-less forever.
// v21: each thermal shape summary gains an optional `pilotClimbs` array —
//     min/median/max of each pilot's smoothed vario samples in that thermal,
//     parallel to `pilots`. Purely additive: no metric moves. The bump rolls
//     stored reports so the thermals section can show its per-pilot climb
//     table after the next lazy revalidation instead of never.
// v22: day.wind's SPEEDS use the one combining policy the thermal shapes
//     already used (now stats.ts combineWindEstimates): the median of the
//     per-circle estimate magnitudes, with direction still the vector mean.
//     The vector mean's LENGTH collapses toward zero as directions scatter —
//     it measures how consistent the estimates were, not how strong the wind
//     was — so one report could print two different winds for the same
//     circles: the thermal panel's median against the wind tables' vector
//     mean. Directions and n are unchanged (same vector mean, same samples);
//     speeds move UP wherever estimates scattered, by more the more they
//     scattered. On Corryong 2021 open T1 the whole-task speed rises
//     4.2 → 10.3 km/h (n = 2,520 estimates) and the hourly rows rise from
//     2.8–9.7 km/h to 8.0–11.8 km/h (+4% on the tightest hour, +228% on the
//     most scattered). Each caller's estimate SELECTION is untouched —
//     day.wind still takes one estimate per circle (centre-drift preferred)
//     and the thermal shapes still pool both methods — so the thermal shapes
//     are bit-identical; only the day.wind tables/series change. The bump
//     rolls stored reports onto the new speeds on their next lazy
//     revalidation.
// v23: race.final_glide_init anchors its distance gate to the last course leg
//     LONGER THAN 1 KM instead of unconditionally the final leg (#626). On the
//     standard "ESS at goal" layout — a goal cylinder on the same waypoint as
//     ESS — the final leg is the zero-length ESS→goal hop, so the gate was
//     1.5 × ≈0 m and the metric returned not-applicable for every pilot (five
//     of the six Corryong 2026 tasks measured 0 of the field). The gate's
//     intent is unchanged: a last climb must have ended within 1.5× the real
//     final leg's length of goal to count as a final-glide decision. Tasks
//     whose ESS is itself the last turnpoint already anchored to a real leg
//     and are bit-identical; a task with NO leg over 1 km stays all-n/a as
//     before. Values appear where there were none, so the bump rolls stored
//     reports onto the wider coverage on their next lazy revalidation.
// v24: each behavioural metric gains an optional `winning` pair — its label
//     rewritten as the behaviour that WON, one phrasing for ρ < 0 and one for
//     ρ > 0. A surface that claims a direction (today only the task page's
//     findings digest, which is headed "Top N winning behaviours") picks by
//     sign; every other surface keeps the neutral label, because each shows ρ
//     and a diverging meter whose bar already carries the sign.
//     The digest ranks by |ρ|, and the verdict is computed from |ρ| and n, so
//     neither the ordering nor the confidence filter distinguishes a metric
//     that won by MORE from one that won by LESS: on Corryong 2026 open T2 it
//     headlined "Gliding wide of the optimal course line" (ρ = +0.80) and
//     "Share of race time spent hunting for the next climb" (ρ = +0.73), both
//     'strong', when holding the line and not hunting are what won — two of
//     its three entries told the reader to do the opposite of the finding.
//     Four of that comp's six tasks had at least one such entry.
//     A side is omitted where no honest phrasing of it reads as a behaviour
//     worth naming (climb.shared_percentile's low side is "being out-climbed",
//     gaggle.departure_winrate's is "departures that did not pay"); consumers
//     fall back to the label there, as they must for any stored report with no
//     `winning` at all. Purely additive: no metric value moves and no
//     correlation changes. The bump rolls stored reports so they gain the
//     field on their next lazy revalidation instead of showing neutral labels
//     under a heading that promises winners forever.
// v25: day.climb_by_hour gains a whole-task climb figure — the full quantile
//     fan (p10/p25/median/p75/p90 + n) over every climb of the day, pooled and
//     sorted once, on the 'climb-hourly' series as `wholeTask` and as the
//     table's leading "Whole task" row. day.wind's "Wind by hour" table has led
//     with that row since v5; the climb table beside it never had one, so the
//     day's own climb strength was a figure the report could not state — only
//     six hourly rows to average by eye.
//     Pooled deliberately, and NOT assembled from the hourly rows: a quantile
//     of quantiles is not a quantile. The hours hold very different climb
//     counts — Corryong 2026 open T1 runs 3 climbs in its thinnest hour against
//     453 in its busiest — so a mean of the six hourly medians answers "what
//     did a typical HOUR look like" when the question is "what did a typical
//     CLIMB look like", and it lets a three-climb sliver at the edge of the day
//     weigh as much as the hour that held a third of the task.
//     Measured over the bundled comps, pooling against averaging the hourly
//     medians moves the day's median climb by 0.002–0.125 m/s (corryong 2026
//     open T1/T2/T3: 0.002 / 0.039 / 0.079; corryong 2021 open T1: 0.125;
//     unungra 2020 open T1/T2: 0.117 / 0.063; corryong 2026 floater T1: 0.076),
//     in both directions. Small on a task whose climbs are spread evenly, and
//     largest exactly where the day was lopsided — the synthetic kosci-loop-t1
//     fixture, two hours holding 21 and 158 climbs, differs by 1.488 m/s.
//     Samples are pooled unweighted — one per thermal use, the same population
//     the hourly buckets count — so the total and the rows beneath it describe
//     the same day.
//     No hourly value moves, and the fan is cut by the same helper for both
//     scopes so they cannot drift. The table's first column is renamed
//     "Hour" → "Period" (a whole-task row under a column headed "Hour" is a
//     lie), matching the wind table. The bump rolls stored reports so they gain
//     the total on their next lazy revalidation; a v24 row renders its hourly
//     rows alone until it does, so consumers must tolerate `wholeTask` absent.
// v26: glide.stf_proxy removed, and climb.time_to_core and
//     climb.circle_smoothness become descriptive (direction 'neutral') — the
//     v9/v19 treatment, on the evidence of the first sweep over every
//     non-synthetic competition (27 comps, 194 tasks, 4,959 pilot-task rows;
//     docs/2026-09-02-metric-evidence.md). All three were among the five the
//     bundled 10-task sample could not settle either way.
//     Over the archive none of the three carries a stable sign: they clear
//     their task's noise floor on 12%, 9% and 14% of tasks respectively —
//     about what the floor admits by construction — and where they do fire the
//     sign is a coin flip (58%, 56%, 54% of informative tasks taking the
//     majority sign), with median signed ρ of +0.00, −0.03 and +0.03. A
//     declared direction there is a claim the data contradicts on nearly half
//     of all tasks, so it is dropped; the observed sign per task is still
//     published, and the `winning` phrasings still name what won THAT day,
//     exactly as for every other neutral metric.
//     The two climbing metrics are KEPT because the null result is itself the
//     finding a reader wants: how well you core and how round you circle
//     separate the field far less than where you choose to go
//     (decision.search_fraction, median |ρ| 0.68) and how fast you glide
//     between climbs (glide.speed, 0.64). That tells a pilot where not to
//     spend attention, which a deleted metric cannot.
//     glide.stf_proxy is REMOVED rather than neutralised because, unlike those
//     two, it names no behaviour a pilot can observe or act on: its own
//     explanation concedes it is "a PROXY, and not true speed to fly, because
//     there is no glider polar data". A descriptive metric still has to
//     describe something, and a proxy that never correlates is a failed
//     instrument rather than a fact about the field. Its STYLE_NICKNAMES entry
//     ("Speed-to-fly pilots" / "Constant-speed pilots") goes with it, taking
//     the style clusters from 23 signature dimensions to 22.
//     The two neutralised metrics keep their nicknames but lose their
//     strength/cost hint, because hintFor() returns undefined for a neutral
//     direction — a cluster can still be called "Quick corers", it just no
//     longer asserts that being one is a strength. That is the point of the
//     change, not a side effect of it.
//     The registry is now 25 metrics. Every consumer reads a stored report's
//     OWN metrics array, and MetricReport carries its label, direction and
//     explanation on the row, so a v25 report keeps rendering its
//     glide.stf_proxy entry (and the old directions) until this bump
//     revalidates it. Registry lookups by id in the UI are all fallback-guarded
//     (ConsistencyMap's SHORT_LABELS ?? label; CompAnalysis filters the
//     registry BY the stored ids), so none of them can fault on the orphan.
// v27: glide.extra_distance drops to direction 'neutral' — it is the one
//     metric measured to REVERSE with the day rather than merely weaken. Over
//     123 archived tasks of >= 10 pilots, split at the quartiles of how many
//     pilots made goal: on the easiest quarter of days flying wide of the line
//     costs you (18 tasks cleared their noise floor, 100% of them positive —
//     wide = worse), and on the hardest quarter it goes the other way (12
//     cleared, 83% negative — wide = better). On a day most of the field lands
//     out, the pilots who leave the line to hunt for lift are the ones still in
//     the air, so the deviation marks the survivors rather than a wasted glide.
//     Its 'lower' prior was therefore wrong on roughly half of all tasks, and
//     it is why this metric had the weakest sign consistency (75%) of the
//     eighteen that do separate the field — not unreliability, conditionality.
//     Three explanations also change, none of them a computation:
//       · glide.extra_distance says the sign changes with the day and to read
//         it against how many pilots made goal.
//       · climb.time_to_core and climb.circle_smoothness drop the closing
//         claims that faster coring and rounder circles are better. Both went
//         neutral in v26 while their prose still asserted a direction, which
//         left them contradicting the section they sit in.
//       · climb.exit_decay (already neutral) gains what the archive found: it
//         goes with a better result on days most of the field completes, and
//         makes no measurable difference on days most of it lands out.
//     Evidence: docs/2026-09-02-metric-evidence.md and the new
//     web/scripts/audit-metric-conditions.ts. No metric VALUE moves; the bump
//     rolls stored reports onto the new direction and prose on their next lazy
//     revalidation, and a v26 row keeps serving 'lower' until it does.
// v28: the basis gains `goalCount` — how many of the analysed pilots made
//     goal — and both surfaces print it as the day's difficulty ("14 of 44
//     made goal (32%)"), the CLI leading its day line with it and the web
//     leading the basis box.
//     It is what makes v27 followable. That change told the reader to read
//     glide.extra_distance "against how many pilots made goal", and the page
//     did not state it: the number was on the scores page, for the reader to
//     derive. The same sweep is why it matters beyond that one metric —
//     climb.exit_decay's median ρ against rank runs +0.04 on the hardest
//     quarter of tasks (0–26% in goal, 1 of 30 clearing the noise floor) to
//     −0.31 on the easiest (61–90%, 13 of 33 clearing it, every one of them
//     negative). Leaving lift while it still works pays on an easy day; on a
//     hard day everyone has to milk every climb and it makes no measurable
//     difference. The same gradient appears against the day's peak climb rate
//     — a pure weather variable rather than an outcome — so it is not the
//     result read back into itself (#683, evidence from the sweep behind
//     #681: docs/2026-09-02-metric-evidence.md).
//     Counted over the ANALYSED field, out of the existing `pilotCount`, so
//     the share is CHECKABLE against the report it sits on: same denominator
//     as every correlation, numerator countable in the per-pilot tables. The
//     alternative, scoreResult.pilotScores, was rejected because it can hold
//     pilots buildFieldContext dropped for having no usable fixes — on the
//     CLI, which has no exclusion note, that prints a denominator larger than
//     the report's own tables with nothing to explain the gap.
//     The cost is a bounded disagreement with the sweep that produced the
//     goal-rate bands, which measures `goal / scores.length` over the scored
//     field (audit-metric-conditions.ts). Measured over the bundled comps, the
//     goal COUNT is identical under both definitions on every task — only the
//     denominator moves, and only where tracks were unanalysable:
//     corryong-2021-open-t1 reads 52% here against the sweep's 47% (the
//     largest gap, and enough to cross a band edge), corryong-2026-open-t1 38%
//     against 36%, unungra-2020-open-t3 69% against 64%, and eleven of the
//     sixteen agree exactly. In the BACKEND the two coincide by construction:
//     task-analysis.ts filters pilotScores down to the analysed set before
//     calling buildFieldContext, so what the web publishes is the analysed
//     count either way and only a CLI sweep can see the difference.
//     ESS rate is deliberately not published beside it (ρ ≈ 0.99 over the
//     archive — the same fact twice, and goal is the one pilots talk in).
//     Whether to band it in words ("a hard day") is left open: a label that
//     judges an organiser's task setting should be checked with organisers
//     first.
//     Purely additive: no metric value moves and no correlation changes. The
//     bump rolls stored reports so they gain the count on their next lazy
//     revalidation; a v27 row renders without it until then, and consumers
//     must test for `undefined` rather than falsiness — zero in goal is a
//     real reading, and the hardest one there is.
// v29: the basis gains `airtimeSplitByGoal` — the field-wide airtime split
//     divided between pilots who made goal and those who did not. Each side
//     is pooled over that group (seconds over seconds), so the percentages
//     are of that group's airborne time, not of the day's. The field-wide
//     `airtimeSplit` stays: it still feeds the section-box total ("37 pilots
//     · 88h") and is the fallback on a 0% or 100% goal day, where there is
//     nothing to compare.
//     The field mix is a weighted average of the two groups, and on an easy
//     day it is almost entirely the people who made goal — the rest are
//     averaged away. Splitting the columns is what would show whether they
//     flew a different day (more searching, less gliding).
//     Purely additive: no metric value moves. The bump rolls stored reports
//     so they gain the pair on their next lazy revalidation; a v28 row
//     renders the single field-wide split until then. The pair is omitted
//     when either group is empty, and consumers must tolerate its absence.
// v30: the analysis stops reading the logger's fix interval as behaviour
//     (docs/2026-10-20-logger-interval-evidence.md). Thinning 1 Hz tracks
//     to 5 s over the 187-task archive moved a pilot by 24–48 percentile
//     points on seven metrics, and the archive's real 5–10 s loggers showed
//     the same shifts.
//     - detectThermals' climb window and exit are measured in seconds (10 s,
//       weak for 2 s), not fixes (10, 3). Identical on an even 1 Hz track;
//       on a coarse or gappy one, thermals no longer stretch into the glide.
//       Every thermal-built metric can move for those pilots.
//     - glide.dolphin_fraction and climb.circle_smoothness leave out a
//       pilot logging slower than every 2 s; climb.time_to_core and
//       decision.km_between_climbs one slower than every 4 s. Null with a
//       note, plus a field-summary line naming how many.
//     - day.wind uses centre drift only. The ground-speed fallback filled
//       ~12% of estimates and read 1.5× high, lifting the day's wind by a
//       median 6% (up to 21%).
//     - race.final_glide_init gains a "Final glide through the air" table
//       and a field-summary line: the committed ratio with the wind its last
//       climb measured removed. The metric's own value is unchanged.
// v31: two metrics made to measure what they say (engine review 2026-10-20).
//     - glide.dolphin_fraction counts gain made outside CIRCLING segments,
//       not outside detectThermals' thermals. Those are a vario test with no
//       turning test, so straight lift read as thermalling and weak circling
//       as dolphin flying: 84 % (HG) / 76 % (PG) of the old "dolphin" gain
//       was made while circling, and the old value was unrelated to the
//       described one (per-task ρ median −0.04 HG). The archive finding's
//       sign was the opposite of the behaviour's.
//     - race.final_glide_init divides the optimised ROUTE still to fly — from
//       the climb's exit through every turnpoint not yet reached to the goal's
//       edge — by height above goal, gates on that route, and looks for the
//       last climb up to goal rather than ESS. The straight line to the goal
//       centre ignored an unreached turnpoint for 37 % (HG) / 43 % (PG) of
//       values. The through-the-air factor is summed leg by leg along it.
//     The comp aggregate's new within-task ranking needs no bump: it is
//     computed per request from the stored task reports.
// v32: each reconstructed thermal names where it was against the task's
//     turnpoints (FieldThermalShape.place, thermal-place.ts): in a cylinder,
//     near one, between two, or a distance and bearing from the nearest.
//     No metric moves.
// v33: open-distance tasks are analysed (stage 1). Until now the server
//     refused them, and the engine gave eleven "after the start" metrics no
//     value at all, because each tested the start-of-speed-section crossing
//     and an open-distance task has no start to cross.
//     - Each pilot gains a format-neutral TASK WINDOW (task-window.ts) and
//       the window-scoped metrics read it in place of `sssMs`. A race window
//       is the start → the landing, which is the old test under another
//       name, so NO RACE REPORT MOVES — checked byte for byte over the
//       bundled comps (14 GAP tasks, `--json` and text alike).
//     - An open-distance window is the pilot's FINAL departure from the
//       take-off cylinder → their furthest fix (the fix that scored). A
//       pilot who never leaves the cylinder has none, like a race pilot who
//       never starts. The eleven metrics measure inside it.
//     - A pilot whose TAKE-OFF fix is outside the cylinder is measured from
//       take-off instead, whatever the track does afterwards: the cylinder
//       is not a turnpoint and need not be tagged, so drifting through it
//       on the way out is not a departure. (Big K 2026: the launch moved
//       7.8 km from a 5 km cylinder on two days, and the last-exit rule
//       alone opened those windows 20 to 29 minutes into the flight.)
//     - glide.ld_vs_field treats that window as the one "leg" every pilot
//       shares. Gaggle detection excludes the take-off cylinder as it
//       excludes a race's start cylinder.
//     - Left out of an open-distance report, because they need a course
//       (MetricComputer.needsCourse): the race-craft family,
//       glide.extra_distance and gaggle.departure_winrate. day.wind keeps
//       its hourly view and has no leg view.
//     - The report gains `format` (written only as 'open-distance'; absent
//       means GAP) and its basis `distance` (furthest and median flight),
//       which replaces `goalCount` on a task that has no goal.
//     The bump rolls stored reports; an open-distance task had no stored
//     report to roll. On the open-distance work alone a race report
//     recomputes to the same bytes.
// v34: a verdict from 5 pilots, on an EXACT noise floor. This one DOES
//     change race reports, in `verdict` and `noiseFloor` only. It has its
//     own number, apart from v33, so a store that already holds v33 reports
//     (a dev machine that ran this branch between the two) recomputes them:
//     the verdict inside a stored report is never rewritten in place.
//     - MIN_CORRELATION_N is 5, down from 8, so a small competition gets a
//       verdict at all (Big K 2026 has five pilots).
//     - That is only honest because the floor is now exact for n = 5..18:
//       the smallest attainable |ρ| that shuffled, tie-free ranks reach no
//       more than 5% of the time, derived by counting every ordering
//       (stats.ts, spearmanNoiseFloor). The t-approximation it replaces was
//       too low at every one of those n: 0.877 at n = 5, where the true
//       floor is 1 and |ρ| = 0.9 turns up in 8.3% of shuffles; 0.707 against
//       0.738 at n = 8. From 19 pilots the approximation stays (0.4555
//       against an exact 0.4596 at 19).
//     - Below 5 pilots nothing can pass, and `noiseFloor` says so with a
//       number above 1 (UNREACHABLE_NOISE_FLOOR), which survives the JSON a
//       report is stored as. aggregateComp now takes every task's floor from
//       its n and never from the stored report, so a 3- or 4-pilot task can
//       no longer vote on the sign, whatever its report's age (engine review
//       2026-10-20, 5.2).
//     - Ties: the exact floor assumes none, and no correction is made.
//     Measured over the bundled race comps (14 task reports, 4 comp
//     aggregates): no ρ, n or metric value moves. 45 verdicts change (43 on
//     a task, 2 on a comp-level ρ), every one from 'n too small' at
//     n = 5..7: 39 to 'within noise', 6 to 'strong' (|ρ| 0.786 to 1.0). No
//     verdict at n ≥ 8 changes, though the stored floor does at every n up
//     to 18. Four comp-aggregate sign counts lose the votes of tasks of 3 to
//     5 pilots (five votes), and one label follows: decision.altitude_floor
//     on the Corryong 2026 floaters, 'split' on the strength of a 3-pilot
//     and a 5-pilot task, is now 'quiet'.
// v35: open-distance tasks get their own metrics (stage 2). NO RACE REPORT
//     MOVES: every metric below is marked `openDistance: 'only'` and is not
//     run or listed on a race (evaluate.ts, metricsForFormat) — checked byte
//     for byte over the bundled race comps, `--json` and text alike.
//     - A new family, 'distance' ("Distance craft"), takes the place race
//       craft has on a race report (metrics/distance.ts):
//         dist.speed_made_good, dist.time_on_task — the scored distance
//           taken apart (distance = speed × time), both `outcome`, with a
//           summary of which part accounts for the spread in distance;
//         dist.launch_time — minutes after the field's first take-off;
//         dist.day_left — furthest fix → the end of the last hour holding
//           20% or more of the busiest hour's climbs;
//         dist.direction — scored line against straight downwind, on
//           day.wind's own whole-task wind;
//         dist.track_efficiency — straight line ÷ path flown, the path read
//           every 10 s with each climb counted as entry → exit;
//         dist.ring_time_behind, dist.band_time_lost — the horserace and the
//           waterfall on rings of round distance from the cylinder's edge,
//           emitted as the existing 'horserace' / 'waterfall' series with
//           the new optional `xDistancesMeters`.
//     - decision.low_saves (a count, which follows the length of the
//       flight) is left out of an open-distance report; its sibling
//       decision.low_save_rate (saves for each hour on task) is there
//       instead. The race keeps the count, id and values unchanged.
//     - decision.km_between_climbs on open distance divides the straight
//       line across the task window, not the scored distance, which starts
//       at a cylinder edge a pilot who took off outside it never flew from.
//       It prints its own explanation there (openDistanceCopy, since v36).
//     - The comp aggregate carries `format: 'open-distance'` when every task
//       does. Computed per request, so it needs no bump of its own.
//     The bump rolls stored open-distance reports onto the new metrics; a
//     race report recomputes to the same bytes.
// 36: an open-distance report is worded for an open-distance task. No number
//     moves, on any format; the strings a stored report carries do.
//     - `MetricComputer.openDistanceCopy` (label, explanation, winning) is
//       resolved by `metricCopy()` in `evaluateField`, so the report holds
//       the strings and no consumer branches on the format. Ids, units and
//       directions are untouched: the comp aggregate pairs metrics by id.
//     - Reworded there: decision.search_fraction (label, the "more" badge,
//       explanation, field summary), glide.ld_vs_field (explanation, and no
//       "1 leg compared" note), decision.altitude_floor, gaggle.affinity
//       (explanation and the no-gaggle summary), glide.speed, day.wind
//       (label and explanation: there is no table by leg).
//     - "after the start" reads "on task" in climb.selectivity,
//       climb.departure_band, glide.dolphin_fraction, gaggle.marker_usage and
//       the "no climbs" note of decision.km_between_climbs. "On task" and
//       not "after leaving the take-off cylinder", because a pilot who took
//       off outside the cylinder never left it; it is the phrase the v35
//       metrics already use for the task window.
//     - The command-line ranking is headed "vs rank by distance".
//     - Also rolls reports stored under v35 before dist.launch_time learned
//       to leave out a take-off from another day.
//     A race report recomputes to the same bytes.
// 37: a small field with a tie gets its own exact noise floor. No metric
//     value and no ρ moves; `noiseFloor` and, through it, `verdict` can.
//     - Until now the floor was a function of n alone, from a table that
//       assumes no ties. A tied sample of 5 cannot reach the table's floor
//       of 1 (one tied pair tops out at |ρ| = 0.975), so it could never get
//       a verdict, though only 4 of its 120 orderings do that well.
//     - For n = 5..8 with a tie in either series, the floor is now the
//       exact two-tailed α = 0.05 critical |ρ| of THAT tie structure, counted
//       over all n! orderings (stats.ts, spearmanNoiseFloorFor). It can be
//       lower than the table's floor, higher, or unreachable (2) where the
//       ties leave no ordering rare enough. With no tie, and from 9 pairs
//       up, the floor is the table's, unchanged.
//     - Still a |ρ| and not a p-value, so every reader's `absRho >=
//       noiseFloor` is untouched.
//     - The comp aggregate works the floor out again from the sample each
//       stored report holds, so a report of any age votes by this rule, and
//       its own comp-level ρ (mean percentiles tie often) uses it too.
//     Over the 14 bundled GAP tasks: 21 `noiseFloor` values move, and no
//     verdict and no sign vote does.
// 38: an open-distance report carries `benchmark`: every pilot against the
//     furthest flight, over the ground both covered (benchmark.ts). It is a
//     VIEW beside the ranking, and no metric, ρ, floor or verdict moves.
//     - Optional, and a reader that predates it ignores it. A race report
//       does not carry it and recomputes to the same bytes; `kind` is there
//       so a race benchmark can be added later without a second field.
//     - The benchmark is the pilot with a tracklog who was scored furthest
//       (a manual flight has no track to compare). A tie at the 0.1 km the
//       scorer publishes is named in `tiedWith`.
//     - Compared by distance from the cylinder's edge and never by the
//       clock: each flight from the first time it was at the near end of
//       the shared stretch to the first time it was at the far end.
// 39: on an open-distance report, a thermal's `place` is named against the
//     competition's waypoints and no longer against the task's turnpoints.
//     Such a task usually has one turnpoint, the take-off, so every thermal
//     read as a distance from it; on these comps the waypoints are the
//     landmarks a reader knows the country by.
//     - Inside a task cylinder it is still that turnpoint. Otherwise it is
//       "near" a waypoint within 1 km of the point (a waypoint has no
//       cylinder), else a distance and bearing from the nearest waypoint.
//     - No `between` on an open-distance report: without a course no two
//       waypoints make a leg.
//     - A comp with no waypoints, or a thermal the take-off is nearer to
//       than any waypoint, keeps the turnpoint wording.
//     - The shapes of `place` are unchanged (the waypoint's name is in
//       `turnpoint`), so every reader prints it as before. A race report is
//       named as it was and recomputes to the same bytes.
// 40: the WORDS a report carries are rewritten for a reader who is a pilot
//     and not a statistician. No metric value, ρ, floor, verdict, group or
//     neighbour moves; the bump rolls stored reports onto the new text.
//     - Two labels now read the way their value runs:
//       decision.altitude_floor is "How high the pilot stays between climbs"
//       and climb.circle_smoothness is "How uneven the circles were" (short
//       label "Uneven"). The ids are unchanged.
//     - Every explanation that said "There is no expected direction. The
//       sign of the correlation says…" now says "It can pay either way. The
//       ranking shows … on the day."
//     - Notation is spelt out in summary lines, table headings and notes:
//       "90th percentile" for p90, "median (middle half)" for
//       p25/median/p75, "8 pilots" for n=8, "Estimates" and "Climbs" for the
//       count columns. "Acceptance by hour" is "Lift kept, by hour".
//     - The clustering and similarity paragraphs say what is done in plain
//       words and keep the method's name in brackets (Ward's method, mean
//       silhouette); "z-score" and "cosine" are gone from them.
//     - The race explanations keep the words "after the start", and the
//       clustering paragraph keeps "the GAP ranks of its members", because
//       the open-distance report is made by swapping those exact phrases.
// 41: a race report carries `climbs`: every pilot's climbs after the start,
//     one by one (pilot-climbs.ts), for the report card's comparison with
//     the leader. No metric, ρ, floor or verdict moves.
//     - Optional, and a reader that predates it ignores it. An open-distance
//       report does not carry it: there is no start to count from.
//     - The same thermal segments the metrics read. `climbs` is null for a
//       pilot whose instrument records less often than every 4 s
//       (coarseLoggerGate).
//     - Served on its own route (`…/analysis/climbs`), not in the main
//       report.
// 42: a direction is written as a compass point, not in degrees. No metric
//     value, ρ, floor or verdict moves; the bump rolls stored reports onto
//     the new text.
//     - day.wind: the "Dir (°)" column of both tables is "Wind from", and
//       holds "NW". The series still carry the degrees, for the arrows.
//     - dist.direction: the summary lines and each pilot's note name the
//       compass point. Its value is still an angle, in degrees.
export const TASK_ANALYSIS_VERSION = 42;
