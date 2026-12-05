# A track counts only for the day it took off (points move for a few pilots)

Track quality's `wrong-day` check has one rule and one severity now. A
tracklog belongs to the calendar day, in the competition's time zone, on which
it took off. If that is not the task's day, the track is withheld from scoring
and the pilot is seated last at 0 with the reason, as for any withheld track.

The upload routes apply the same function (`judgeTrackDay`) and refuse such a
file before it is stored, for every caller, organisers included. This note is
about tracks that are already on file.

## What changed

| Case | Before | Now |
|---|---|---|
| No fix within the task's day, by more than a day | withheld | withheld |
| No fix within the task's day, by up to a day | flagged, **scored** | **withheld** |
| Took off the day before, still flying after 20:00 local | not flagged, **scored** | **withheld** |
| Took off after midnight, before 04:00, the day after | not flagged, **scored** | **withheld** |
| File with no readable date header | flagged, **scored** | **withheld** |
| Competition with no time zone yet | UTC day, 14 hours either side | the same |

The first three "scored" rows came from a tolerance: the task's day was padded
by four hours each side, and a track up to a day beyond that was treated as a
logger with its date set wrong. The owner withdrew the tolerance on 5 December
2026. Every tracker takes its date from GPS, and from the tracklog alone a
clock a day out cannot be told from yesterday's flight, which is the mistake
pilots do make: on Big K 2026 a Day 2 flight was scored on Day 1 until its
pilot replaced it.

A file with no date header is stamped by the parser with the day it was read,
so it names no day at all. It used to be scored; it is withheld.

An organiser can still accept a withheld track (FAI S7A §4.4.6). The override
is unchanged.

## Whose points move

- **Bright Open 2020, task 1** (in the archive, not bundled). The old rule's
  own record is that three pilots of 80 have files stamped the day after the
  task and were scored, one of them 4th, in goal. Under this rule they are
  withheld and score 0 unless the organiser accepts their tracks, and the
  other pilots' points on that task move with the smaller field. This is
  expected from that record. It was not re-measured.
- **The 15 bundled tasks (446 tracks):** no track changes verdict. Measured
  with `bun web/scripts/audit-track-quality.ts` before and after.
- **The archive (about 5,100 tracks) was not measured** for this change: it
  was not available where the change was made. Run
  `GLIDECOMP_COMPS_DIR=<archive>/comps bun web/scripts/audit-track-quality.ts`
  and add what it finds here. The known archive cases are the three Bright
  Open files above and the New Zealand track on Corryong Cup 2025, which was
  withheld before and still is.
- **Competitions on glidecomp.com:** `bun run find-misfiled-tracks` lists
  every track this rule withholds. On Big K 2026 it lists the two that were
  already withheld, and no others.

For every other pilot, **no points move**. The engine generation rolls, so
every competition recomputes once.
