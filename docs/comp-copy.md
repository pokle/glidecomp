# Starting the next competition, or the next task, from one that exists

Most of a competition is the same as last year's: the same wing, classes and
scoring, the same waypoint file, and most of the same pilots. Three pages let
an organiser start from what is already there.

| Page | Reached from | Server |
|---|---|---|
| `/comp/:id/copy` | Settings → **Copy to a new competition** | `POST /api/comp/:id/clone` |
| `/comp/:id/pilots/copy` | Pilots ⋯ → **Copy from another competition…** | `GET /api/comp/:id/pilot/copy-sources`, `GET` / `POST /api/comp/:id/pilot/copy` |
| `/comp/:id/task/:t/route/copy` | Route editor → **Copy from another competition** | `GET /api/comp/:id/task/:t/route-sources` |
| (no page: the task opens) | Task ⋯ → **Clone task** | `POST /api/comp/:id/task/:t/clone` |

Clone task is admin-only and has no page of its own (see "Cloning a task",
below). All three pages are admin-only and are served as noindex shells by
`functions/comp/[[path]].ts`. Each one keeps its state in the URL, so Back and
a reload work as they do on any other page.

## Copying a competition

Code: `web/workers/competition-api/src/routes/comp-copy.ts`,
`web/frontend/src/react/pages/CompCopyPage.tsx`.

The copy is a new competition. The organiser who copies it is its organiser.

**Always copied:** the settings. These are the wing (`category`), the pilot
classes and the default class, the scoring format, the GAP parameters
(including the HG Class 2 classes), series scoring and the FTV factor, the
timezone, open uploads and open registration.

**Copied unless the organiser unticks it:**

- the waypoints (`comp_waypoints`, copied inside the database), and with
  them the hazards and areas of interest (`comp_area_features`,
  [area-features.md](area-features.md)). Both are what is known of the area,
  so one tick box, "Waypoints", brings both or neither;
- the pilots (see "Copying pilots", below);
- the other organisers (`comp_admin` rows), in their order, after the
  organiser who made the copy.

**Never copied:**

- the tasks. A task is set on the day. To use a route again, copy it into the
  new task's route editor.
- the close date. The copy gets one month from today, as a new competition
  does.
- the organiser's notes. These are usually about one year.
- the share key. The copy gets a new one.

The copy is **hidden** (`test = 1`), as every new competition is. Its
`settings_reviewed` is 0, so the setup guide asks the organiser to review the
settings. The close date is new, so the review is necessary.

The new competition's audit log records the copy: one line that names the
source and what came with it, and the pilot lines described below. The source
competition's log does not change.

A copy counts towards the 50 competitions an account can organise.

## Copying pilots

Code: `web/workers/competition-api/src/roster-copy.ts` (used by the clone too),
`web/frontend/src/react/pages/CompPilotsCopyPage.tsx`.

A copy **adds** pilots. It does not change or remove a pilot who is already on
the roster.

- **Only from a competition the caller organises.** A roster holds emails and
  phone numbers. If the caller is not an organiser of the source, the server
  answers "not found", whether the competition is hidden or not.
- **Already here** means the same GlideComp account, any of the same
  sporting-body IDs, or the same email (the registered one or the linked
  account's). These pilots are listed with the reason and are not copied.
- **A name alone never decides.** A pilot with the same name as someone on the
  roster is copied. The review page shows the two names together, so that the
  organiser can delete one if they are the same person. This is the rule in
  CLAUDE.md: names may propose, never dispose.
- **Links to accounts.** A linked source row stays linked, and as sure as it
  was (`link_basis`). The source is a competition the caller organises, so the
  link is already established. An unlinked row goes through the import's
  resolver (`pilot-resolver.ts`: an email, then an ID, never a name alone). An
  account that an organiser unlinked from the source row stays unlinked from
  the copy. A pilot who added themselves to the source still says "added
  themselves" in the copy.
- **Classes.** A class that the target competition does not have becomes the
  target's default class. The review page says so.
- **Teams** go through `TeamSpellings`, as every write of `team_name` does.
- **Left behind:** the WPRS points and where they came from (a ranking as it
  stood in one month; use "Fill from CIVL" again), and the first start order
  (one year's launch order).

A copied pilot has no tracks, manual flights or statuses. Thus no task score
changes, and nothing is marked stale. The audit log gets one line for each
pilot, up to five pilots. For more than five, it gets one summary line. This
is the same rule as the bulk save.

## Copying a route

Code: `web/workers/competition-api/src/route-sources.ts` and
`routes/route-copy.ts`, `web/frontend/src/react/pages/TaskRouteCopyPage.tsx`.

The list holds every task with a saved route in a competition that the caller
can see (`visibleCompsFilter`), except the task itself. A hidden competition
is listed only for its organisers. This competition's other tasks are listed
too.

**The order is nearest first.** The distance is measured from each route's
first turnpoint (its take-off) to the **nearest** point that this competition
already knows about: one of its waypoints, or a turnpoint of one of its routes.
The nearest point is used, not a centre, because a regional waypoint file can
cover 300 km. Routes within a kilometre of each other are listed newest first.
When the competition knows no point yet, the whole list is newest first.

The distance only sorts the list. It never removes a route from it. The search
box narrows the list by words in the competition name or the task name. The
distances are WGS84 geodesics from `geo.ts`. They are exact: a chord through
the ellipsoid is a lower bound on the geodesic (`chordLowerBound`), so most
Vincenty calls can be skipped without changing the answer.

The page is one of the route editor's own pages (#812), like Load from
XContest, so it edits the same **draft** of the route (`comp/route-draft.ts`,
[drafts.md](drafts.md)). When the organiser chooses a route, the page reads
that task through the ordinary task route and loads it into the draft. If the
draft already holds turnpoints, it asks first. Then it goes back to the route.
The route is **unsaved** work, and a reload keeps it. Save is the ordinary
route save, with its own checks, audit entry and score bump.

Start gates, the goal deadline and the take-off window keep their **local**
time (`rebaseRouteTimes()` in `comp/comp-copy.ts`). An `.xctsk` stores these
as UTC times of day. Thus a 12:30 start copied from January to April would
otherwise move to 11:30 when daylight saving ends.

## Cloning a task

Code: `web/workers/competition-api/src/task-clone.ts` and the clone route in
`routes/task.ts`; the ⋯ row is in `web/frontend/src/react/pages/TaskDetail.tsx`.

Most days of a competition fly from the same hill under the same settings, so
an organiser can set up the next day from the last one. **Clone task**, in the
task page's ⋯, adds a new task to the same competition and opens it. The copy
is a new task. The task it was cloned from does not change.

**The name and the date move on together.** The last number in the name goes
up by one until no task in the competition has that name (case and spacing
ignored). The date moves on by the same number of days. Thus "Day 1" on
20 January becomes "Day 2" on 21 January; if "Day 2" already exists, it becomes
"Day 3" on 22 January. A leading zero keeps its width ("Task 09" → "Task 10").
A name with no number is the first of a series: "Practice" becomes
"Practice 2", one day later. The organiser can change either in Task settings.

**Copied:** the route (`xctsk`), the pilot classes, the task's own scoring
parameters (`task.gap_params`, which imported comps carry), and whether it is a
[practice day](track-submission.md#a-practice-day). Practice days are often
several in a row.

**Not copied**, because each belongs to the day that was flown: tracks,
manual flights, statuses and penalties, the stop announcement time, the
weather notes, the official results, the
[provisional or official mark](scores-mark.md), a closed submissions switch (the
copy is open for submissions), and [Cancelled](track-submission.md#a-cancelled-task).

Start gates, the goal deadline and the take-off window keep their **local**
time, as when a route is copied (`rebaseXctskTimes()`, the server's copy of
`rebaseRouteTimes()`). This matters only when the new date is across a
daylight-saving change.

The audit log records one line for the new task: its name, date and classes,
the task it was cloned from, and what came with it. A copy with a route gets
its scores row at once, as a new task does. A clone counts towards the 50 tasks
a competition can hold.
