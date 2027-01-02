/**
 * Which specs the `mobile` Playwright project runs.
 *
 * The suite's other project, `chromium`, runs every spec at a desktop viewport
 * with a mouse. `mobile` re-runs the list below under a phone device
 * descriptor — narrow viewport, touch, mobile user agent, `isMobile` (so the
 * page's own `<meta name="viewport">` is honoured rather than ignored). See
 * playwright.config.ts for the descriptor and why it is that one.
 *
 * It is a LIST rather than "everything", because a second pass is not free:
 * the suite runs `workers: 1` (see the config), so every file named here adds
 * its own wall clock to the run, and the E2E job is already the long pole in
 * CI. The list is therefore the pages a pilot or organiser actually reaches
 * from a phone, which is what issue #643 asked for — competition settings,
 * the comp/scores pages, and track submission.
 *
 * The names are bare filenames, not globs, so that mobile.test.ts can check
 * each one against the directory. A spec renamed without touching this file
 * would otherwise drop out of mobile coverage in silence, and Playwright would
 * report it as a project with fewer tests rather than as an error.
 *
 * No import of `@playwright/test` here on purpose: this module is read by a
 * `bun test` guard, and the list is the only thing that guard needs.
 */

export const MOBILE_SPEC_FILES = [
  // The hierarchical competition settings pages — built mobile-first (#636),
  // so a desktop-only pass would test them at the one width they were not
  // designed for.
  "comp-settings-pages.spec.ts",
  // The comp and scores pages: the score-view tab strip (#640), the sortable
  // score tables, the pilots list and the activity feed.
  "comp-detail.spec.ts",
  // The pre-rendered map on them: a phone gets the small picture, and the
  // map must not take the finger that is scrolling past it.
  "comp-map.spec.ts",
  // The same map on the home page, which most pilots open on a phone.
  "home-map.spec.ts",
  // Where each pilot landed: pins a finger can hit, on a map that floats.
  "scores-map.spec.ts",
  // Submitting a track — the flow whose whole premise is a pilot who has just
  // landed, standing on a hill, holding a phone.
  "track-submission.spec.ts",
  // The same form, asked in its own order: the file first, which then chooses
  // the task and names the pilot. A phone is where a pilot picks that file.
  "submit-file-first.spec.ts",
  // And when Submit gets no answer: the track is kept on the phone and sent
  // when the signal is back. One bar of signal is a phone's problem.
  "submit-outbox.spec.ts",
  // Sharing a track to the installed app (#800): Android's share sheet is a
  // phone's way in to the same form.
  "share-target.spec.ts",
  // The task page's Submit track, a link to /submit rather than a dialog
  // (#820): Back, reload and the keyboard are the browser's, which is the
  // whole reason it moved, and a phone is where a dialog's went wrong.
  "task-submit-link.spec.ts",
  "task-submit-link-old-task.spec.ts",
  // The task's QR code (#813), a page where it was a full-screen overlay: a
  // phone is both what shows it to a camera and where overlays went wrong.
  "task-qr-page.spec.ts",
  // The comp page's task list: a row opens its task, and Back has to return
  // the list at the same scroll, on a screen where it runs well past the fold.
  "comp-tasks-list.spec.ts",
  // A practice day: pilots submit and read it on launch, on a phone, and the
  // organiser's switch sits on two of the mobile-first task pages.
  "practice-day.spec.ts",
  // A cancelled task: the organiser cancels it on launch, on a phone.
  "cancelled-task.spec.ts",
  // Provisional and official scores: an organiser marks them at the briefing,
  // and a pilot reads when complaints close, both on a phone.
  "scores-mark.spec.ts",
  // The buttons every page ends in: full width and stacked on a phone, a row
  // on a desktop. A phone's reader is the one furthest from the bar.
  "page-foot.spec.ts",
  // The task page's weather charts (#860): a phone is where their labels were
  // painted at 5px and where a hover readout could not be reached at all.
  "task-weather-charts.spec.ts",
  // The report card's flight charts: built for a phone first, and picking a
  // leg or a moment has to work under a finger.
  "flight-charts.spec.ts",
  // The open-distance diagram: a phone draws the same viewBox narrower, so
  // its names are larger in drawing units and fewer of them fit.
  "open-distance-diagram.spec.ts",
  // The charts of the task analysis, the comp analysis and the report card
  // (#860): a phone painted their labels at 5px, and named a dot or a line
  // only for a mouse. A tap is this project's alone to try.
  "analysis-charts.spec.ts",
  // The task analysis contents page: boxes in three groups, a heading over
  // each, on the screen a pilot reads a task analysis on.
  "task-analysis-contents.spec.ts",
  // Every pilot against the furthest flight of an open-distance task: a list
  // whose rows open a page, and a table of two flights side by side, which
  // is the shape a narrow screen breaks first.
  "task-analysis-furthest.spec.ts",
  // The kit's small controls (#860): tags, checkboxes, disclosure headers and
  // the time-zone toggle are sized for a finger only on a touch screen.
  "kit-touch-targets.spec.ts",
  // The routed task editors (#637) — settings, weather notes and the route
  // editor. Same reason as the comp settings pages: built mobile-first, and
  // the route editor is the surface that most needed it.
  "task-settings-pages.spec.ts",
  // Creating a task (#819): a page rather than a dialog with a text field,
  // which is what the overlays rule moved off a phone.
  "task-new-page.spec.ts",
  // Create a test IGC (#822), a page under the task where it was a dialog —
  // because a dialog with text fields is what misbehaved on a phone.
  "task-test-igc.spec.ts",
  // The waypoints page, whose editor is a list of waypoints opening a page
  // each (#811; they were full-screen sheets), at every width — the Tabulator
  // grid it replaced did not work at this one. This project is what holds
  // that: the pages are asserted never to scroll sideways, and Back to leave
  // each one.
  "comp-waypoints.spec.ts",
  // The waypoints' altitude review (#811), two pages where it was one
  // full-screen sheet: Back from one waypoint has to land on the review's
  // list, and the list has to hold still across it, on the phone the check
  // is run from.
  "waypoint-altitude-review.spec.ts",
  // The hazards and areas of interest: an import page with a list of tick
  // boxes, and a second list on the waypoints page, which must both hold at
  // this width.
  "comp-hazards.spec.ts",
  // The pilots page, the same shape as the waypoints page for the same reason:
  // a list of pilots opening sheets, with search and + at the bottom of the
  // screen in thumb reach. The fourteen-column grid it replaced showed about
  // one and a half columns at this width.
  "comp-pilots.spec.ts",
  // The organiser guide's links into the app: which competition, then which
  // task. The guide is read on the hill, on the phone the day is run from.
  "organiser-places.spec.ts",
  // Merging two entries for one pilot (#1048): two entries side by side, and a
  // choice for each task, at the width where side by side is hardest.
  "pilot-merge.spec.ts",
  // The roster's CSV import and CIVL fill (#810), pages under the pilots list
  // where they were full-screen sheets over it — the shape that stopped
  // answering taps on an iPhone. Back and a reload are the browser's now.
  "roster-pages.spec.ts",
  // The kit form (rac/form.tsx), whose rules are about where an error lands
  // on the screen — which is exactly what a phone's height, its keyboard and
  // a sheet's fixed header change.
  "forms.spec.ts",
  // The bar every page has (#863): its 44 px targets exist only on a coarse
  // pointer for the kit's own controls, and Back, a refused Save and Cancel
  // are what a phone with no browser chrome (the installed app) depends on.
  "page-bar.spec.ts",
  // The 3D replay's page bar and controls (#869): the replay is opened from
  // the task page and the report card on a phone, and its controls were the
  // smallest in the app (#860 §1).
  "replay-bar.spec.ts",
  // The analysis page's bar and controls (#869): the report card opens it on
  // a phone, in a tab with no browser Back, and its map and panel controls
  // were 29-32 px (#860 §1).
  "analysis-bar.spec.ts",
  // The comp analysis's task list and class picker: this page is read on a
  // phone as well as on a big screen, and its task links were 20 px tall.
  "comp-analysis.spec.ts",
  // Where a refusal lands on the task's management tools — the manage grid's
  // row actions and the manual-flight page (#808). A task is run from a hill,
  // and a phone is where a refusal can land off-screen.
  "task-scores-admin.spec.ts",
  // Penalties and the ruling on a withheld track, on the pilot's page and
  // the penalty page (#799): an organiser makes them on the hill.
  "task-pilot-rulings.spec.ts",
  // Putting a replaced track back: the link is opened from an email, on the
  // phone the email arrived on.
  "track-restore.spec.ts",
  // Moving a track to another day, and removing one (#1047): on the same page,
  // and from the same hill, as the penalties above.
  "track-move-remove.spec.ts",
  // The bar's main button for an organiser: on a phone it shares the bar with
  // +, ⋯ and a title.
  "organiser-action.spec.ts",
  // Starting a new competition: a page rather than a dialog with a text
  // field, which is the shape the phone could not use (#818).
  "comp-new.spec.ts",
  // Starting the next competition from this one, copying a roster in, and
  // choosing a route to copy (comp-copy.spec.ts): three new pages, built as
  // pages for this width, with their state in the URL so Back works there.
  "comp-copy.spec.ts",
  // Creating an API key on Settings (#821): it was two dialogs, one with a
  // text field, which is the keyboard trouble the overlays rule is about. Now
  // a form on the page, with the new key shown in place.
  "settings-api-keys.spec.ts",
  // The profile on Settings, saved through the kit form (#808): a refusal
  // under its field and a dropped connection beside Save, where a phone's
  // keyboard and height decide whether either is seen.
  "settings-profile-form.spec.ts",
  // A metric's chart at full size (#815), a page where it was a full-screen
  // overlay. A phone is where the inline chart is too small to read, so it is
  // the width this page exists for.
  "task-analysis-metric-chart.spec.ts",
  // The thermal map (#816): one thermal's rose and map at the size of the
  // screen, a page where it was a full-screen sheet. The page has to fit a
  // phone — no sideways scroll, the figure no taller than the screen — and
  // Back has to work there.
  "task-thermal-map.spec.ts",
  // The worked-example charts on /scoring/data-cleaning (#860): static SVG
  // that a phone painted with 6px labels. The painted size is the whole
  // subject, and it depends on the width.
  "data-cleaning-charts.spec.ts",
] as const;

/** The same list as Playwright `testMatch` patterns. */
export const MOBILE_TEST_MATCH: string[] = MOBILE_SPEC_FILES.map(
  (file) => `**/${file}`
);

/**
 * Tag for a test that only means something on a phone, in a spec listed above:
 *
 *   test("…folds into More on a phone", { tag: PHONE_ONLY }, async ({ page }) => {
 *
 * The `chromium` project never schedules it (`grepInvert` in
 * playwright.config.ts). This replaced a `phoneOnly(isMobile)` call at the top
 * of the body, which skipped correctly but only once the file's `beforeEach`
 * had signed in and loaded a page for nothing — about a second per skipped
 * test, eight times a run. mobile.test.ts fails if a spec carrying it is not in
 * MOBILE_SPEC_FILES, where it would run in no project at all.
 *
 * Every other test in a listed spec runs in BOTH projects, because the second
 * pass is the entire point: a journey that works at both widths is the thing
 * worth pinning. If a test fails under `mobile`, that is a finding about the
 * phone layout, not a reason to tag it.
 */
export const PHONE_ONLY = "@phone-only";

/**
 * Tag for a test of something a phone deliberately does NOT have — a coarse
 * pointer gets links to hosted files where a mouse gets client-side
 * downloads, a phone-width sheet has no side margin to scroll from. The
 * `mobile` project never schedules it. The same warning as PHONE_ONLY
 * applies, harder: this is for a behaviour that differs by design, never for
 * a test that fails on the phone.
 */
export const DESKTOP_ONLY = "@desktop-only";
