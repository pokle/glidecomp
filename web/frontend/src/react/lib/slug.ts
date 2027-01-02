/**
 * URL slugs for the public competition pages.
 *
 * Canonical path segments are `${slug}-${id}` — a lowercased, dash-joined form
 * of the entity's name followed by its sqid id (e.g. `corryong-cup-2026-voqc`,
 * `task-3-open-zqfs`). The slug is decorative; the id is the identity.
 *
 * Parsing is unambiguous because a sqid id is `[a-z]+` (SQIDS_ALPHABET is the
 * 26 lowercase letters — no digits, no dashes), so the id is always the text
 * after the LAST dash. A hidden competition's id carries its share key after
 * an underscore (`vzuq_7hq2m9xk4rwd`, see `compUrlId` below); the key is
 * `[a-z0-9]` with no dash either, so it simply rides along as part of the id.
 * That makes a bare `${id}` (the pre-slug URLs we still support) and a slugged
 * `${slug}-${id}` parse identically, and it makes the whole canonical URL
 * lowercase (the id already is).
 *
 * This module is PURE (no React, no DOM) so both the SSR Pages Function and the
 * SPA can import it. The client-side redirect that uses it lives in
 * lib/use-canonical-path.ts.
 */

import type { TaskAnalysisSectionSlug } from "../analysis/sections";

// Combining diacritical marks (U+0300–U+036F), stripped after NFKD so accented
// names slugify to their ASCII base (e.g. "Épreuve" → "epreuve").
const COMBINING_MARKS = /[̀-ͯ]/g;

/**
 * Lowercase, ASCII, dash-joined slug of a name. Empty string when the name has
 * no slug-able characters. Length-capped so a pathological name can't blow out
 * the URL (the id after it keeps the URL unique regardless).
 */
export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(COMBINING_MARKS, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-") // everything else becomes a separator
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, ""); // a slice mid-dash-run could leave a trailing dash
}

/**
 * A canonical path segment for an entity: `${slug}-${id}`, or just `${id}` when
 * the name is missing or slugifies to nothing. The id is used verbatim.
 */
export function slugSegment(id: string, name?: string | null): string {
  const slug = name ? slugify(name) : "";
  return slug ? `${slug}-${id}` : id;
}

/** No id is a digit, so the API answers this one 404. */
export const NO_SUCH_ID = "0";

/**
 * The id embedded in a `${slug}-${id}` (or bare `${id}`) path segment. Ids are
 * `[a-z]+` with no dash (a hidden comp's carries its share key after a `_`), so
 * it is the text after the last dash — or the whole segment when there is none.
 * Tolerant of a percent-encoded segment.
 *
 * Text that could not be an id comes back as NO_SUCH_ID, and the page answers
 * as it does for any id nothing has.
 */
export function idFromSegment(segment: string): string {
  let s = segment;
  try {
    s = decodeURIComponent(segment);
  } catch {
    // Malformed percent-encoding — fall back to the raw segment.
  }
  const id = s.slice(s.lastIndexOf("-") + 1);
  return /^[A-Za-z0-9_]+$/.test(id) ? id : NO_SUCH_ID;
}

/**
 * The name half of a `${slug}-${id}` segment — the inverse of idFromSegment.
 * Empty for a bare `${id}` segment (there is no name in it to recover).
 *
 * Lossy on purpose: it is a slug, not the name. It exists so a dead URL can be
 * searched for by the words it still carries (see the 404 page's suggestions).
 */
export function nameSlugFromSegment(segment: string): string {
  let s = segment;
  try {
    s = decodeURIComponent(segment);
  } catch {
    // Malformed percent-encoding — fall back to the raw segment.
  }
  const i = s.lastIndexOf("-");
  return i === -1 ? "" : s.slice(0, i);
}

// ── Hidden competitions' links ───────────────────────────────────────────────
//
// A hidden comp opens for its admins and for anyone whose URL carries its
// share key after the comp's id: `/comp/corryong-cup-2027-vzuq_7hq2m9xk4rwd`
// (web/workers/competition-api/src/share-key.ts). Because the key is PART of
// the id, every path builder below and every `/api/comp/${compId}` fetch
// carries it without being told, so a visitor who arrived by the link keeps it
// as they click around — and the organiser's own address bar is the link to
// share.

/** Separates a comp's sqid from its share key. Never in a sqid or a key. */
export const SHARE_KEY_SEPARATOR = "_";

/**
 * The comp id a URL for this comp should carry, for this viewer.
 *
 * Public comp: the bare sqid, dropping any stale key (a draft link still works
 * after publishing, and settles on the clean URL). Hidden comp: the sqid plus
 * the key the API handed this viewer — its admins, or a visitor who arrived
 * with it. `fallback` (the id the URL already has) is kept when the comp has
 * not loaded, or the payload carries no key.
 */
export function compUrlId(
  comp:
    | { comp_id: string; test?: boolean; share_key?: string | null }
    | null
    | undefined,
  fallback: string
): string {
  if (!comp) return fallback;
  if (!comp.test) return comp.comp_id;
  return comp.share_key
    ? `${comp.comp_id}${SHARE_KEY_SEPARATOR}${comp.share_key}`
    : fallback;
}

/** A comp id without its share key — for comparing ids, never for a URL. */
export function bareCompId(id: string): string {
  const i = id.indexOf(SHARE_KEY_SEPARATOR);
  return i === -1 ? id : id.slice(0, i);
}

/**
 * Text with every share key in it masked: `vzuq_7hq2m9xk4rwd` → `vzuq_[key]`.
 * For anything that writes a URL somewhere other people can read it — a log
 * line above all — so the key to a hidden comp is not handed out with it.
 */
export function redactShareKeys(text: string): string {
  return text.replace(/([a-z]+)_[a-z0-9]{12}(?![a-z0-9])/g, "$1_[key]");
}

/** An error for a log line, its message and stack put through redactShareKeys():
 * a failed fetch names the URL it fetched, which carries the comp's key. */
export function redactedError(err: unknown): string {
  const text = err instanceof Error ? (err.stack ?? `${err.name}: ${err.message}`) : String(err);
  return redactShareKeys(text);
}

/**
 * Whether a `/comp/…` pathname's comp segment carries a share key. A page or
 * redirect for such a path is a hidden comp's, so it is never shared-cached
 * and never a permanent redirect (a reset key would keep resurfacing).
 */
export function pathCarriesShareKey(pathname: string): boolean {
  const segment = pathname.split("/")[2] ?? "";
  return idFromSegment(segment).includes(SHARE_KEY_SEPARATOR);
}

// ── Canonical path builders ──────────────────────────────────────────────────
// Each takes the id(s) as a URL carries them plus the name(s), and returns the
// canonical path. A comp id is `compUrlId`'s, so a hidden comp's share key is
// part of it and rides into every path built from it. A missing name degrades
// to a bare-id segment (still a working URL).

export function compPath(id: string, name?: string | null): string {
  return `/comp/${slugSegment(id, name)}`;
}

/**
 * Starting a new competition — signed-in only, a page of its own (see the
 * overlays rule in docs/interaction-guide.md). A static segment beside `/comp/:compId`: `new`
 * can never be a comp's id (a sqid is at least four letters), so it cannot
 * shadow a real one.
 */
export function newCompPath(): string {
  return "/comp/new";
}

export function compScoresPath(id: string, name?: string | null): string {
  return `${compPath(id, name)}/scores`;
}

/**
 * One pilot's scores in a competition: their place, their total and a row per
 * task, each opening that task's report card. Under the scores page, because
 * that is where a reader reaches it from and where Back takes them. Distinct
 * from `/pilots/:id`, the organiser's editor for the same pilot.
 */
export function compPilotScoresPath(
  id: string,
  name: string | null | undefined,
  pilotId: string,
  pilotName?: string | null
): string {
  return `${compScoresPath(id, name)}/${slugSegment(pilotId, pilotName)}`;
}

/**
 * The scores page's CSV twin (served by the SSR Pages Function, not the SPA).
 * A real, shareable URL rather than a blob: a spreadsheet can pull from it —
 * see the "Open in Google Sheets" flow — and it works with JS off.
 */
export function compScoresCsvPath(id: string, name?: string | null): string {
  return `${compScoresPath(id, name)}.csv`;
}

/**
 * The results record: the whole comp's scores as one PDF with the data
 * attached (src/results-record/), served by the same Pages Function as the
 * CSV.
 */
export function compScoresPdfPath(id: string, name?: string | null): string {
  return `${compScoresPath(id, name)}.pdf`;
}

/** The results record's attached data on its own, as a ZIP — for a reader
 * whose PDF viewer shows no attachments (macOS Preview). */
export function compScoresZipPath(id: string, name?: string | null): string {
  return `${compScoresPath(id, name)}.zip`;
}

export function compWaypointsPath(id: string, name?: string | null): string {
  return `${compPath(id, name)}/waypoints`;
}

/** The waypoints map: the comp's waypoints on one page to print
 * (results-record/waypoints-map.ts). */
export function compWaypointsPdfPath(id: string, name?: string | null): string {
  return `${compWaypointsPath(id, name)}.pdf`;
}

/**
 * The waypoints editor's other pages (#811), each a page of its own rather
 * than a sheet over the list: see the overlays rule in docs/interaction-guide.md. A waypoint
 * is addressed by the editor's row id, not its code — see
 * comp/waypoints-draft.ts for why.
 */
export function compWaypointPath(id: string, name: string | null | undefined, rowId: number): string {
  return `${compWaypointsPath(id, name)}/${rowId}`;
}

/** Adding a waypoint; `search` (from comp/AddWaypointForm) carries a map pick. */
export function compWaypointsNewPath(id: string, name?: string | null, search = ""): string {
  return `${compWaypointsPath(id, name)}/new${search}`;
}

/** Bringing in the competition's hazards and areas of interest (organisers). */
export function compHazardsImportPath(id: string, name?: string | null): string {
  return `${compWaypointsPath(id, name)}/hazards`;
}

/**
 * One hazard or area of interest, for its organisers: its words, and the way
 * to remove it or its layer. `featureId` is the set's own id (`f3`).
 */
export function compHazardPath(id: string, name: string | null | undefined, featureId: string): string {
  return `${compHazardsImportPath(id, name)}/${encodeURIComponent(featureId)}`;
}

/** The waypoints map at the size of the screen. */
export function compWaypointsMapPath(id: string, name?: string | null): string {
  return `${compWaypointsPath(id, name)}/map`;
}

/** The altitude review ("Check altitudes"), and one waypoint of it. */
export function compAltitudeReviewPath(
  id: string,
  name?: string | null,
  rowId?: number
): string {
  const review = `${compWaypointsPath(id, name)}/altitudes`;
  return rowId === undefined ? review : `${review}/${rowId}`;
}

export function compAnalysisPath(id: string, name?: string | null): string {
  return `${compPath(id, name)}/analysis`;
}

/**
 * One behaviour across a competition's tasks: the page a row of the comp
 * analysis ranking opens, listing each task's figure. `search` carries the
 * class being read (`?class=`).
 */
export function compAnalysisBehaviourPath(
  id: string,
  name: string | null | undefined,
  metricId: string,
  search = ""
): string {
  return `${compAnalysisPath(id, name)}/behaviour/${metricSegment(metricId)}${search}`;
}

/**
 * The submit-track page with the comp (and, from a task page, the task)
 * already chosen. `compId` as it goes in URLs — a hidden comp's share key
 * rides in `?comp=` like it does in a path. A link, not a dialog: see the
 * overlays rule in docs/interaction-guide.md.
 */
export function submitTrackPath(compId: string, taskId?: string | null): string {
  const comp = `comp=${encodeURIComponent(compId)}`;
  return taskId ? `/submit?${comp}&task=${encodeURIComponent(taskId)}` : `/submit?${comp}`;
}

/** The roster. Where a matched pilot who has not flown a task yet is found. */
export function compPilotsPath(id: string, name?: string | null): string {
  return `${compPath(id, name)}/pilots`;
}

/**
 * One pilot's editor on the roster, or `"new"` for the blank one. A page and
 * not a sheet over the list: see the overlays rule in docs/interaction-guide.md.
 */
export function compPilotPath(
  id: string,
  name: string | null | undefined,
  pilotId: string | "new",
  pilotName?: string | null
): string {
  return `${compPilotsPath(id, name)}/${pilotId === "new" ? "new" : slugSegment(pilotId, pilotName)}`;
}

/**
 * Merging a pilot's entry with another one for the same pilot (#1048). With
 * `withPilotId`, the two side by side; without, the choice of which.
 */
export function compPilotMergePath(
  id: string,
  name: string | null | undefined,
  pilotId: string,
  pilotName?: string | null,
  withPilotId?: string | null
): string {
  const path = `${compPilotPath(id, name, pilotId, pilotName)}/merge`;
  return withPilotId ? `${path}?with=${encodeURIComponent(withPilotId)}` : path;
}

/**
 * The roster's two bulk actions, each a page under the list (#810): choosing
 * and reviewing a CSV import, and the CIVL rankings fill. Static segments, so
 * the router ranks them above a pilot's `:pilotId`, as it does `new`.
 */
export function compPilotsImportPath(id: string, name?: string | null): string {
  return `${compPilotsPath(id, name)}/import`;
}

export function compPilotsCivlFillPath(id: string, name?: string | null): string {
  return `${compPilotsPath(id, name)}/civl-fill`;
}

/**
 * Copying the pilots of another competition into this roster. With
 * `fromCompId`, the review of copying that one; without, the choice of which.
 */
export function compPilotsCopyPath(
  id: string,
  name?: string | null,
  fromCompId?: string | null
): string {
  const path = `${compPilotsPath(id, name)}/copy`;
  return fromCompId ? `${path}?from=${encodeURIComponent(fromCompId)}` : path;
}

/**
 * Starting a new competition from this one (its settings, waypoints and
 * pilots; never its tasks). Admin-only, reached from the settings index.
 */
export function compCopyPath(id: string, name?: string | null): string {
  return `${compPath(id, name)}/copy`;
}

/**
 * The admin-only competition settings pages. Without `group`, the index of
 * grouped rows; with one (e.g. "scoring"), that group's sub-page.
 */
export function compSettingsPath(
  id: string,
  name?: string | null,
  group?: string
): string {
  return `${compPath(id, name)}/settings${group ? `/${group}` : ""}`;
}

export function taskPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${compPath(compId, compName)}/task/${slugSegment(taskId, taskName)}`;
}

/**
 * The admin-only page that creates a task. A page and not a dialog over the
 * comp: see the overlays rule in docs/interaction-guide.md. `new` can never be a task's id
 * (a sqid is at least four letters), so it cannot shadow a real task.
 */
export function compNewTaskPath(id: string, name?: string | null): string {
  return `${compPath(id, name)}/task/new`;
}

/*
 * The task's three admin-only editors, all siblings under the task: each is
 * reached from the part of the task page it edits, so none is nested under
 * another. Flat where the competition's settings are an index — a task has
 * five settings, which is a form and not a hierarchy.
 */

export function taskSettingsPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskPath(compId, compName, taskId, taskName)}/settings`;
}

/** Turnpoints, start gates and goal. */
export function taskRoutePath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskPath(compId, compName, taskId, taskName)}/route`;
}

/**
 * The route editor's other pages (#812), each a page of its own rather than
 * a sheet or a dialog over the route: see the overlays rule in docs/interaction-guide.md. A
 * turnpoint is addressed by the editor's row id, not its code or position —
 * see comp/route-draft.ts for why.
 */
export function taskRouteTurnpointPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  rowId: number
): string {
  return `${taskRoutePath(compId, compName, taskId, taskName)}/${rowId}`;
}

/** The whole route typed as one line. */
export function taskRouteQuickPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskRoutePath(compId, compName, taskId, taskName)}/quick`;
}

/** Loading a route from an XContest / XCTrack task code. */
export function taskRouteXContestPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskRoutePath(compId, compName, taskId, taskName)}/xcontest`;
}

/**
 * Copying another task's saved route into this one (comp-copy): a page of
 * the route editor like Load from XContest, which loads the chosen route
 * into the same draft and goes back to the route.
 */
export function taskRouteCopyPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskRoutePath(compId, compName, taskId, taskName)}/copy`;
}

/** The route's map at the size of the screen. */
export function taskRouteMapPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskRoutePath(compId, compName, taskId, taskName)}/map`;
}

/** Adding a competition waypoint from the route's map; `search` carries the map pick. */
export function taskRouteAddWaypointPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  search = ""
): string {
  return `${taskRoutePath(compId, compName, taskId, taskName)}/add-waypoint${search}`;
}

/** The organiser's account of what the day did. */
export function taskWeatherPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskPath(compId, compName, taskId, taskName)}/weather`;
}

/**
 * Create a test IGC for this task — an organiser's tool, not an editor: it
 * makes a file to download and changes nothing.
 */
export function taskTestIgcPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskPath(compId, compName, taskId, taskName)}/test-igc`;
}

/**
 * The task's XCTrack `XCTSK:` QR code, at the size a phone camera wants. Public,
 * like the task page it hangs off.
 */
export function taskQrPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskPath(compId, compName, taskId, taskName)}/qr`;
}

/**
 * The per-task analysis. A child of the TASK: it is the one task's
 * report, it is where a reader arrives from, and the breadcrumbs say the same
 * (lib/crumbs.ts). The whole-comp report at {@link compAnalysisPath} collects
 * these chapters but does not own their URLs.
 */
export function taskAnalysisPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskPath(compId, compName, taskId, taskName)}/analysis`;
}

/**
 * One section of the task's analysis, on its own page. The chapter page
 * is a summary of these — see analysis/sections.ts for the set.
 */
export function taskAnalysisSectionPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  section: TaskAnalysisSectionSlug
): string {
  return `${taskAnalysisPath(compId, compName, taskId, taskName)}/${section}`;
}

/**
 * The URL segment for one task-analysis metric: its engine id with the dots
 * and underscores turned into dashes (`climb.time_to_core` →
 * `climb-time-to-core`). Derived from the id, never from the label, so it is
 * as stable as the id itself. Not the raw id, because a path with a dot in it
 * is a FILE to the dev server and to the e2e's (`isSpaRoute` in
 * src/dev-routing.ts), which would never hand it to the app.
 *
 * A page resolves the segment by comparing it with this function's output
 * for each metric its report carries — never by inverting it.
 */
export function metricSegment(metricId: string): string {
  return slugify(metricId);
}

/**
 * One metric's rank scatter at full size, on its own page (#815). It hangs
 * off the "How each pilot flew" section — the page that holds every metric — and
 * is reached from the chart beside the Winning strategies ranking.
 */
export function taskAnalysisMetricPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  metricId: string
): string {
  return `${taskAnalysisSectionPath(compId, compName, taskId, taskName, "metrics")}/${metricSegment(metricId)}`;
}

/** The pilot-similarity page, hung off the task's analysis. */
export function taskSimilarityPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskAnalysisPath(compId, compName, taskId, taskName)}/similar`;
}

/**
 * Two pilots compared behaviour by behaviour: the page a row of the
 * pilot-similarity results opens. `search` names the pair and what they are
 * compared on (`?pilot=`, `?with=`, `?class=`, `?metrics=`), so the page is
 * the same after a reload.
 */
export function taskSimilarityPairPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  search = ""
): string {
  return `${taskSimilarityPath(compId, compName, taskId, taskName)}/pair${search}`;
}

/**
 * One thermal's rose over the terrain it worked, at the size of the screen —
 * a leaf of the thermals section (#816). Which thermal rides in the query
 * (`?thermal=`), as it does on the section page.
 */
export function taskThermalMapPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskAnalysisSectionPath(compId, compName, taskId, taskName, "thermals")}/map`;
}

/**
 * One pilot against the furthest flight of an open-distance task: a leaf of
 * the "furthest" section. Which pilot rides in the query (`?pilot=`), the
 * report's own pinned-pilot parameter, so a reload and a shared link open the
 * same comparison.
 */
export function taskFurthestPilotPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined
): string {
  return `${taskAnalysisSectionPath(compId, compName, taskId, taskName, "furthest")}/pilot`;
}

export function pilotPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  pilotId: string,
  pilotName?: string | null
): string {
  return `${taskPath(compId, compName, taskId, taskName)}/pilot/${slugSegment(pilotId, pilotName)}`;
}

/**
 * The analysis page on a task's tracks: every one, or one pilot's. A separate
 * Vite entry, so the router bridge loads it for real (rac/router.tsx), and
 * open to a visitor with no session (`isPublicCompLink()`).
 */
export function taskTracksMapPath(compId: string, taskId: string, pilotId?: string): string {
  const all = `/analysis?compId=${encodeURIComponent(compId)}&taskId=${encodeURIComponent(taskId)}`;
  return pilotId ? `${all}&pilotId=${encodeURIComponent(pilotId)}` : all;
}

/**
 * The report card's map at full size: a page of its own (#870), where it was
 * a fixed layer over the report card.
 */
export function pilotMapPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  pilotId: string,
  pilotName?: string | null
): string {
  return `${pilotPath(compId, compName, taskId, taskName, pilotId, pilotName)}/map`;
}

/**
 * Choosing another pilot's report card for the same task (#870): what the
 * report card's title menu opens, where it listed every pilot of the class.
 * `from` is the pilot the reader came from, ticked in the list.
 */
export function taskPilotsPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  from?: string
): string {
  const base = `${taskPath(compId, compName, taskId, taskName)}/pilots`;
  return from ? `${base}?from=${encodeURIComponent(from)}` : base;
}

/**
 * One pilot on one task, as an organiser manages them: their status, their
 * track, a manual flight. What a row of the task page's "Manage pilots &
 * tracks" opens. Beside the report card, which is the public page about the
 * same pilot and task.
 */
export function taskPilotPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  pilotId: string,
  pilotName?: string | null
): string {
  return `${pilotPath(compId, compName, taskId, taskName, pilotId, pilotName)}/manage`;
}

/**
 * One pilot's penalty on one task, for the organiser (issue #799): the points
 * and the reason. Under the organiser's page for the pilot, which links to it.
 */
export function taskPilotPenaltyPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  pilotId: string,
  pilotName?: string | null
): string {
  return `${pilotPath(compId, compName, taskId, taskName, pilotId, pilotName)}/penalty`;
}

/**
 * Moving one pilot's track on one task to another day, for the organiser
 * (issue #1047). Under the organiser's page for the pilot, which links to it.
 */
export function taskPilotMovePath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  pilotId: string,
  pilotName?: string | null
): string {
  return `${pilotPath(compId, compName, taskId, taskName, pilotId, pilotName)}/move`;
}

/**
 * Recording a flight for a pilot who has no track (FAI S7F §9.2.2). A child of
 * the pilot's report card because that is the page it is about — and the page
 * the recorded flight then explains.
 */
export function manualFlightPath(
  compId: string,
  compName: string | null | undefined,
  taskId: string,
  taskName: string | null | undefined,
  pilotId: string,
  pilotName?: string | null
): string {
  return `${pilotPath(compId, compName, taskId, taskName, pilotId, pilotName)}/manual-flight`;
}
