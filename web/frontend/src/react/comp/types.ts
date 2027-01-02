/**
 * Shared types + helpers for the React comp detail / task detail pages.
 * Ported from src/comp-detail.ts — the shapes mirror the competition-api
 * serialisers exactly.
 */
import type { MapPictureInfo } from "../../comp-map/layout";
import type { CompClassScore, TaskInfo } from "../../scores-views";
import type {
  GAPParameters,
  TurnpointSequenceResultJSON,
  XCTask,
} from "@glidecomp/engine";

/** How a competition's tasks are scored (see competition-api migration 0009). */
export type ScoringFormat = "gap" | "open_distance";

/** How a competition's per-task scores are aggregated into scores
 * (migration 0022). "total" = sum of task scores; "ftv" = Fixed Total
 * Validity (S7F §16) — best tasks kept up to a fixed validity. */
export type SeriesScoring = "total" | "ftv";

/** Where scored distance begins (GAPParameters.distanceOrigin). Mirrors the
 * engine's DistanceOrigin; kept local so the UI needn't re-export it. */
export type DistanceOriginValue = "takeoff" | "start";

/**
 * The stored comp gap_params allow a null nominalDistance ("auto: 70% of
 * task distance"), unlike the engine type where it's always a number.
 */
export type CompGapParams = Omit<GAPParameters, "nominalDistance"> & {
  nominalDistance: number | null;
  /** Pilot classes flown as FAI HG Class 2 — no arrival points (S7F §11,
   * issue #601). Read it with the engine's `storedHgClass2Classes`. */
  hgClass2Classes?: string[];
};

export interface CompDetailData {
  comp_id: string;
  name: string;
  category: string;
  creation_date: string;
  close_date: string | null;
  test: boolean;
  pilot_classes: string[];
  default_pilot_class: string;
  gap_params: CompGapParams | null;
  scoring_format: ScoringFormat;
  /** Series-scoring method for scores (migration 0022). */
  series_scoring: SeriesScoring;
  /** FTV discard fraction (0<f<1); null = auto-derive from task count. */
  ftv_factor: number | null;
  /** A team's best N pilots count on each task; null = every pilot's total (migration 0049). */
  team_best_count: number | null;
  /**
   * Comp-local IANA zone (e.g. "Australia/Melbourne") for displaying times;
   * scoring runs on UTC regardless. Null until the first saved route derives
   * it from the task location (or an organizer sets it in Settings).
   */
  timezone: string | null;
  open_igc_upload: boolean;
  /** Off means only an admin can add pilots; on means a pilot joins by uploading. */
  open_registration: boolean;
  /**
   * The organiser's standing notes to the whole competition (migration
   * 0037): not a scoring input. Optional because a payload cached before
   * the column existed has none; read it as "".
   */
  organiser_notes?: string;
  /**
   * A hidden comp's share key, for whoever may see the comp (its admins, or
   * a visitor whose link carried it); null for a public comp. Build URLs with
   * `compUrlId()` (lib/slug.ts), which puts it after the id.
   */
  share_key?: string | null;
  tasks: TaskSummary[];
  /** The painted ground its maps are drawn on (docs/comp-map.md). Null until
   * one has been painted, and absent from an older response. */
  map?: MapPictureInfo | null;
  /** Real `comp_admin` rows only — never includes a site super admin unless
   *  they also hold a row. Use `is_admin` for "may the viewer administer?". */
  admins: Array<{ email: string; name: string }>;
  /**
   * Server-computed: the caller may administer this competition (comp admin
   * row OR site super admin). Prefer this over scanning `admins` — a super
   * admin is not listed there.
   */
  is_admin?: boolean;
  pilot_count: number;
  /** Size of the comp's shared waypoint set (0 when none uploaded yet). */
  waypoint_count: number;
  /**
   * How many hazards and areas of interest the comp shows beside its
   * waypoints. Absent from a response made before the field existed.
   */
  area_feature_count?: number;
  /** True once an admin has saved the comp's settings at least once
   * (setup-guide signal; existing comps are grandfathered as reviewed). */
  settings_reviewed: boolean;
  class_coverage_warnings: Array<{
    date: string;
    missing_classes?: string[];
    inconsistent_groupings?: boolean;
  }>;
}

export interface TaskSummary {
  task_id: string;
  name: string;
  task_date: string;
  has_xctsk: boolean;
  /** Scored, and never counted towards the competition (comp/PracticeDay.tsx).
   * Absent from an older worker's answer: read it as false. */
  practice?: boolean;
  /** Called off: listed with its route and tracks, scored for nobody
   * (comp/CancelledTask.tsx). Absent from an older worker's answer: read it as
   * false. */
  cancelled?: boolean;
  pilot_classes: string[];
  /** GAP task defined without an SSS-typed turnpoint (scoring falls back to the first turnpoint). */
  missing_sss: boolean;
  /** GAP task defined without an ESS-typed turnpoint (speed section falls back to goal). */
  missing_ess: boolean;
  /** GAP task with a LINE goal — informational (scored against the goal line). */
  line_goal: boolean;
  /**
   * Enough of the route to draw the task's compact diagram (TaskDiagram) in
   * the comp's task list: a trimmed XCTask carrying turnpoint coordinates,
   * radii and types plus the start direction and goal type. Null when no
   * route is set. May be absent from responses cached before it existed.
   */
  route?: XCTask | null;
  /** A pilot's track has been submitted. Absent from an older response. */
  has_tracks?: boolean;
  /** How far the flights went, [south, west, north, east] in degrees. Null
   * until the task's tracks have first been drawn. */
  reach?: [number, number, number, number] | null;
  /** Of the pilots in the task's classes, how many flew (a track or a manual
   * flight), did not fly or were absent; the rest have not been heard from.
   * Null with no pilot in its classes, and absent from an older response. */
  turnout?: { pilots: number; flew: number; dnf: number; absent: number } | null;
}

/** The organiser's mark on a task's scores (comp/ScoresMark.tsx). */
export interface ScoresMarkData {
  status: "provisional" | "official";
  /** ISO instant the scores were given this status. */
  marked_at: string;
  /** ISO instant, or null for no time set. Provisional only. */
  complaints_close_at: string | null;
}

export interface TaskDetailData {
  task_id: string;
  comp_id: string;
  name: string;
  task_date: string;
  creation_date: string;
  xctsk: XCTask | null;
  /** Stopped tasks (S7F §13.4): the recorded stop announcement time (ISO
   * UTC), or null when the task ran to completion. */
  stop_announcement_time: string | null;
  /** The organizer's free-text account of the day's conditions. Public to
   * read, comp-admin writable. Empty string when unset — never null, so no
   * caller has to distinguish "no notes" from "not loaded". */
  weather_notes: string;
  /** The organiser has closed THIS task for submissions (migration 0028).
   * Distinct from the comp's close_date, which closes everything. Organisers
   * can still upload; everyone else is refused. */
  submissions_closed: boolean;
  /** Scored, and never counted towards the competition (comp/PracticeDay.tsx).
   * Absent from an older worker's answer: read it as false. */
  practice?: boolean;
  /** Called off: listed with its route and tracks, scored for nobody
   * (comp/CancelledTask.tsx). Absent from an older worker's answer: read it as
   * false. */
  cancelled?: boolean;
  /** Provisional or official; null with no mark. Absent from an older worker's
   * answer: read it as null. */
  scores_mark?: ScoresMarkData | null;
  pilot_classes: string[];
  track_count: number;
}

export interface TrackInfo {
  task_track_id: string;
  comp_pilot_id: string;
  pilot_name: string;
  igc_pilot_name: string | null;
  pilot_class: string;
  uploaded_at: string;
  file_size: number;
  penalty_points: number;
  /** Percent of the task score (S7F §13.5, #265); negative is a bonus.
   * Absent from an older worker: read it as 0. */
  penalty_percent?: number;
  penalty_reason: string | null;
  uploaded_by_name: string | null;
  /** True when the uploader is someone other than the pilot the track belongs to. */
  uploaded_on_behalf: boolean;
  /** False when superseded (DNF/Absent/Present or a manual flight) — retained,
   * not scored, restorable (issue #306). */
  active: boolean;
  /** An organiser ruled this track scored despite a failed data-quality
   * check (FAI S7A §4.4.6). Absent from an older worker: read it as false. */
  quality_override?: boolean;
  /** The tracks this one replaced in the last 30 days, most recently replaced
   * first. Sent to organisers only. */
  earlier_tracks?: EarlierTrack[];
}

/** A track that was replaced, and is kept for 30 days to be put back. */
export interface EarlierTrack {
  version_id: string;
  uploaded_at: string;
  uploaded_by_name: string | null;
  file_size: number;
  replaced_at: string;
  kept_until: string;
}

/**
 * A manual flight report for a track-less pilot (issue #306) —
 * GET /api/comp/:comp_id/task/:task_id/manual-flight. `computed_distance`
 * is the engine's made-good in metres.
 */
export interface ManualFlightEntry {
  task_manual_flight_id: string;
  comp_pilot_id: string;
  pilot_name?: string;
  last_reached_tp_index: number;
  landing_lat: number;
  landing_lon: number;
  made_goal: boolean;
  duration_seconds: number | null;
  computed_distance: number;
  active: boolean;
  set_by_name: string;
  set_at: string;
}

export interface PilotScoreEntry {
  rank: number;
  comp_pilot_id: string;
  pilot_name: string;
  made_goal: boolean;
  reached_ess: boolean;
  flown_distance: number;
  speed_section_time: number | null;
  distance_points: number;
  distance_linear_points: number;
  distance_difficulty_points: number;
  time_points: number;
  leading_points: number;
  arrival_points: number;
  penalty_points: number;
  /** Percent of the score, before the points (S7F §13.5, #265); negative is
   * a bonus. Absent from a body stored before it: read it as 0. */
  penalty_percent?: number;
  /** The score the percentage was taken from; null with no percentage. */
  penalty_percent_of?: number | null;
  penalty_reason: string | null;
  total_score: number;
  /** Seconds started before the first start gate (S7F §13.3), when early. */
  early_start_seconds?: number | null;
  /** How the early start reshaped the score. */
  early_start_outcome?: "pg_launch_to_sss" | "hg_penalty" | "hg_min_distance" | null;
  /** Automatic jump-the-gun penalty points deducted (HG early starts). */
  jump_the_gun_penalty?: number | null;
  /** Stopped tasks (S7F §13.4.6): altitude-bonus metres folded into
   * flown_distance for a pilot still flying at the stop. */
  stopped_altitude_bonus?: number | null;
  /** Elevated Goal tasks (S7F 2026 §13.1): the GoalAltitudeFactor (< 1) a
   * goal pilot's time points were multiplied by for crossing below the
   * goal's elevation, and the time points before it. Null otherwise. */
  goal_altitude_factor?: number | null;
  time_points_before_goal_altitude?: number | null;
  /** The pilot's leading coefficient (S7F §13.4), lower is better — the sole
   * input to leading points. Null when leading isn't scored; absent on
   * payloads cached before it was published. */
  leading_coefficient?: number | null;
  /** Position in the ESS arrival order (1-based) — with the ESS field size,
   * the whole input to the §13.5 arrival formula. Null when arrival isn't
   * scored or the pilot never reached ESS; absent on older payloads. */
  arrival_position?: number | null;
  /** When the pilot reached ESS (epoch ms). What the arrival order sorts by:
   * wall-clock time, not speed. */
  ess_time_ms?: number | null;
  /** Set when a HARD data-quality check withheld this pilot's tracklog from
   * scoring: they hold a place in the scores at 0 rather than vanishing.
   * Null/absent for every normally-scored pilot. `overrulable` is false when
   * no ruling can score the track (a file that holds no flight); absent on a
   * body stored before it was published, read as true. */
  track_excluded?: { reasons: string[]; overrulable?: boolean } | null;
  /**
   * Open distance only: where the scored line ends (the furthest fix, or a
   * manual flight's landing point). Null for a pilot who never left the
   * take-off cylinder; absent on a GAP score and on a body stored before the
   * field existed, so every reader must do without it.
   */
  furthest_point?: { latitude: number; longitude: number } | null;
}

/** The numbers behind a class's validity factors and weight split — see the
 * API's ClassValidityInputs. Absent for open distance and on payloads cached
 * before it existed, so every consumer must degrade without it. */
export interface ClassValidityInputs {
  num_present: number;
  num_flying: number;
  num_in_goal: number;
  num_reached_ess: number;
  best_distance: number;
  best_time: number | null;
  goal_ratio: number;
  task_distance: number;
  mean_distance_over_minimum: number;
  weights: { distance: number; time: number; leading: number; arrival: number };
}

/**
 * The §12.3.1 leading clock the class's coefficients were measured against —
 * see the API's ClassLeadingTimes. `max_time_ms` is where a landed-out
 * pilot's leading graph ends, and it is the whole field's number, not the
 * pilot's: min(max(last land-out, last ESS), deadline).
 */
export interface ClassLeadingTimes {
  first_start_ms: number;
  last_ess_ms: number | null;
  last_outlanding_ms: number | null;
  deadline_ms: number | null;
  stop_time_ms: number | null;
  max_time_ms: number;
  max_time_source: "last_outlanding" | "last_ess" | "deadline" | "stop" | "fallback";
}

/** Whole-class stopped-task outcome (S7F §13.4) — see the API's ClassStoppedInfo. */
export interface ClassStoppedInfo {
  stop_time_ms: number;
  scored_window_seconds: number | null;
  minimum_run_seconds: number;
  requirement_met: boolean;
  stopped_validity: number;
  time_points_reduction: number;
  num_landed_before_stop: number;
}

export interface ClassScore {
  pilot_class: string;
  task_validity: {
    launch: number;
    distance: number;
    time: number;
    /** Stopped-task validity (S7F §13.4.3), present when the task was stopped. */
    stopped?: number;
    task: number;
  };
  available_points: {
    distance: number;
    time: number;
    leading: number;
    arrival: number;
    total: number;
  };
  pilots: PilotScoreEntry[];
  /**
   * Which edition of the FAI Sporting Code S7F scored this class
   * ("s7f-2026"). Absent on payloads cached before the field was published
   * — degrade the badge to plain "FAI S7F" there, never guess an edition.
   */
  rules_edition?: "s7f-2026";
  /** The numbers behind `task_validity` and the available-points split. */
  validity_inputs?: ClassValidityInputs;
  /**
   * The fully-resolved GAP parameters this class was actually scored with —
   * comp settings AND the task's own overrides (migration 0021), merged as
   * the scorer merged them, with "auto" nominal distance resolved. Prefer
   * this over re-deriving params from the comp record: on an imported
   * AirScore comp the two genuinely differ per task. Absent for open
   * distance and on payloads cached before it was published.
   */
  gap_params?: GAPParameters;
  /**
   * The §12.3.1 leading clock, when the class scored leading points: where a
   * landed-out pilot's graph was carried to, and which field time decided it.
   */
  leading_times?: ClassLeadingTimes;
  /** Present when the task was scored as stopped (S7F §13.4). */
  stopped?: ClassStoppedInfo;
}

/**
 * The officially published results for a task (issue #603), riding on the
 * task score response when the AirScore importer recorded them. These are
 * NEVER GlideComp scores: display-only, unexplained, and absent for every
 * GlideComp-native comp — every consumer must render nothing without them.
 */
export interface OfficialResultsData {
  /** Where the official record was published ("AirScore"). */
  source: string;
  /** The source's own comp scores page (one per pilot class), when known. */
  comp_url: string | null;
  /** The source's own task scores page — the published record itself. */
  task_url: string | null;
  /** comp_pilot_id (sqid, matching the score entries) → published standing. */
  ranks: Record<string, { rank: number; total: number }>;
}

export interface TaskScoreData {
  task_id: string;
  comp_id: string;
  task_date: string;
  scoring_format: ScoringFormat;
  class_scores: ClassScore[];
  /** ISO timestamp of when these scores were computed (stale-first store). */
  computed_at: string;
  /** True when newer inputs exist and a re-score is in flight or pending. */
  stale: boolean;
  /**
   * The scoring engine generation that computed this body, as 12 hex digits
   * (the head of SCORING_SOURCE_FINGERPRINT, docs/scoring-version.md). Read
   * from the stored row, so a stale body names the engine that wrote it.
   * Absent from a server older than the field.
   */
  engine_generation?: string;
  /** The officially published record beside the rescored one (issue #603). */
  official_results?: OfficialResultsData | null;
  /** The organiser's mark, and the classes whose places or points have changed
   * since the scores were made official. Null with no mark, and absent from an
   * older worker's answer. */
  scores_mark?: (ScoresMarkData & { changed_classes: string[] }) | null;
}

/** One endpoint of the scored open-distance line, with fix time/altitude.
 * time_ms / altitude are null for a manual flight (no tracklog). */
export interface OpenDistanceAnchorPointData {
  latitude: number;
  longitude: number;
  time_ms: number | null;
  altitude: number | null;
}

/**
 * Per-pilot scoring transparency from
 * GET /api/comp/:comp_id/task/:task_id/pilot/:comp_pilot_id/analysis —
 * the input to the score-details explanation, computed server-side by the
 * same engine code the scorer runs (no tracklog download needed).
 */
export interface PilotAnalysisData {
  comp_pilot_id: string;
  scoring_format: ScoringFormat;
  turnpoint_result: TurnpointSequenceResultJSON | null;
  open_distance: {
    distance: number;
    origin: OpenDistanceAnchorPointData | null;
    furthest: OpenDistanceAnchorPointData | null;
  } | null;
  /** Manual flight geometry for a track-less pilot (issue #306); indices in
   * the scoring (distance-origin-trimmed) frame. Null for tracked pilots. */
  manual_flight: {
    last_reached_tp_index: number;
    landing: { lat: number; lon: number };
    made_good: number;
    distance_to_goal: number;
    made_goal: boolean;
    route_to_goal: Array<{ lat: number; lon: number }>;
  } | null;
  /** What the engine's altitude plausibility pass repaired in this pilot's
   * track — disclosed on the score-details page. Null for manual flights;
   * may be absent in payloads cached before the field existed. */
  altitude_cleaning?: AltitudeCleaningData | null;
  /** What the data-quality checks made of this tracklog. Findings empty when
   * clean. Null for manual flights; may be absent in payloads cached before
   * the field existed. */
  track_quality?: TrackQualityData | null;
}

/** Wire shape of the engine's TrackQualityReport (track-quality.ts). */
export interface TrackQualityData {
  hardFailed: boolean;
  findings: Array<{
    id: string;
    severity: "hard" | "soft";
    title: string;
    /** The reader's sentence, rendered server-side so SSR and the client
     * agree byte for byte. */
    detail: string;
  }>;
}

/** Wire shape of the engine's AltitudeCleaningReport. */
export interface AltitudeCleaningData {
  totalFixCount: number;
  repairedFixCount: number;
  crossChecked: boolean;
  ranges: Array<{
    startIndex: number;
    endIndex: number;
    startTimeMs: number;
    endTimeMs: number;
    fixCount: number;
    maxCorrectionMeters: number;
    method: "cross-channel" | "rate";
  }>;
}

export interface AuditEntry {
  audit_id: number;
  timestamp: string;
  actor_name: string;
  subject_type: "comp" | "task" | "pilot" | "track";
  subject_id: string | null;
  subject_name: string | null;
  description: string;
}

export interface AuditResponse {
  entries: AuditEntry[];
  has_more: boolean;
  next_before: number | null;
}

export interface PilotStatusEntry {
  task_pilot_status_id: string;
  task_id: string;
  comp_pilot_id: string;
  pilot_name: string;
  status_key: string;
  status_label: string;
  note: string | null;
  set_by_name: string;
  set_at: string;
}

/** Minimal pilot shape used by the roll call and behalf-upload dropdowns. */
export interface PilotListEntry {
  comp_pilot_id: string;
  name: string;
  linked_email: string | null;
  pilot_class: string;
}

/** GET /api/comp — one row of the public competitions list. */
export interface CompListEntry {
  comp_id: string;
  name: string;
  category: string;
  creation_date: string;
  pilot_classes: string[];
  scoring_format?: string;
  is_admin: boolean;
  test: boolean;
  /** The key to the admin's own hidden comps; null otherwise. See
   * CompDetailData.share_key. */
  share_key?: string | null;
  first_task_date: string | null;
  last_task_date: string | null;
  /** Comp-local IANA zone, when set (see CompDetailData.timezone). */
  timezone?: string | null;
  /** Last day submissions are accepted (YYYY-MM-DD), when set. */
  close_date?: string | null;
}

/** GET /api/comp/:id/scores — whole-comp scores (see CompScoresSection). */
export interface CompScores {
  comp_id: string;
  tasks: TaskInfo[];
  class_scores: CompClassScore[];
  computed_at: string | null;
  stale: boolean;
  /** Series-scoring method the scores were computed with (migration 0022). */
  series_scoring: "total" | "ftv";
  /** FTV comps only: the resolved discard fraction used (0<f<1). */
  ftv_factor?: number | null;
  /** As CompDetailData.team_best_count. Absent from an older worker: every pilot counts. */
  team_best_count?: number | null;
}

export { fetchWithRetry } from "../lib/retry";
export { isPastCloseDate } from "../lib/format";

export async function compressIgc(file: File): Promise<ArrayBuffer> {
  const stream = file.stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

