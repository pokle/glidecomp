/**
 * Patterns of docs/interaction-guide.md that had no owner in code and no test
 * (its Part 9, item 4, until 2026-11): each depended on every page
 * remembering it, which is how the bar's back control drifted until #901.
 *
 * Each check below reads the source. Where a check carries a list (the words
 * on a commit button, what each icon means, the buttons a page draws), the
 * list is the record: a change that adds to it is a decision, made in the
 * diff where a reviewer sees it, and never an accident.
 *
 * Same shape as `no-overlays.test.ts` and `one-kit.test.ts`: tests, because
 * the repo has no ESLint.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// vitest runs with the workspace root as cwd (web/frontend).
const FRONTEND = process.cwd();
const REACT = join(FRONTEND, "src", "react");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

const FILES = sourceFiles(REACT).map((path) => ({
  path: relative(REACT, path),
  src: readFileSync(path, "utf8"),
}));

/** Source with its comments blanked, so a rule quoted in a comment is not a hit. */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
}

// ---------------------------------------------------------------------------
// 5.6 Button wording
// ---------------------------------------------------------------------------

/** The four words of the guide. A commit button's label starts with one. */
const COMMIT_WORDS = ["Save", "Create", "Add", "Done"];

/**
 * A commit that sends, imports or fetches is named for that act (the guide's
 * 5.6, owner's decision 2026-11-24). These are the five, and where each is.
 * A sixth is a new word for the owner to rule on, in the guide's 5.6.
 */
const OTHER_COMMIT_WORDS: Record<string, string> = {
  Submit: "Submit track: the track goes to the organiser; nothing of the reader's is saved",
  Import: "Roster import: brings in the rows read from a CSV. The dev-only competition import: brings in what Load fetched. The hazards import: brings in the chosen layers of the map Load fetched",
  Merge: "Merge pilots: joins two entries for one pilot and removes one of them, which Save would hide",
  Fill: "Roster: fills pilots' details from the CIVL rankings, as the row that opens it says",
  Load: "Fetches a route from XContest into the draft, and can fail; its page saves it later. The dev-only competition import: fetches a competition from another instance to review before Import. The hazards import: fetches a Google My Maps map, and can fail; Import on the next step brings its layers in",
};

/** Every commit button's label, as the source spells it. */
function commitLabels(): { file: string; label: string }[] {
  const found: { file: string; label: string }[] = [];
  for (const { path, src } of FILES) {
    if (path === "pages/KitFormFixture.tsx") continue; // the kit form's bench
    const text = code(src);
    // submitLabel="…" on a FormPage, and commit={{ label: "…" }} on a kit
    // Form that draws its commit twice.
    for (const m of text.matchAll(/\b(?:submitLabel|commit)=(?:"([^"]+)"|\{[^}]*?[`"]([A-Z][a-z]+)[^}]*\})/g)) {
      found.push({ file: path, label: m[1] ?? m[2]! });
    }
    // A button drawn in the bar's commit slot: its text is its label, up to
    // any count it adds ("Submit" of "Submit 3 tracks").
    for (const m of text.matchAll(/<(?:SubmitButton|Button)\b[^>]*className=\{commitClass\}[^>]*>\s*(?:\{[^}]*\}\s*)?([A-Z][A-Za-z ]*?)\s*[<{]/g)) {
      found.push({ file: path, label: m[1]! });
    }
  }
  return found;
}

describe("5.6: the words on a commit button", () => {
  const labels = commitLabels();

  it("finds the commit buttons", () => {
    // If the patterns above stop matching, this check would pass on nothing.
    expect(labels.length).toBeGreaterThan(12);
  });

  it("each says Save, Create, Add or Done, or is a listed exception", () => {
    const allowed = [...COMMIT_WORDS, ...Object.keys(OTHER_COMMIT_WORDS)];
    const wrong = labels.filter(
      ({ label }) => !allowed.some((word) => label === word || label.startsWith(`${word} `))
    );
    expect(wrong).toEqual([]);
  });

  it("every listed exception is still in use", () => {
    const unused = Object.keys(OTHER_COMMIT_WORDS).filter(
      (word) => !labels.some(({ label }) => label === word || label.startsWith(`${word} `))
    );
    expect(unused).toEqual([]);
  });
});

describe("5.6: a commit drawn twice is one commit", () => {
  // The bar's and the foot's take their words from the form's `commit`. A
  // page that drew the foot's beside a bar button of its own could give the
  // two different words, or leave one live while the other was not.
  const drawsFoot = FILES.filter(({ path, src }) => !path.startsWith("rac/") && /<FootCommit\b/.test(code(src)));

  it("finds the pages with a commit at the foot", () => {
    expect(drawsFoot.map((f) => f.path)).toContain("comp/SubmitTrackForm.tsx");
  });

  it("each draws the bar's as BarCommit, and no bar button of its own", () => {
    const wrong = drawsFoot
      .filter(({ src }) => {
        const text = code(src);
        return !/<BarCommit\b/.test(text) || /className=\{commitClass\}/.test(text);
      })
      .map((f) => f.path);
    expect(wrong).toEqual([]);
  });
});

describe("5.6: the pages whose commit is in the bar only", () => {
  /**
   * A form page has its commit in the bar and again at its foot (FormPage,
   * or BarCommit and FootCommit). These are the ones that keep a button of
   * their own in the bar, and why (owner's decision, 8 December 2026; the
   * guide's 5.6). A new one is a decision for the owner, not an accident.
   */
  const BAR_ONLY: Record<string, string> = {
    "pages/CompWaypointPage.tsx": "Done only closes the page: the changes are already in the draft",
    "pages/TaskRouteTurnpointPage.tsx": "Done only closes the page: the changes are already in the draft",
    "comp/RouteEditor.tsx": "A list and a map with no last field; the form wraps only the bar",
    "pages/CompWaypoints.tsx": "A list and a map with no last field; the form wraps only the bar",
    "pages/DevImportCompPage.tsx": "Development only; its Import is a useAction button",
  };

  const drawn = FILES.filter(
    ({ path, src }) => !path.startsWith("rac/") && /className=\{commitClass\}/.test(code(src))
  ).map((f) => f.path);

  it("each is a listed decision", () => {
    expect(drawn.filter((path) => !(path in BAR_ONLY))).toEqual([]);
  });

  it("every listed page still draws one", () => {
    expect(Object.keys(BAR_ONLY).filter((path) => !drawn.includes(path))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 5.5 One icon, one meaning
// ---------------------------------------------------------------------------

/**
 * What each icon means on a ⋯ row, a nav row or a section box, and the labels
 * that carry it. This is the full list; the table in the guide's 5.5 is the
 * part of it a reader needs.
 *
 * A label is written as the source writes it: a string, or the name of the
 * constant or the expression that holds it.
 *
 * To use an icon for a new row, add the row's label under the icon whose
 * meaning it shares. If no meaning fits, the row needs an icon of its own.
 */
const ICON_MEANINGS: Record<string, { means: string; labels: string[] }> = {};

/** Each `icon: SomeIcon` beside a `label:` in the same object literal. */
function iconUses(): { icon: string; label: string; file: string }[] {
  const uses: { icon: string; label: string; file: string }[] = [];
  for (const { path, src } of FILES) {
    const lines = code(src).split("\n");
    lines.forEach((line, i) => {
      const icon = /\bicon: ([A-Z]\w*Icon)\b/.exec(line)?.[1];
      if (!icon || icon === "LucideIcon") return;
      // The label is a property of the same object: look a few lines either
      // side, nearest first, and stop at the object's own braces.
      let label: string | undefined;
      for (let d = 0; d <= 8 && !label; d++) {
        for (const j of [i - d, i + d]) {
          // A string, a template, or an expression up to the property's end.
          const m = /\blabel: (?:"([^"]*)"|(`[^`]*`)|([^,{}]+?))\s*(?:,|\}|$)/.exec(lines[j] ?? "");
          if (m) {
            label = (m[1] ?? m[2] ?? m[3])!.trim();
            break;
          }
        }
      }
      uses.push({ icon, label: label ?? "(no label found)", file: path });
    });
  }
  return uses;
}

// Filled in below, so the meanings read as one table.
Object.assign(ICON_MEANINGS, {
  MapIcon: {
    means: "Opens tracks on a map",
    labels: ["Climbs and glides", "All tracks"],
  },
  Rotate3dIcon: { means: "The 3D replay", labels: ["3D replay"] },
  EarthIcon: { means: "A track for Google Earth", labels: ["Google Earth"] },
  // The competition page's rows.
  UsersIcon: { means: "The competition's pilots", labels: ["Pilots", "Add pilots"] },
  CalendarDaysIcon: { means: "The competition's tasks", labels: ["Tasks"] },
  TrophyIcon: { means: "The competition's scores", labels: ["Scores"] },
  MapPinIcon: { means: "The competition's waypoints", labels: ["Waypoints", "Add waypoints"] },
  ChartColumnIcon: {
    means: "Task analysis and comp analysis, and nothing else",
    labels: ["COMP_ANALYSIS_LABEL", "TASK_ANALYSIS_LABEL", "`${TASK_ANALYSIS_LABEL}: ${lastTask.name}`"],
  },
  ShareIcon: { means: "Sharing", labels: ["Share task"] },
  QrCodeIcon: { means: "Sharing, as a QR code", labels: ["QR code", 'showQR ? "Hide QR" : "QR code"'] },
  // The bar's own button on an open competition and its tasks; a ⋯ row on a
  // page whose foot has it and whose bar does not.
  CloudUploadIcon: {
    means: "Submit a track",
    labels: ["Submit your track", "Submit another track"],
  },
  // Buttons at the foot of a page, which are rows of its ⋯ too (5.4).
  ArrowRightIcon: {
    means: "The next one of these",
    labels: [
      "`Next: ${next.label}`",
      "`Next pilot: ${next.label}`",
      "`Next pilot: ${next.name}`",
    ],
  },
  ReceiptTextIcon: {
    means: "A pilot's score card",
    labels: ["Score card", "See the score card", "View provisional score card"],
  },
  CalendarPlusIcon: { means: "A new task", labels: ["New task"] },
  BookOpenIcon: {
    means: "How something works",
    labels: ["How scoring works", "How to connect your assistant"],
  },
  ListIcon: { means: "Every competition", labels: ["Browse competitions"] },
  HouseIcon: { means: "The home page", labels: ["Home page"] },
  UserIcon: { means: "The reader's own flights", labels: ["My Flights"] },
  // The bar's own + on these pages, so never a ⋯ row.
  PlusIcon: {
    means: "Add one",
    labels: ["Start a new competition", "adding.label", "Create API key", "add.label"],
  },
  CopyIcon: {
    means: "Copy between competitions",
    labels: ["Copy from another competition…", "Copy to a new competition…"],
  },
  CopyPlusIcon: { means: "A copy inside this competition", labels: ["Clone task"] },
  SettingsIcon: { means: "Settings", labels: ["Settings", "Task settings"] },
  ImportIcon: {
    means: "Bring a file in",
    labels: ["Import CSV…", "Import .xctsk…", "Upload file", "Import hazards"],
  },
  DownloadIcon: {
    means: "Take a file out",
    labels: ["Download", "Download waypoints", "Export .xctsk", "Area map (PDF)", "Hazards (KML)", "Task file (.xctsk)"],
  },
  FileSpreadsheetIcon: {
    means: "Take a CSV out",
    labels: ["Export CSV", "Export .csv", "CSV spreadsheet"],
  },
  FileTextIcon: {
    means: "The results record",
    labels: ["Results record (PDF)", "Download the results record (PDF)"],
  },
  FileArchiveIcon: { means: "Files, as one ZIP", labels: ["Results data (ZIP)", "Tracks (ZIP)"] },
  SheetIcon: { means: "Google Sheets", labels: ["Open in Google Sheets…"] },
  MountainIcon: {
    means: "Anything about altitudes",
    labels: ["Check altitudes", "fillingAlts", "`Use the map’s altitude for all ${acceptable.length}`"],
  },
  FlaskConicalIcon: { means: "Test data", labels: ["Add test pilots", "Create test IGC"] },
  RefreshCwIcon: {
    means: "Recompute or rebuild",
    labels: ["Recompute", "Recompute scores", "Rebuild search index"],
  },
  Trash2Icon: { means: "Clear", labels: ["Clear turnpoints", "Clear entire cache"] },
  Undo2Icon: { means: "Discard changes", labels: ["Discard changes"] },
  RotateCcwIcon: { means: "Reset to defaults", labels: ["Reset to defaults"] },
  // One row each. They were not in the guide's table before 2026-11-24.
  RouteIcon: {
    means: "The task's route, and the page that shows it",
    labels: ["Edit route", "Set route", "`Set route for ${routeless.name}`", "TASK_PAGE_LABEL"],
  },
  // The bar's own button on a hidden competition, for its organiser.
  EyeIcon: { means: "Make a hidden competition public", labels: ["Make public"] },
  // The bar's own button on a pilot's score card, for an organiser.
  UserCogIcon: { means: "What an organiser does to one pilot on one task", labels: ["Manage pilot"] },
  NotebookPenIcon: {
    means: "The task's weather notes",
    labels: ['task.weather_notes.trim().length > 0 ? "Edit notes" : "Add notes"'],
  },
  ClipboardPenIcon: { means: "A manual flight", labels: ["Record a manual flight"] },
  KeyboardIcon: { means: "Type the route as one line", labels: ["Quick entry"] },
  ArrowUpDownIcon: { means: "Reorder a list", labels: ["Reorder turnpoints"] },
  FilesIcon: { means: "The import and export rows, behind one row", labels: ["Import or export"] },
  ArrowLeftRightIcon: {
    means: "Swap two fields of a waypoint file",
    labels: ['`Swap code & name: ${swap ? "on" : "off"}`'],
  },
  GlobeIcon: {
    means: "Load from another site",
    labels: ["Load from XContest", "Import from another instance…"],
  },
  MergeIcon: { means: "Make two entries for one pilot into one", labels: ["Merge with another pilot…"] },
  IdCardIcon: { means: "Fill pilots' details from the CIVL rankings", labels: ["Fill from CIVL…"] },
  ListFilterIcon: { means: "Show all rows, or only the ones that need a look", labels: ["showAll"] },
  EyeOffIcon: {
    means: "Hide part of the page from this reader's view, or show it again",
    labels: ['allHidden ? "Show hazards" : "Hide hazards"'],
  },
});

describe("5.5: one icon means one thing", () => {
  const uses = iconUses();

  it("finds the icons", () => {
    expect(uses.length).toBeGreaterThan(30);
  });

  it("every icon on a row is in the table, with that row's label", () => {
    const unlisted = uses
      .filter(({ icon, label }) => !ICON_MEANINGS[icon]?.labels.includes(label))
      .map(({ icon, label, file }) => `${icon} for ${label} (${file})`);
    expect(unlisted).toEqual([]);
  });

  it("the table lists nothing that is gone", () => {
    const gone: string[] = [];
    for (const [icon, { labels }] of Object.entries(ICON_MEANINGS)) {
      for (const label of labels) {
        if (!uses.some((u) => u.icon === icon && u.label === label)) gone.push(`${icon} for ${label}`);
      }
    }
    expect(gone).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 5.3 The trail
// ---------------------------------------------------------------------------

describe("5.3: a trail is built by lib/crumbs.ts", () => {
  it("no page writes a trail out by hand", () => {
    // A literal may add to a helper's trail (a crumb that carries the page's
    // own query, say). It may not start one: the helper is what keeps one
    // label for one destination.
    const inline = FILES.filter(({ path }) => path !== "lib/crumbs.ts").flatMap(({ path, src }) =>
      [...code(src).matchAll(/\b(?:trail|crumbs)=\{\[\s*([^\]\s][^\n]*)/g)]
        .filter((m) => !/^\.\.\.(under\w+|compCrumbs)\(/.test(m[1]!))
        .map((m) => `${path}: ${m[1]}`)
    );
    expect(inline).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 5.7 Lists
// ---------------------------------------------------------------------------

describe("5.7: lists", () => {
  it("a list of rows draws each row's body with RowContent", () => {
    // `comp/TaskScoresAdmin.tsx` draws a pilot's facts with `PilotFacts`
    // (comp/task-pilots.tsx), which the organiser's list and the pilot's page
    // share (#900).
    const OWN_BODY = new Set(["comp/TaskScoresAdmin.tsx"]);
    const without = FILES.filter(
      ({ path, src }) =>
        path !== "rac/grid-list.tsx" &&
        !OWN_BODY.has(path) &&
        /variant="rows"/.test(code(src)) &&
        !/\bRowContent\b/.test(code(src))
    ).map(({ path }) => path);
    expect(without).toEqual([]);
  });

  it("no grid library is installed or imported", () => {
    const GRID = /tabulator|ag-grid|handsontable|data-grid|react-table|@tanstack\/[\w-]*table|revogrid|react-virtualized|jspreadsheet/i;
    const pkg = JSON.parse(readFileSync(join(FRONTEND, "package.json"), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const installed = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).filter((name) =>
      GRID.test(name)
    );
    expect(installed).toEqual([]);
    const imported = FILES.filter(({ src }) =>
      [...code(src).matchAll(/from\s+["']([^"']+)["']/g)].some((m) => !m[1]!.startsWith(".") && GRID.test(m[1]!))
    ).map(({ path }) => path);
    expect(imported).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 5.4 Actions go in ⋯
// ---------------------------------------------------------------------------

/**
 * The buttons each page draws for itself, outside the bar's commit slot. A
 * page's actions go in ⋯; a button stays on the page only where its place
 * says something, or where the page has no bar. A new button on a page, or a
 * page that gains its first, changes this list, and the diff says why.
 */
const PAGE_BUTTONS: Record<string, { count: number; why: string }> = {};

Object.assign(PAGE_BUTTONS, {
  "pages/AddWaypointChooser.tsx": { count: 1, why: "Sign in to add a waypoint, for a signed-out reader" },
  "pages/CompHazardPage.tsx": { count: 2, why: "The destructive actions at the foot of the form: this hazard, and its whole layer" },
  "pages/CompAltitudeReviewPage.tsx": { count: 1, why: "Check altitudes, where the review has not been run: the page's one act" },
  "pages/CompWaypointPage.tsx": { count: 2, why: "The radius chips, and the destructive action at the foot of the form" },
  "pages/CompWaypoints.tsx": { count: 1, why: "Stop, beside the map, while placing a waypoint on it (the list and the full-size map are this one page)" },
  "pages/Dashboard.tsx": { count: 4, why: "Download and Remove on each stored flight and task: actions on a row" },
  "pages/DevImportCompPage.tsx": { count: 1, why: "Sign in to import a competition, for a signed-out reader (a development-only page)" },
  "pages/NewCompPage.tsx": { count: 1, why: "Sign in to start a competition, for a signed-out reader" },
  "pages/OAuthConsent.tsx": { count: 2, why: "No bar: Allow and Deny" },
  "pages/PilotScoreDetail.tsx": { count: 1, why: "Show the whole flight, on the map itself when it is panned off the flight (converted from a raw button to RAC Button + TooltipTrigger)" },
  "pages/settings/ApiKeysPage.tsx": { count: 2, why: "Revoke on a row, and Copy beside a new key" },
  "pages/settings/ConnectedAssistantsPage.tsx": { count: 2, why: "Disconnect on a row, and Copy beside the MCP address" },
  "pages/RestoreTrackPage.tsx": { count: 2, why: "Restore this track, under the facts of the track it restores, and Try again where the tracks could not be fetched" },
  "pages/SignIn.tsx": { count: 4, why: "No bar: the ways to sign in" },
  "pages/TaskPilotPenaltyPage.tsx": { count: 1, why: "The destructive action at the foot of the form: Remove penalty (or Remove bonus)" },
  "pages/TaskPilotSimilarity.tsx": { count: 3, why: "Select all and Clear on the behaviour picker, and Show all pilots under the list" },
  "pages/TaskRouteTurnpointPage.tsx": { count: 1, why: "The destructive action at the foot of the form" },
});

describe("5.4: a page's actions go in the bar", () => {
  it("a page draws only the buttons the list records", () => {
    const drawn: Record<string, number> = {};
    for (const { path, src } of FILES) {
      if (!path.startsWith("pages/") || path === "pages/KitFormFixture.tsx") continue;
      const count = [...code(src).matchAll(/<Button\b(?![^>]*className=\{commitClass\})/g)].length;
      if (count > 0) drawn[path] = count;
    }
    const recorded = Object.fromEntries(
      Object.entries(PAGE_BUTTONS).map(([path, { count }]) => [path, count])
    );
    expect(drawn).toEqual(recorded);
  });
});

// ---------------------------------------------------------------------------
// 5.4 The buttons at the foot of a page
// ---------------------------------------------------------------------------

/**
 * The pages with no buttons at the foot, and why (owner's decision,
 * 25 December 2026; the guide's 5.4). A page people read ends in what its
 * reader most likely wants next. A new page has a `foot`, or a line here.
 */
const FORM = "A form: it ends in its commit button";
const CHOICE = "Its rows are the choice the page asks for";
const NO_BAR = "No bar and no way on but its own";
const SITE_ADMIN = "A site admin's or developer's tool";
const NO_FOOT: Record<string, string> = {
  "pages/AddWaypointChooser.tsx": CHOICE,
  "pages/AdminCache.tsx": SITE_ADMIN,
  "pages/AdminUsers.tsx": SITE_ADMIN,
  "pages/CompAltitudeReviewPage.tsx": FORM,
  "pages/CompCivlFillPage.tsx": FORM,
  "pages/CompCopyPage.tsx": FORM,
  "pages/CompHazardPage.tsx": FORM,
  "pages/CompHazardsImportPage.tsx": FORM,
  "pages/CompNewTaskPage.tsx": FORM,
  "pages/CompPilotMergePage.tsx": "The choice of the other entry, and then a form",
  "pages/CompPilotPage.tsx": FORM,
  "pages/CompPilotsCopyPage.tsx": FORM,
  "pages/CompRosterImportPage.tsx": FORM,
  "pages/CompSettingsPage.tsx": "The index's rows are the choice, and each group is a form",
  "pages/CompWaypointNewPage.tsx": FORM,
  "pages/CompWaypointPage.tsx": FORM,
  "pages/DevImportCompPage.tsx": SITE_ADMIN,
  "pages/KitFormFixture.tsx": SITE_ADMIN,
  "pages/ManualFlightPage.tsx": FORM,
  "pages/NewCompPage.tsx": FORM,
  "pages/OAuthConsent.tsx": NO_BAR,
  "pages/Onboarding.tsx": NO_BAR,
  "pages/Scores.tsx": "A redirect",
  "pages/Settings.tsx": "The index's rows are the choice, and Delete account is last",
  "pages/SignIn.tsx": NO_BAR,
  "pages/TaskPilotMovePage.tsx": FORM,
  "pages/TaskPilotPenaltyPage.tsx": FORM,
  "pages/TaskPilotsPage.tsx": CHOICE,
  "pages/TaskRouteAddWaypointPage.tsx": FORM,
  "pages/TaskRouteCopyPage.tsx": FORM,
  "pages/TaskRoutePage.tsx": FORM,
  "pages/TaskRouteQuickPage.tsx": FORM,
  "pages/TaskRouteTurnpointPage.tsx": FORM,
  "pages/TaskRouteXContestPage.tsx": FORM,
  "pages/TaskSettingsPage.tsx": FORM,
  "pages/TaskTestIgcPage.tsx": FORM,
  "pages/TaskThermalMap.tsx": "A map with the screen to itself",
  "pages/TaskWeatherPage.tsx": FORM,
  "pages/settings/AccountPage.tsx": FORM,
  "pages/settings/AppearancePage.tsx": FORM,
  "pages/settings/DangerZone.tsx": "Part of the settings index, not a page",
  "pages/settings/GroupLoading.tsx": "A page while it loads",
  "pages/settings/ProfilePage.tsx": FORM,
  "pages/settings/SavedFlash.tsx": "Part of a form, not a page",
  "pages/settings/UnitsPage.tsx": FORM,
};

/** Where a page that hands its body on draws the foot. */
const FOOT_IN: Record<string, string> = {
  "pages/CompPilotsPage.tsx": "comp/PilotsSection.tsx",
  "pages/SubmitTrack.tsx": "comp/SubmitTrackForm.tsx",
  "pages/TaskAnalysis.tsx": "analysis/TaskAnalysisFrame.tsx",
  "pages/TaskAnalysisFurthestPilot.tsx": "analysis/TaskAnalysisFrame.tsx",
  "pages/TaskAnalysisMetricChart.tsx": "analysis/TaskAnalysisFrame.tsx",
  "pages/TaskAnalysisSection.tsx": "analysis/TaskAnalysisFrame.tsx",
};

describe("5.4: a page people read ends in buttons for what comes next", () => {
  const pages = FILES.filter(({ path }) => /^pages\/.*\.tsx$/.test(path)).map((f) => f.path);
  const draws = (path: string) =>
    /\bfoot=\{/.test(code(FILES.find((f) => f.path === path)?.src ?? ""));

  it("every page has a foot, or a recorded reason for none", () => {
    expect(pages.filter((p) => !draws(FOOT_IN[p] ?? p) && !(p in NO_FOOT))).toEqual([]);
  });

  it("no page on the list has gained one, and none is gone", () => {
    const stale = Object.keys(NO_FOOT).filter((p) => !pages.includes(p) || draws(p));
    expect(stale).toEqual([]);
  });

  it("only Page draws the row, so it is in the same place everywhere", () => {
    const own = FILES.filter(
      ({ path, src }) => path !== "rac/page-bar.tsx" && /<PageFoot\b/.test(code(src))
    ).map((f) => f.path);
    expect(own).toEqual([]);
  });

  it("every content page has one, and the home page's is its own", () => {
    const dir = join(FRONTEND, "static", "src", "pages");
    const astro = (d: string): string[] =>
      readdirSync(d).flatMap((entry) => {
        const full = join(d, entry);
        return statSync(full).isDirectory() ? astro(full) : entry.endsWith(".astro") ? [full] : [];
      });
    const without = astro(dir)
      .filter((path) => !/<PageFoot\b/.test(readFileSync(path, "utf8")))
      .map((path) => relative(dir, path));
    expect(without).toEqual(["index.astro"]);
  });
});
