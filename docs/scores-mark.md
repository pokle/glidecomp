# Provisional and official scores

An organiser announces a task's scores as provisional, takes complaints until a
deadline, and then declares them official. FAI Sporting Code S7A §5.5.3 asks for
scores labelled Provisional or Official, with the date and time of issue. The
mark is where that is recorded (issue #1052).

The mark is on one task, in Task settings under "Scores status". It is one of:

| Mark | What readers see above the scores |
|---|---|
| None, which every task starts with | Nothing |
| Provisional | "Provisional", when it was issued, and "Complaints close:" with the time, if the organiser set one |
| Official | "Official" and when it was issued. If the scores have moved since, a line that says so |

It is on the task page, the scores page's "By task", each pilot's score card and
the results record ([results-record.md](results-record.md)). The overall and
team standings add up several tasks and carry no mark. Times are in the
competition's zone.

## The scores stay live

A mark freezes nothing and keeps no second copy. A late track, a penalty or a
new scoring engine still moves scores that were made official. The page shows
the scores as they are now, and says that they have changed since they were made
official. An organiser who needs what they were downloads the results record
when they declare them.

## How "changed since" is known

`web/workers/competition-api/src/scores-mark.ts` owns it.

Making scores official stores a **digest of each class** in the mark: a hash of
every pilot's id, place and points, to the one decimal place that is published.
When the scores are read, the same digest is made of the stored scores being
served, and the two are compared. Nothing is scored on a read.

So it compares scores, not events:

- It is true for a late track, a penalty, a pilot removed or a new engine
  generation, and for any input added later. There is no call site to forget.
- A rescore that moves nothing does not raise it: the admin's "Recompute
  scores", or an engine that differs in the twelfth decimal place.
- It goes away when the change is undone.
- A corrected pilot's name does not raise it. Points moved from one pilot to
  another do.
- While a rescore is under way the page still serves the scores that were made
  official, under its usual "Hold tight" notice. The line appears with the new
  scores.

`scores_mark.changed_classes` names the classes that differ. A task with several
classes says which.

The `ETag` of the scores includes the mark.

## What is refused

Making scores official answers `409` when:

- the stored scores are stale. They are about to change, and nobody has seen the
  ones that would be official. The refusal starts the rescore.
- the same save changes a scoring input, such as the route or the classes. Save
  that first.

Nothing in a refused save is written. After official scores have moved, Task
settings offers "Make the scores official as they are now" (`again` in the
request), which issues them again with a new time.

Changing only the time complaints close keeps the time of issue.

## On other kinds of task

- **A practice day** can be marked. It has scores, and pilots complain about
  those too. They still do not count.
- **A cancelled task, or one with no route**, has no scores, so it cannot be
  marked (`400`) and Task settings does not offer it. A mark made before the
  task was cancelled is kept, not shown, and comes back with the scores.
- **A task with several classes** has one mark, for all of them.
- **A clone** starts with no mark.

## What it is not

- **Not a scoring input.** A change is audited, with a sentence that gives the
  old and new state, and bumps nothing.
- **Not a lock.** "Open for track submissions" is the setting that stops late
  tracks.
- **Not for assistants.** `scores_mark` is not one of the fields an MCP token
  may send (`middleware/mcp-fence.ts`).
- **Not `task.official_results`**, the results another scoring program
  published, which an import attaches to an old task (migration 0031).

Tests: `competition-api/test/scores-mark.test.ts`, `comp/scores-mark.test.ts`,
`results-record/build.test.ts`, `e2e/scores-mark.spec.ts`, `e2e/ssr.spec.ts`.
