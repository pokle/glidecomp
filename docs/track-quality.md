# Track data quality

FAI S7A §4.4.2 — the verification software must check that "all points used to
verify the flight occurred at reasonable times". Current-state reference.

`web/engine/src/track-quality.ts` assesses every tracklog against its task.
`assessTrackQuality()` is pure, and returns a report of findings each already
rendered as a sentence.

## The checks

**HARD** — withholds the track from scoring *and* from task analysis:

- no fixes at all — a file that would not parse, or parsed without a single B
  record (`no-fixes`, "Track holds no flight"). No override can score it:
  there is nothing in it to score.
- not flown on the task's day (`wrong-day`): the track took off on another
  calendar day of the competition's zone, or its file has no date header and
  so names no day. One rule, `judgeTrackDay()`, with no tolerance: see
  [The day](#the-day).
- no fix within 100 km of any turnpoint

**SOFT** — annotates only:

- never left the take-off cylinder
- no sign of flight
- implausible sustained speed

Soft checks only annotate because a short honest flight still earns the S7F
§5.3/§8.6.1 minimum distance.

## The day

A tracklog belongs to the calendar day, in the competition's zone, on which
it **took off** (its first fix when no take-off is found). That day must be
the task's day.

- **The local day, never the UTC day.** An Australian task flies 00:09 to
  04:13 UTC on its own local day, and a dawn launch there is the UTC day
  before.
- **The take-off, never "any fix".** A logger left on after yesterday's
  flight has fixes today. A logger switched on at breakfast has none before
  today. Only the take-off says which day the flight was.
- **No tolerance.** Until December 2026 a track up to one day out was only
  flagged and still scored, for the sake of loggers with their date set
  wrong (three files of 80 on Bright Open 2020 task 1). The owner withdrew
  that on 5 December 2026: every tracker takes its date from GPS, and a clock
  a day out looks the same as yesterday's flight. See
  `web/engine/scoring-changes/065-track-day-is-takeoff-day.md`.
- **A file with no date header names no day.** The parser stamps its fixes
  with the day it was read, so on the task's own day it would look right. The
  header is what is judged.
- **A competition with no zone yet** (no task has a located route) cannot
  place a local day. A track is then wrong only when no fix falls within the
  task's UTC day, 14 hours either side.

**The upload routes apply the same function and refuse the file**
([track-submission.md](track-submission.md#a-track-is-filed-on-the-day-it-was-flown)),
so an upload cannot be accepted and then called "from a different day" here.
This check is what still catches a track that was on file before the refusal
existed, and a task whose date was changed under its tracks.
`bun run find-misfiled-tracks` lists them.

## A withheld pilot is never deleted from the scores

`buildClassScore` seats them last at 0 with the reasons
(`PilotScoreEntry.track_excluded`).

Before that fix, removing a track made the pilot vanish entirely — uploading
auto-sets them "Landed", which counts in neither `numFlying` nor `numDNF`.

They stay out of both S7F §9.1 buckets deliberately, so a false positive can only
ever change **that one pilot's** score.

## The organiser overrides

§4.4.6 makes rejection the organiser's call, so every verdict is overridable per
track (`task_track.quality_override`, migration 0024).

The verdict is computed on the read path and cached as the `"quality"`
`track_analysis` variant — **never** stored on `task_track`, because it depends
on the task's route, date and zone, all of which an admin can edit.

**Where an organiser makes the ruling.** On the pilot's page for the task
(`/comp/:id/task/:id/pilot/:id/manage`, `pages/TaskPilotPage.tsx`): "Score
this track anyway" while a check withholds the track, and "Withhold this track
again" once it is overruled. Both are one press, and the second undoes the
first. Each writes its own line in the public activity log
(`PATCH …/quality-override` in `routes/igc.ts`). A second press of the same
ruling writes nothing.

- **A file with no fixes is offered no ruling.** `isWithheld()` keeps it out
  whatever the flag says, so the score publishes
  `track_excluded.overrulable: false` and the page shows no row.
- **The report card says it was overruled.** A scored track with a hard
  verdict can only be an overruled one, so its note is headed "Tracklog
  accepted by the scorekeeper" and lists the findings
  (`score-detail/TrackNotes.tsx`). It never calls a scored track excluded.

## Re-tuning the thresholds

Thresholds are calibrated against the whole archive. Re-tune them only with both
of:

```
bun web/scripts/audit-track-quality.ts
GLIDECOMP_COMPS_DIR=<archive>/comps bun web/scripts/audit-track-quality.ts
```

which reported **exactly one HARD finding across 5,112 real tracks** before
the day rule changed in December 2026. The archive has not been re-measured
since; the three Bright Open 2020 files stamped a day late are expected to be
added to that one.

`track-quality.ts` is in `SCORING_ROOTS`, so a threshold change rolls the
engine generation on its own and re-scores every competition — and CI asks for
a note in `web/engine/scoring-changes/` saying what moved. See
[scoring-version.md](scoring-version.md).
