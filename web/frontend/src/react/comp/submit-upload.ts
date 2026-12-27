/**
 * Sending a single track file and reading what came back.
 *
 * Pure and React-free (no JSX, no state mutations) so SubmitTrackForm keeps
 * React state transitions, `flushSync` focus moves and `finally { settle() }`
 * in one readable place while the compression, size checks, request building,
 * refusal classification and outbox receipt mapping live here and are unit-tested
 * directly (submit-upload.test.ts).
 */
import { refusal, type SubmitResponse } from "@/react/rac/form";
import { postTrack, type OutboxDraft, type OutboxEvent } from "../../outbox";
import { compressIgc } from "./types";
import {
  SELF,
  stopsTheBatch,
  type FileRow,
  type LoggerPilot,
} from "./submit-files";
import {
  SUBMIT_FIELD,
  UNREADABLE_FILE_MESSAGE,
  readRefusalBody,
  refusalField,
  resultFromAccepted,
  submissionRequest,
  tooLargeReason,
  type IdentifierKind,
  type OpenComp,
  type SubmitAcceptedWire,
  type SubmitAs,
  type SubmitError,
  type SubmitTrackResult,
} from "./submit-track";

/**
 * Marker on a refusal returned when the files' own cards already say why they
 * would not go: the kit form shows no message of its own and only moves focus
 * to the first refused card (rac/form.tsx, `shownOnPage`).
 */
export const ON_THE_CARDS = "on_the_cards";

/**
 * A refusal the form makes itself, with the code the server would have sent
 * (kit `refusal()`), so it lands by the same rule: under the field that can
 * fix it, or else in the banner at the top of the page.
 */
export const ownRefusal = (error: string, code: SubmitError["code"]): SubmitResponse =>
  refusal(error, { code });

/** A refusal whose message is already shown on the file cards. */
export const shownOnCards = (reason: string): SubmitResponse =>
  refusal(reason, { [ON_THE_CARDS]: true });

/** True when a refusal body came from {@link shownOnCards}. */
export function isOnTheCards(body: unknown): boolean {
  return !!body && typeof body === "object" && ON_THE_CARDS in body;
}

/** Names and timezone carried alongside an upload request and its receipt. */
export interface SubmissionAbout {
  compId: string;
  taskId: string;
  compName: string | null;
  taskName: string | null;
  timezone: string | null;
}

/** What became of sending a single file. */
export type SingleFileOutcome =
  | { refused: SubmitResponse }
  | { accepted: SubmitTrackResult }
  | { unsent: { draft: OutboxDraft; body: ArrayBuffer } };

/**
 * Decide the `SubmitAs` union for a single file.
 *
 * Signed in: the existing authenticated routes (and with them open
 * registration and whatever on-behalf rights this pilot already has). The
 * registration answer is only sent when the pilot gave one — the server's
 * own resolution otherwise applies, and it refuses to guess rather than
 * duplicating. Signed out: the pilot the file's logger named and the
 * submitter left on screen, else what they typed.
 */
export function buildSubmissionAs({
  signedIn,
  pilot,
  chosenRegistration,
  proposal,
  loggerId,
  identifierKind,
  identifierValue,
}: {
  signedIn: boolean;
  pilot: string;
  chosenRegistration: string | null;
  proposal: Pick<LoggerPilot, "comp_pilot_id"> | null;
  loggerId: string | null | undefined;
  identifierKind: IdentifierKind;
  identifierValue: string;
}): SubmitAs {
  if (signedIn) {
    return pilot !== SELF
      ? { kind: "on-behalf", compPilotId: pilot }
      : { kind: "self", registration: chosenRegistration };
  }
  if (proposal && loggerId) {
    return { kind: "anonymous-logger", loggerId, compPilotId: proposal.comp_pilot_id };
  }
  return { kind: "anonymous", identifierKind, identifierValue };
}

/** Resolve the human-readable names and timezone for an upload or outbox draft. */
export function submissionAbout(
  comps: readonly OpenComp[],
  toComp: string,
  taskId: string,
  fallback: {
    prefillCompName?: string;
    prefillTaskName?: string;
    linkedCompName?: string | null;
    linkedTaskName?: string | null;
  } = {}
): SubmissionAbout {
  const comp = comps.find((c) => c.comp_id === toComp) ?? null;
  const task = comp?.tasks.find((t) => t.task_id === taskId) ?? null;
  return {
    compId: toComp,
    taskId,
    compName: comp?.name ?? fallback.prefillCompName ?? fallback.linkedCompName ?? null,
    taskName: task?.name ?? fallback.prefillTaskName ?? fallback.linkedTaskName ?? null,
    timezone: comp?.timezone ?? null,
  };
}

/** Optional overrides so `sendTrackFile` can be tested without network or CompressionStream. */
export interface SendTrackFileDeps {
  compress?: (file: File) => Promise<ArrayBuffer>;
  post?: (
    request: { path: string; headers: Record<string, string> },
    body: ArrayBuffer,
    opts: { attempts: number }
  ) => Promise<SubmitResponse | null>;
  isOnline?: () => boolean;
}

/**
 * Send one file. Its own checks first, each answered as a refusal (see
 * {@link ownRefusal}); then the upload.
 *
 * `unsent` is a request that got NO ANSWER — dropped, out of time, or a 5xx —
 * handed back whole, for the caller to keep and send later (src/outbox.ts).
 * `offline` skips the attempt: an earlier file of the same press has just
 * found there is nobody to answer.
 */
export async function sendTrackFile(
  {
    toComp,
    item,
    offline,
    user,
    comps,
    prefill,
    linkedNames,
    chosenRegistration,
    proposal,
    identifierKind,
    identifierValue,
  }: {
    toComp: string;
    item: { row: FileRow; taskId: string; pilot: string };
    offline: boolean;
    user: { id: string; name?: string | null } | null;
    comps: readonly OpenComp[];
    prefill?: { compName?: string; taskName?: string };
    linkedNames: { compName: string | null; taskName: string | null } | null;
    chosenRegistration: string | null;
    proposal: Pick<LoggerPilot, "comp_pilot_id"> | null;
    identifierKind: IdentifierKind;
    identifierValue: string;
  },
  deps: SendTrackFileDeps = {}
): Promise<SingleFileOutcome> {
  const compress = deps.compress ?? compressIgc;
  const post = deps.post ?? postTrack;
  const isOnline = deps.isOnline ?? (() => navigator.onLine !== false);
  const file = item.row.file;

  // A file the browser cannot read is the file's problem, not the
  // connection's: it goes under the file, in its own words.
  let compressed: ArrayBuffer;
  try {
    compressed = await compress(file);
  } catch {
    return { refused: ownRefusal(UNREADABLE_FILE_MESSAGE, "invalid_file") };
  }
  const tooLarge = tooLargeReason(file.size, compressed.byteLength);
  if (tooLarge) return { refused: ownRefusal(tooLarge, "invalid_file") };

  // Which endpoint is decided by the shared rules, so the website and
  // the app can never disagree about it.
  const as = buildSubmissionAs({
    signedIn: !!user,
    pilot: item.pilot,
    chosenRegistration,
    proposal,
    loggerId: item.row.preflight?.loggerId,
    identifierKind,
    identifierValue,
  });
  const request = submissionRequest(toComp, item.taskId, as);
  const about = submissionAbout(comps, toComp, item.taskId, {
    prefillCompName: prefill?.compName,
    prefillTaskName: prefill?.taskName,
    linkedCompName: linkedNames?.compName,
    linkedTaskName: linkedNames?.taskName,
  });

  // One quick second try absorbs a blip. The same bytes twice are safe: the
  // server answers a file it already holds without changing anything.
  const res =
    offline || !isOnline()
      ? null
      : await post(request, compressed, { attempts: 2 });
  if (!res) {
    return {
      unsent: {
        draft: { ...request, ...about, fileName: file.name, ownerUserId: user?.id ?? null },
        body: compressed,
      },
    };
  }
  if (!res.ok) return { refused: res };

  const data = (await res.json()) as SubmitAcceptedWire;
  return { accepted: resultFromAccepted(data, { ...about, submitterName: user?.name }) };
}

/** Whether a refused file ends the batch or sits on its own card. */
export type RefusalDisposition =
  | { stop: true; again: SubmitResponse }
  | { stop: false; about: "task" | "file"; failure: SubmitError };

/**
 * Read a refusal response once and decide whether it stops the whole batch
 * (e.g. identity, rate limit, closed comp) or belongs on that file's card.
 */
export async function readFileRefusal(
  res: SubmitResponse,
  signedIn: boolean
): Promise<RefusalDisposition> {
  const { failure, again } = await readRefusalBody(res);
  // About who is submitting: the kit form reads it and places it, once.
  if (stopsTheBatch(failure)) return { stop: true, again };
  // About this file or its task: on its card, and the rest still go.
  return {
    stop: false,
    about: refusalField(failure, signedIn) === SUBMIT_FIELD.task ? "task" : "file",
    failure,
  };
}

/**
 * Convert a `sent` outbox event into a receipt, or null when the event is not
 * a valid accepted submission.
 */
export function outboxReceiptFromEvent(
  event: OutboxEvent,
  currentUser: { id: string; name?: string | null } | null
): SubmitTrackResult | null {
  if (event.type !== "sent") return null;
  const data = event.data as SubmitAcceptedWire | null;
  if (!data || typeof data.comp_pilot_id !== "string") return null;
  const { item } = event;
  return resultFromAccepted(data, {
    compId: item.compId,
    taskId: item.taskId,
    compName: item.compName,
    taskName: item.taskName,
    timezone: item.timezone,
    submitterName:
      item.ownerUserId !== null && item.ownerUserId === currentUser?.id
        ? currentUser.name
        : null,
  });
}
