/**
 * Pure logic for the task route editor page (RouteEditor.tsx):
 * grid-row <-> turnpoint conversion, coordinate parsing (Google Maps
 * "lat, lon" format), live validation, and xctsk (de)serialization helpers
 * shared with the task detail page. Kept DOM-free so it's unit-testable.
 */
import type { AltitudeLimits, Turnpoint, TurnpointType, UnitPreferences, XCTask } from "@glidecomp/engine";
import { formatDistance, toXctskJSON } from "@glidecomp/engine";
import type { InferRequestType } from "hono/client";
import type { api } from "../../comp/api";
import { csvEscape } from "./csv";

// ---------------------------------------------------------------------------
// Grid rows
// ---------------------------------------------------------------------------

/** One Tabulator row. Editors produce strings/numbers; parse defensively. */
export interface RouteRow {
  /** Tabulator index field — unique per row, never reused within a dialog. */
  id: number;
  /** Short code / turnpoint name (e.g. "A01"). */
  name: string;
  /** Long descriptive name (e.g. "BORDANO LANDING"); kept separate from the
   *  code so both survive a round-trip to a waypoint file. */
  description: string;
  /** "" = plain turnpoint. GOAL is UI-only (xctsk has no Goal type — the
   *  last turnpoint is the goal by position) and is stripped on save. */
  type: "" | TurnpointType | "GOAL";
  /** Google Maps format: "lat, lon" decimal degrees. */
  coords: string;
  radius: string | number;
  altitude: string | number;
  /**
   * S7F 2026 §6.2.1 altitude limits (m AMSL), when the organiser set any —
   * a crossing counts only within them ± 5 m. Carried on the row so editing
   * a route never drops them; ignored (and not saved) on the goal, which
   * cannot have them (§6.2.3).
   */
  altitudeLimits?: AltitudeLimits;
  /** Optimized distance (m) from the previous turnpoint; display-only. */
  leg: number | null;
  /**
   * Crossing direction derived from the route geometry (display-only,
   * recomputed live as rows change): 'exit' = a cylinder the route reaches
   * from inside, crossed flying out. Null while the route is incomplete or
   * for the take-off.
   */
  dir: "enter" | "exit" | null;
}

export { TYPE_LABELS } from "./route";

export function formatCoords(lat: number, lon: number): string {
  return `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
}

/**
 * A pasted pair without the one pair of parentheses around it, if it has
 * them: Google Maps copies a point as "(-38.232923,144.399782)". Only
 * parentheses that wrap the whole text are removed.
 */
export function unwrapCoords(text: string): string {
  const t = text.trim();
  const m = /^\(([^()]*)\)$/.exec(t);
  return m ? m[1].trim() : t;
}

/**
 * Parse a Google Maps style coordinate pair: two decimal degrees separated
 * by a comma and/or whitespace, e.g. "-38.232923, 144.399782", optionally
 * wrapped in parentheses, "(-38.232923,144.399782)". Returns null when the
 * text isn't exactly two in-range numbers.
 */
export function parseCoords(text: string): { lat: number; lon: number } | null {
  const parts = unwrapCoords(text).split(/[,\s]+/).filter((p) => p.length > 0);
  if (parts.length !== 2) return null;
  const numRe = /^[+-]?\d+(\.\d+)?$/;
  if (!numRe.test(parts[0]) || !numRe.test(parts[1])) return null;
  const lat = Number(parts[0]);
  const lon = Number(parts[1]);
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

/** Feature-kind words that don't identify the place ("Mount Bogong" → BOGONG). */
const GENERIC_NAME_WORDS = new Set([
  "THE", "MOUNT", "MT", "MOUNTAIN", "PEAK", "HILL", "LAKE", "RIVER", "CREEK",
  "AIRPORT", "AIRFIELD", "AIRSTRIP",
]);

/** Longest code we suggest — fits the stricter waypoint file formats. */
const MAX_SUGGESTED_CODE_LENGTH = 6;

/**
 * Suggest a short waypoint code from a place name: the first word that isn't
 * a generic feature-kind word, ASCII-uppercased and truncated ("Mount Bogong"
 * → "BOGONG", "West Peak" → "WEST"). When the code is already taken a numeric
 * suffix disambiguates ("BOGONG" → "BOGON2"). Returns "" for unusable names.
 */
export function suggestWaypointCode(name: string, taken: Iterable<string> = []): string {
  const words = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip diacritics: "Céüse" → "CEUSE"
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((w) => w.length > 0);
  if (words.length === 0) return "";
  const significant = words.find((w) => !GENERIC_NAME_WORDS.has(w));
  // All-generic names ("The Peak") fall back to the last word — the kind word
  // still beats the article.
  const base = (significant ?? words[words.length - 1]).slice(0, MAX_SUGGESTED_CODE_LENGTH);
  const takenSet = new Set([...taken].map((c) => c.trim().toUpperCase()));
  if (!takenSet.has(base)) return base;
  for (let n = 2; n < 100; n++) {
    const suffix = String(n);
    const candidate = base.slice(0, MAX_SUGGESTED_CODE_LENGTH - suffix.length) + suffix;
    if (!takenSet.has(candidate)) return candidate;
  }
  return base;
}

// ---------------------------------------------------------------------------
// Snap to peak (issue #341)
// ---------------------------------------------------------------------------

/**
 * A peak tap must be this close on the ground (metres) to auto-snap — a sanity
 * cap so a peak that the screen-space guard alone would allow (zoomed out, 44 px
 * spans kilometres) doesn't drag the point far from where the finger landed.
 * The provider owns the pixel half of the rule (`PEAK_AUTO_SNAP_RADIUS_PX`);
 * both guards must pass to auto-snap.
 */
export const AUTO_SNAP_MAX_DISTANCE_M = 300;

/**
 * Whether a nearby peak should be snapped automatically or only offered.
 * Auto only when the tap was tight on the summit both on screen (the provider's
 * `withinTapPx`) and on the ground (within {@link AUTO_SNAP_MAX_DISTANCE_M});
 * otherwise it's an opt-in offer, so doing nothing means no snap.
 */
export function peakSnapMode(peak: {
  distanceM: number;
  withinTapPx: boolean;
}): "auto" | "offer" {
  return peak.withinTapPx && peak.distanceM <= AUTO_SNAP_MAX_DISTANCE_M
    ? "auto"
    : "offer";
}

/**
 * Human-readable tap→peak distance for the snap status row: metres (rounded to
 * the nearest 10, matching the imprecision) up to 1 km, kilometres to one
 * decimal beyond. E.g. 123 → "120 m", 650 → "650 m", 2130 → "2.1 km".
 * With a non-metric distance preference the whole range formats in that unit
 * instead (e.g. 2130 → "1.3 mi").
 */
export function formatSnapDistance(
  metres: number,
  units?: UnitPreferences
): string {
  if (!units || units.distance === "km") {
    if (metres < 1000) return `${Math.round(metres / 10) * 10} m`;
    return `${(metres / 1000).toFixed(1)} km`;
  }
  return formatDistance(metres, { decimals: 1, prefs: units }).withUnit;
}

/**
 * Serialize turnpoints to the competition waypoint CSV format
 * (`Name,Latitude,Longitude,Description,Proximity Distance,Altitude`) — the
 * shape parseWaypointsCSV reads back. Proximity Distance is the cylinder
 * radius; Altitude is the waypoint's altSmoothed (0 when unknown).
 */
export function turnpointsToCSV(turnpoints: Turnpoint[]): string {
  const header = "Name,Latitude,Longitude,Description,Proximity Distance,Altitude";
  const rows = turnpoints.map((tp) =>
    [
      csvEscape(tp.waypoint.name),
      tp.waypoint.lat.toFixed(6),
      tp.waypoint.lon.toFixed(6),
      csvEscape(tp.waypoint.description ?? ""),
      String(tp.radius),
      String(Math.round(tp.waypoint.altSmoothed ?? 0)),
    ].join(",")
  );
  return [header, ...rows].join("\n") + "\n";
}

export function turnpointToRow(tp: Turnpoint, id: number): RouteRow {
  return {
    id,
    name: tp.waypoint.name,
    description: tp.waypoint.description ?? "",
    type: tp.type ?? "",
    coords: formatCoords(tp.waypoint.lat, tp.waypoint.lon),
    radius: tp.radius,
    altitude: tp.waypoint.altSmoothed ?? "",
    ...(tp.altitudeLimits ? { altitudeLimits: { ...tp.altitudeLimits } } : {}),
    leg: null,
    dir: null,
  };
}

/**
 * Rows for the editor from a stored task. Last-untyped becomes the UI Goal
 * type — xctsk cannot say "goal" except by position, so this is how the Type
 * list round-trips an explicit Goal.
 */
export function turnpointsToRows(
  tps: Turnpoint[],
  nextId: () => number
): RouteRow[] {
  const rows = tps.map((tp) => turnpointToRow(tp, nextId()));
  if (rows.length === 0) return rows;
  const last = rows[rows.length - 1];
  if (last.type !== "") return rows;
  return rows.map((r, i) => (i === rows.length - 1 ? { ...r, type: "GOAL" } : r));
}

// ---------------------------------------------------------------------------
// Validation / turnpoint building
// ---------------------------------------------------------------------------

// Mirror the server's xctsk validator bounds (competition-api validators.ts)
// so problems surface live in the grid instead of as a rejected save.
const MAX_TURNPOINTS = 50;
const MAX_NAME = 64;
const MIN_RADIUS = 1;
const MAX_RADIUS = 50000;
const MIN_ALT = -1000;
const MAX_ALT = 30000;

export interface BuildRouteResult {
  turnpoints: Turnpoint[];
  /** Row ids, parallel to `turnpoints` (grid rows that produced each tp). */
  rowIds: number[];
  /** Problems that block saving. */
  errors: string[];
  /** Task-setting smells that still score (shown amber, non-blocking). */
  warnings: string[];
  /** True when every kept row has valid geometry — legs are computable. */
  geometryComplete: boolean;
}

/**
 * The one thing wrong with a row, said in the fewest words a list can print
 * beside it — or null when the row is fine.
 *
 * Deliberately here rather than in the list component: it reads the same
 * bounds {@link buildRoute} does, so the note on the row and the error that
 * blocks the save can never tell the reader different stories.
 */
export function rowProblem(row: RouteRow): string | null {
  if (String(row.name).trim() === "") return "Needs a name";
  if (String(row.name).trim().length > MAX_NAME) return "Name is too long";
  if (parseCoords(String(row.coords)) === null) return "Needs coordinates";
  const radius = Number(row.radius);
  if (
    String(row.radius).trim() === "" ||
    !Number.isInteger(radius) ||
    radius < MIN_RADIUS ||
    radius > MAX_RADIUS
  ) {
    return "Needs a radius";
  }
  const altitude = String(row.altitude).trim();
  if (altitude !== "") {
    const alt = Number(altitude);
    if (!Number.isFinite(alt) || alt < MIN_ALT || alt > MAX_ALT) {
      return "Altitude is out of range";
    }
  }
  return null;
}

/**
 * Convert grid rows to turnpoints, collecting blocking errors and
 * non-blocking warnings. Rows that are entirely empty (no name, no
 * coordinates) are skipped, mirroring the pilots grid's "blank rows are
 * ignored" behaviour so a stray inserted row can't block a save.
 */
export function buildRoute(
  rows: RouteRow[],
  opts: { openDistance: boolean }
): BuildRouteResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const turnpoints: Turnpoint[] = [];
  const rowIds: number[] = [];
  let geometryComplete = true;

  const kept = rows.filter(
    (r) => String(r.name).trim() !== "" || String(r.coords).trim() !== ""
  );

  kept.forEach((row, i) => {
    const label = `Turnpoint ${i + 1}`;
    const name = String(row.name).trim();
    if (name.length === 0) {
      errors.push(`${label}: name is required`);
    } else if (name.length > MAX_NAME) {
      errors.push(`${label}: name is longer than ${MAX_NAME} characters`);
    }

    const coords = parseCoords(String(row.coords));
    if (!coords) {
      errors.push(
        `${label} (${name || "unnamed"}): coordinates must be "lat, lon" decimal degrees, e.g. -36.550979, 147.890395`
      );
      geometryComplete = false;
    }

    const radius = Number(row.radius);
    if (
      String(row.radius).trim() === "" ||
      !Number.isFinite(radius) ||
      !Number.isInteger(radius) ||
      radius < MIN_RADIUS ||
      radius > MAX_RADIUS
    ) {
      errors.push(
        `${label} (${name || "unnamed"}): radius must be a whole number of metres between ${MIN_RADIUS} and ${MAX_RADIUS}`
      );
      geometryComplete = false;
    }

    let altitude: number | undefined;
    if (String(row.altitude).trim() !== "") {
      const alt = Number(row.altitude);
      if (!Number.isFinite(alt) || alt < MIN_ALT || alt > MAX_ALT) {
        errors.push(
          `${label} (${name || "unnamed"}): altitude must be between ${MIN_ALT} and ${MAX_ALT} m`
        );
      } else {
        altitude = alt;
      }
    }

    // Altitude limits (§6.2.1): not on the goal — the last turnpoint, or
    // anything typed Goal — which cannot carry them (§6.2.3).
    const isGoalRow = i === kept.length - 1 || row.type === "GOAL";
    const limits = !isGoalRow ? row.altitudeLimits : undefined;
    const lower = limits?.lower;
    const upper = limits?.upper;
    const hasLimits = lower !== undefined || upper !== undefined;
    if (lower !== undefined && upper !== undefined && lower >= upper) {
      errors.push(
        `${label} (${name || "unnamed"}): the lower altitude limit must be below the upper one`
      );
    }

    if (coords) {
      // Keep the long name only when it adds something beyond the code.
      const description = String(row.description ?? "").trim();
      turnpoints.push({
        ...(row.type && row.type !== "GOAL" ? { type: row.type } : {}),
        radius: Number.isFinite(radius) ? radius : 0,
        waypoint: {
          name: name || "unnamed",
          ...(description && description !== name ? { description } : {}),
          lat: coords.lat,
          lon: coords.lon,
          ...(altitude !== undefined ? { altSmoothed: altitude } : {}),
        },
        ...(hasLimits
          ? {
              altitudeLimits: {
                ...(lower !== undefined ? { lower } : {}),
                ...(upper !== undefined ? { upper } : {}),
              },
            }
          : {}),
      });
      rowIds.push(row.id);
    } else {
      geometryComplete = false;
    }
  });

  if (kept.length === 0) {
    errors.push("The route needs at least one turnpoint");
    geometryComplete = false;
  }
  if (kept.length > MAX_TURNPOINTS) {
    errors.push(`Too many turnpoints (max ${MAX_TURNPOINTS})`);
  }

  if (opts.openDistance) {
    // Mirrors the competition-api rule for open-distance comps.
    if (kept.length !== 1 || kept[0]?.type !== "TAKEOFF") {
      errors.push(
        "Open distance tasks must have exactly one turnpoint, of type Takeoff."
      );
    }
  } else if (kept.length >= 2) {
    const types = kept.map((r) => r.type);
    const sssCount = types.filter((t) => t === "SSS").length;
    const essCount = types.filter((t) => t === "ESS").length;
    if (sssCount === 0) {
      warnings.push(
        "No Start (SSS) turnpoint — scoring will treat the first turnpoint as the start."
      );
    }
    if (essCount === 0) {
      warnings.push(
        "No ESS turnpoint — the speed section will end at the last turnpoint (goal)."
      );
    }
    if (sssCount > 1) warnings.push("Multiple Start (SSS) turnpoints — only the first is used.");
    if (essCount > 1) warnings.push("Multiple ESS turnpoints — only the last is used.");
    if (sssCount > 0 && essCount > 0 && types.indexOf("SSS") > types.lastIndexOf("ESS")) {
      warnings.push("The Start (SSS) turnpoint comes after the ESS turnpoint.");
    }
    if (types.filter((t) => t === "TAKEOFF").length > 1) {
      warnings.push("Multiple Takeoff turnpoints — only the first is used.");
    }
  }

  return { turnpoints, rowIds, errors, warnings, geometryComplete };
}

// ---------------------------------------------------------------------------
// Start gate helpers (shared with the task detail page's read-only summary)
// ---------------------------------------------------------------------------

export { gateToHHMM, editableGates, startConfigSummary } from "./route";

/** Add minutes to an "HH:MM" time of day, wrapping at midnight. */
export function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Serialization for the task PATCH
// ---------------------------------------------------------------------------

/**
 * Serialize a parsed XCTask to the strict shape the API's xctsk validator
 * accepts. Delegates the shape to the engine's toXctskJSON (so the two
 * serializers can't drift field-by-field), then applies the PATCH path's
 * own policies on top — each override below is a deliberate departure from
 * the export/download shape, kept because the stored task and a downloaded
 * file want different things.
 */
/** The `xctsk` a task PATCH carries, as the API's strict schema types it. */
export type XctskPatch = NonNullable<
  InferRequestType<(typeof api.api.comp)[":comp_id"]["task"][":task_id"]["$patch"]>["json"]["xctsk"]
>;

export function xctskForPatch(task: XCTask): XctskPatch {
  const json = toXctskJSON(task);

  // The export normalises the task type/version to a spec-compliant v1 file;
  // the PATCH stores the task as loaded — a v2 (QR-sourced) task keeps its
  // version, and a blank taskType still defends with the CLASSIC default.
  json.taskType = task.taskType || "CLASSIC";
  json.version = task.version ?? 1;

  // altSmoothed: the editor treats a blank altitude as unknown. The export
  // writes 0 for unknown (the file format expects the field), but inventing
  // 0 in the stored task would read back as a real "0 m" in the grid.
  const turnpoints = json.turnpoints as Array<{ waypoint: Record<string, unknown> }>;
  turnpoints.forEach((tp, i) => {
    if (task.turnpoints[i]?.waypoint.altSmoothed === undefined) {
      delete tp.waypoint.altSmoothed;
    }
  });

  // takeoff: pick only the schema-known fields — the export spreads the
  // object wholesale, and the API validator is strict, so a stray key from
  // an uploaded file would fail the save — and drop it entirely when empty.
  if (json.takeoff) {
    const takeoff = {
      ...(task.takeoff?.timeOpen !== undefined ? { timeOpen: task.takeoff.timeOpen } : {}),
      ...(task.takeoff?.timeClose !== undefined ? { timeClose: task.takeoff.timeClose } : {}),
    };
    if (Object.keys(takeoff).length > 0) json.takeoff = takeoff;
    else delete json.takeoff;
  }

  // timeGates: the export injects a lone "00:00:00Z" placeholder (xcontest
  // rejects an empty array); the stored task simply omits the field —
  // editableGates treats the placeholder as "no gates" anyway, so writing
  // it would only round-trip noise into the editor.
  if (task.sss && !(task.sss.timeGates && task.sss.timeGates.length > 0)) {
    delete (json.sss as Record<string, unknown>).timeGates;
  }

  // goal.type is required by the API schema; the export echoes whatever the
  // task carries, so default a missing one.
  if (task.goal) {
    (json.goal as Record<string, unknown>).type = task.goal.type ?? "CYLINDER";
  }

  // The engine's export is untyped JSON; the shaping above makes it the
  // schema's, and the server's validator checks that it is.
  return json as XctskPatch;
}

// ---------------------------------------------------------------------------
// Assembling a whole task
// ---------------------------------------------------------------------------

/** The start and goal panels, as the organiser set them. Times are HH:MM in the editing zone. */
export interface RouteSettings {
  sssType: "RACE" | "ELAPSED-TIME";
  direction: "ENTER" | "EXIT";
  gates: string[];
  goalType: "CYLINDER" | "LINE";
  /** "" for no deadline. */
  goalDeadline: string;
  /** Elevated goal height (S7F §6.2.3.2), metres; 0 or absent for none. */
  goalElevation?: number;
}

export interface AssembledRoute {
  /** Null while anything blocks the save. */
  task: XCTask | null;
  errors: string[];
  warnings: string[];
}

/**
 * The whole task from the turnpoint rows and the start and goal panels — the
 * route editor's Save (comp/RouteEditor.tsx, since #812) and the MCP route
 * plan both assemble through this, so the two cannot drift: the loaded task's type, version, earth model,
 * take-off window and tolerance survive the edit; gates are de-duplicated
 * and sorted on the comp's own clock (its flying day is contiguous there,
 * while UTC can wrap midnight), then stored as UTC.
 */
export function assembleRouteTask(
  rows: RouteRow[],
  settings: RouteSettings,
  opts: { openDistance: boolean; base?: XCTask | null; toUtc: (hhmm: string) => string }
): AssembledRoute {
  const result = buildRoute(rows, { openDistance: opts.openDistance });
  const errors = [...result.errors];
  const base = opts.base ?? null;
  const task: XCTask = {
    taskType: base?.taskType || "CLASSIC",
    version: base?.version ?? 1,
    ...(base?.earthModel ? { earthModel: base.earthModel } : {}),
    turnpoints: result.turnpoints,
    ...(base?.takeoff ? { takeoff: base.takeoff } : {}),
    ...(base?.cylinderTolerance !== undefined ? { cylinderTolerance: base.cylinderTolerance } : {}),
  };
  if (opts.openDistance) {
    if (base?.sss) task.sss = base.sss;
    if (base?.goal) task.goal = base.goal;
  } else {
    const cleaned = settings.gates.map(gateToHHMMLocal).filter((g): g is string => g !== null);
    if (cleaned.length !== settings.gates.length) errors.push("Every start gate needs a valid time");
    const deadline = settings.goalDeadline.trim();
    const deadlineHHMM = deadline ? gateToHHMMLocal(deadline) : null;
    if (deadline && !deadlineHHMM) errors.push("The goal deadline needs a valid time");
    const sorted = [...new Set(cleaned)].sort();
    task.sss = {
      type: settings.sssType,
      direction: settings.direction,
      ...(sorted.length > 0 ? { timeGates: sorted.map((g) => `${opts.toUtc(g)}:00Z`) } : {}),
    };
    task.goal = {
      type: settings.goalType,
      ...(deadlineHHMM ? { deadline: `${opts.toUtc(deadlineHHMM)}:00Z` } : {}),
      ...(settings.goalElevation && Number.isFinite(settings.goalElevation) && settings.goalElevation > 0
        ? { finishAltitude: Math.round(settings.goalElevation) }
        : {}),
    };
  }
  return { task: errors.length > 0 ? null : task, errors, warnings: result.warnings };
}

/** "9:5" / "09:05" / "09:05:00Z" → "09:05", or null when it is not a time of day. */
function gateToHHMMLocal(text: string): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?Z?$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}
