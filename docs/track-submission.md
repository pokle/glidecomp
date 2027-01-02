# Track submission

How an IGC file gets into a competition, and the trade-off the quick path makes.
A pilot who has just landed wants to do one thing, so `/submit` asks for the
file first, and needs no account where the organiser allows that.

## The flow

**`/submit`** (`src/react/pages/SubmitTrack.tsx`) is a real page, reached from
every page through the bar (issue #863): it is one of the three top-level
places in the main menu and in "Elsewhere" under every title
(`rac/page-bar.tsx`, and `SiteHeader.astro` on the content pages). On the
competition and task pages, while the reader may submit, **Submit your track**
is a labelled button of the bar ("Submit", after ⋯) that links here with
`submitTrackPath()`. It is not a row of ⋯: pilots who did not know the app did
not find it in a menu (docs/interaction-guide.md 5.4). The form's own button
is **Submit**, in the bar's right slot, live once a file is chosen; the result
appears on the page.

The home page's hero has it as its main button, **Submit your track**, with
**All competitions** beside it. Both are on screen on an iPhone without
scrolling. Under them it says *"Free · Submit a track and read the scores
without an account"*.

The page asks for the file, and only the file. Everything else is answered
from it where it can be ([The file answers first](#the-file-answers-first)):

1. **The IGC file**, or several. Until one is chosen, **Choose IGC file…** is
   the only control on the page, drawn as its main action. Submit in the bar
   is not live yet.
2. **Each file is then a card of its own**, titled with the file's name. The
   card holds the flight the browser read in the file, the **task** it goes
   to (from `GET /api/comp/open-now`: the file's date chooses it) and its
   **pilot**: an identifier the organiser already registered, or the pilot
   the file's logger has flown for
   ([Which logger is this?](#which-logger-is-this)). Nothing about a file is
   anywhere else on the page.
3. **The competition** is the one thing said outside the files' cards, in the
   first card: every file goes to it.

The page is the same for one file and for thirty
([One layout](#one-layout-for-one-file-and-for-thirty)).

`?comp=` and `?task=` name the competition and the task, so the URL is worth
putting on a poster or behind a QR code at launch.

### One flow, one page

The logic lives in `src/react/comp/SubmitTrackForm.tsx` and its DOM-free half
in `submit-track.ts`, and `pages/SubmitTrack.tsx` is the only thing that
renders it. Every other way in is a **link** to that page, built by
`submitTrackPath()` in `lib/slug.ts`:

- The **task page** (`pages/TaskDetail.tsx`, and the Scores section inside it,
  `comp/TaskScoresPublic.tsx`) links to `/submit?comp=<id>&task=<id>`. The task
  is already known, so the file's card shows it as one row, which opens the
  list of tasks.
- The **comp page** (`pages/CompDetail.tsx`) links to `/submit?comp=<id>`.
  From a comp page the task is still an open question, and the file's date
  answers it.

It is a page and not a dialog over the task page (#820, the interaction
guide's "no full-screen overlays" rule, 2.1): a dialog with text fields brings
up the keyboard over a fixed layer, which is where the iPhone bugs were. As a
page it gets the browser's Back (which returns to the task page), a reload
that keeps the same task, and a URL that can be shared.

Nothing is handed to the page in memory, because a reload or a shared link
would not have it. The page works out for itself:

- **The task's names**, which it looks up from the two ids (see
  [Picking the task](#picking-the-task)).
- **Whether this person may submit for other pilots**, and the roster to pick
  from: an admin of the chosen comp always, and a pilot on its roster when the
  comp has `open_igc_upload` on. It asks again whenever the chosen comp
  changes.
- **A hidden comp's share key** rides in `?comp=`, as it does in a comp URL
  (`compUrlId()`), so the comp still resolves for its organiser. Its link's
  visitors are never offered the link at all, because every write route
  refuses them.

Both the comp page's link and the task page's are mount-gated, because both
pages are server-rendered and whether the link shows depends on who is asking
(an organiser keeps it on a closed or hidden task). Neither is gated on a
session.

An answer the form already has is never hidden. A task that a link named, or
that the file's date chose, is shown on the file's card with its date, and the
competition is shown in the first card. Filing a track against yesterday's
task without ever being shown which task it was is the commonest way this
kind of flow fails.

On success the form is replaced by what was received, and stays there until the
pilot leaves. The first button at its foot, **View score card**, goes
to what was made. When several tracks were sent, each receipt has its own. Back
still returns to the page they came from.

### The file answers first

The file holds most of the answers, so it is asked for first and read in the
browser before anything is sent (`preflightIgc()` in
`src/react/comp/submit-preflight.ts`).

- **Its fixes say which day it was flown, and so which task it is for.** The
  file's card shows the flight (day, take off, landing, airborne time, track
  length). The receipt shows the same summary, made by the same parser and
  the same conversion (`toFlightSummaryWire()` in the engine), so the preview
  and the receipt cannot describe one flight in two ways.
- **Its A record says which logger wrote it**, and the tracks already on file
  say which pilot that logger has flown for
  ([Which logger is this?](#which-logger-is-this)).

The evidence is the tracks pilots had submitted to glidecomp.com by December
2026: the local date of the flight named the right task for every one of them.
Two were on file against the wrong day, because nothing had compared the
file's date with the task's before the upload. The server now refuses such a
file: [A track is filed on the day it was flown](#a-track-is-filed-on-the-day-it-was-flown).

The rules are in `src/react/comp/submit-files.ts`. They are DOM-free and
tested directly (`submit-files.test.ts`). The form stores only what a person
said, and asks the rules on every render what follows from it
(`routeFiles()`), so nothing is left over from a file that has since been
changed.

**The day is read on the competition's calendar.** A task's date is a day in
the competition's time zone, and a tracklog's fixes are in UTC. A flight that
took off at 10:30 in Corryong on 5 December is dated 4 December by its file.
`flightDayIn()` reads the take-off (or else the first fix) in the
competition's zone. It uses the header's date only when no fix carried a time.

**The file's day decides the task.** `decideTask()` holds the rule (owner's
decision, 5 December 2026). The server refuses a track on any task of
another day, for everyone, so a task that a link named or a pilot picked can
be right only when it is a task of the file's day.

| The file's day, in the competition | The card shows under "Task" |
|---|---|
| has one open task | That task, as a line: "Day 4 · Thu, 3 Dec 2026". It is not a control and nothing opens. A task from a link, a pick or the form's guess gives way to it without a sentence. |
| has two or more open tasks (two classes) | A list of **those** tasks, and the pilot chooses. The pilot's class settles it without a question when the form knows who the pilot is. A link or a pick that names one of them stands. |
| has no open task | "This track was flown on Mon, 30 Nov 2026. Big K 2026 has no task open for that day." There is nothing to choose, and Submit says the same sentence as its refusal. |
| could not be read (a file with no flight, or the reader did not load) | What the form had: the task from a link as one row that opens, else the form's guess in an open list. The server reads the file again. |

Other cases:

- **A competition that a person named is never left.** A pilot who followed
  one competition's link is not moved to another because the dates match.
  When nobody named the competition, the first file whose day names exactly
  one competition chooses it.
- **Two competitions flew that day.** The one the pilot submitted to last
  wins. With nothing to go on, the form asks which competition, in the first
  card, and shows no task until it is answered. The form's guess (the first
  open competition) is no ground to choose between two, and a task chosen
  "from the file" in the wrong competition would look like an answer.

The check before the upload is on the **date** only, and it is a courtesy:
the server makes the same check and refuses. The server also checks the
place (track quality, wrong-place), and that result is on the receipt.

**The reader is a separate chunk.** The parser is most of its size, so
`submit-preflight.ts` is fetched with `import()` when the page mounts, and is
on the device before a file is chosen. If it cannot be fetched, the file can
still be sent: the form keeps its guess, and the server reads the file again.

#### One layout, for one file and for thirty

The page does not change shape with the number of files (owner's decision,
5 December 2026). A pilot with one file and an organiser with a day's files
see the same two things, in the same order.

- **The first card, "Submit your track log".** Until a file is chosen it holds one
  button, **Choose IGC file…**, and the page holds nothing else. The picker
  takes several files at once. With a file chosen, the button is **Add
  another file…** and the card also names the **competition** the files go
  to, with **Change** when another is open. A competition that nothing could
  name is a list to choose from.
- **A card for each file** (`FileCard` in `SubmitTrackFiles.tsx`), titled
  with the file's name, a **Not sent** badge, and **Remove** beside it. It
  holds the flight, the file's **task** and its **pilot**. An organiser
  answers each file where its flight and the pilot named in it are on screen.

#### Nothing has gone until Submit is pressed

A pilot read the page, with their file's card on it, as done, and never
pressed Submit, which was then only in the bar at the top (December 2026).
So, once a file is chosen:

- Each file's card says **Not sent**. A file that goes leaves the form for
  the list of what went, where it says **Sent**.
- Under the cards: "**Not sent yet.** Press Submit to send this track to
  the organiser. Submissions are logged publicly and emailed to the
  registered pilot when we have their address." ("these tracks" for
  several.)
- Under that line is a second Submit, the same submit as the bar's, where
  the reader's eye already is after checking the last card. It eases in
  when the first file is chosen. The kit draws both and decides which is
  filled ([interaction guide, 5.6](interaction-guide.md#56-forms)). It does
  not stick to the bottom of the screen: nothing does (2.8, the iPhone
  keyboard).
- Both say what they send: **Submit 1 track**, **Submit 3 tracks**. With no
  file the bar's says **Submit**, and is not live.
- Leaving by a link, a reload or closing the tab asks first ("Your track has
  not been sent"). Back does not ask: it never does
  (`lib/use-unsaved-changes-guard.ts`).

Nothing is sent without the press: the form proposes a task and a pilot,
and only a person who has seen them files the track.

There is no button to change a file: the pilot removes it and adds another.
Removing the last file takes the page back to the one button.

#### The file's card

**Everything about a file is on its card, and nowhere else on the page**
(owner's decision, 5 December 2026). A separate "Who is the track for?" card
under the files made a reader checking one file look in two places.

The card is in two parts, drawn apart, because the reader is there to do one
thing: check what the form chose before pressing Submit.

- **What the file says**, small, under the file's name: the day it was
  flown, take-off, landing, time airborne, track length, and the pilot named
  in the file. This is what the reader checks against.
- **What the form chose**, under one rule: the **task** and the **pilot**.
  They are the same control, a label over a row that holds the choice and
  opens (`ChoiceRow` in `rac/choice-list.tsx`), so they read as two answers
  of one kind.

The task on a card follows the table in
[The file answers first](#the-file-answers-first): a line, a list of that
day's tasks, or a sentence.

The pilot depends on who is submitting:

| Who is submitting | Under "Pilot" on the card |
|---|---|
| Signed out | The fields that ask who the pilot is (an identifier the organiser registered). When the file's logger names a pilot, that pilot, the reason and **Not Name?** stand there instead. |
| Signed in, for themselves | Their own entry as a line, named as it is filed: "Name (class) — your entry" once their account is linked to one, else "Myself (Name)" with what the page knows (that submitting adds them). When the roster holds entries nobody has claimed, the question "Which of these is you?" is there instead. |
| Signed in, may submit for others | A row that opens the roster. Their own entry is its first option, named the same way, and is not listed a second time under its own name. When the pilot chosen is the submitter, the same line about their registration, or the same question. |

**"Myself" is named by the entry, never the account.** An account is linked
to a roster entry, and every "Myself" upload goes to that entry, whatever it
is called. In Big K 2026 an organiser's own email was on a pilot's row, so
their account was linked to it, and a picker that said "Myself (*their
name*)" over "Filing as *the pilot*" read both ways. The entry's name is the
label, and when it is not the account's name (case, spacing and accents
aside) the card says so: "This entry is linked to your account (*Name*). If
it isn't you, ask the organiser to unlink it."

The question "Which of these is you?" is the other way an account ends up on
somebody else's entry: answering it with another pilot's entry links that
entry to the submitter's account. So whoever may file for others (an
organiser, or anyone where open upload is on) is told under it: "Filing for
someone else? Choose them under Pilot instead. Picking their entry here links
it to your account."

**A wrong link is undone on the pilot's page.** An organiser presses
**Unlink account** under the "Linked to the GlideComp account …" line, and
confirms (`POST /api/comp/:comp_id/pilot/:comp_pilot_id/unlink`). Only the link
goes: the entry, its tracks and its scores stay, and the audit log says
"Unlinked "*name*" from GlideComp account". Editing the entry's IDs cannot
undo a link the pilot CLAIMED, because those columns did not make it, and
`nextPilotLink()` deliberately leaves such a link alone. The unlink stands
(`comp_pilot_unlinked`): that account does not link to that entry again, by its
email, by an ID or by choosing it, until an organiser enters its email address
on the entry. Where that address is there already, the pilot's page offers
**Link account** instead. Another account still can. What an organiser confirms is
[Whose account is it?](#whose-account-is-it) below.

**What is asked once for several files is asked on the first card it is
about.** Who a signed-out pilot is, and which roster entry a signed-in one
is, have one answer for all of that person's files. The first such card
asks. Every other such card says "The same pilot as *file*." The same
question on three cards would be three answers to keep in step. A pilot the
logger proposes is named on every card
([What it is used for](#what-it-is-used-for)).

Several files are several days of one pilot, or one day of several pilots:

- They all go to **one competition**, and each file to **the task of its own
  day** ([The file answers first](#the-file-answers-first)).
- **Two files for one task and one pilot are refused before anything is
  sent** (`collidingRows()`). Only the last one sent would stand. This is
  usually a logger that split one flight into two files.
- The files are sent one after another. A refusal about **one file or its
  task** is shown on that file's card, and the others are still sent. A
  refusal about **who is submitting** (an identifier nobody answers to, a
  sign-in, a spent budget, a closed competition) would meet every file after
  it, so it ends the press and is shown once (`stopsTheBatch()`).
- A file that was accepted leaves the form. Pressing **Submit** again sends
  only the files that are left. When all have gone, each gets its own receipt.
- Somebody who may submit for other pilots chooses a pilot on each file's
  card. A file whose logger is known arrives with its pilot chosen, and the
  card says "Chosen from the file's logger." One file with nothing known is
  the submitter's own. For an organiser with several, any other file has no
  pilot until they choose one: "Myself" as a default would put a pilot's
  track under the organiser without a word.
- Whose tracks somebody signed in may submit is asked of the competition
  (`useOnBehalfRoster()`), and nothing is sent until it is answered. A
  request still on its way is waited for. A server error is not "nobody":
  the press is refused with "Could not reach GlideComp…" and the next press
  asks again. An answer that arrives after the press was drawn, and lets them
  submit for others, refuses the press with "Choose a pilot." so the cards
  show whom each file is for first. No answer at all is no connection, and
  the track is kept on the device as anyone's is.

**The page says little** (owner's decision, 5 December 2026; the rule is the
interaction guide's, 5.6). It gives no instruction that a control already
gives. What it does say is a fact the reader cannot see for themselves: the
day a file was flown, a caution when that day and the task disagree, why a
pilot is already chosen, and that a submission is logged publicly and
emailed to the registered pilot when we have their address.

Every new sentence the form shows is in
`src/react/comp/submit-strings.ts`, so a change of wording is a change to one
file.

### Sharing a track to the installed app (Android)

On Android, GlideComp installed from Chrome (a WebAPK) appears in the share
sheet, so a pilot can share the IGC straight out of XCTrack, SeeYou Navigator
or the Files app. It opens `/submit?shared=1` with that file already chosen;
the task and identifier steps work exactly as they do on any visit. iOS Safari
cannot be a share target, so on an iPhone the file picker is the way in
([#801](https://github.com/pokle/glidecomp/issues/801)).

How a share gets there ([#800](https://github.com/pokle/glidecomp/issues/800)):

1. The manifest (`public/manifest.webmanifest`) declares a `share_target` that
   POSTs the files to `/share-target`. Android offers the app for a share by
   **MIME type**, and ignores the `.igc` entry in `accept`: XCTrack shares an
   IGC as `application/igc`, and SeeYou and the Files app as
   `application/octet-stream`. Each type a flight app uses must be listed, or
   GlideComp is not in that app's share sheet at all.
2. Nothing on the server answers `/share-target` (Pages says 405). The service
   worker (`public/sw.js`) does, so it must already be registered when the
   first share arrives. The SPA and the analysis page both register it
   (`src/register-sw.ts`), because the app may have been installed from any page
   that links the manifest. Static routing sends every other request straight
   to the network without waking it, except the few that open `/submit` with
   no connection ([When there is no signal](#when-there-is-no-signal)).
3. The worker stashes the files in Cache Storage and redirects. One file that
   is not a task goes to `/submit?shared=1`. A task (`.xctsk`) or several files
   go to the analysis page, which needs an account.
4. `SubmitTrackForm` reads the file from that cache (`src/share-target.ts`).
   The cache outlives the page, so a reload finds the file again. A submitted
   track empties it, and so does the next share. A file the pilot chooses by
   hand wins over the share.

The manifest pins its `id` to `/analysis.html`. Without an `id`, Chrome
identifies the app by its `start_url`, and every install before #800 was made
while that was `/analysis.html`. Without the pin, moving `start_url` would make
those installs a different app that never receives this manifest's updates,
including the `accept` types. The home-screen icon opens `/comp`, which a
signed-out pilot can use.

Coverage: `e2e/share-target.spec.ts` (the POST, the redirect and the chosen
file), and `src/share-target.test.ts` (the cache reader, and the manifest's
`id`, `start_url` and `accept` list).

### The admin grid, and the size rule

`comp/TaskScoresAdmin.tsx`, the admin manage grid, deliberately does **not**
open the form. The pilot is already known from the row, so a form that asked
which pilot would be worse than the `FileTrigger` it has. What it shares with
the form is the *rules*.

The server enforces two caps
(`web/workers/competition-api/src/igc-validation.ts`), and the second is the one
that bites:

| Cap | Value | What breaches it |
|---|---|---|
| Compressed body | 1 MiB | essentially nothing — IGC gzips about 8:1 |
| Decompressed text | 2 MiB | an ordinary all-day flight logged at 1 Hz |

A check on the compressed size alone passes every file anyone tries and still
hands the pilot a bare 400 for the case that actually happens. Both call sites
go through `tooLargeReason(rawBytes, compressedBytes)` in `submit-track.ts`,
which names the limit and says what to do about it.

The grid shares one more thing: `describeUploadOutcome()`. A wrong-place
track is **stored and then withheld from scoring** (a wrong-day one is
refused, and the grid shows the refusal), so "Track uploaded" alone would say
the opposite of what happened. On this screen the pilot whose track it is
never sees the message, so the organiser is the only person who could act on
it.

### Picking the task

A list appears on a file's card only when there is something to choose:
two tasks flown on the file's day, or a file whose day could not be read
([The file answers first](#the-file-answers-first)). It is a `ChoiceList`
(radio semantics, full-width rows), not a row of buttons and not a `Select`.
While the task is a question it is one choice out of a small set that must
stay **visible**: seeing the date under each task is how a pilot avoids filing
today's flight against yesterday's task. The list holds the tasks flown that
day, or all the competition's open tasks when the day is not known; the
competition itself is chosen in the first card.

Each task names its pilot class **only when its own title doesn't**
(`unnamedClasses()`): "Task 1 (Open)" repeats nothing, but a task called
"Boosfy" gives the pilot no way to see which field they are filing into.

**Choosing does not close the list.** When the file's day is not known, a
task a link named is one row that opens (the pilot has just been looking at
that task, and a list is noise), and the form's own guess is a question, so
the list is open for it. A list that is open stays open after the pilot picks
in it: confirming the choice against the dates either side is the reason the
dates are printed, and a control that shuts after one answer turns a glance
into two taps.

**Most recent task first**, ordered by the endpoint (`open-comps.ts`), ties
broken by name so two classes on one day stay stable. A pilot submits after
landing, so the task they mean is at the recent end. The suggested task is
derived from the dates, never from the array's ends, so a change in the wire
order cannot change it.

A task that a link named need not be among the open ones: a poster, or the
task page's own **Submit your track** link, outlives the list's two days. The
form asks the task and its competition for it by the two ids
(`useLinkedNames()`), and adds it to the tasks the file's day is read against
(`withLinkedTask()`). The day then decides as it does for any open task: a
file flown on the linked task's day is that task's, and a file flown on
another day gets "has no task open for that day". The server takes a track on
an open task of any past day when the file was flown that day, so the form
must not refuse what the server would take. A task the organiser has closed is
not added, but its competition is, so the card can still name it. A lookup
that got no answer (a 5xx, or no connection) is not "no such task": the form
reads the file against the open list meanwhile, and asks again after a pause
that grows to a minute, and when the browser comes back online.

### What the browser remembers

A successful **anonymous** submission writes one entry to `localStorage` under
`glidecomp:last-submit` (`readLastSubmission` / `writeLastSubmission` in
`submit-track.ts`): the comp id, the task id, and the identifier the submitter
named the pilot with — its kind and its value, trimmed. Day two of a six-day
comp then costs no typing. The identifier prefills, and `pickDefaultTask` puts
that comp's current task ahead of everything except an explicit `?comp=` /
`?task=`. A signed-in submission writes nothing, and the entry is read back only
while there is no session and nobody has touched the identity fields.

The value can be an **email address**, and `/submit` is a public page a pilot
may open on a borrowed phone at launch or a shared laptop in the HQ tent. The
entry holds two ids and one identifier: no name, no file, no session. It has
**no expiry and nothing clears it** (no TTL, no sign-out hook, no "forget me"
control), so it lives until the browser's site data for GlideComp is cleared.
Anything malformed reads back as nothing, and a storage that refuses the write
(private browsing, a full quota) is ignored rather than failing the upload.

It is a convenience and never a credential. The worker re-checks the identifier
against the roster on every submission, so a leftover entry lets nobody submit
anything they could not have typed. It does leave an email address legible to
the next person who opens the page on that device.

### Which endpoint

Decided in one place, by whether there is a session:

| Caller | Route |
|---|---|
| Signed in, for themselves | `POST /api/comp/:comp_id/task/:task_id/igc` |
| Signed in, on behalf | `POST …/igc/:comp_pilot_id` |
| Not signed in | `POST …/igc/open-submit`, naming the pilot by an identifier or by the file's logger |

Which of them a given person can reach, and what each competition setting does
to that, is the matrix in
[What is possible, and when](#what-is-possible-and-when).

### Sending the same file twice

All three routes answer a file that is **already this pilot's track for this
task** (the same SHA-256) with `200` and `duplicate: true`. Nothing is
written: no R2 object, no audit line, no score bump, no status change and no
email. The receipt says "Track already submitted".

A pilot on a weak connection cannot tell whether the first attempt arrived,
so they send again. Treated as a replacement, that second attempt would mean a
second audit line, a second email to the pilot, a recompute of the task, and
one of the six anonymous submissions a pilot has in a day. A re-send is safe,
which is also what lets the outbox send again without asking
([When there is no signal](#when-there-is-no-signal)).

A duplicate is charged to no damage budget on the anonymous route. It is
charged to the per-IP effort budget, like every request that stores nothing.

### Open registration

`comp.open_registration` (migration 0027), **on by default**: the signed-in
route asks `findEntry()` (`roster-entry.ts`), and `settleEntry()` makes a
`comp_pilot` row when the caller has none, so anyone signed in joins a
competition the first time they submit a track that is taken. A track that is
refused adds nobody. Off, the upload answers `403 registration_closed` naming
the organisers. A competition holds at most 250 pilots
(`MAX_PILOTS_PER_COMP`); the 251st is answered `409 comp_full`. Pilots the organiser already registered are unaffected, because
they are on the roster and nothing needs creating.

Two things that are deliberately NOT this setting:

- `open_igc_upload` (migration 0005) governs acting for **other** pilots. Both
  sit adjacent in the competition's access settings
  (`comp/settings/AccessSettings.tsx`), worded to contrast: "register
  themselves" against "for each other".
- The **anonymous** route never creates anything whatever `open_registration`
  says: the identifier must already match the roster. Its `no_pilot_match`
  answer carries `may_register`, and the form offers the sign-in in place (see
  [Registering from the submit form](#registering-from-the-submit-form)).

The new roster entry takes the IDs on the pilot's own profile (CIVL, SAFA and
the rest), so the organiser need not ask each such pilot for a CIVL ID by
hand, and the audit entry names the ones that came. The IDs are the pilot's
own claim, as they are on the profile: only the email is proven. The
organisers' list says **added themselves** beside such a pilot.

### Registering from the submit form

Open registration applies to a signed-in upload, and the sign-in page is a
page load, which drops the chosen file. So when the anonymous lookup finds
nobody and the comp has open registration on, step 2 opens a registration
block under the refusal (`comp/SubmitTrackRegister.tsx`):

1. The pilot gives a name and, if they like, any of their IDs. An identifier
   they already typed is carried over, so nothing is asked twice.
2. A 6-digit code is emailed to them, and typing it signs them in on the
   page. The task and the file are kept.
3. The name and IDs are saved to their profile (`PATCH /api/comp/pilot`), and
   the form sends the track by the signed-in route, which registers them.

Rules it keeps:

- **Nobody is registered without a proven address.** The anonymous route
  still creates no one. A competition grows by one verified account at a
  time, so the pilot count that feeds launch validity (S7F §10.1) cannot be
  raised by somebody typing names.
- **A roster with unclaimed entries still asks.** After the sign-in the page
  is the signed-in form, and "which registration are you?" is asked as it
  always is. The track is sent without a second press only when there is
  nothing to ask.
- **A returning pilot's name is not overwritten.** The block asks for a name
  before anyone knows whether the address has an account, so the name is
  written only to an account that has none. An ID is written only when
  typed, so an ID the profile holds is never cleared.
- **Email code only.** Google's sign-in leaves the page, and a browser cannot
  hold a chosen file across that. An account made here signs in with Google
  later all the same, because accounts are joined by verified email.
- **The emailed link works too.** It signs the pilot in on another tab; that
  session is this tab's as well, so coming back finishes the registration
  without the code being typed.

Coverage: "a pilot on nobody's roster registers where they stand" in
`e2e/track-submission.spec.ts`.

**Where it is visible.** The pilots list carries an "Open registration" /
"Registration closed" badge and one sentence, because the roster is the list
that grows. Turning it on or off is audit-logged, and so is a pilot joining
("Registered pilot … on first upload"), because the pilot count feeds launch
validity (S7F §10.1) and the transparency record must not show a track for a
pilot it never saw register.

One rough edge remains: **a roster added by name only cannot use the ANONYMOUS
flow at all**, because the identifier is the only key there and name matching
is deliberately refused. A signed-in pilot on such a roster is fine: the
registration picker below shows them the whole list and lets them say which
entry is theirs, which is a name match made by the one party entitled to make
it. The anonymous route cannot offer the same thing, because "pick any name off
the public roster" is not a claim, it is a menu.

## What is possible, and when

Every rule below is explained on its own further down. This is the one place
they are shown together, because the question that comes up is "can this
person, in this state, do this thing". The signed-in state picks a
**different endpoint**, which is why the columns differ so much.

| | **Not signed in** | **Signed in — pilot** | **Signed in — comp admin** |
|---|---|---|---|
| **My own track — I am already on the roster** (account linked) | ✅ if I can name an identifier the organiser recorded. Needs `open_igc_upload` | ✅ straight through | ✅ straight through |
| **My own track — registered, but nothing matches me** (mistyped email, no CIVL on my profile) | ✅ if I type the identifier they *did* record | ⚠️ **asked which registration I am**; picking it claims and links it | ⚠️ the same — admin does **not** bypass this |
| **My own track — genuinely not on the roster** | ⚠️ `no_pilot_match`. **If `open_registration`**, the form offers an emailed sign-in code in place, and the track then goes by the signed-in route; else it names the organiser to email | ✅ self-registers **if `open_registration`**, else ❌ `registration_closed`. If the roster holds unclaimed rows I must decline them explicitly first | as pilot |
| **Another pilot's track** | ⚠️ possible — name their identifier. The deliberate trade-off (see below), contained by the audit log and the email | ✅ only if `open_igc_upload` **and** I am myself on that roster | ✅ always |
| **Replace a track already on file** | ⚠️ only one that was itself filed without signing in, and only when we have an address to tell the pilot at ([what may replace what](#what-may-replace-what)) | ✅ | ✅ |
| **More than two days after the task** | ❌ `anonymous_too_late`: sign in | ✅ my own track; where my account [is not confirmed](#whose-account-is-it), only where nobody else entered a result. ❌ another pilot's | ✅ |
| **Set a status or a manual flight** | ❌ | ✅ my own, while the task and the competition are open; where my account is not confirmed, only where nobody else entered a result. ❌ another pilot's | ✅ always |
| **Task closed for submissions** | ❌ hard stop | ❌ | ✅ bypasses |
| **Task dated after today** | ❌ hard stop | ❌ | ✅ bypasses |
| **Competition past its close date** | ❌ | ❌ | ❌ — nobody bypasses |
| **A hidden `test` competition** | ❌ 404, as if it did not exist | ❌ the same 404 | ✅ — the flag hides a rehearsal, it does not stop the organiser rehearsing |

### The settings that move those cells

| Setting | Default | What it actually gates |
|---|---|---|
| `comp.open_igc_upload` (0005) | **on** | (a) anonymous submission at all; (b) a non-admin uploading for *another* pilot. **Not** your own signed-in upload |
| `comp.open_registration` (0027) | **on** | Whether a signed-in pilot who is on nobody's roster may add themselves by uploading |
| `comp.close_date` | none | Closes the whole competition, for everyone including admins |
| `task.submissions_closed` (0028) | **off** | Closes one task. Admins bypass it on both signed-in routes; a hard stop anonymously |
| `task.practice` (0051) | **off** | Nothing about submission. The task's points do not count towards the competition: see [A practice day](#a-practice-day) |
| `task.cancelled` (0052) | **off** | Nothing about submission. The task is not scored: see [A cancelled task](#a-cancelled-task) |
| `task.task_date` | — | A task takes no tracks until its day begins in the competition's zone. Admins bypass it; a hard stop anonymously |
| `comp.test` (hidden comp) | **off** | Hides the competition from everyone but its admins. Every submission route — including `registration/resolve` — answers a non-admin with its own not-found body, never a 403 |

### Four things that surprise people

**Turning off `open_igc_upload` does not stop pilots submitting.** It stops
*anonymous* submission and *acting for others*. A signed-in pilot can still file
their own track: the self route never reads that column. If the intent is "no
submissions", that is `close_date` or `submissions_closed`.

**Being a comp admin does not bypass the identity question.** Admin gets you
past a closed task, not past "which registration are you?". An organiser who is
not on their own roster meets the picker like anybody else. One is about *when*
a track may arrive, the other about *whose* it is.

**A hidden `test` competition takes tracks from its admins and nobody else.**
Every route (anonymous, self, on-behalf, manual flight, the
`registration/resolve` pre-flight, and the pilot-status writes beside them)
asks one `hiddenFromCaller()` (`comp-visibility.ts`) and answers a non-admin
exactly as a missing competition does: a 403 would concede that the
competition exists, which is what the flag withholds. Admins are the exception
the flag is for: an organiser rehearsing an unpublished comp has to be able to
submit to it. (SEC-37/38: the signed-in routes once checked `close_date` but
not `test`, so any account that knew the ids could read a hidden roster and
write a track into it.)

**`MAX_PILOTS_PER_TASK` is 250** and caps every route. The anonymous one can
never push it, because it does not create roster rows.

## Which registration is this?

A signed-in pilot uploads. Whose track is it?

The route used to try a row already linked to the account, then an exact
id/email match, and then **guess** by inserting a new roster row. An organiser who registered a pilot with a
mistyped email, for a pilot whose own profile carried no national ids, got a
silent duplicate: the organiser's entry sitting empty, a self-made one carrying
the track, and nobody told. The pilot count feeds launch validity (S7F §10.1),
so the phantom is a scoring input too.

### The rule

**If the competition has ANY unclaimed registration, the server asks.** It does
not guess, and it does not create a second entry. `findEntry()` returns
`ambiguous`, the upload answers `409 identity_ambiguous` with the candidates,
and the pilot picks — including an explicit "None of these — register me as a
new pilot".

An empty roster still self-registers silently. That is the legitimate
open-registration path.

### Names may propose, never dispose

This is the one place the codebase compares names, and the distinction has to
survive future editing:

- **The decision to ask involves no names at all.** It is "is there an
  unclaimed row", nothing more. A name threshold would mean a pilot the
  organiser wrote down as "Mick" never sees "Michael": the original bug, back
  again and harder to spot.
- **`nameAffinity` only ORDERS the list** the pilot chooses from, so their own
  entry is first rather than forty rows down. Nothing branches on it.

`pilot-linker.ts` and `pilot-resolver.ts` still refuse to auto-link on a name,
and must keep refusing. A name may propose; only a person disposes.

### Asking before it matters

The refusal is the safety net, not the flow. `POST
/api/comp/:comp_id/registration/resolve` (`routes/registration.ts`) answers the
same question as soon as the form knows the competition, while the pilot is
still choosing a file, so the 409 is only ever reached by a stale bundle or a
scripted client. It is **strictly read-only**: it never claims, links or
inserts, so an abandoned or replayed resolve leaves nothing behind. POST rather
than GET because the optional identifier can be an email address.

It answers `linked` / `choose` / `new`, and `choose` carries candidates ordered
by `nameAffinity` with masked addresses, which is often how somebody recognises
which of two entries is their own old email.

### The answer travels in one header

`x-comp-pilot: <comp_pilot sqid>` or `x-comp-pilot: new-pilot`. The hyphen is
load-bearing: the sqid alphabet is a–z only, so a hyphenated sentinel can never
collide with a real id (the same trick as the `open-submit` and `open-now`
route segments). It is in the CORS `allowHeaders` list; without it every
browser preflight fails, and only in a real browser.

Deliberately **not** the on-behalf route (`.../igc/:comp_pilot_id`): its
authorisation excludes a pilot who is not yet on the roster, its audit line
says "on behalf", and it never sets `comp_pilot.pilot_id`, so the row would
stay unclaimed and the next upload would duplicate anyway.

Claiming is the ONE strict thing in an otherwise permissive design: the row
must be genuinely unclaimed, not one an organiser unlinked the account from,
and a pilot already registered here cannot move.
A wrong track is recoverable ([it is kept, and can be put back](#a-replaced-track-is-kept-for-30-days));
a wrong claim is a persistent identity link that redirects every future upload.

The answer is worked out before the file is read, and acted on only once the
file has passed every check (`settleEntry()`): a refused file links nobody and
registers nobody. Neither does a file that is on file already.

### Whose account is it?

A link says that an entry and an account go together. `comp_pilot.link_basis`
(migration 0047) says what that rests on. The rule is shared by the two workers
that make links (`web/workers/shared/src/entry-links.ts`).

| The link was made by | The organisers' list says | Confirmed |
|---|---|---|
| The account's email being the one the organiser entered | the email | ✅ |
| An organiser pressing **Confirm account** on the pilot's page | — | ✅ |
| The pilot registering themselves | added themselves | ✅ |
| A CIVL, SAFA or other ID that the account and the entry share | not confirmed | ❌ |
| The pilot choosing the entry under "Which of these is you?" | not confirmed | ❌ |

An ID names a pilot and not an account, so it finds the entry and does not
confirm it. Most links of this kind are right, and the pilot notices no
difference: they see their flights and submit their tracks. Until the link is
confirmed, the account

- cannot set a status or a manual flight where somebody else has entered
  anything for the pilot on that task, whether or not it still counts, nor
  where there is a track, its own included (`authorizeStatusMutation()` in
  `entry-rights.ts`; `403 link_not_confirmed`). A track makes the pilot Landed
  whoever set the status before, so over a track the record no longer says
  whose result stood. It may enter a result where there is none, and change
  its own;
- can submit a track over somebody else's for two days after the task, as any
  registered pilot may for another. After that, only where what counts is its
  own (`enteredByOthers()`);
- is not the address that notices go to, and is not sent the link that undoes
  a replacement ([below](#who-is-told)).

An organiser needs nobody to confirm them: their own entry is theirs to change
as any other is.

**The email comes before the IDs, and wins.** The account that signs in with
the address on the entry gets the entry, in place of one that is not
confirmed. It takes nothing from one that is, nor where the address is on two
entries in the competition: that does not say whose is whose. Entering an
address on the pilot's page moves the entry to that address's account whoever
had it. An ID that two accounts hold links neither of them.

### One pilot, two entries

A pilot can still end up on the list twice: the organiser entered a first name
only, and the pilot answered "none of these" and registered under their full
name. An organiser makes the two into one with **Merge with another pilot**, in
⋯ on the pilot's page (`src/pilot-merge.ts`, issue #1048).

A name may propose, never dispose. The pilot's page and the merge page point at
entries with a similar name, the same email or the same ID. The organiser
chooses the other entry, which of the two to keep, and, for each task where
both have a result, whose counts. Nothing is chosen for them.

| | What happens |
|---|---|
| The details | The entry kept keeps its own. What it leaves blank is filled from the other |
| A task only one has a result for | The track, manual flight or status moves, with its penalty and its earlier tracks |
| A task both have a track for | The one chosen is on file. The other is kept for 30 days [as an earlier track](#a-replaced-track-is-kept-for-30-days), so an organiser can put it back |
| A track against a status or a manual flight that was chosen | The track stays on file and does not count |
| A manual flight that was not chosen | It is kept and does not count |
| A status that was not chosen | It is removed. The log says what it was |
| A penalty | It belongs to its track. It moves with a track that moves, and not with one that becomes an earlier track |
| Emailed links that restore a track | They end for a task the organiser chose on, as with any ruling |
| The account | It moves. One that was confirmed stays confirmed, and one that was not is still not |
| An account an organiser unlinked | The unlink stands |

It is refused when the two are linked to different accounts, when an organiser
unlinked from one the account the other has, and when a task's official results
list both. In the first two the organiser can unlink an account, then merge.

The merge is one transaction. It rests on a hash of every row the page was
shown, and a row that has changed since stops all of it. It writes one line in
the public log for the merge, one for each choice, and one for the account.

## Which logger is this?

An IGC file's first line, the A record, names the instrument that wrote it.
A pilot flies with the same instrument day after day, so a file from a logger
that has already flown for a pilot is very probably that pilot's. The form
uses this to save typing. It never uses it to decide.

The files pilots had submitted to glidecomp.com by December 2026 are the
evidence (files imported from AirScore are not: AirScore rewrites their
headers). 17 of 21 carried a device ID. Those were 10 different IDs, and no
ID belonged to two pilots.

### The ID

`igcLoggerId()` in `web/engine/src/logger-id.ts` reads `MFR:serial` from the
A record, and reads it only from a shape that can identify one device:

| Shape | Example A record | ID |
|---|---|---|
| A UUID, or a long hexadecimal token | `AXCT1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed` | `XCT:1b9d6bcd-…` |
| A labelled serial (`SN`, `Serial no`, `ID`) | `AXFM Flymaster NAV SN01234 SW2.03h` | `XFM:01234` |
| An approved recorder's three-character serial, after its manufacturer code | `AFLA1AB` | `FLA:1ab` |

Anything else is no ID. A bare number is not one: `AXGG Gaggle 5.2.1 build
20240312` holds the build number of an app, which every pilot on that build
shares. The reader says nothing when it is not sure, because a wrong ID
proposes the wrong pilot.

The function is outside the scoring closure on purpose
([docs/scoring-version.md](scoring-version.md)). It cannot move a score.

### Where it is kept

`task_track.logger_id` (migration 0042), written by every upload:

| Value | Means |
|---|---|
| `NULL` | Not read yet: a track from before the column |
| `''` | Read, and the file names no device |
| `MFR:serial` | The device |

Tracks from before the column are read by `scanLoggerIds()`
(`track-logger.ts`), 300 at a time, from the hourly cron. SQL cannot do it,
because the files are in R2. A super-admin can run a pass with
`POST /api/admin/logger-ids/scan`. A pilot who submitted before the column
existed is therefore recognised on their next visit.

### There is no table of loggers

"Which pilot flies this logger" is a **query** over the tracks, not a stored
fact: the pilot of the newest active track that the logger wrote
(`findLoggerPilots()`).

This is what makes a wrong match correct itself. A pilot borrows a friend's
instrument. The form proposes the friend, the pilot says "Not …?" and names
themselves, and the track is stored under the pilot. That track is now the
newest one from the logger, so the logger points at the pilot from then on.
Nobody edits a mapping, and no stale one can remain.

Three limits:

- **Newest track wins**, and only tracks that are still active count. A track
  an organiser moved or replaced no longer speaks for its logger.
- **A logger that has flown for more than two pilots proposes nobody**
  (`MAX_PILOTS_PER_LOGGER`). That is not one pilot's instrument. It is a club
  loaner, or an ID that was not unique after all.
- **Across competitions, only through an account.** In a competition the
  logger has not flown in, it proposes a pilot only when its last pilot
  elsewhere has an account, and that account has exactly one registration
  here. It is never matched by name.

### What it is used for

`POST /api/comp/:comp_id/logger/resolve` (`routes/logger.ts`) answers which
pilot of this competition each of up to 25 logger IDs last flew for. It is
public, like the roster and the track downloads that already show both
halves. It is never cached, and a hidden competition answers 404 to anyone
who cannot see it.

| Who is submitting | What the logger does |
|---|---|
| Signed out | The file's card shows the pilot's name under "Pilot", in place of the identifier fields, with the reason and **Not Name?**. Submitting confirms the name ([by logger](#by-logger-with-no-identifier)). When several files are chosen, a pilot is proposed only if every file's logger points at the same one, and each card names them. |
| Signed in, for themselves, and the roster holds unclaimed entries | `registration/resolve` takes the logger ID. The entry the logger last flew for is listed first and says so. **It is not selected**: the pilot still picks. |
| Signed in, may submit for others | The card's "Pilot" opens on the logger's pilot and says so. A pick by hand stands. |

**A logger may propose, never dispose.** This is the same rule as for names
([Names may propose, never dispose](#names-may-propose-never-dispose)), and
for the same reason. Nothing is filed under a pilot unless a person saw the
name and pressed Submit.

### A logger that flew for somebody else

When an upload is stored for one pilot and its logger last flew for another
pilot of the same competition, the upload still stands. Instruments are lent.
Two things record it:

- the public audit log gets a line: "The track uploaded for Jane Smith was
  recorded by the logger that last flew for Bob Brown in this competition.";
- the receipt says the same to the submitter, who is the one person who can
  tell a lent instrument from a mis-filed track.

## When there is no signal

A pilot who has just landed is often where a phone has one bar. A Submit that
gets no answer keeps the track on the device and sends it later, rather than
leaving the pilot to press Submit until it works.

### What "no answer" means

Submit got **no answer** when the request was dropped, ran out of time
(30 seconds), or the server answered 5xx. The form tries twice before it
decides. A 4xx is an answer: it is shown under the step that can fix it or in
the banner, and nothing is kept.

This is the rule in [CLAUDE.md](../CLAUDE.md), "A failure to ask is not an
answer", applied to a write. A dropped request is not "refused", and it is
not "sent" either.

### What the pilot sees

The page says **"Saved, not sent yet"** in place of a receipt, and says that
the track has not reached the organiser. Under it is the list **"Not sent
yet"**, with one row for each kept track:

| The row is here because | It says | It offers |
|---|---|---|
| No answer came | "Saved on this device. Waiting for a connection." | Send now, Remove |
| The server refused it later | "Not accepted:" and the server's reason | Open it in the form, Remove |
| It was made under another account | Which account must send it | Remove |

The list is at the top of `/submit` for as long as anything is kept, on this
visit and on later ones. "Open it in the form" puts the file back in the
form with its task and the server's reason, so the pilot can change what was
refused without finding the file a second time.

"Remove" takes a track out of the list. The file is still wherever the
logger saved it.

### When a kept track is sent

`useOutboxSender()` (`src/react/lib/outbox-sender.ts`) runs once for the
whole app, on every page. It tries to send:

- when GlideComp is opened;
- when the browser says a connection is back;
- when the tab is looked at again;
- on a timer while a track waits: after 5, 15 and 30 seconds, then once a
  minute.

The timer matters most. A phone with one unusable bar says it is online the
whole time, so it never fires the event that says the connection came back.

When a track goes, `/submit` shows its receipt. Any other page shows a toast,
"Your saved track for Task 3 has been sent." When the server refuses a kept
track, the toast only points at `/submit`. The reason is on that page, in the
flow, because a refusal is never only a toast
([interaction guide, 5.6](interaction-guide.md#56-forms)).

**A track is sent only while GlideComp is open.** There is no Background
Sync: an iPhone has none, and one behaviour on every phone is easier to
explain on a hill than two. The "Saved, not sent yet" message says so.

### What is kept, and why it is safe to send again

`src/outbox.ts` keeps the request as it was made: its path, its headers and
its gzipped body, in a Cache Storage bucket (`submit-outbox`). To send it
later is to send it again.

That is safe because of [Sending the same file twice](#sending-the-same-file-twice).
A request can arrive when only its answer was lost. The second copy is then
answered `duplicate: true` and changes nothing: no second audit line and no
second email.

Three more rules:

- **A track is sent only as the person who submitted it.** A request made
  signed in uses that account's session, so it waits until that account is
  signed in again. A signed-out request carries its own identifier and is
  sent whoever is signed in.
- **A refused track is not sent again by itself.** It waits for the pilot.
- **One pilot has one track for a task.** A second file kept for the same
  request takes the place of the first, as it would on the server.

If the browser cannot keep the track (a private window, or no room), the
page says the track is **not** saved. It never says "saved" about a track it
does not hold.

A browser can clear what a site has stored: when the device runs out of room,
and in Safari for a site not opened in seven days of use, unless the site is
on the home screen. When a track is kept, the page asks the browser to keep the
site's storage (`navigator.storage.persist()`). A browser may say no. The copy
of the form for no connection can be cleared the same way. The file is still
wherever the logger saved it.

### Opening the form with no connection

The service worker (`public/sw.js`) keeps what `/submit` needs to open
offline:

- the page itself;
- the build files it runs on, which include the reader for a chosen file
  (`src/submit-shell.ts` tells the worker which ones);
- the last list of open competitions.

The copy is replaced as a whole on each visit that has a connection. The page
is kept only together with the build files it names. When a deploy lands
between the two, nothing is kept on that visit and the earlier copy stands,
because a newer page beside older files could not start.

Nothing else on the site is cached. The worker asks the network first and
uses its copy only when no answer comes, or after 6 seconds on a slow
connection. The exception is a build file under `/assets/`: its name carries
a content hash, so the kept copy is the same bytes and is used straight away.

Offline, the form works like this:

- **The pilot is signed out**, whatever they were before, because nobody can
  be asked. They type their email or ID as an anonymous pilot does, and the
  track is kept as a signed-out request.
- **The list of tasks is the kept copy and says how old it is**: "We could
  not reach GlideComp. These are the tasks as they were on Sat, 5 Dec 2026."
  The file's date is still read against it. The form does not guess a task
  from an old list, because "today's task" on an old list is another day's.
- **Nobody is proposed from the logger.** That needs the server.

The theme script (`/theme-init.js`) is not kept. The app applies the theme
itself when it starts, so a dark page can show light for a moment first.

## Telling the pilot

`track-notice-email.ts`. **Every submission emails the registered pilot**:
self, on behalf, anonymous, first upload or replacement. The submit form says
so before Submit is pressed, so the promise is made rather than discovered.

It is unconditional on purpose: the notice is only worth anything if its
ABSENCE is meaningful. There are three exceptions:

- **No address.** The roster row has no email and the pilot has no account (a
  pilot registered by CIVL ID alone, say). The upload still stands, because
  refusing it would punish the pilots whose organiser did the least data
  entry. The audit log says so, as it is then the only record, and the form
  says so after the fact: "We could not email a confirmation — no address is
  registered for this pilot." That is why the line before Submit says
  "emailed to the registered pilot **when we have their address**" (issue
  #802). The form does not say beforehand which pilots have no address: that
  would tell anyone whom they could submit as unseen. The organiser sees them
  on the roster, marked "no email".
- **The address is provably the submitter's own account.** There is nobody
  else to tell.
- **A file that was already on file** changed nothing
  ([Sending the same file twice](#sending-the-same-file-twice)). The pilot was
  told when it first arrived.

When a track was replaced, the email carries a link to put the earlier one
back ([below](#a-replaced-track-is-kept-for-30-days)). It has none when an
organiser made the replacement: that is a ruling, and theirs to undo.

Where it goes matters (`noticeAddress()`):

| The account linked to the registration | Address | Why |
|---|---|---|
| Its link [is confirmed](#whose-account-is-it) | the **account** | The registered address may be a typo, and writing to it each time tells a stranger that Jane flew |
| Its link is not confirmed, or there is none | the **registered** address | A link takes only an identifier, and many are public. The account may be the subject of the notice, and a notice sent to its own subject is not a notice. So its first track is announced here, as a claim, however and whenever it was linked. The email says how to take the entry back: sign in with this address |
| Not confirmed, and no registered address | the **account**, about what others file, without the link that undoes it | Better than nobody. Its own track is audit-logged as one that nobody could be told of |

The upload and all that follows it (the new scores, the line in the log, this
email) are finished even when the browser goes away in the middle.

## A replaced track is kept for 30 days

`competition-api/src/track-versions.ts` keeps them, `track-restore.ts` puts
one back (migration 0046; owner's decision, 26 December 2026).

`task_track` holds the one track on file. When another file replaces it, the
row it held is copied to `task_track_version` in the same transaction, and its
file stays in R2. Every upload has an R2 key of its own, so no upload writes
over another's file. The hourly job deletes file and row 30 days after the
track was replaced (`KEPT_DAYS`). The privacy policy (`/legal`, section 8)
says so, and says within a day.

Two people can put one back:

- **The pilot**, from the link in the email that told them. It opens
  `/restore-track` (`pages/RestoreTrackPage.tsx`), which shows the track on
  file and each earlier one, with who filed it and the flight in it, and a
  button. Opening the link changes nothing, because mail scanners open every
  link in a message. There is no sign-in. The key is in the link's fragment,
  which a browser sends to no server, and the page posts it in a request body.
  The database holds only its SHA-256. The link ends after 30 days, however
  often it is used. It ends sooner when an organiser rules on the pilot's
  result (replaces or restores the track, or sets a status or a manual flight),
  and when the address it was sent to is no longer the pilot's
  (`versionForKey()`). An ended key, an unknown one and a
  hidden competition get the same answer. While the task or the competition is
  closed the page names the organisers instead.
- **An organiser**, from "Earlier tracks" on the pilot's page for the task
  (`pages/TaskPilotPage.tsx`). Only organisers are told that there are any.

**The two tracks change places.** The earlier one is on file again with its
own upload time, uploader and data-quality ruling, and the one it displaced is
kept for 30 days in its place. So a restore is undone the same way. It is a
scoring input: it is audit-logged, by name, and bumps the task. As with an
upload, a track that has a flight in it marks the pilot as landed.

A request names the track it wants (`version_id`, from the file's own key), so
asking twice for one track is harmless: the second time it is on file already.

After a pilot restores from the link, only somebody signed in may replace that
track (`task_track.replace_needs_sign_in`).

### What may replace what

`replacementRefusal()` in `track-upload.ts`, asked before anything is stored.
The same bytes again are never a replacement
([Sending the same file twice](#sending-the-same-file-twice)).

- **Without signing in**, a track may replace only another that was filed
  without signing in, only while there is an address to tell the pilot at, and
  ten times a day from one network address. Otherwise the answer is
  `replace_needs_sign_in`. It is one answer for every reason, because the
  reason can be a fact about the pilot. A first upload is never refused by
  these.
- **A file with no flight in it** never replaces a track that has one, whoever
  sends it (`no_flight_in_file`). That is a file with no fixes, or one whose
  logger never left the ground by the
  [track-quality](track-quality.md) checks. An organiser who means it deletes
  the track first.
- **An earlier track is never dropped to make room.** Past 10 kept tracks
  (30 for the pilot and the organisers) the replacement is refused
  (`replaced_too_often`).
- **The organiser's ruling on data quality** was about one file, so it does
  not pass to the next. The log says so when it happens.

The answer is about the track that was on file when it was asked. The write
names that file and the task, so when another upload or a move gets there first
nothing is written and the questions are asked again. An organiser's
acceptance of a track names its file in the same way
(`uploaded_at` in `PATCH …/quality-override`).

## Two days for a track from somebody else

A submission without signing in, or by a pilot for another pilot, rests on the
registered pilot reading the email about it. So a task takes them until the
**end of the second day after its own**: a task on Monday, until the end of
Wednesday (`othersTooLate` in `submission-gate.ts`; owner's decision,
26 December 2026). The days are the competition's time zone's or, while it has
none, those of the last zone on Earth.

A signed-in pilot submits and replaces their own track until the competition
closes, unless the organiser closes the task. An organiser is not limited. The
refusals are `anonymous_too_late`, which offers the sign-in, and
`others_too_late`, which names the organisers.

The same limit applies to a pilot who sets another pilot's status, or enters
their manual flight (`authorizeStatusMutation()` in `src/entry-rights.ts`):
either can take a track out of the scores.

## A track is filed on the day it was flown

`web/workers/competition-api/src/track-day.ts`. The owner's decision,
5 December 2026: a tracklog on the wrong day of a competition must be
impossible, for everyone, with no exception.

What prompted it was Big K 2026. A pilot's Day 1 and Day 2 flights were
uploaded to Day 4 and Day 5. The server flagged both and scored them 0, but
it **stored** them, as it then stored every readable file, so Day 4, which
nobody else had a track for, showed a pilot. A third file, one day out, was
scored outright until its pilot replaced it, because one day out was only a
flag.

The server refuses, before anything is stored:

| The file | Answer | Says |
|---|---|---|
| Took off on another day of the competition's calendar | `409 wrong_day` | "This track was flown on Mon 30 Nov 2026. Day 4 is Thu 3 Dec 2026. A track can only be filed on the day it was flown." |
| Has no readable date header | `400 no_flight_date` | "This file does not say which day it was flown, so we cannot accept it." |
| Is already on file for another task of this competition | `409 on_another_task` | "This track is already on file for Day 1. One flight cannot count for two days." |

- **Nobody passes it.** Not a comp admin, not a super admin, not an API key.
  A closed task and a task whose day has not come are things an organiser
  bypasses; this is not one of them.
- **There is no exception for a logger with the wrong date.** Every tracker
  takes its date from GPS. An organiser who must record such a flight enters
  a manual flight.
- **The day is the engine's rule**, `judgeTrackDay()`, the same function
  track quality uses when it scores
  ([track-quality.md](track-quality.md#the-day)). An upload cannot be accepted
  here and then called "from a different day" there.
- **The second refusal needs no dates.** It compares the file's SHA-256 with
  the active tracks of the competition's other tasks, whoever they are filed
  for. Two tasks on one day (two classes) both pass the date; this is what
  stops one flight sitting on both.
- **A re-send is still a re-send.** The same file for the same pilot and task
  answers `duplicate: true`, and is asked before either refusal
  ([Sending the same file twice](#sending-the-same-file-twice)).
- **A refusal is a 4xx**, so the outbox never keeps it to send later.

### Every door

A track is on a task because a `task_track` row says so. Three files write
that, and each asks `trackPlacementRefusal()`:

| Door | Route | Where the rule is asked |
|---|---|---|
| A pilot's own upload | `POST …/igc` | `ingestTrackSubmission()` |
| An upload for another pilot (an organiser, or a pilot when `open_igc_upload` is on) | `POST …/igc/:comp_pilot_id` | the same |
| An anonymous submission, by identifier or by logger | `POST …/igc/open-submit` | the same |
| An API key | the three routes above | the same |
| Moving a track to another task | `POST …/igc/:comp_pilot_id/move` | the route, against the target task |
| Restoring a track that was replaced | `POST …/igc/:comp_pilot_id/restore` with a `version_id`, and `POST /api/comp/restore-track` | `restoreTrackVersion()` |

`test/track-day.test.ts` has a test for each. `test/track-day-doors.test.ts`
reads the worker's source and fails when any other file inserts a
`task_track` row, or sets one's `task_id` or its file, so a new route cannot
forget.

Not doors:

- **Restore** (`…/restore`) with no `version_id` makes the track that is on
  file count again. No file changes.
- **An assistant** cannot upload: no track route is in the MCP fence.
- **Copying a competition or cloning a task** copies no tracks
  ([comp-copy.md](comp-copy.md)).
- **The seed and import scripts** (`web/scripts/seed-sample-comp.ts`,
  dev-router's `/dev/import-comp`) write rows straight into a database an
  operator controls. They are how an archive comp with a mis-dated file
  arrives; the scorer then withholds it.

Two things can still leave a track on the wrong day without a file arriving:
an organiser **changing a task's date**, or a competition's time zone, under
tracks that are on file. Neither is refused. The scorer withholds those
tracks (seated at 0, with the reason), and the script below lists them.
Task settings warns under the date as soon as another day is picked for a task
that has tracks, and points at **Clone task** for setting up another day
(`comp/settings/task-date-message.ts`).

### Tracks that were already on file

`bun run find-misfiled-tracks` reads every track of one competition, or of
all of them, through the public API and applies the same engine rule. It
changes nothing unless told to.

```
bun run find-misfiled-tracks                       # every listed competition
bun run find-misfiled-tracks -- --comp <id>        # one
bun run find-misfiled-tracks -- --comp <id> --move <task>/<pilot> --to <task>
bun run find-misfiled-tracks -- --comp <id> --delete <task>/<pilot>
```

For each misfiled track it says which task the flight belongs on and prints
the command that repairs it: **move** when that task has no track for the
pilot, **delete** when it already has one. `--move` and `--delete` need an
organiser's API key in `GLIDECOMP_API_KEY`. They call the ordinary organiser
routes, so each change is checked by the server, written to the public audit
log, and re-scores the tasks it touches.

**Moving a track** (`POST …/igc/:comp_pilot_id/move`, body
`{ to_task_id }`, admins only) takes the row, its file and its penalty to
another task of the same competition. The scorekeeper's quality override does
not go with it: that was a ruling about the other task. The target must not
already hold a track for the pilot, and the file must have been flown on the
target's day.

### Moving and removing a track, for the organiser

Two rows on the organiser's page for a pilot on a task
(`pages/TaskPilotPage.tsx`), until the competition closes (issue #1047). Both
are there for a track that no longer counts too: it is still on file, and a
track cannot be moved onto a task that has one.

- **Move to another day** opens a page with one choice
  (`pages/TaskPilotMovePage.tsx`): every other task that the pilot's class
  flies, each with its day. A cancelled task and a practice day are offered and
  marked, because a track belongs on the day it was flown whether or not it
  counts. The page does not say which day is right. It asks the move route, and
  a refusal is shown under the list. The row is not there when the competition
  has no other task for the class.
- **Remove track** is the last row, and asks first. `DELETE
  …/igc/:comp_pilot_id` deletes the row, its file, its penalty and
  [the earlier tracks it replaced](#a-replaced-track-is-kept-for-30-days).
  None of it can be put back, and the question says so.

Both are audited, and both re-score each task they touch. The pilot is then
Present on the task the track left. The page says so at once, before the scores
are recomputed (`comp/task-pilot-rows.ts`). The words are in
`comp/track-filing.ts`. Tests: `comp/track-filing.test.ts`,
`e2e/track-move-remove.spec.ts`.

## Closing a task for submissions

`task.submissions_closed` (migration 0028). The competition's `close_date`
closes everything; this closes one task, which is what an organiser wants at
the end of a day while tomorrow is still flying.

The **column is negative, the switch is not**. Task settings show it as "Open
for track submissions", on by default, and invert at the two edges of
`comp/settings/TaskSettings.tsx`, because organisers read a negative switch as
the opposite of what it did (#649). The column keeps its name: its default of
0 is what makes a new task open, and renaming it would rewrite four
enforcement sites and an API field for a wording fix. Everywhere a *closed*
task is announced (the task page badge, the sentence beside the missing Submit
button, the organiser tools card, the worker's 403) says "closed for track
submissions" in those words.

Enforced in **four** places, all before the body is read: the self upload, the
on-behalf upload, the anonymous submit, and the **manual flight**. A manual
flight is evidence for the task in the same way a tracklog is, and leaving it
open would make "closed" false.

Also a pilot's own status, and taking their manual flight off: once the task
is closed those are the organisers' (`authorizeStatusMutation()` in
`entry-rights.ts`), and once the competition is.

Deliberately **not** enforced on an organiser's pilot-status (marking the day's
DNFs is what an organiser does *after* closing) or on their restore routes
(reactivating evidence the task already holds is a correction, not a
submission). Both carry a comment saying so, so the next author does not add
them. The pilot's own restore, from the emailed link, **is** refused on a
closed task: from then on the task's tracks are the organiser's to change.

**Comp admins bypass it** on the three routes with an admin concept; the
anonymous route is a hard stop. The flag tells pilots to stop sending files;
it must not lock the scorekeeper out of the recovered SD card, or it stops
being used. Their upload is audit-logged like any other.

**No score bump**: whether further evidence *may* arrive changes no score that
exists. It IS audit-logged, which makes a later organiser upload legible.
`GET /api/comp/open-now` excludes closed tasks entirely, so the picker never
steers a pilot into a 403.

## A task whose day has not come

A task takes no tracks until its own day (`taskNotStarted` in
`submission-gate.ts`). Organisers make the week's tasks ahead, and without this
a pilot could file today's flight against Friday's task, which would sit above
today's in a list that puts the most recent first.

- `GET /api/comp/open-now` does not list a task dated after today, and a comp
  whose tasks are all still to come is not listed until its first day.
- The same four places that refuse a closed task refuse this one, with
  `403 task_not_started`: the self upload, the on-behalf upload, the anonymous
  submit and the manual flight. So a link or a QR code made ahead of the day
  cannot file a track either.
- The task page does not offer **Submit your track** to a pilot before the
  task's day.

"Today" is a day in the **competition's zone**. A competition with no zone yet
(no task has a located route, and it has no waypoints) is judged in UTC.

**Comp admins bypass it**, as they bypass a closed task: an organiser
rehearses a competition with test tracks (IGC Forge, below) before it starts.
Their upload is audit-logged like any other.

## A practice day

`task.practice` (migration 0051), "Practice day" in the new task form and in
Task settings, off by default. Pilots fly in the days before a competition
opens. A practice day takes their tracks, and its points never reach the
competition.

**With a route it is scored like any task**: ranks, score cards, landings, the
task analysis. **With no route there is nothing to score**, and the task page
lists the flights instead (`comp/TaskFlights.tsx`), each opening on the
analysis page. 3D replay and All tracks work either way. The organiser's
**Manage pilots & tracks** works either way too; with no route it leaves out
manual flights and penalties, which are worked out against one.

A task with no route that is *not* a practice day shows its flights the same
way until its route is set.

**What it is left out of** has one owner, `countedTasksStatement()` in
`score-store.ts`: the overall and team scores, `scores.csv` and the totals in
`scores.pdf`, the number of tasks the FTV discard is worked out from, and the
comp analysis. Anything new that adds up across tasks starts from that list. A
practice day is still rescored, and still analysed on its own page.

**The setting can change at any time.** It changes none of the task's own
points, so there is **no score bump**: the competition's totals are added up on
every read and follow at once. It IS audit-logged, because it changes the
standings.

**Every page that shows a practice day's points says they do not count**
(`PracticeBadge` and `PracticeNote` in `comp/PracticeDay.tsx`, the words in
`comp/practice-words.ts`): the task page, By task, the score card, the record.
While practice days are all there is, the scores page opens on By task.

**The zone does not wait for a route.** Which day a track was flown on is read
in the competition's zone. A competition used to take its zone from the first
route only, so one with practice days and no route read a morning flight in
Australia as the day before, and refused it. `ensureCompTimezone()`
(`competition-api/src/comp-timezone.ts`) now takes it from the first route or
from the waypoint file, whichever is saved first. The zone it finds is
audit-logged, and an organiser can set another in General settings.

Tests: `competition-api/test/practice-day.test.ts`, `e2e/practice-day.spec.ts`.

## A cancelled task

`task.cancelled` (migration 0052), "Cancelled" in Task settings, off by
default. A day is called off after its task was set, and some pilots may have
flown and sent tracks. Before this setting the organiser could delete the task,
tracks and all, or leave it, and an empty task still counted towards the FTV
discard.

**It keeps everything and scores nobody.** The task stays in the list, marked
"Cancelled", with its route and its tracks. Its page lists the flights, as a
task with no route does (`comp/TaskFlights.tsx`). Its score and its analysis
answer 422. It is not one of the tasks that count (`countedTasksStatement()`),
so it is in no total and is not one of the tasks the FTV discard is worked out
from.

**Turning it off scores it again.** The setting is a scoring input, so each
change is audit-logged and bumps the task's scores. While it is on nothing is
computed: the stored scores stay in `task_scores` and no route serves them.
Changes made meanwhile, to a pilot, a penalty or the GAP settings, are all read
when the task is put back.

**It still takes tracks.** Whether pilots may submit is the setting above it,
"Open for track submissions". The submit page marks the task "Cancelled" where
it is picked, and the receipt says the flight is not scored.

**It can still be its classes' task for the day.** The competition warns when a
class has no task on a day that others fly. A cancelled task answers for its
classes, unless the other tasks that day cover all of them.

**It is not a stopped task.** A task stopped mid-flight is scored under the
stopped-task rules, from "Stopped mid-flight". Cancelled is for a day that does
not count at all.

"Delete this task?" says how many tracks go with the task, and names this
setting as the way to keep them (`comp/settings/delete-task-message.ts`).

Tests: `competition-api/test/cancelled-task.test.ts`,
`comp/cancelled-task.test.ts`, `e2e/cancelled-task.spec.ts`.

## Anonymous submission

`web/workers/competition-api/src/routes/igc-anon.ts`.

No session. The submitter names a pilot with an identifier (a CIVL ID, an
email address, one of the six other national bodies), and it is matched
against that competition's roster by `findCompPilotsByIdentifier` in
`pilot-linker.ts`.

The identifier travels in **headers** (`x-pilot-ident-kind`, `x-pilot-ident`,
percent-encoded), not the query string: the value can be an email address, and
query strings land in access logs, `Referer` and browser history. The body
stays raw gzip, so all three upload routes share one validator. Both headers
are in the CORS `allowHeaders` list; without that, every browser preflight
fails, and only in a real browser.

### The trade-off, stated plainly

**The identifier is a name, not a secret.** `GET /api/comp/:comp_id/pilot` is
public and returns every pilot's national IDs; CIVL ids are on the FAI ranking
site besides. Anyone who can read the roster can submit as anyone on it.

That is a deliberate choice for low-stakes competitions, and the same posture
`email-submission-spec.md` argues for: flag, don't reject. What contains it:

- the organiser controls it per competition via `open_igc_upload`, the same
  switch that lets registered pilots upload for each other. **It defaults to
  1** (migration 0005), so it is opt-*out*, not opt-in;
- the identifier must **already** be on the roster. This route never creates a
  `pilot` or a `comp_pilot`, so it cannot grow a competition, and so cannot
  push `MAX_PILOTS_PER_TASK` either;
- **never a name match.** `pilot-linker.ts` and `pilot-resolver.ts` both refuse
  to auto-link on a name because two people share one. An anonymous caller has
  strictly less standing than either, and names are on the public roster, so a
  name match would mean typing nothing you cannot already see;
- every submission is in the public audit log, named as anonymous;
- **every submission emails the pilot** (`track-notice-email.ts`). That notice
  is the detection channel, which is why it goes out on every submission and
  not only suspicious ones ([Telling the pilot](#telling-the-pilot)). A pilot
  with no address on file has no such channel; the organiser sees them marked
  "no email" on the roster;
- a replaced track is kept for 30 days, and that email carries a link to put
  it back ([above](#a-replaced-track-is-kept-for-30-days));
- it replaces only a track that was also filed without signing in
  ([what may replace what](#what-may-replace-what));
- it ends two days after the task
  ([above](#two-days-for-a-track-from-somebody-else));
- a file not flown on the task's day is refused, and track quality still
  withholds a wrong-place file from scoring;
- budgets (below) bound how much of any of this is possible.

Residual risk this does **not** cover: somebody who uploads a plausible but
worse track from the same day and place, for a pilot who has none on file or
one filed the same way. That is inherent to the decision. The notice, the link
in it and the audit trail are what puts it right.

### By logger, with no identifier

When the file's logger last flew for a pilot of this competition, a
signed-out pilot may submit without typing anything
([Which logger is this?](#which-logger-is-this)). The request carries
`x-pilot-ident-kind: logger_id`, the logger ID in `x-pilot-ident`, and the
pilot the submitter was shown in `x-comp-pilot`. The server files the track
only when all three agree:

- the logger ID is the one in the uploaded file's own A record;
- the logger still points at a pilot of this competition;
- that pilot is the one the submitter confirmed.

Otherwise it answers `409 logger_mismatch`, and the form puts back the fields
that ask who the track is for. The audit line says "by anonymous submission,
matched on logger".

**The logger ID is not a secret either.** It is in every track file, and
track files are public downloads, so somebody could write a pilot's logger ID
into another file and submit it as that pilot. The owner decided in December
2026 that a recognised logger is enough, for the reason the identifier is
enough: both are names, and the list above contains a forged one in the same
way.

### Budgets

`src/rate-limit.ts`, one atomic upsert against the `rateLimit` table from
migration 0017. The unit worth protecting is *a pilot's track*, not a
request.

| Key | Budget | Charged | Why |
|---|---|---|---|
| `anon-igc:cp:<comp_pilot_id>` | 6 / 24 h | on a stored track | Enough to fix a genuinely wrong upload several times; not enough to sit there overwriting somebody else's. |
| `anon-igc:comp:<comp_id>` | 300 / 24 h | on a stored track | Above anything a real comp does, below a flood. |
| `anon-igc:futile:<ip>` | 40 / 24 h | on every request that stores nothing | Bounds wasted work, and is what keeps the endpoint from answering "is this address registered?" as fast as anyone can ask. National IDs are already public; email addresses are not. |
| `anon-igc:replace:<ip>` | 10 / 24 h | on a stored track that replaced another | Past it, a replacement takes a sign-in. A first upload is never charged to it or stopped by it. |
| `anon-igc:restore-miss:<ip>` | 40 / 24 h | on a restore link's key that opens nothing | Bounds work, not guessing: the key is 32 random bytes. |
| `anon-igc:restore-use:<version id>` | 60 / 24 h | on each use of a restore link | Bounds the files one link can have read. |
| `logger-miss:<ip>` | 300 / 24 h | on a `logger/resolve` that asked about a logger nobody here has flown | The lookup is public. This bounds guessing at IDs, and costs a pilot whose logger is known nothing. |

**What is charged, and when, is the security property** (SEC-39). The first two
are *damage* budgets: keyed on the thing being protected, and charged at the
far end, once a track is actually in R2. Everything needed to name a
competition or a registration is public (the comp id is in the comp's URL, and
`GET /api/comp/:comp_id/pilot` publishes every pilot's national IDs), so
charging them on arrival let anyone spend a competition's or a pilot's whole
day without uploading a file: six empty POSTs naming a real CIVL id took that
pilot's landing day. The third is an *effort* budget: keyed on the caller, and
charged for work that produced nothing.

`peekBudget` keeps the cheapest rejections first: the damage budgets are
**peeked** early (a read, not a write), so something already at its cap is
turned away before the body is read, while the counter stays unmovable by
anyone who is not really uploading. The peek admits a small race (concurrent
requests can all pass it), which is bounded by concurrency and harmless
against 6 and 300 a day.

A 429 never charges the effort budget: a caller already being turned away by
one budget should not also spend another, or a pilot who hits their own
six-a-day would burn allowance shared with everyone else at the comp.

The effort budget is the only per-IP budget that can stop a first upload, and
it is safe to be one *because* it is charged on failure. A submission that lands costs nothing, so a
hillside of pilots behind one connection or a CGNAT address can all submit.
A budget on every submission would 429 real pilots on the day this route
exists for.

### Errors are repairable

Every failure answers `{ error, code, ...context }`. `error` is the sentence a
person reads; `code` says what kind of refusal it is. A refusal that one step of
the form can fix also names that step's field as `field` (`SUBMIT_FIELD` in
`submission-gate.ts`): `task`, `identifier` (what an anonymous pilot typed),
`registration` (which entry a signed-in pilot claimed), or `file`. All three
upload routes send it.

The form is the kit form (`rac/form.tsx`), and a refusal lands in one of three
places, by what can fix it:

- **A refusal about a file or its task** is shown on that file's card, in the
  part that can fix it, and the card's border turns red. Focus moves there and
  it is scrolled into view: to the task list for a refusal about the task
  (the list opens), to the pilot row for a file with no pilot, else to the
  reason itself. The other files of the press are still sent. It carries its
  help too, when there is some: the organisers to write to. The page shows
  these itself and the kit only moves focus to the first (`shownOnPage`,
  [interaction guide, 5.6](interaction-guide.md#56-forms)).
- **A refusal about who is submitting** is shown under the field that asks
  (`identifier`, `registration`), on the card of the first file it is about.
  The field is focused and scrolled into view, and that card's border turns
  red. Editing the field clears it.
- **A refusal no field can fix** (a sign-in, a wait, a duplicated roster row, a
  closed comp) is in the banner under the bar, under "We could not accept
  that track", with its help: *Sign in to submit*, when to try again, and the
  organisers to write to. That help is the refusal's `help`, which the kit form
  shows with its pinned error and never under a field.

Which of the first two a refusal is comes from the server's `field`, or else
the field of the step `repairStepFor()` names for the `code`; `file` and
`task` are the card's. The form's own checks land by the same rule: a file
that is not an `.igc`, or is too large, a file with no task, and a file with
no pilot are said on that file's card; no identifier and no registration
chosen are said under their fields. One file and several are treated the
same: there is no count of the files that were refused, because each one that
is still on the page says why.

| code | Status | `field` | Repairs by |
|---|---|---|---|
| `bad_identifier` | 400 | `identifier` | Re-entering the identifier |
| `no_pilot_match` | 404 | `identifier` | Another identifier, or emailing the organiser |
| `ambiguous_pilot_match` | 409 | — | Only the organiser — a duplicated roster row |
| `anonymous_not_permitted` | 403 | — | Signing in |
| `anonymous_too_late` | 403 | — | Signing in: the task is more than two days old |
| `others_too_late` | 403 | — | The pilot, signed in, or the organiser |
| `replace_needs_sign_in` | 403 | — | Signing in ([what may replace what](#what-may-replace-what)) |
| `replaced_too_often` | 409 | — | The organiser |
| `no_flight_in_file` | 409 | `file` | Another file: this one has no flight in it, and the track on file has |
| `registration_closed` | 403 | — | Only the organiser — they add the pilot to the roster |
| `comp_closed` | 400 | — | Nothing; it says so |
| `comp_not_found` / `task_not_found` | 404 | `task` | Re-picking the task |
| `invalid_file` | 400 | `file` | Another file |
| `task_pilot_limit` | 400 | — | The organiser |
| `comp_full` | 409 | — | The organiser: the competition has 250 pilots, and this one is not on the roster |
| `link_not_confirmed` | 403 | — | The organiser, who confirms the account on the pilot's page ([whose account is it?](#whose-account-is-it)) |
| `rate_limited` | 429 | — | Waiting (`Retry-After`, exposed via CORS) |
| `submissions_closed` | 403 | `task` | Re-picking the task — yesterday's is probably still open — or asking the organiser |
| `task_not_started` | 403 | `task` | Re-picking the task: this one's day has not come |
| `logger_mismatch` | 409 | `identifier` | Saying who the track is for: the form puts the identifier fields back |
| `wrong_day` | 409 | `task` | The task of the day the file was flown. The message names both days |
| `no_flight_date` | 400 | `file` | Another file: this one's header names no day |
| `on_another_task` | 409 | `file` | Nothing here: the flight is already another task's track |
| `identity_ambiguous` | 409 | `registration` | Saying which registration is theirs |
| `claim_rejected` | 409 | `registration` | Picking another, or the organiser |

The three upload routes (signed-in self, on-behalf, and anonymous) answer the
comp and task checks and a refused file with the SAME body, code and `field`,
from one gate, `submission-gate.ts`, so a signed-in pilot over a task's pilot
limit is told which organiser to write to as well. The codes only the
anonymous route can meet (an identifier, an anonymous submission) stay its
own. An unreadable `x-comp-pilot` header names `registration`.

Where the pilot cannot fix it, the answer names the organiser and carries their
address so the form can render a `mailto:`, as the public comp page does
(`CompDetail.tsx`). A hidden `test` comp answers exactly as a missing one, so
this is never how somebody discovers one exists.

**Track quality is not an error, with one exception.** A wrong-place HARD
verdict still returns 201/200 and still stores the file; it is presented as a
loud warning with a "submit the right file" action. `igc-validation.ts`
rejects, `track-quality.ts` informs. The exception is the day: a file not
flown on the task's day is refused by `track-day.ts`, which asks the engine's
own rule, so the two cannot disagree.

## Feedback

### What we received

Every upload route returns `flight_summary`, built by `summariseFlight` in
`web/engine/src/flight-summary.ts`: flight date, take off, landing, airborne
time, track length, highest point, and the pilot and glider named in the file.

The scores are minutes away (a background revalidation that depends on
everyone else's tracks), so this is the only cheap moment at which
yesterday's file is still catchable. It composes `detectTakeoffLanding` and
`calculateTrackDistance`; it does **not** call `detectFlightEvents`, which
also runs thermal, glide and circle detection.

Every derived field is nullable. A value that could not be determined is
absent, not zero: a confident "0 km" is worse than a blank. `flightDate` is null
when the header carried no `HFDTE`, because the parser then dates the fixes
from the parse day and the times are not evidence of a date.

The routes parse the file **once** and hand the result to the quality
assessment and the summary both (`src/track-upload.ts`).

The success page ends in *View score card* as its main button, then
*Submit another track*, and *My Flights* for a signed-in pilot. It does not call
the score provisional: whether a task's scores are is the organiser's to say
([scores-mark.md](scores-mark.md)). There is deliberately no "Go to the task"
beside it: the report card answers the question the pilot has, and the task page is
one click on from there. Two such buttons only ask them to choose
between things they cannot tell apart.

### The score card of a track just sent

The success panel links straight to `/comp/:id/task/:id/pilot/:id`. Scores are
stale-first (a read never computes), so straight after an upload the served
blob is the pre-upload one and does not contain this pilot.

`PilotScoreDetail.tsx` therefore distinguishes a **wait** from a **404**: when
the pilot is missing and `score.stale` is true, it throws `ScorePendingError`
and renders "your track is in, working out the scores", polling with backoff.
Telling somebody who has just submitted that their score cannot be found reads
as "your track did not go in", which is the worst answer available.

## Open competitions

`GET /api/comp/open-now` (`routes/open-comps.ts`): public, unauthenticated,
`Cache-Control: public, max-age=60`.

Competitions that are not closed, have `open_igc_upload` on, are not `test`, and
have a task dated today or in the two days before, each with its tasks and a
`suggested_task_id` (the task dated today, else the most recent already
flown). A task dated after today is never listed: see
[A task whose day has not come](#a-task-whose-day-has-not-come).

The answer does not vary by caller, which is what makes one shared cached body
correct. It **does** vary by what day it is, so the body carries `generated_at`
and `window`, and the 60s cache must not be widened.

Mounted ahead of `compRoutes`, like `lookup` and `search`. `open-now` and
`open-submit` are hyphenated segments so they can never collide with a sqid,
whose alphabet is a–z only.

## Getting a file to test with (IGC Forge)

Testing any of this needs tracklogs. A bundled sample was flown somewhere else
on another day, so track quality withholds it: the upload exercises the FAILURE
path while appearing to test the happy one.

`web/engine/src/forge-igc.ts` synthesises a flight that actually flies a given
route, on the task's day, at plausible speeds: launch, climb-out, glide and
thermal leg by leg, into each cylinder, then a descent and a stint on the
ground so the landing is detectable at all.

Two front ends, one engine, so they cannot drift into making different files:

- **`bun run forge-igc`**, the CLI. Lists what is open (`--open`), writes a
  file (`--out`), or submits one straight to the anonymous route
  (`--submit --ident`).
- **Create a test IGC**, a page under the task
  (`/comp/:id/task/:id/test-igc`, `pages/TaskTestIgcPage.tsx` with the form
  in `comp/ForgeIgcForm.tsx`), linked from the task page for its admins.
  Opens with that task's own route, date and competition zone; downloads the
  file. It never uploads: submitting it through the real flow is the thing
  being tested.

Both **verify before offering**: every forged file goes through `parseIGC` and
`assessTrackQuality`, the same code the worker runs, and the verdict is shown.
A clean result means the file will be accepted AND scored, not that it looks
about right. A "clean" forge that fails a hard check is reported as a bug in
the forge, because the file is then useless for what it was asked for.

**Landing out.** The slider (`--land-out <km>` on the CLI) picks how far round
the course the pilot got, from nothing to the whole task. It is measured along
the **optimised task line**, the same geometry the scorer measures, so the
number chosen is the distance the pilot should be credited with, and a land-out
is a fixture whose score can be said in advance. The flight follows that line
rather than waypoint centres for the same reason. At zero they launch, fail to
connect and land back on the hill; at the far right they make goal.

**Open distance.** An open-distance task has one TAKEOFF turnpoint, no goal and
so no optimised line to measure along: asking the optimiser for one returns a
single point of zero length. Those tasks get a course of their own, invented in
`openDistanceCourse`: off in a **random** bearing from the take-off cylinder,
wandering the way a pilot hunting thermals does, landing exactly as far beyond
the cylinder edge as was asked. That distance is the same one
`openDistanceForFlight` credits (the furthest fix's distance from the centre,
minus the radius), so the slider still names what the pilot should score. The
range is `forgeRange()`: up to 250 km, 80 km by default. Each intermediate
point of the wander is kept provably nearer the centre than the landing,
because on this format a mid-flight detour that strayed further out would
BECOME the score. At zero the pilot never leaves the cylinder: scored nothing,
and flagged `never-left-takeoff` (SOFT) for it rather than withheld.

`--sabotage day` / `place` (the dropdown on the page) deliberately breaks one
check. A wrong-place file is still VALID: it uploads and is then withheld
from scoring, which is the state nobody can otherwise reach on demand. A
wrong-day file is for testing the refusal.

**Who can open the page:** any admin of the competition, not only a super
admin, because the people who need a file to test submission and scoring with
are the ones running the competition. The task page lists **Create test IGC**
among the organisers' tools behind `useAdminView()`, the check every other
manage action there uses, so it also goes while a super admin previews as a
pilot (`TaskDetail.tsx`). It is listed only when the task has a route, because
there is nothing to fly without one. The page never reaches the server: it
makes a file and offers it as a download. It is `lazy()`-loaded, so its code
stays out of everyone else's bundle.

## Where things are

| Thing | File |
|---|---|
| The flow | `src/react/comp/SubmitTrackForm.tsx` |
| Its DOM-free logic + tests | `src/react/comp/submit-track.ts` |
| What the file answers: its task, the competition, several files | `src/react/comp/submit-files.ts` |
| The file button, the competition line and the card for each file | `src/react/comp/SubmitTrackFiles.tsx` |
| Reading a file in the browser | `src/react/comp/submit-preflight.ts` |
| Every new sentence of the form | `src/react/comp/submit-strings.ts` |
| The logger ID | `web/engine/src/logger-id.ts` |
| Which pilot a logger flies for, and the backfill | `web/workers/competition-api/src/track-logger.ts`, `routes/logger.ts` |
| Admin per-row upload | `src/react/comp/TaskScoresAdmin.tsx` |
| The page | `src/react/pages/SubmitTrack.tsx` |
| Share target (Android) | `public/manifest.webmanifest`, `public/sw.js`, `src/share-target.ts`, `src/register-sw.ts` |
| Tracks kept to send later | `src/outbox.ts`, `src/react/comp/SubmitOutbox.tsx`, `src/react/lib/outbox-sender.ts` |
| The form with no connection | `public/sw.js`, `src/submit-shell.ts` |
| The form's data fetching | `src/react/comp/use-submit-data.ts` |
| Anonymous route | `web/workers/competition-api/src/routes/igc-anon.ts` |
| Shared upload half | `web/workers/competition-api/src/track-upload.ts` |
| Which entry a signed-in pilot's track is for | `web/workers/competition-api/src/roster-entry.ts` |
| Links to accounts, and what confirms one | `web/workers/shared/src/entry-links.ts`, `web/workers/auth-api/src/pilot-bootstrap.ts` (sign-in) |
| Merging two entries | `web/workers/competition-api/src/pilot-merge.ts`, `routes/pilot-merge.ts`, `src/react/pages/CompPilotMergePage.tsx` |
| What a linked account may change | `web/workers/competition-api/src/entry-rights.ts` |
| Roster matcher | `web/workers/competition-api/src/pilot-linker.ts` |
| Budgets | `web/workers/competition-api/src/rate-limit.ts` |
| Replaced tracks: what is kept, the link, the hourly delete | `web/workers/competition-api/src/track-versions.ts` |
| Restoring one | `web/workers/competition-api/src/track-restore.ts`, `routes/track-restore.ts`, `src/react/pages/RestoreTrackPage.tsx` |
| Submission notice email | `web/workers/competition-api/src/track-notice-email.ts` |
| Registration resolve | `web/workers/competition-api/src/routes/registration.ts` |
| The day rule, and one file on two tasks | `web/workers/competition-api/src/track-day.ts` (the rule itself: `judgeTrackDay()` in `web/engine/src/track-quality.ts`) |
| Finding and repairing tracks already misfiled | `web/scripts/find-misfiled-tracks.ts` |
| Closed-task, not-started and two-day gates | `web/workers/competition-api/src/submission-gate.ts` |
| Hidden-comp gate | `web/workers/competition-api/src/comp-visibility.ts` (`hiddenFromCaller`) |
| Open competitions | `web/workers/competition-api/src/routes/open-comps.ts` |
| Flight summary | `web/engine/src/flight-summary.ts` |
| Forging a test tracklog | `web/engine/src/forge-igc.ts` |
| IGC Forge page | `src/react/pages/TaskTestIgcPage.tsx`, `src/react/comp/ForgeIgcForm.tsx` |
| IGC Forge CLI | `web/scripts/forge-igc.ts` |
| Coverage | `test/igc-anon.test.ts`, `test/igc-routes.test.ts`, `test/entry-links.test.ts`, `test/registration-resolve.test.ts`, `test/pilot-merge.test.ts`, `test/open-comps.test.ts`, `test/task-not-started.test.ts`, `test/track-day.test.ts`, `test/track-day-doors.test.ts`, `test/track-logger.test.ts`, `test/track-restore.test.ts`, `e2e/track-restore.spec.ts`, `e2e/pilot-merge.spec.ts`, `e2e/track-submission.spec.ts`, `e2e/submit-file-first.spec.ts`, `e2e/submit-outbox.spec.ts`, `e2e/share-target.spec.ts`, `src/share-target.test.ts`, `src/react/comp/submit-files.test.ts`, `src/outbox.test.ts`, `src/submit-shell.test.ts` |
