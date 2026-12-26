# Organiser guide: outline

Date: 2026-12-26
Status: outline, for review. No page is written yet.

A guide for the people who run a competition on GlideComp: how to set one up,
how to set tasks, how to score a day, and how to put things right.

Each entry below is a heading of the guide, with the facts it has to give. The
facts were checked in the code on the date above. Button and menu names are
the ones on the screen.

## What was looked at

- The organiser's screens, and the docs behind them.
- The public activity logs of the 13 competitions listed on glidecomp.com,
  without the sample. Eight are past years, imported, with few changes in
  them. The other five were set up by their organisers. What those logs show
  being changed or put right is marked **[seen]** below. Five is a small
  number: the marks say that something has happened, not how often it does.

## Who reads it

| When | What they want |
|---|---|
| Weeks before, at a desk | To set up everything once, in the right order |
| On the hill, on a phone | One step: set the task, or change it |
| After landing, on a phone | To see who is missing, and publish scores that are right |
| Something is wrong, and a pilot is waiting | The fix, found by what they can see |

So the first four pages follow the order of a competition, and the fifth is
looked up by symptom.

## Where it goes

Content pages at `/organisers`, beside `/scoring` and `/assistant`: prerendered,
readable without signing in, and found by a search engine. Linked from the
footer, from the setup guide on the competition page, and from each settings
page to its own section.

The guide says "organiser". It says once that Settings calls them admins.

---

## 1. Run a competition: the short version (`/organisers`)

The whole job on one page. Each line links to its section.

1. Create the competition. It starts hidden.
2. Check the settings: wing, classes, scoring format, close date.
3. Add the waypoints. Check their altitudes.
4. Add the pilots, each with an email or an ID.
5. Rehearse with a test pilot and a test track.
6. Make it public. Send pilots the link.
7. Each day: set the task, collect the tracks, mark who did not fly, check the
   scores.
8. At the end: close it, and download the results record.

## 2. Set up the competition (`/organisers/set-up`)

### 2.1 Create it

- Competitions → **+**. It needs a GlideComp account and a name.
- **Wing.** The form starts on hang gliding. The wing chooses the CIVL scoring
  defaults, so a paragliding competition left on hang gliding is scored by the
  wrong rules.
- **Pilot classes.** Name every class now. A class added later is not added to
  the tasks that exist: each task has to be opened and changed. **[seen: six
  tasks changed one by one]**
- It starts hidden. Only organisers, and people sent its link, can see it.

### 2.2 The settings to decide before the first task

One table: the setting, what it does, what happens if it is wrong.

- **Scoring format**: GAP, or open distance.
- **Series scoring**: sum of task scores, or FTV. A new paragliding competition
  starts on FTV, and a hang gliding one on sum.
- **Close date.** Set to one month after the day of creation if you do not
  choose. After it, nobody can add a track, organisers included. **[seen]**
- **Timezone.** Taken from the first route. Until then, times are UTC.
- **Let pilots register themselves by submitting a track.** On to begin with.
- **Let registered pilots record flights and statuses for each other.** On to
  begin with. It also controls submitting without an account. Turning it off
  does not stop a signed-in pilot from submitting their own track.
- **Advanced scoring settings.** Leave them, unless your local rules say
  otherwise. Changing one re-scores every task, and the change is in the public
  activity log. **[seen: nominal distance changed six times in nine
  minutes, the day after the flying]**
- **Notes for every pilot**: briefing time, retrieve, contacts.

### 2.3 Waypoints

- Upload a file (`.wpt`, `.cup`, `.csv`, `.txt`, `.gpx`, `.kml`), or add points
  on the map.
- **Check altitudes** compares each one with the terrain. A difference over
  300 m usually means wrong coordinates.
- Changing a waypoint later does not change a task that already uses it.
- **Import hazards** from a Google My Maps map. It is a copy: import again when
  the map changes.
- What pilots get from the page: a file for their instrument, a QR code, and
  **Area map (PDF)** to print.

### 2.4 Pilots

- Three ways: one at a time, **Import CSV**, or **Copy from another
  competition**.
- **Give every pilot an email or a sporting-body ID.** It is how a track finds
  its pilot. A name is never enough: a pilot listed by name alone cannot
  submit without signing in, and may end up on the list twice. **[seen: pilots
  listed by first name only, and one of them then on the list twice]**
- **An imported CSV is the whole list.** A pilot who is not in the file is
  removed, with their tracks. The review page names them before you import.
- **Fill from CIVL** adds missing CIVL IDs and ranking points. It overwrites
  nothing.
- Teams: pick the name from the list, so one team is not scored as two.

### 2.5 Other organisers

- Settings → Access → **Admin emails**. Each person needs a GlideComp account
  first.
- Have at least two.

### 2.6 Rehearse while it is hidden

- **Add test pilots**, make a task, use **Create test IGC**, submit the file,
  read the score.
- Delete the test pilots and the test task before going public.

### 2.7 Go public

- Settings → Access → turn off **Hidden?**. Until then a pilot cannot submit a
  track, even with the link.
- What to tell pilots at the first briefing: the competition's address, and
  "submit at glidecomp.com after landing".

## 3. Set a task (`/organisers/tasks`)

### 3.1 Make the task

- **New task**, or **Clone task** from the day before, which copies the route
  and classes and moves the name and date on by one.
- One task for all classes, or one task each on the same day.

### 3.2 Build the route

Which way to use, by what you have:

| You have | Use |
|---|---|
| The route in your head | **Quick entry**: `ELLIOT 400m to, ELLIOT 5k sss exit 13:30, TOWONG 400m, CORRY 400m goal` |
| A map in front of you | Tap the waypoints, in order |
| A task made in XCTrack | **Import .xctsk** |
| An XContest task code | **Load from XContest** |
| Last year's task | **Copy from another competition** |
| An AI assistant | [glidecomp.com/assistant](https://glidecomp.com/assistant) |

Nothing is saved until **Save**.

### 3.3 The start

- Race to goal, or elapsed time. What each does to a pilot's time.
- Exit or enter.
- Gates: the first, how many, how far apart. Shown in the competition's
  timezone, or in UTC when it has none yet.
- What an early start costs, in each wing.

### 3.4 Goal

- Cylinder or line. The deadline.

### 3.5 An open-distance task

- One turnpoint, marked Takeoff. No start and no goal. Distance counts from
  where the pilot leaves the cylinder, so its radius matters.

### 3.6 Check it before the briefing

A list to read down: start and ESS are set, radii, gates in local time, goal
type and deadline, total distance, date, classes. What each warning on the
route page means.

### 3.7 Give it to the pilots

- **Share task** has the XCTrack file. It carries the start, the gates and the
  goal.
- **QR code** carries the turnpoints and radii only. Pilots set the start and
  gates themselves, so read them out.

### 3.8 Change it after the briefing

- Edit and save. Every pilot who has loaded it must load it again.
- If there are tracks already, they are scored again on the new route.

## 4. Score the day (`/organisers/scoring`)

### 4.1 How tracks arrive

- The pilot submits at glidecomp.com/submit. The file's date chooses the task.
- With or without an account: what each needs.
- You can submit for any pilot, on the same page or from **Manage pilots &
  tracks**.
- The registered pilot is emailed about every track, when there is an address.

### 4.2 Who is missing

- Task page → **Manage pilots & tracks**. Pilots without a score are at the
  bottom of each class.
- **Did Not Fly**: at launch, chose not to fly. In GAP scoring it counts
  towards launch validity, so it can lower everyone's points. Mark every one.
- **Absent**: not at launch. Not counted.
- **Present** is where everyone begins. It is not counted either, so a pilot
  who chose not to fly and is left on it can make the day worth too much.

### 4.3 A pilot with no track

- **Add manual flight**: the last turnpoint reached, where they landed, and the
  finish time.

### 4.4 A track GlideComp questions

- **Withheld**: scored 0 until you rule on it. What the checks are, and **Score
  this track anyway**.
- **Flagged**: scored as normal, with a note.

### 4.5 Penalties and bonuses

- Points, a percentage, or both. The reason is public.

### 4.6 A task stopped in the air

- Task settings → **Task stop**. What it does to the scores.

### 4.7 Check the scores

- There is no publish button. Scores are public as each track arrives.
- "Hold tight, scores are being re-scored": what it means, and how long.
- What to look at before you announce: the number of pilots, the validity, the
  winner's score card.
- Any pilot can open their score card and see where each point came from.
- Turn off **Open for track submissions** to stop late tracks for one day.
  Organisers can still add them.

## 5. Put something right (`/organisers/fix`)

Each entry has the same four lines: what you see, why, what to do, and what
changes in the scores. Every change is in the public activity log, under your
name.

### 5.1 Pilots

| What you see | What to do |
|---|---|
| The same pilot twice **[seen]** | Keep the entry with the right email or ID. Upload their tracks to it. Then remove the other, which deletes its tracks |
| A pilot's entry is linked to somebody else's account **[seen]** | The pilot's page → **Unlink account**. The tracks and scores stay |
| "No pilot with that email address is registered" | Add the pilot, or correct the email or ID |
| "Which registration are you?" | The pilot picks their own entry. If you pick one for somebody else, you link it to yourself |
| "… does not accept pilots registering themselves" | Add the pilot, or turn on registration |
| A pilot in the wrong class or team | Change it on the pilot's page |

### 5.2 Tracks

| What you see | What to do |
|---|---|
| "This track was flown on Mon 30 Nov…" **[seen]** | Submit it to that day's task. Nobody can override this. If the task's date is wrong, correct the task |
| A track is withheld | Read the reason. If you accept the track, **Score this track anyway** |
| "Track never left the take-off cylinder" **[seen]** | Nothing, if the pilot landed there. It is scored. If it is the wrong file, replace it |
| A track is on the wrong pilot | Upload it to the right pilot. On the wrong one, set Absent, then Present: their track stops being scored |
| A good track was replaced by a bad one | Upload the good one again. The replaced file is not kept, so ask the pilot for it |
| You marked a pilot Did Not Fly, and they flew | **Restore track** |
| "This track is already on file for Day 1" | One flight counts for one day. Check which day it belongs to |
| The file is too large | The limit is 2 MB. Trim it to the flight: most loggers record for hours either side |

### 5.3 The task

| What you see | What to do |
|---|---|
| A turnpoint, radius, start or gate is wrong **[seen]** | **Edit route** and save. Every pilot is scored again |
| Every pilot started early, or an hour out | Compare the gates with the briefing, and the timezone in Settings → General |
| Tracks were withheld when you changed the task's date | A track counts only on the day it was flown. Put the date back, or correct it |
| "Task warnings", and a line that says "missing classes" | Task settings → tick the class |
| The task was stopped | Section 4.6 |
| The day was cancelled | [To decide: see "Trouble the guide cannot fix", 2] |

### 5.4 The scores

| What you see | What to do |
|---|---|
| Everyone's points are low | Open a score card and read the day's validity: launch, distance, time |
| One pilot's points look wrong | Read their score card, then check, in order: class, track, start, penalty |
| A change is not showing | Wait for "Re-score finished". Then Scores ⋯ → **Recompute scores** |
| Scores moved, and nobody touched them | The activity log lists every change here. GlideComp also re-scores every competition when its scoring rules change. Keep the results record |
| A pilot disputes a score | Go through the score card together. Then rule: accept, penalise, or correct the task |

### 5.5 The competition

| What you see | What to do |
|---|---|
| "… has closed for track submissions" | Settings → Access → move the close date |
| Another organiser cannot edit | Add their account's email under Admin emails |
| A hidden competition's link reached the wrong people | Settings → Access → **Reset link** |
| You are about to delete a competition or a task | It cannot be undone. All its tracks go too |

## 6. Finish, and start the next one (`/organisers/finish`)

- Collect the last tracks. Settle disputes. Let the competition close.
- **Download the results record (PDF).** GlideComp keeps no copy of the scores
  as they stood, so this file is the record. **Results data (ZIP)** has the same
  results as spreadsheets.
- Next year: **Copy to a new competition** brings the settings, waypoints and
  pilots. It does not bring the tasks, the close date or the notes.

## 7. Reference (foot of `/organisers`)

- Who can do what: visitor, pilot, organiser. From the table in
  [track-submission.md](track-submission.md#what-is-possible-and-when).
- Limits: 50 competitions for each organiser, 50 tasks and 250 pilots for each
  competition.

---

## Trouble the guide cannot fix

Writing the outline turned these up. In each one the guide would have to
explain a way round, and a change to the app would be shorter.

1. **A sentence on the organiser's page for a pilot is wrong.** It says "Absent
   and Did Not Fly count towards the task's launch validity". Only Did Not Fly
   does
   (`numPresentIn()` in `scoring/task-score.ts`,
   `pages/TaskPilotPage.tsx:355`).
2. **A cancelled day has no answer.** The choices are to delete the task, with
   its tracks, or to let it score.
3. **A track cannot be moved to another day, or taken off a pilot, from the
   app.** The server can do both. No page has the button.
4. **Two entries for one pilot cannot be merged.** The tracks have to be
   uploaded again.
5. **A new class is not offered to the tasks that exist.** Removing a class
   does change them.
6. **An admin email with no account is dropped without a word**, as long as
   another address in the list has one (`resolveAdminIds()` in
   `routes/comp.ts`).
7. **The QR page does not say that it leaves out the start and the gates.**
8. **Scores have no provisional or official mark.** An organiser who has to
   announce them as one or the other has no place in the app to do it.

## Questions for the owner

1. Pages on the site at `/organisers`, as above, or something else (a PDF, a
   doc)?
2. What should an organiser do about a cancelled day?
3. Does the guide teach the sport's side as well (choosing a start radius, when
   to stop a task), or only GlideComp? The outline assumes only GlideComp, with
   links to `/scoring`.
4. Pictures: screenshots go out of date with each change to a page. The outline
   assumes none to begin with.
5. Which of the eight items above should be fixed before the guide is written?
