import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import type { ValidationTargets } from "hono";
import { isValidTimezone } from "@glidecomp/engine/timezone";
import {
  ANGLE_BRACKETS,
  hasControlChars,
  isControlChar,
  normaliseNameText,
} from "@glidecomp/worker-kit/name-text";

/**
 * zValidator with a hook that turns zod failures into the API's standard
 * `{ error: string, field?: string }` shape (e.g. error "admin_emails.1:
 * Invalid email address", field "admin_emails.1"). Without the hook the
 * default 400 body nests the raw ZodError object under `error`, which clients
 * expecting a string render as nothing at all — the request fails silently.
 * All routes must use this instead of bare zValidator.
 *
 * `field` is the path of the input the refusal is about, so a form can put
 * the message under that field (the kit form, src/react/rac/form.tsx) rather
 * than in a toast nobody can connect to anything.
 */
export function validated<T extends z.ZodType, Target extends keyof ValidationTargets>(
  target: Target,
  schema: T
) {
  return zValidator(target, schema, (result, c) => {
    if (!result.success) {
      const issue = result.error.issues[0];
      const field = issue && issue.path.length > 0 ? issue.path.join(".") : undefined;
      return c.json(
        {
          error: `${field ? `${field}: ` : ""}${issue?.message ?? "Invalid request"}`,
          ...(field ? { field } : {}),
        },
        400
      );
    }
  });
}

const MAX_TEXT = 128;

// ── User-entered text: validate on input, never sanitise (issue #232) ──
//
// Defence-in-depth for SEC-22. The value is still stored EXACTLY as typed and
// every sink still encodes for its own grammar — see
// docs/security-output-encoding.md, which is why nothing here HTML-encodes and
// why the frontend's output encoding stays mandatory. What these rules add is a
// door the obviously-hostile does not get through:
//
//  - **Control characters are rejected.** C0 and DEL are never legitimate in a
//    name, a class or a phone number, and they are how a value smuggles a line
//    break into a CSV cell, an audit-log line or a log file.
//  - **Angle brackets are rejected in name-type fields.** No real pilot, team,
//    class or glider carries "<" or ">", so refusing them shrinks the markup
//    attack surface. Quotes, apostrophes and ampersands are legitimate
//    (O'Brien, "Fly & Co") and pass through untouched — which is exactly why
//    output encoding, not this, remains the real defence.
//  - **Unicode is normalised to NFC** so "Müller" typed as U+00FC and as
//    U+0075 U+0308 becomes the same bytes: names sort, dedupe and link-match on
//    what is stored. Canonical equivalence — the same text in its canonical
//    form — not an edit of what the user wrote.
//
// A violation is a 400 naming the field (see `validated()` above), never a
// silent repair. Nothing is audited because nothing is written: a rejected
// request never reaches the handler that would have logged it.

// `isControlChar` matches Unicode category Cc (C0, DEL and C1) by code point.
// The waypoints route checks the same set with `\p{Cc}`, on purpose. The
// function is defined in worker-kit, which auth-api also imports, so both
// workers apply one rule to a name.

/** The same, but tab / LF / CR are prose, not smuggling. */
function hasControlCharsBeyondBreaks(v: string): boolean {
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i);
    if (c === 0x09 || c === 0x0a || c === 0x0d) continue;
    if (isControlChar(c)) return true;
  }
  return false;
}

const NO_CONTROL_CHARS = "must not contain control characters";
const NO_ANGLE_BRACKETS = "must not contain < or >";

const toNFC = normaliseNameText;

/**
 * Short free text a person typed that is not a name: phone numbers, sporting
 * body IDs, a driver's contact details, a scorekeeper's one-line reason.
 * Angle brackets survive here — "Jo <jo@example.com>" is a real way to write
 * a contact.
 */
const plainText = (base: z.ZodString) =>
  base.refine((v) => !hasControlChars(v), NO_CONTROL_CHARS).transform(toNFC);

/** Text that names something: a pilot, a team, a class, a glider. */
const nameText = (base: z.ZodString) =>
  base
    .refine((v) => !hasControlChars(v), NO_CONTROL_CHARS)
    .refine((v) => !ANGLE_BRACKETS.test(v), NO_ANGLE_BRACKETS)
    .transform(toNFC);

/** Multi-line prose — the organiser's weather debrief. Line breaks survive. */
const proseText = (base: z.ZodString) =>
  base
    .refine((v) => !hasControlCharsBeyondBreaks(v), NO_CONTROL_CHARS)
    .transform(toNFC);

/** A required name-type field, bounded at MAX_TEXT. */
const requiredName = () => nameText(z.string().min(1).max(MAX_TEXT));
/** An optional, nullable name-type field, bounded at MAX_TEXT. */
const optionalName = () => nameText(z.string().max(MAX_TEXT)).nullable().optional();
/** An optional, nullable non-name text field, bounded at MAX_TEXT. */
const optionalPlain = () => plainText(z.string().max(MAX_TEXT)).nullable().optional();

/** Character cap on a task's weather notes. Room for a few paragraphs of
 * debrief prose without letting the field become a document store. */
export const MAX_WEATHER_NOTES = 4000;
export const MAX_ORGANISER_NOTES = 4000;

const pilotClassString = requiredName();

/**
 * A competition's close date: a calendar day (`2026-12-31`, which the
 * settings page sends and which ends with that day in the comp's zone), or an
 * ISO 8601 date and time. Null or empty leaves the competition open.
 *
 * It was any text at all, read later by `new Date()`: "31/12/2026" stored, an
 * invalid date, and a competition that never closed without a word; "1 Jan"
 * parsed as 2001 and closed it on the spot.
 */
const closeDate = () =>
  z
    .string()
    .max(MAX_TEXT)
    .refine(
      (v) =>
        v === "" ||
        /^\d{4}-\d{2}-\d{2}$/.test(v) ||
        (/^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v))),
      "Must be a date (YYYY-MM-DD)"
    )
    .nullable()
    .optional();

const pilotClassesArray = z
  .array(pilotClassString)
  .min(1)
  .max(20)
  .refine((arr) => new Set(arr).size === arr.length, {
    message: "Duplicate pilot classes",
  });

const gapParamsSchema = z
  .object({
    // Optional: when omitted the scorer auto-computes it per task
    // (70% of the optimized task distance), preserving the historical
    // default. Set it to pin a fixed comp-wide nominal distance.
    nominalDistance: z.number().positive().nullable().optional(),
    nominalTime: z.number().positive(),
    minimumDistance: z.number().positive(),
    scoring: z.enum(["PG", "HG"]),
    useLeading: z.boolean(),
    useArrival: z.boolean(),
    // S7F 2026 §11 LeadingTimeRatio (0–0.26). Optional; the scorer defaults
    // per discipline (26% PG, 17.5% HG).
    leadingTimeRatio: z.number().min(0).max(0.26).optional(),
    // Where scored distance begins. Optional; defaults to 'takeoff'
    // (FAI CIVL GAP / PWCA) when omitted. 'start' excludes the
    // take-off→SSS leg (HGFA wording / "Move Origin").
    distanceOrigin: z.enum(["takeoff", "start"]).optional(),
    // HG distance difficulty (S7F 2026 §12.1.1). Optional; defaults to true.
    // No effect on paragliding.
    useDistanceDifficulty: z.boolean().optional(),
    // HG jump-the-gun (S7F 2026 §13.3): seconds of early start per 1 penalty
    // point (X) and the maximum seconds early (Y) before the pilot is
    // scored for minimum distance. Optional; the scorer defaults to the
    // spec's X=2 / Y=300. PG early starts are handled without settings
    // (scored launch→SSS only).
    jumpTheGunFactor: z.number().positive().max(3600).optional(),
    jumpTheGunMaxSeconds: z.number().min(0).max(86400).optional(),
    // HG "ESS but not goal" (S7F 2026 §13.2): fraction of time and arrival
    // points KEPT by a pilot who reaches ESS but lands before goal.
    // Optional; the scorer defaults to the spec's recommended 0.8. The spec
    // fixes PG at 0 — the engine ignores the value for PG comps.
    essNotGoalFactor: z.number().min(0).max(1).optional(),
    // HG Class 2 (S7F 2026 §11, issue #601): the comp's pilot classes that
    // fly FAI hang-gliding Class 2, which score no arrival points. Optional;
    // absent or empty means every class is scored with arrival as configured.
    // The update route checks each name is one of the comp's pilot classes.
    hgClass2Classes: z
      .array(pilotClassString)
      .max(20)
      .refine((arr) => new Set(arr).size === arr.length, {
        message: "Duplicate Class 2 classes",
      })
      .optional(),
    // ---- Legacy keys from pre-2026 editions ----
    // Accepted so older clients and re-submitted stored payloads don't
    // hard-fail, then STRIPPED: the 2026 edition fixes these values
    // (nominal launch 96%, nominal goal 30%, score-back HG 15 min / PG
    // 5 min) and pins the formula variants per discipline, so nothing may
    // depend on them. resolveCompGapParams ignores them in old stored rows
    // the same way.
    nominalLaunch: z.unknown().optional(),
    nominalGoal: z.unknown().optional(),
    scoreBackTime: z.unknown().optional(),
    leadingFormula: z.unknown().optional(),
    leadingWeightFormula: z.unknown().optional(),
    timePointsExponent: z.unknown().optional(),
  })
  .strict()
  .transform(({
    nominalLaunch: _nl,
    nominalGoal: _ng,
    scoreBackTime: _sb,
    leadingFormula: _lf,
    leadingWeightFormula: _lwf,
    timePointsExponent: _tpe,
    ...kept
  }) => kept);

// Competition-local timezone — see migration 0011. Anything the runtime's
// Intl accepts (IANA names like "Australia/Melbourne"); null clears the
// setting so the server re-derives it from the task location.
export const timezoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(isValidTimezone, {
    message: "Must be a valid timezone name (e.g. Australia/Melbourne)",
  });

// Competition scoring format — see migration 0009. "gap" is the default
// CIVL GAP scoring (driven by gap_params); "open_distance" scores each pilot
// by the metres of open distance flown from the take-off exit.
export const scoringFormatSchema = z.enum(["gap", "open_distance"]);

// Competition series-scoring method — see migration 0022. "total" sums all
// task scores; "ftv" (Fixed Total Validity, S7F §16) counts only each pilot's
// best tasks up to a fixed validity. ftv_factor is the discard fraction
// (0 < f < 1); null auto-derives it from the task count (0.2 for ≤6, 0.25 ≥7).
export const seriesScoringSchema = z.enum(["total", "ftv"]);
export const ftvFactorSchema = z.number().gt(0).lt(1);

// How many of a team's pilots count on each task — see migration 0049.
// Null counts every pilot's competition total.
export const teamBestCountSchema = z.number().int().min(1).max(100);

export const createCompSchema = z.object({
  name: requiredName(),
  category: z.enum(["hg", "pg"]),
  close_date: closeDate(),
  // Omitted means hidden: a new comp starts as a `test` comp (see POST /api/comp).
  test: z.boolean().optional(),
  pilot_classes: pilotClassesArray.optional(),
  default_pilot_class: pilotClassString.optional(),
  gap_params: gapParamsSchema.nullable().optional(),
  scoring_format: scoringFormatSchema.optional(),
  series_scoring: seriesScoringSchema.optional(),
  ftv_factor: ftvFactorSchema.nullable().optional(),
  team_best_count: teamBestCountSchema.nullable().optional(),
  timezone: timezoneSchema.nullable().optional(),
});

export const updateCompSchema = z.object({
  name: requiredName().optional(),
  category: z.enum(["hg", "pg"]).optional(),
  close_date: closeDate(),
  test: z.boolean().optional(),
  pilot_classes: pilotClassesArray.optional(),
  // Classes of the competition to add to the tasks that exist (task-classes.ts).
  add_classes_to_tasks: pilotClassesArray.optional(),
  default_pilot_class: pilotClassString.optional(),
  gap_params: gapParamsSchema.nullable().optional(),
  scoring_format: scoringFormatSchema.optional(),
  series_scoring: seriesScoringSchema.optional(),
  ftv_factor: ftvFactorSchema.nullable().optional(),
  team_best_count: teamBestCountSchema.nullable().optional(),
  timezone: timezoneSchema.nullable().optional(),
  open_igc_upload: z.boolean().optional(),
  open_registration: z.boolean().optional(),
  admin_emails: z.array(z.string().email().max(MAX_TEXT)).min(1).optional(),
  // The comp-level sibling of a task's weather notes (migration 0037).
  organiser_notes: proseText(z.string().max(MAX_ORGANISER_NOTES)).optional(),
});

// ── Copying a competition (issue: subsequent competitions) ──
//
// The clone always brings the settings; each of the rest is the organiser's
// choice, and an omitted one means "bring it", the page's default.
export const cloneCompSchema = z.object({
  name: requiredName(),
  waypoints: z.boolean().optional(),
  pilots: z.boolean().optional(),
  admins: z.boolean().optional(),
});

/** A competition to copy from: its id as it goes in URLs, share key or not. */
const compRefString = z.string().min(1).max(MAX_TEXT);

export const copyPilotsSchema = z.object({ from_comp_id: compRefString });

export const copyPilotsPreviewSchema = z.object({ from: compRefString });

/** The route picker's optional words to look for in a comp or task name. */
export const routeSourcesQuerySchema = z.object({
  q: z.string().max(MAX_TEXT).optional(),
});

// ── Pilot status (per-task) validators ──
//
// Admins/pilots may hand-pick only the two "did not fly" outcomes. "Present"
// is the absence of a row (a DELETE returns a pilot to it). "Landed" is NOT
// hand-picked — it is DERIVED from an active flight record (a track or a
// manual flight); see manual-flight-store.ts. Accepting `landed` here would
// let an admin claim a landing with no scored evidence, which is exactly what
// manual flights replace (issue #306).
export const upsertPilotStatusSchema = z.object({
  status_key: z.enum(["absent", "dnf"]),
  note: optionalPlain(),
});

// ── Manual flight (per-task, per-pilot) validators ──
//
// A manual flight scores a track-less pilot from the last turnpoint they
// legally reached plus where they landed (FAI S7F §9.2.2). last_reached_tp_index
// is an index into the FULL task turnpoints[] (Start/SSS … Goal); the server
// computes the made-good distance via the engine. duration_seconds is the
// speed-section time, only meaningful when the pilot is in goal.
export const upsertManualFlightSchema = z
  .object({
    last_reached_tp_index: z.number().int().min(0).max(49),
    landing_lat: z.number().min(-90).max(90),
    landing_lon: z.number().min(-180).max(180),
    duration_seconds: z.number().int().min(0).max(86400).nullable().optional(),
  })
  .strict();

export const updatePilotStatusNoteSchema = z.object({
  note: plainText(z.string().max(MAX_TEXT)).nullable(),
});

// ── Pilot profile validators ──

// A sporting-body membership number. Name-type: it is displayed beside the
// pilot and no real licence number carries an angle bracket.
const idField = optionalName();

export const updatePilotSchema = z.object({
  name: requiredName().optional(),
  civl_id: idField,
  safa_id: idField,
  ushpa_id: idField,
  bhpa_id: idField,
  dhv_id: idField,
  ffvl_id: idField,
  fai_id: idField,
  phone: optionalPlain(),
  glider: optionalName(),
  emergency_contact_name: optionalName(),
  emergency_contact_phone: optionalPlain(),
});

// ── Track validators ──

export const updatePenaltySchema = z.object({
  penalty_points: z.number().min(-10000).max(10000),
  // Percent of the task score, applied before the points (FAI S7F §13.5,
  // #265). Negative is a bonus; −100 doubles a score, 100 takes all of it.
  // Left out, the track keeps the percentage it has.
  penalty_percent: z.number().min(-100).max(100).optional(),
  penalty_reason: optionalPlain(),
});

/**
 * The scorekeeper's ruling on a tracklog that failed an automatic
 * data-quality check. FAI S7A §4.4.6 makes rejecting a track log the
 * organiser's judgement, so the automatic verdict must be overrulable:
 * `true` scores and analyses the track normally, findings and all.
 * `uploaded_at` says which file was ruled on, as the list of tracks gave it.
 */
export const trackQualityOverrideSchema = z.object({
  quality_override: z.boolean(),
  uploaded_at: z.string().max(40).optional(),
});

/**
 * Moving a track to the task it was flown on. `to_task_id` is the target
 * task's public id; the route decodes it and applies the placement rule
 * (track-day.ts) before anything moves.
 */
export const moveTrackSchema = z.object({
  to_task_id: z.string().min(1).max(64),
});

/** Confirming or dropping an entry's link names the account it is about: the
 * roster's `linked_account` (routes/pilot.ts). */
export const linkedAccountSchema = z.object({
  linked_account: z.string({ error: "Reload the page, then try again." }).min(1).max(64),
});

/** What merging with this entry would do (routes/pilot-merge.ts). */
export const mergePlanSchema = z.object({ with: z.string().min(1).max(64) });

/**
 * Merging two entries for one pilot (pilot-merge.ts). The path names the entry
 * to keep. `state` is what the page was shown, so that a merge never acts on
 * rows the organiser has not seen. `results` says, for each task where both
 * entries have something, whose counts.
 */
export const mergePilotSchema = z.object({
  remove: z.string().min(1).max(64),
  state: z.string({ error: "Reload the page, then try again." }).min(1).max(128),
  results: z.record(z.string().max(64), z.string().max(64)).default({}),
});

/**
 * Restoring a track (routes/igc.ts). With `version_id`, the earlier track to
 * put back in place of the one on file; without, the track that is on file
 * but no longer counts.
 */
export const restoreTrackSchema = z.object({
  version_id: z.string().min(1).max(64).optional(),
});

/** The key from the link in a track notice, and then the track chosen on its page. */
export const restoreKeySchema = z.object({ key: z.string().min(1).max(100) });
export const restoreByKeySchema = restoreKeySchema.extend({
  version_id: z.string().min(1).max(64),
});

// ── Comp pilot validators ──

/** Shared by the comp-pilot ranking date and the task validators below. */
const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

const optionalText = optionalName();

/**
 * Fields that admins can set per-row for a comp_pilot. The registered_*
 * fields carry the admin-entered identity; `pilot_class` etc. carry
 * competition-specific metadata.
 */
export const compPilotFieldsSchema = z.object({
  // Identity (admin-entered; used both for display and for link resolution)
  registered_pilot_name: requiredName(),
  registered_pilot_email: z.string().email().max(MAX_TEXT).nullable().optional(),
  registered_pilot_civl_id: optionalText,
  registered_pilot_safa_id: optionalText,
  registered_pilot_ushpa_id: optionalText,
  registered_pilot_bhpa_id: optionalText,
  registered_pilot_dhv_id: optionalText,
  registered_pilot_ffvl_id: optionalText,
  registered_pilot_fai_id: optionalText,
  registered_pilot_glider: optionalText,
  // Competition-specific
  pilot_class: pilotClassString,
  team_name: optionalName(),
  // Free text, so angle brackets stay legal: "Jo <jo@example.com>" is a real
  // way to write a driver's contact details.
  driver_contact: optionalPlain(),
  // The pilot's WPRS score, copied onto the roster (never looked up live —
  // see migrations 0029/0030) and overridable by the organiser. The two source
  // fields say which CIVL list and which monthly snapshot it came from; both
  // null means a hand-entered number.
  //
  // REAL and not an integer: CIVL publishes one decimal, and near the top of a
  // list that decimal is the whole difference between two pilots. The ceiling
  // is far above the best score ever published (431.2 in August 2026) and only
  // exists so the column cannot be used as free numeric storage.
  wprs_points: z.number().positive().max(10000).nullable().optional(),
  civl_ranking_slug: z
    .string()
    .max(MAX_TEXT)
    // A civlcomps.org URL segment ('hang-gliding-class-1-xc'). Constrained
    // because it is rendered as the source of a published number; free text
    // here would let a roster import label a rank with anything at all.
    .regex(/^[a-z0-9-]+$/, "must be a CIVL ranking list slug")
    .nullable()
    .optional(),
  civl_ranking_date: z
    .string()
    .regex(isoDateRegex, "must be an ISO date (YYYY-MM-DD)")
    .nullable()
    .optional(),
  first_start_order: z.number().int().positive().nullable().optional(),
});

/** Create a single comp_pilot (admin). */
export const createCompPilotSchema = compPilotFieldsSchema;

/** Sparse update for a single comp_pilot — every field optional. */
export const updateCompPilotSchema = compPilotFieldsSchema.partial();

/**
 * Bulk upsert payload. Each row may include `comp_pilot_id` (encoded sqid)
 * to identify an existing row for update; omit it for a new row.
 *
 * `remove` names the existing rows to delete, and nothing else is deleted: a
 * row the payload does not mention is left as it is. Without `remove` the
 * older contract applies — the payload is the whole roster, and every row it
 * does not mention is deleted. That contract deletes pilots the caller never
 * saw (one who joined through open registration while the editor was open),
 * so new callers send `remove`, even when it is empty. It stays optional so a
 * browser tab loaded before the change keeps working.
 *
 * Max 250 rows per request (matches the 250 pilots-per-comp cap).
 */
/**
 * The most pilots one competition's roster may hold. The bulk save and the
 * copy from another competition both check the roster as it will be after
 * the write.
 */
export const MAX_PILOTS_PER_COMP = 250;

export const bulkPilotsSchema = z.object({
  pilots: z
    .array(
      compPilotFieldsSchema.extend({
        comp_pilot_id: z.string().max(MAX_TEXT).optional(),
      })
    )
    .max(250),
  remove: z.array(z.string().max(MAX_TEXT)).max(250).optional(),
});

/**
 * The roster to look up against the CIVL ranking lists — the grid's CURRENT
 * contents, which is why it is a body rather than the stored roster. Only the
 * two fields the matching uses are accepted; the same 250-row cap applies, and
 * it bounds the bound-parameter count of the lookup's single query.
 */
export const civlRankingLookupSchema = z.object({
  pilots: z
    .array(
      z.object({
        name: nameText(z.string().max(MAX_TEXT)),
        civl_id: optionalText,
      })
    )
    .max(250),
});

// ── Task validators ──

// ── XCTask (xctsk) — strict schema, SEC-12 ──
//
// Mirrors the engine's XCTask interface (web/engine/src/xctsk-parser.ts).
// Real-world samples in web/frontend/public/data/tasks/ are 1.1–2.0 KB;
// the limits here are 16–100× generous so any plausible task fits while
// pathological / DoS payloads are rejected. Unknown keys are stripped
// (Zod default) so spec extensions don't crash but also don't bloat D1.
//
// Last-line defence: a refine on the top-level checks the stringified
// JSON length against MAX_XCTSK_BYTES, catching anything that slips
// through individual field limits (e.g. 50 turnpoints × 64-char names
// would fit; 50 turnpoints × 64-char names + 100 timeGates is still
// well under 32 KB, but the refine guarantees it).
const MAX_XCTSK_BYTES = 32 * 1024;
const MAX_XCTSK_TURNPOINTS = 50;
const MAX_XCTSK_TIMEGATES = 100;
const XCTSK_NAME = z.string().min(1).max(64);
const XCTSK_DESCRIPTION = z.string().max(64).optional();
// XCTrack uses HH:MM:SSZ for gate / deadline times.
const XCTSK_TIME = z.string().min(1).max(16);

const xctskWaypointSchema = z
  .object({
    name: XCTSK_NAME,
    description: XCTSK_DESCRIPTION,
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    altSmoothed: z.number().min(-1000).max(30000).optional(),
  })
  .strict();

// S7F 2026 §6.2.1 altitude limits, m AMSL (issue #600). GlideComp's own key —
// the .xctsk format has none — read by the engine's elevated-goal.ts. At
// least one limit; when both, lower below upper.
const xctskAltitudeLimitsSchema = z
  .object({
    lower: z.number().min(-1000).max(30000).optional(),
    upper: z.number().min(-1000).max(30000).optional(),
  })
  .strict()
  .refine((l) => l.lower !== undefined || l.upper !== undefined, {
    message: "altitudeLimits needs a lower or an upper limit",
  })
  .refine((l) => l.lower === undefined || l.upper === undefined || l.lower < l.upper, {
    message: "altitudeLimits.lower must be below altitudeLimits.upper",
  });

const xctskTurnpointSchema = z
  .object({
    type: z.enum(["TAKEOFF", "SSS", "ESS"]).optional(),
    radius: z.number().int().min(1).max(50000),
    waypoint: xctskWaypointSchema,
    altitudeLimits: xctskAltitudeLimitsSchema.optional(),
  })
  .strict();

const xctskSSSSchema = z
  .object({
    type: z.enum(["RACE", "ELAPSED-TIME"]),
    direction: z.enum(["ENTER", "EXIT"]),
    timeGates: z.array(XCTSK_TIME).max(MAX_XCTSK_TIMEGATES).optional(),
  })
  .strict();

const xctskGoalSchema = z
  .object({
    type: z.enum(["CYLINDER", "LINE"]),
    deadline: XCTSK_TIME.optional(),
    finishAltitude: z.number().min(-1000).max(30000).optional(),
  })
  .strict();

const xctskTakeoffSchema = z
  .object({
    timeOpen: XCTSK_TIME.optional(),
    timeClose: XCTSK_TIME.optional(),
  })
  .strict();

export const xctskSchema = z
  .object({
    taskType: z.string().min(1).max(32),
    version: z.number().int().min(0).max(99).optional(),
    earthModel: z.enum(["WGS84", "FAI_SPHERE"]).optional(),
    turnpoints: z
      .array(xctskTurnpointSchema)
      .min(1)
      .max(MAX_XCTSK_TURNPOINTS),
    takeoff: xctskTakeoffSchema.optional(),
    sss: xctskSSSSchema.optional(),
    goal: xctskGoalSchema.optional(),
    cylinderTolerance: z.number().min(0).max(0.1).optional(),
  })
  .strict()
  // §6.2.3: goal cannot carry altitude limits (the elevated goal is how a
  // goal sets an altitude) — refuse rather than store what never scores.
  .refine((v) => v.turnpoints[v.turnpoints.length - 1]?.altitudeLimits === undefined, {
    message: "The goal (last turnpoint) cannot have altitude limits",
  })
  .refine(
    (v) => JSON.stringify(v).length <= MAX_XCTSK_BYTES,
    {
      message: `xctsk JSON too large (max ${MAX_XCTSK_BYTES} bytes)`,
    }
  );

export const createTaskSchema = z.object({
  name: requiredName(),
  task_date: z.string().regex(isoDateRegex, "Must be ISO date (YYYY-MM-DD)"),
  pilot_classes: pilotClassesArray,
  xctsk: xctskSchema.nullable().optional(),
  // A practice day: scored as any task is, and never counted towards the
  // competition (migration 0051).
  practice: z.boolean().optional(),
});

/**
 * The mark on a task's scores (scores-mark.ts); null takes it off. `again`
 * makes official scores official as they are now, after they have moved.
 */
export const scoresMarkSchema = z
  .discriminatedUnion("status", [
    z.object({
      status: z.literal("provisional"),
      complaints_close_at: z
        .string()
        .refine((v) => !Number.isNaN(Date.parse(v)), "Must be an ISO 8601 datetime")
        .nullable()
        .optional(),
    }),
    z.object({ status: z.literal("official"), again: z.boolean().optional() }),
  ])
  .nullable();

export const updateTaskSchema = z.object({
  name: requiredName().optional(),
  task_date: z
    .string()
    .regex(isoDateRegex, "Must be ISO date (YYYY-MM-DD)")
    .optional(),
  pilot_classes: pilotClassesArray.optional(),
  xctsk: xctskSchema.nullable().optional(),
  // Stopped tasks (issue #264, S7F §13.4): the task stop announcement time
  // as an ISO 8601 UTC datetime. Setting it scores the task as stopped;
  // null clears the stop (task scored as run to completion).
  stop_announcement_time: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)), "Must be an ISO 8601 datetime")
    .nullable()
    .optional(),
  // The organizer's free-text account of the day's conditions — "overdeveloped
  // by 2pm, glass off at 3". Longer than MAX_TEXT because this is prose, not a
  // label; not a scoring input, so no format is imposed beyond a length cap.
  weather_notes: proseText(z.string().max(MAX_WEATHER_NOTES)).optional(),
  // "This task is done — stop sending me files." Blocks tracks and manual
  // flights for THIS task only; organisers still upload, so a recovered SD
  // card does not need the switch flipped twice. Not a scoring input: whether
  // FURTHER evidence may arrive changes no score that exists.
  submissions_closed: z.boolean().optional(),
  // Moves the task in or out of the competition's totals. Not an input to the
  // task's own score.
  practice: z.boolean().optional(),
  // The day was called off (migration 0052): the task keeps its route and its
  // tracks, scores nobody and counts for nothing. A scoring input.
  cancelled: z.boolean().optional(),
  // Provisional or official (migration 0053). Not a scoring input: it says
  // something about the scores and moves none.
  scores_mark: scoresMarkSchema.optional(),
});
