/**
 * The decisions the submit-track flow makes before anyone types anything.
 *
 * Which task is probably the right one, what kind of identifier somebody just
 * typed, which endpoint a submission goes to, and which step a given failure
 * sends them back to. All of it is DOM-free so it can be tested directly
 * (web/frontend's submit-track.test.ts) rather than through a rendered form —
 * and so the same rules hold on the /submit page and its compact dialog on a
 * task page.
 */
import { CloudUploadIcon } from "lucide-react";
import type { BarPrimaryLink } from "@/react/rac/page-bar";
import type { SubmitResponse } from "@/react/rac/form";
import {
  formatAltitude,
  formatDistance,
  type FlightSummaryWire,
  type UnitPreferences,
} from "@glidecomp/engine";
import { countOf } from "../lib/format";
import { unscoredReason, type Unscored } from "./cancelled-words";

/** How the submitter names themselves. Mirrors the worker's kind union. */
export type IdentifierKind =
  | "email"
  | "civl_id"
  | "safa_id"
  | "ushpa_id"
  | "bhpa_id"
  | "dhv_id"
  | "ffvl_id"
  | "fai_id";

/**
 * Email first, deliberately. Every other kind is on the public roster
 * (`GET /api/comp/:comp_id/pilot` returns them), so email is the only one that
 * is not simply readable by anyone — which makes it the strongest thing a
 * pilot can name themselves with.
 */
export const IDENTIFIER_KINDS: { value: IdentifierKind; label: string }[] = [
  { value: "email", label: "Email address" },
  { value: "civl_id", label: "CIVL ID" },
  { value: "safa_id", label: "SAFA ID" },
  { value: "ushpa_id", label: "USHPA ID" },
  { value: "bhpa_id", label: "BHPA ID" },
  { value: "dhv_id", label: "DHV ID" },
  { value: "ffvl_id", label: "FFVL ID" },
  { value: "fai_id", label: "FAI ID" },
];

export interface OpenTask {
  task_id: string;
  name: string;
  task_date: string;
  pilot_classes: string[];
  has_xctsk: boolean;
  /** Called off. Absent from an older worker's answer: read it as false. */
  cancelled?: boolean;
}

export interface OpenComp {
  comp_id: string;
  name: string;
  category: string;
  timezone: string | null;
  close_date: string | null;
  suggested_task_id: string;
  tasks: OpenTask[];
}

export interface OpenCompsResponse {
  generated_at: string;
  window: { from: string; to: string; today: string };
  comps: OpenComp[];
}

/**
 * The pilot classes a task is for, minus any the task's own name already says.
 *
 * Most organisers name the class into the task ("Task 1 (Open)"), and repeating
 * it turns the picker into "Task 1 (Open) · open". But a task named "Boosfy" is
 * a class the pilot cannot see, and picking the wrong one files their track
 * against a field they did not fly in. So: say it only when the name doesn't.
 *
 * Returns null when there is nothing to add.
 */
export function unnamedClasses(
  taskName: string,
  pilotClasses: string[] | undefined
): string | null {
  if (!pilotClasses || pilotClasses.length === 0) return null;
  const name = taskName.toLowerCase();
  const missing = pilotClasses.filter((c) => !name.includes(c.toLowerCase()));
  return missing.length === 0 ? null : missing.join(", ");
}

/**
 * The two caps the server actually enforces, in
 * `web/workers/competition-api/src/igc-validation.ts`: the gzip body it
 * receives, and the IGC text that comes out of it.
 *
 * BOTH have to be checked here, and the second is the one that matters. An IGC
 * compresses roughly eight to one, so a tracklog big enough to breach the
 * compressed cap barely exists — but 3 MB of raw IGC is an ordinary
 * all-day flight logged at 1 Hz, it gzips to about 350 KB, and it is refused
 * by the DECOMPRESSED cap. Checking only the compressed size therefore looks
 * correct, passes every file anyone tries, and still hands the pilot a bare
 * 400 for the one case that happens.
 */
export const MAX_COMPRESSED_BYTES = 1024 * 1024;
export const MAX_DECOMPRESSED_BYTES = 2 * 1024 * 1024;

export const NOT_AN_IGC_MESSAGE = "That is not an IGC file.";

/**
 * The browser could not read or compress the chosen file — moved, deleted, or
 * a browser with no CompressionStream. It happened before anything was sent,
 * so it is not a dropped connection, and must not be said as one.
 */
export const UNREADABLE_FILE_MESSAGE = "Could not read that file. Choose it again, then try again.";

/**
 * Why the server will refuse this file on size alone, or null if it will not.
 *
 * Say the number, and say what to do about it: "too large" with no limit and
 * no remedy is the same dead end as the 400 it replaced.
 */
export function tooLargeReason(
  rawBytes: number,
  compressedBytes: number
): string | null {
  if (rawBytes > MAX_DECOMPRESSED_BYTES) {
    return "That tracklog is over the 2 MB limit. Trim it to the flight itself — most loggers record for hours either side — and try again.";
  }
  if (compressedBytes > MAX_COMPRESSED_BYTES) {
    return "That file is too big to accept, even compressed. Trim the tracklog to the flight and try again.";
  }
  return null;
}

export interface TrackQualityWire {
  hard_failed: boolean;
  findings: { id: string; severity: string; title: string; detail: string }[];
}

/**
 * What to say once an upload has been accepted.
 *
 * A stored track is not the same as a scored one: a wrong-place file (and a
 * wrong-day one from before the server refused them) is kept, audited and then WITHHELD from scoring
 * (docs/track-quality.md). Announcing a bare "Track uploaded" over the top of
 * that tells the uploader the opposite of what happened, and on the admin grid
 * it is worse — the pilot whose track it is never sees this screen, so the one
 * person who could notice has been told everything is fine.
 *
 * `tone` is "warning" for anything the uploader should look at, so the message
 * does not arrive dressed as a success.
 */
export function describeUploadOutcome(
  pilotName: string,
  replaced: boolean,
  quality: TrackQualityWire | null | undefined
): { tone: "success" | "warning"; message: string } {
  const what = replaced ? "Track replaced" : "Track uploaded";
  const findings = quality?.findings ?? [];

  if (quality?.hard_failed) {
    const why = findings[0]?.title;
    return {
      tone: "warning",
      message: `${what} for ${pilotName}, but it will not be scored${why ? `: ${why.toLowerCase()}` : ""}`,
    };
  }
  if (findings.length > 0) {
    return {
      tone: "warning",
      message: `${what} for ${pilotName} — needs checking: ${findings[0].title.toLowerCase()}`,
    };
  }
  return { tone: "success", message: `${what} for ${pilotName}` };
}

/**
 * What a task a LINK named is called, when it is not in the list of open
 * competitions: a poster outlives that list. The caller's own name for it,
 * else the name looked up for a task that arrived as a bare id, with the
 * class the name leaves out — the last chance to notice the wrong field.
 *
 * Null until a name is known. The form then says "Selected task", and only
 * then: a URL off a poster names a task the pilot has to be able to check.
 */
export function linkedTaskLabel(
  prefill: { taskName?: string } | undefined,
  linked?: { taskName: string | null; pilotClasses?: string[] } | null
): string | null {
  const name = prefill?.taskName ?? linked?.taskName ?? null;
  if (!name) return null;
  const extra = unnamedClasses(name, linked?.pilotClasses);
  return extra ? `${name} (${extra})` : name;
}


/** What the pilot last submitted, remembered so day two costs no typing. */
export interface LastSubmission {
  compId: string;
  taskId: string;
  identifierKind: IdentifierKind;
  identifierValue: string;
}

export const LAST_SUBMISSION_KEY = "glidecomp:last-submit";

/**
 * Read what the pilot last submitted.
 *
 * Convenience only, never proof of identity — the worker re-checks the
 * identifier against the roster on every submission regardless of what was in
 * here. Anything malformed is treated as nothing.
 */
export function readLastSubmission(
  storage: { getItem(key: string): string | null } | undefined
): LastSubmission | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(LAST_SUBMISSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastSubmission>;
    if (
      typeof parsed.compId !== "string" ||
      typeof parsed.taskId !== "string" ||
      typeof parsed.identifierValue !== "string" ||
      !IDENTIFIER_KINDS.some((k) => k.value === parsed.identifierKind)
    ) {
      return null;
    }
    return parsed as LastSubmission;
  } catch {
    return null;
  }
}

export function writeLastSubmission(
  storage: { setItem(key: string, value: string): void } | undefined,
  value: LastSubmission
): void {
  try {
    storage?.setItem(LAST_SUBMISSION_KEY, JSON.stringify(value));
  } catch {
    // Private browsing, a full quota — none of it is worth failing an upload.
  }
}

/**
 * Guess which kind of identifier a string is, so somebody who ignores the
 * dropdown and types straight into the field still gets matched.
 *
 * Only two guesses are safe: an `@` means an email address, and an all-digit
 * value means a CIVL ID (the only kind that is numeric in practice). Anything
 * else keeps whatever the pilot chose, because guessing between six national
 * bodies from a string like "A-4821" would be a coin toss dressed up as help.
 */
export function inferIdentifierKind(
  value: string,
  current: IdentifierKind
): IdentifierKind {
  const trimmed = value.trim();
  if (trimmed === "") return current;
  if (trimmed.includes("@")) return "email";
  if (/^\d{3,}$/.test(trimmed) && current === "email") return "civl_id";
  return current;
}

export interface TaskChoice {
  compId: string;
  taskId: string;
}

/**
 * The task the pilot most likely means, in order of how strong the evidence is:
 *
 *   1. what the URL asked for — somebody followed a link or a QR code;
 *   2. where they submitted last, if that comp is still open — a pilot at a
 *      six-day comp submits to the same comp every evening;
 *   3. the comp whose task is nearest today, and that comp's own suggestion.
 *
 * Returns null when there is nothing to go on, which is a real state: the
 * picker shows the list and asks.
 */
export function pickDefaultTask(
  comps: OpenComp[],
  opts: {
    fromUrl?: { compId?: string | null; taskId?: string | null };
    last?: LastSubmission | null;
  } = {}
): TaskChoice | null {
  const { fromUrl, last } = opts;

  if (fromUrl?.compId && fromUrl?.taskId) {
    return { compId: fromUrl.compId, taskId: fromUrl.taskId };
  }

  const findComp = (compId: string) => comps.find((c) => c.comp_id === compId);

  // A comp named in the URL but no task: fall through to that comp's own pick.
  if (fromUrl?.compId) {
    const comp = findComp(fromUrl.compId);
    if (comp) return { compId: comp.comp_id, taskId: comp.suggested_task_id };
    return null;
  }

  if (last) {
    const comp = findComp(last.compId);
    if (comp) {
      // Prefer the exact task if it is still listed, else the comp's own
      // suggestion — the pilot has moved on to the next day's task.
      const stillThere = comp.tasks.some((t) => t.task_id === last.taskId);
      return {
        compId: comp.comp_id,
        taskId: stillThere ? last.taskId : comp.suggested_task_id,
      };
    }
  }

  const first = comps[0];
  if (!first) return null;
  return { compId: first.comp_id, taskId: first.suggested_task_id };
}

/** The steps of the flow, in the order they are asked. */
export type SubmitStep = "task" | "identity" | "file";

/** Every failure code the worker can answer a submission with. */
export type SubmitErrorCode =
  | "bad_identifier"
  | "anonymous_not_permitted"
  | "registration_closed"
  /** Not on the roster, and the competition holds as many pilots as it can. */
  | "comp_full"
  | "comp_closed"
  | "comp_not_found"
  | "task_not_found"
  | "no_pilot_match"
  | "ambiguous_pilot_match"
  | "invalid_file"
  /** The logger that proposed the pilot no longer points at them, or the file
   *  is not that logger's. The repair is to say who the track is for. */
  | "logger_mismatch"
  | "task_pilot_limit"
  | "rate_limited"
  /** Two days after a task, a track for it takes a sign-in. */
  | "anonymous_too_late"
  /** And one for another pilot takes that pilot, or an organiser. */
  | "others_too_late"
  /** Somebody else entered this pilot's result, and an organiser has not
   *  confirmed that the account is the pilot's. */
  | "link_not_confirmed"
  /** The track on file is not one a submission without signing in may replace. */
  | "replace_needs_sign_in"
  /** The file has no flight in it, and the track on file has one. */
  | "no_flight_in_file"
  /** Replaced tracks are kept, so there is a limit to how many. */
  | "replaced_too_often"
  /** The organiser closed this one task (migration 0028). */
  | "submissions_closed"
  /** The task's day has not come: nobody has flown it yet. */
  | "task_not_started"
  /** The file was not flown on this task's day. Nobody may file it there:
   *  the repair is the task of the day it was flown. */
  | "wrong_day"
  /** The file's header names no day, so it can be shown to belong to none. */
  | "no_flight_date"
  /** The same file is already another task's track in this competition. */
  | "on_another_task"
  /** The server will not guess which registration a signed-in pilot is. The
   *  form normally settles this before a file is chosen, so this arrives only
   *  from a stale bundle — but it must still be repairable in place. */
  | "identity_ambiguous"
  /** The registration they named cannot be theirs. */
  | "claim_rejected";

export interface Organiser {
  name: string;
  email: string;
}

/** A registration the pilot might be. */
export interface RegistrationCandidate {
  comp_pilot_id: string;
  registered_pilot_name: string;
  pilot_class: string;
  /** "j***@example.com" — often how somebody recognises their own old address. */
  notify_email_masked: string | null;
  /** The entry the chosen file's logger last flew for. It is listed first and
   *  says so; it is never selected for the pilot. */
  logger_match?: true;
}

/**
 * What `POST /api/comp/:comp_id/registration/resolve` answers.
 *
 * `choose` is the interesting one: the comp has registrations nobody has
 * claimed, so the server will not guess which (if any) is this pilot. Asking
 * here — before a file is chosen — is what keeps that refusal from ever
 * interrupting an upload.
 */
export type RegistrationState =
  | {
      state: "linked";
      comp_pilot: {
        comp_pilot_id: string;
        registered_pilot_name: string;
        pilot_class: string;
      };
    }
  | {
      state: "choose";
      matched_by?: IdentifierKind;
      may_register: boolean;
      candidates: RegistrationCandidate[];
    }
  /** `full`: the competition has as many pilots as one can hold. */
  | { state: "new"; may_register: boolean; full?: true; candidates: [] };

/** The header value meaning "none of these — register me as a new pilot". */
export const NEW_PILOT_SENTINEL = "new-pilot";

/**
 * Who a submission is for, as the submitter answered it. It decides the
 * endpoint (docs/track-submission.md, "Which endpoint"):
 *
 * - `self` — signed in, for themselves. `registration` is their answer to
 *   "which registration are you?" (a comp_pilot id, or NEW_PILOT_SENTINEL),
 *   and is sent only when they gave one: otherwise the server resolves them
 *   itself, and refuses to guess (409 identity_ambiguous) when it cannot.
 * - `on-behalf` — signed in, for a pilot named from the roster.
 * - `anonymous` — no session; the identifier is matched against the roster.
 * - `anonymous-logger` — no session; the file's own logger named the pilot,
 *   and the submitter confirmed the name they were shown. Both are sent: the
 *   server files nothing unless the logger still points at that pilot.
 */
export type SubmitAs =
  | { kind: "self"; registration?: string | null }
  | { kind: "on-behalf"; compPilotId: string }
  | {
      kind: "anonymous";
      identifierKind: IdentifierKind;
      identifierValue: string;
    }
  | { kind: "anonymous-logger"; loggerId: string; compPilotId: string };

/**
 * The route and headers a submission goes to, decided in one place. The body is always the gzipped IGC.
 *
 * The anonymous identifier travels in headers, never the query string: it can
 * be an email address, and query strings land in access logs.
 */
export function submissionRequest(
  compId: string,
  taskId: string,
  as: SubmitAs
): { path: string; headers: Record<string, string> } {
  const base = `/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}/igc`;
  switch (as.kind) {
    case "self":
      return {
        path: base,
        headers: as.registration ? { "x-comp-pilot": as.registration } : {},
      };
    case "on-behalf":
      return { path: `${base}/${encodeURIComponent(as.compPilotId)}`, headers: {} };
    case "anonymous":
      return {
        path: `${base}/open-submit`,
        headers: {
          "x-pilot-ident-kind": as.identifierKind,
          "x-pilot-ident": encodeURIComponent(as.identifierValue.trim()),
        },
      };
    case "anonymous-logger":
      return {
        path: `${base}/open-submit`,
        headers: {
          "x-pilot-ident-kind": "logger_id",
          "x-pilot-ident": encodeURIComponent(as.loggerId),
          "x-comp-pilot": as.compPilotId,
        },
      };
  }
}

/** What every upload route answers when it has stored the track. */
export interface SubmitAcceptedWire {
  comp_pilot_id: string;
  pilot_name?: string | null;
  replaced?: boolean;
  /** These exact bytes were already this pilot's track: nothing changed. */
  duplicate?: boolean;
  /** False for a task with no route: nothing scores the track. Absent from an
   * older worker's answer: read it as true. */
  task_has_route?: boolean;
  /** The task was cancelled: nothing scores the track. Absent from an older
   * worker's answer: read it as false. */
  task_cancelled?: boolean;
  flight_summary?: FlightSummaryWire | null;
  track_quality?: TrackQualityWire | null;
  notified?: { emailed: boolean; reason?: string; masked_to?: string };
  /** The file's logger last flew for another pilot of this competition. */
  logger_last_flew_for?: { comp_pilot_id: string; name: string };
}

/** One accepted track, as the receipt shows it. */
export interface SubmitTrackResult {
  compId: string;
  taskId: string;
  compPilotId: string;
  compName: string | null;
  taskName: string | null;
  pilotName: string | null;
  replaced: boolean;
  /** These exact bytes were already this pilot's track: nothing changed. */
  duplicate: boolean;
  /** Why there is a flight to see and no score card: the task has no route,
   * or was cancelled. Null when the track is scored. */
  unscored: Unscored | null;
  /** The file's logger last flew for this other pilot of the competition. */
  loggerLastFlewFor: string | null;
  flightSummary: FlightSummaryWire | null;
  trackQuality: TrackQualityWire;
  notified?: { emailed: boolean; reason?: string; masked_to?: string };
  timezone: string | null;
}

/**
 * The receipt for an accepted upload: the server's answer, with the names the
 * form knew when the track was sent. One reading for a track sent now and for
 * one kept and sent later (src/outbox.ts), so the two receipts cannot differ.
 */
export function resultFromAccepted(
  data: SubmitAcceptedWire,
  about: {
    compId: string;
    taskId: string;
    compName: string | null;
    taskName: string | null;
    timezone: string | null;
    /** The submitter's own name, for an answer that names no pilot. */
    submitterName?: string | null;
  }
): SubmitTrackResult {
  return {
    compId: about.compId,
    taskId: about.taskId,
    compPilotId: data.comp_pilot_id,
    compName: about.compName,
    taskName: about.taskName,
    pilotName: data.pilot_name ?? about.submitterName ?? null,
    replaced: !!data.replaced,
    duplicate: !!data.duplicate,
    unscored: unscoredReason(data.task_has_route !== false, data.task_cancelled),
    loggerLastFlewFor: data.logger_last_flew_for?.name ?? null,
    flightSummary: data.flight_summary ?? null,
    trackQuality: data.track_quality ?? { hard_failed: false, findings: [] },
    notified: data.notified,
    timezone: about.timezone,
  };
}

/** The sentence for a refusal whose body said nothing a person could read. */
export const SUBMIT_REFUSED_MESSAGE = "We could not accept that track.";

/**
 * A refusal's response, read once: what it says, and the response again,
 * still readable, for the kit form to place (rac/form.tsx reads it a second
 * time).
 */
export async function readRefusalBody(
  res: SubmitResponse
): Promise<{ failure: SubmitError; again: SubmitResponse }> {
  const text = await res.text().catch(() => "");
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // Not JSON: a refusal with no words of its own.
  }
  return {
    failure: submitErrorFrom(body),
    again: {
      ok: false,
      status: res.status,
      text: async () => text,
      json: async () => JSON.parse(text) as unknown,
    },
  };
}

/**
 * A refusal's body as the flow reads it. Guarded: a body that is not JSON, or
 * says nothing, still becomes a sentence rather than being reported as a
 * network error — which is what hid the real message before.
 */
export function submitErrorFrom(body: unknown): SubmitError {
  const parsed =
    body && typeof body === "object" ? (body as Partial<SubmitError>) : {};
  return { ...parsed, error: parsed.error || SUBMIT_REFUSED_MESSAGE };
}

/**
 * Pull the pilot's name out of an IGC header (HFPLTPILOTINCHARGE / HOPLT…).
 * Returns null for missing or placeholder values ("not set", "unknown").
 */
export function igcPilotNameFromText(text: string): string | null {
  const m = text.match(/^H[FOP]PLT[^:\r\n]*:[ \t]*(.+?)[ \t]*\r?$/im);
  const name = m?.[1]?.trim();
  if (!name || /^(not[ _-]?set|unknown|pilot)$/i.test(name)) return null;
  return name;
}

/**
 * Whether a file is an IGC tracklog, by its name or, failing that, its
 * content.
 *
 * The name is enough when there is one — the website checks nothing else. A
 * file shared from another app may arrive without one (an Android content
 * URI often names nothing readable), so the content decides then: an IGC file
 * opens with its A record (the logger's manufacturer) and carries B records
 * (fixes). The server validates the file properly either way; this only stops
 * a photo being queued as a track.
 */
export function looksLikeIgc(name: string | null, text: string): boolean {
  if (name && /\.igc$/i.test(name.trim())) return true;
  const first = text.trimStart().slice(0, 1);
  return first === "A" && /^B\d{6}/m.test(text);
}

export interface SubmitError {
  error: string;
  code?: SubmitErrorCode;
  /** The form field that can fix it ({@link SUBMIT_FIELD}), when one can. */
  field?: string;
  comp?: { comp_id: string; name: string };
  organisers?: Organiser[];
  identifier_label?: string;
  close_date?: string | null;
  match_count?: number;
  retry_after_seconds?: number;
  /** On `no_pilot_match`: the comp has open registration on. */
  may_register?: boolean;
}

/**
 * True when a pilot nobody found on the roster can put themselves on it: the
 * comp has open registration on, so a signed-in upload registers them. The
 * form then offers the sign-in where they stand, with everything they chose
 * kept (SubmitTrackRegister.tsx), rather than an error with nowhere to go.
 */
export function offersRegistration(failure: SubmitError): boolean {
  return failure.code === "no_pilot_match" && failure.may_register === true;
}

/** An ID a roster entry carries: every identifier kind but the email. */
export type RosterIdKind = Exclude<IdentifierKind, "email">;

export const ROSTER_ID_KINDS = IDENTIFIER_KINDS.filter(
  (k): k is { value: RosterIdKind; label: string } => k.value !== "email"
);

export interface RegistrationId {
  kind: RosterIdKind;
  value: string;
}

/**
 * What a pilot who registers from the submit form writes to their profile
 * (`PATCH /api/comp/pilot`), or null when there is nothing to write.
 *
 * The name is written only to an account that has none. The form asks for it
 * before anyone knows whether the address already has an account, and a
 * returning pilot's name is theirs to change in Settings, not something a
 * registration should overwrite in passing. An ID is written when typed; an
 * empty row writes nothing, so an ID the profile already holds is never
 * cleared. The first of two rows of one kind wins.
 */
export function registrationProfilePatch(
  accountName: string,
  typedName: string,
  ids: readonly RegistrationId[]
): Record<string, string> | null {
  const patch: Record<string, string> = {};
  if (accountName.trim() === "" && typedName.trim() !== "") {
    patch.name = typedName.trim();
  }
  for (const id of ids) {
    const value = id.value.trim();
    if (value !== "" && !(id.kind in patch)) patch[id.kind] = value;
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * Which step can actually fix a given failure.
 *
 * Null means no step can — the pilot has to talk to somebody, or wait — and
 * the panel says so instead of pretending a retry will help.
 */
export function repairStepFor(code: SubmitErrorCode | undefined): SubmitStep | null {
  switch (code) {
    case "bad_identifier":
    case "no_pilot_match":
    case "logger_mismatch":
    case "identity_ambiguous":
    case "claim_rejected":
      return "identity";
    case "invalid_file":
    case "no_flight_date":
    case "no_flight_in_file":
    case "on_another_task":
      return "file";
    case "comp_not_found":
    case "task_not_found":
    // Picking a different task is a real repair here: the pilot may well have
    // meant yesterday's, which is probably still open.
    case "submissions_closed":
    // The same repair: the pilot meant an earlier task than the one still to
    // come.
    case "task_not_started":
    // The file belongs on the task of the day it was flown.
    case "wrong_day":
      return "task";
    // An ambiguous roster, a closed comp, a comp that wants a sign-in, a full
    // task, a spent budget: none of these are repairable by trying again.
    default:
      return null;
  }
}

/**
 * The form's field names, one per step's answer. The upload routes send the
 * same names as `field` (`SUBMIT_FIELD` in competition-api's
 * submission-gate.ts), and the kit form shows a refusal under the field it
 * names, focused.
 */
export const SUBMIT_FIELD = {
  task: "task",
  /** What an anonymous pilot typed to be found on the roster. */
  identifier: "identifier",
  /** Which registration a signed-in pilot is. */
  registration: "registration",
  file: "file",
} as const;

/**
 * The field a failure is shown under, or null when no field can fix it and it
 * is shown beside Submit instead, with its organisers, sign-in or wait.
 *
 * The server's `field` when it sent one. Otherwise the field of the step
 * {@link repairStepFor} names — for a refusal the form makes itself, and for
 * a server from before `field`.
 */
export function refusalField(failure: SubmitError, signedIn: boolean): string | null {
  if (failure.field) return failure.field;
  switch (repairStepFor(failure.code)) {
    case "task":
      return SUBMIT_FIELD.task;
    case "file":
      return SUBMIT_FIELD.file;
    case "identity":
      return signedIn ? SUBMIT_FIELD.registration : SUBMIT_FIELD.identifier;
    default:
      return null;
  }
}

/** True when the pilot's own answer is to sign in rather than to edit a field. */
export function needsSignIn(code: SubmitErrorCode | undefined): boolean {
  return (
    code === "anonymous_not_permitted" ||
    code === "anonymous_too_late" ||
    code === "replace_needs_sign_in"
  );
}

// ---------------------------------------------------------------------------
// Formatting the summary the upload comes back with
// ---------------------------------------------------------------------------

// One definition, in the engine, shared with the server that sends it and the
// preview that works it out before anything is sent (flight-summary-wire.ts).
export type { FlightSummaryWire };

/**
 * How long a rate-limited pilot has to wait, as the tail of "Try again …".
 *
 * Returns the whole phrase, preposition included, because the units change the
 * grammar: "in about 10 minutes" but "tomorrow", not "in tomorrow". The
 * budgets are daily, so a naive minutes rendering would also say "in 1440
 * minutes", which reads as a bug rather than an answer.
 */
export function formatRetryAfter(seconds: number): string {
  if (seconds < 90) return "in a moment";
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 90) return `in about ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `in about ${countOf(hours, "hour")}`;
  return "tomorrow";
}

/** "4h 31m", "18m", "—". */
export function formatDuration(seconds: number | null): string {
  if (seconds === null || seconds <= 0) return "—";
  const total = Math.round(seconds / 60);
  const hours = Math.floor(total / 60);
  const minutes = total % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

/** Clock time in the competition's own zone, which is the one the pilot flew in. */
export function formatClockInZone(
  iso: string | null,
  timeZone: string | null
): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/**
 * The two figures on the submission receipt, in the pilot's own units.
 *
 * These used to be `formatKm` and `formatMetres`, which re-derived
 * `(metres / 1000).toFixed(1)` and `Math.round(metres)` and hard-coded "km"
 * and "m". Every other surface in the app reads the pilot's distance and
 * altitude preferences through the engine's formatters, so a pilot who had
 * chosen feet and miles was shown kilometres and metres here — on the one
 * screen that confirms what was just filed for them.
 *
 * All they add over `formatDistance`/`formatAltitude` is the em dash for a
 * figure the IGC file didn't carry.
 */
export function formatTrackDistance(
  metres: number | null,
  prefs: UnitPreferences
): string {
  if (metres === null) return "—";
  return formatDistance(metres, { decimals: 1, prefs }).withUnit;
}

export function formatTrackAltitude(
  metres: number | null,
  prefs: UnitPreferences
): string {
  if (metres === null) return "—";
  return formatAltitude(metres, { prefs }).withUnit;
}

/**
 * "Submit your track" as the bar's main action, on an open competition and on
 * its tasks: one definition, so the two pages cannot word it differently.
 */
export function submitTrackAction(to: string): BarPrimaryLink {
  return { label: "Submit your track", word: "Submit", to, icon: CloudUploadIcon };
}

/**
 * Whether two names are the same person's spelling of one name: case,
 * spacing and accents aside. Only ever decides whether to SAY something.
 */
export function sameName(a: string, b: string): boolean {
  const norm = (s: string) =>
    s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
  return norm(a) === norm(b);
}
