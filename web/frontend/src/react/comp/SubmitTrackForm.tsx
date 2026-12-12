/**
 * Submitting a track: the three things it takes, and what came of it.
 *
 * The `/submit` page (pages/SubmitTrack.tsx) is its only presentation. A pilot
 * who has just landed arrives from the homepage knowing nothing but their own
 * name and their file. The comp page links to `/submit?comp=`, and the task
 * page to `/submit?comp=&task=`, where the task is already known and that step
 * collapses to a line. The task page used to open this form in a dialog
 * instead (SubmitTrackDialog, deleted in #820): a dialog with text fields is
 * the overlay the "no full-screen overlays" rule in docs/interaction-guide.md
 * retired, and a page gets Back, reload and the keyboard for free.
 *
 * THE FILE IS ASKED FOR FIRST, because it answers most of the rest
 * (docs/track-submission.md, "The file answers first"). Its fixes say which
 * day it was flown, so the form chooses the task and says why; its A record
 * says which logger wrote it, so the form can name the pilot that logger has
 * flown for. Both are proposals, shown with their reason and a way to change
 * them: a task a person named — by a link or by hand — is never overruled,
 * only questioned, and nothing is filed under a pilot nobody confirmed. The
 * rules are in submit-files.ts; this file holds what a person said and asks
 * those rules, on every render, what follows from it.
 *
 * The page is the same for one file and for thirty (owner's decision, 5
 * December 2026). Until a file is chosen, the file is the only question on
 * it. Each file chosen is then a card of its own, with its flight, its task
 * and its pilot in one place: nothing about a file is anywhere else on the
 * page. Only the competition they all go to is said outside the files'
 * cards, in the first card. What is asked once for all of them (who a
 * signed-out pilot is, which registration a signed-in one is) is asked on
 * the first file's card it is about.
 *
 * Several files are sent one after another to one competition, each against
 * the task of its own day. They are several days of one pilot, or, from an
 * organiser, a day's files for several pilots.
 *
 * A task that arrives answered shows its answer, in a row that opens,
 * rather than disappearing: the commonest failure of a flow like this is filing a
 * track against yesterday's task without ever being shown which task it was.
 *
 * Which endpoint gets used is decided in one place, by whether there is a
 * session — signed-in pilots keep the existing authenticated routes (and with
 * them open registration and the on-behalf picker), and everyone else goes to
 * the anonymous route, which matches the typed identifier, or the file's
 * logger, against the comp's roster.
 *
 * It is the kit form (`rac/form.tsx`, #820). A refusal about a file or its
 * task is shown on that file's card, in the part that can fix it, and focus
 * moves there; the other files of the press are still sent. A refusal about
 * who is submitting is shown under the field that asks, which is focused. A
 * refusal no field can fix (a sign-in, a wait, a duplicated roster row, a
 * closed comp) is in the banner at the top of the page, under the bar Submit
 * is in (#863), with its help: the sign-in, when to try again, the organisers
 * to write to. The form's own checks land by the same rule.
 * docs/track-submission.md, "Errors are repairable".
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LinkButton } from "@/react/rac/button";
import { Card } from "@/react/rac/card";
import { TextField } from "@/react/rac/field";
import { SearchableChoiceList } from "@/react/rac/choice-list";
import {
  Form,
  FormErrorBanner,
  FootCommit,
  refusal,
  UNREACHABLE,
  type Refusal,
  type SubmitResponse,
} from "@/react/rac/form";
import { Badge } from "@/react/rac/badge";
import { BarCommit, Page, PageBar } from "@/react/rac/page-bar";
import { useUnsavedChangesGuard } from "../lib/use-unsaved-changes-guard";
import { pilotPath } from "../lib/slug";
import { useAdminView, useUser } from "../lib/user";
import { compressIgc } from "./types";
import { clearSharedFiles, readSharedFiles } from "../../share-target";
import { keepSubmitShell } from "../../submit-shell";
import {
  collidingRows,
  routeFiles,
  withLinkedTask,
  stopsTheBatch,
  type FileRow,
  type LoggerPilot,
  type TaskSelection,
} from "./submit-files";
import { SUBMIT_STRINGS as S } from "./submit-strings";
import {
  IDENTIFIER_KINDS,
  UNREADABLE_FILE_MESSAGE,
  igcPilotNameFromText,
  inferIdentifierKind,
  linkedTaskLabel,
  offersRegistration,
  readLastSubmission,
  refusalField,
  resultFromAccepted,
  submissionRequest,
  submitErrorFrom,
  tooLargeReason,
  writeLastSubmission,
  type IdentifierKind,
  type SubmitAcceptedWire,
  type SubmitAs,
  type SubmitTrackResult,
  type TaskChoice,
  type SubmitError,
  SUBMIT_FIELD,
} from "./submit-track";
import {
  RefusalHelp,
  RegistrationNote,
  RegistrationPicker,
  registrationAsks,
  StepBox,
  TracksAccepted,
} from "./SubmitTrackSteps";
import {
  COMPETITION_FIELD,
  CompetitionLine,
  FileCard,
  IgcFilesField,
  LoggerProposal,
  type FilePilot,
  type FileRefusal,
} from "./SubmitTrackFiles";
import { RegisterInline } from "./SubmitTrackRegister";
import { OutboxPanel, useOutboxItems } from "./SubmitOutbox";
import {
  postTrack,
  readOutboxFile,
  removeFromOutbox,
  saveToOutbox,
  subscribeOutbox,
  type OutboxDraft,
  type OutboxItem,
} from "../../outbox";
import {
  useFileRows,
  useLinkedNames,
  useLoggerPilots,
  useOnBehalfRoster,
  useOpenComps,
  useRegistration,
} from "./use-submit-data";

const SELF = "self";

/** The bar's title, and the page's `<h1>`. */
const TITLE = "Submit your track";

/** The step that asks who, and the kit-form fields that answer it. */

/**
 * A refusal the form makes itself, with the code the server would have sent
 * (kit `refusal()`), so it lands by the same rule: under the field that can
 * fix it, or else in the banner at the top of the page.
 */
const ownRefusal = (error: string, code: SubmitError["code"]): SubmitResponse =>
  refusal(error, { code });

/**
 * What the kit form is answered with when the files' own cards say why they
 * would not go: no message of its own, only a move of focus to the first of
 * them (rac/form.tsx, `shownOnPage`).
 */
const ON_THE_CARDS = "on_the_cards";
const shownOnCards = (reason: string): SubmitResponse => refusal(reason, { [ON_THE_CARDS]: true });

/** What the caller already knows. Anything absent becomes a step to ask. */
export interface SubmitTrackPrefill {
  compId?: string;
  compName?: string;
  taskId?: string;
  taskName?: string;
}

// The receipt's shape lives with the flow's other rules; kept importable here.
export type { SubmitTrackResult };

// Lives in submit-track.ts with the rest of the flow's rules; kept
// importable from here.
export { igcPilotNameFromText };

/** A refusal's response, read once and still readable by the kit form. */
async function readRefusalBody(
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

export function SubmitTrackForm({
  prefill,
  shared = false,
}: {
  prefill?: SubmitTrackPrefill;
  /**
   * The page was opened by a share from another app (`/submit?shared=1`):
   * start with the shared file chosen. See src/share-target.ts.
   */
  shared?: boolean;
}) {
  const { user } = useUser();
  const storage = typeof window === "undefined" ? undefined : window.localStorage;
  // Where this pilot submitted last. Convenience only: it breaks a tie between
  // two competitions flying the same day, and saves typing on day two.
  const last = useMemo(() => readLastSubmission(storage), [storage]);

  // ── What we are submitting to
  // What the form holds before any file speaks: the task a link named, the
  // one the pilot picked, or the form's own guess. A chosen file is routed
  // from here (routeFiles); the file's answer is never written back, so
  // changing the file changes the answer and nothing is left over.
  const [base, setBase] = useState<TaskSelection>(() => ({
    compId: prefill?.compId ?? "",
    taskId: prefill?.taskId ?? "",
    source: prefill?.taskId ? "link" : "default",
  }));
  // A person named the COMPETITION — its link, or a pick by hand — and no
  // file's date may move the form out of it.
  const [compNamed, setCompNamed] = useState(prefill?.compId != null);
  // The open competitions, and the form's first guess at the task. A guess,
  // and kept as one: a chosen file's date replaces it. A task the pilot picked
  // while the list was loading is theirs and stands.
  const { openComps, keptFrom } = useOpenComps(
    { compId: prefill?.compId, taskId: prefill?.taskId },
    (pick) => setBase((b) => (b.source === "default" ? { ...pick, source: "default" } : b))
  );
  // The task the caller gave by id alone (a QR code, a poster, the task
  // page's Submit link): its names, and its date.
  const linkedNames = useLinkedNames(prefill ?? {});

  // ── The files
  const fileRows = useFileRows();
  const rows = fileRows.rows;
  // Why a file would not go, on its card: the server's refusal, or the
  // form's own check. Row id → the reason.
  const [rowErrors, setRowErrors] = useState<Record<string, FileRefusal>>({});
  // Every track accepted since the form was opened: by this form, or from
  // the tracks kept on the device (src/outbox.ts). A line each while the form
  // is still in use, and the full receipts once it is done.
  const [receipts, setReceipts] = useState<SubmitTrackResult[]>([]);

  // ── Who it is for
  const [identifierKind, setIdentifierKind] = useState<IdentifierKind>("email");
  const [identifierValue, setIdentifierValue] = useState("");
  // Their answer to the registration picker (a comp_pilot_id, or
  // NEW_PILOT_SENTINEL), with the question it answered: a pick made from one
  // competition's list is not a pick in the next (useRegistration).
  const [registrationPick, setRegistrationPick] = useState<{
    question: string;
    id: string;
  } | null>(null);
  // An identifier they typed to find themselves another way ("I'm registered
  // under my CIVL id"), which re-runs the resolve.
  const [identifierOverride, setIdentifierOverride] = useState<{
    kind: IdentifierKind;
    value: string;
  } | null>(null);
  // "Not Jane?": the proposed pilot the submitter said the track is not for.
  const [dismissedProposal, setDismissedProposal] = useState<string | null>(null);

  // Nobody on the roster answered to what a signed-out pilot typed, and the
  // comp has open registration on: the comp it was said of, so the offer to
  // register in place goes away when another task is chosen.
  const [registerFor, setRegisterFor] = useState<string | null>(null);
  // The pilot has just signed in through that offer. The track is sent as
  // soon as the page knows which registration they are.
  const submitOnceResolved = useRef(false);
  const formAnchor = useRef<HTMLSpanElement>(null);

  // ── Outcome
  // Everything chosen has gone, or is kept to send later: the page shows what
  // came of it in place of the form.
  const [done, setDone] = useState(false);
  // This press kept a track on the device: the page must say it is NOT sent.
  const [justSaved, setJustSaved] = useState(false);
  // The tracks kept on this device, from this visit or an earlier one.
  const outbox = useOutboxItems();

  // The pilot typed who the track is for. Their words then stand over
  // anything remembered or proposed.
  const [identityTyped, setIdentityTyped] = useState(false);

  // The open competitions, with the task a link named among them: it may be
  // older than the open list's two days, and a file flown on its day is still
  // its track (withLinkedTask).
  const comps = useMemo(
    () => withLinkedTask(openComps ?? [], linkedNames?.linked ?? null),
    [openComps, linkedNames]
  );
  const preferCompId = last?.compId ?? null;
  const single = rows.length <= 1;

  // Which competition the files are for. Asked apart from each file's task
  // (below), because everything that says who the pilot is — the roster, the
  // registration, the loggers — is asked OF a competition, and the pilot's
  // class then settles which task. A class never changes the competition.
  const compId = routeFiles(comps, rows, base, { compNamed, preferCompId }).compId;

  // A signed-in pilot's own identity.
  useEffect(() => {
    if (!user) return;
    if (!identityTyped) {
      setIdentifierKind("email");
      setIdentifierValue(user.email ?? "");
    }
    // Only when the session changes: typing must not put the address back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Whether this signed-in person may submit for OTHER pilots of the chosen
  // comp, and the roster they would choose from. Read only once it is known:
  // a question that got no answer is not "nobody", and the submit asks again
  // (upload(), below).
  const onBehalfAsk = useOnBehalfRoster(user, compId);
  const onBehalf = onBehalfAsk.answer?.state === "known" ? onBehalfAsk.answer : null;
  useEffect(() => {
    // Another competition is another roster: nobody picked from this one yet.
    fileRows.update((rs) =>
      rs.some((r) => r.handPilot !== null) ? rs.map((r) => ({ ...r, handPilot: null })) : rs
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compId, user]);
  const actsAsAdmin = useAdminView(!!onBehalf?.isAdmin);
  const canUploadOnBehalf =
    !!user &&
    onBehalf?.compId === compId &&
    (actsAsAdmin ||
      (onBehalf.openIgcUpload && onBehalf.pilots.some((p) => p.linked_email === user.email)));
  const pilots = canUploadOnBehalf ? onBehalf.pilots : [];

  // Which registration in this comp is this signed-in pilot? Asked while they
  // are still choosing a file, and with the file's logger, so the entry that
  // logger last flew for is listed first.
  const resolveLogger = rows.find((r) => r.preflight?.loggerId)?.preflight?.loggerId ?? null;
  const { registration, question: registrationQuestion } = useRegistration(
    user,
    compId,
    identifierOverride,
    resolveLogger
  );
  const chosenRegistration =
    registrationPick?.question === registrationQuestion ? registrationPick.id : null;
  const setChosenRegistration = (id: string | null) =>
    setRegistrationPick(id === null ? null : { question: registrationQuestion, id });

  // Signed in through the form's own registration: send the track, which is
  // what they pressed Submit for. Only once the resolve above has answered,
  // and not when it asks which registration they are — that is a question
  // only they can answer, and the picker is now on screen to ask it.
  useEffect(() => {
    if (!user || !submitOnceResolved.current || !registration) return;
    submitOnceResolved.current = false;
    if (registration.state === "choose") return;
    formAnchor.current?.closest("form")?.requestSubmit();
  }, [user, registration]);

  // Remember the last identifier so day two of a comp costs no typing. Only
  // ever a convenience — the worker re-checks it against the roster.
  useEffect(() => {
    if (user || identityTyped || !last) return;
    setIdentifierKind(last.identifierKind);
    setIdentifierValue(last.identifierValue);
    // Once, for a signed-out pilot: what they then type is theirs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, last]);

  // Which pilot each chosen file's logger last flew for. Asked for a
  // signed-out pilot, who may then submit under the name shown without typing
  // anything, and for somebody who may submit for others, whose picker then
  // opens on the file's pilot. A signed-in pilot submitting for themselves is
  // answered by the registration question above.
  const known = useLoggerPilots(compId, !user || canUploadOnBehalf, rows);

  // Signed out: the one pilot EVERY chosen file's logger last flew for. Shown
  // for the submitter to confirm, in place of the fields that ask who the
  // track is for. One file with no logger, or two loggers that flew for two
  // pilots, and nobody is proposed: the fields ask, as they always did.
  const offered = useMemo(() => {
    if (user || rows.length === 0) return null;
    let found: LoggerPilot | null = null;
    for (const row of rows) {
      const id = row.preflight?.loggerId;
      const pilot = id ? known[id] : null;
      if (!pilot || (found && found.comp_pilot_id !== pilot.comp_pilot_id)) return null;
      found = pilot;
    }
    return found;
  }, [user, rows, known]);
  const proposal =
    offered && !identityTyped && dismissedProposal !== offered.comp_pilot_id ? offered : null;

  // ── Who each file is for, when the submitter may submit for others.
  //
  // A pick by hand stands. Otherwise the file's logger chooses, and the
  // picker says so; a logger that last flew for the submitter's own entry is
  // "Myself". A file nothing is known about is the submitter's own — except
  // for an organiser filing several at once, where "Myself" would quietly put
  // a pilot's track under the organiser: those are left to be answered.
  const ownEntry = registration?.state === "linked" ? registration.comp_pilot.comp_pilot_id : null;
  const pilotOf = (row: FileRow): FilePilot => {
    if (!canUploadOnBehalf) return { value: SELF, fromLogger: false };
    // The own entry is "Myself", however it was reached: it is not listed
    // twice, so a pick of it made before the registration answered is SELF.
    if (row.handPilot !== null) {
      return { value: row.handPilot === ownEntry ? SELF : row.handPilot, fromLogger: false };
    }
    const id = row.preflight?.loggerId;
    const pilot = id ? known[id] : null;
    if (pilot && pilots.some((p) => p.comp_pilot_id === pilot.comp_pilot_id)) {
      return pilot.comp_pilot_id === ownEntry
        ? { value: SELF, fromLogger: false }
        : { value: pilot.comp_pilot_id, fromLogger: true };
    }
    return { value: single || !actsAsAdmin ? SELF : "", fromLogger: false };
  };

  // The class of the pilot a file is for, which settles which of two classes'
  // tasks flown the same day is theirs.
  const ownClass =
    registration?.state === "linked"
      ? registration.comp_pilot.pilot_class
      : registration?.state === "choose"
        ? (registration.candidates.find((c) => c.comp_pilot_id === chosenRegistration)
            ?.pilot_class ?? null)
        : null;
  const pilotClassOf = (row: FileRow): string | null => {
    if (!user) return proposal?.pilot_class ?? null;
    const who = pilotOf(row).value;
    if (who === SELF) return ownClass;
    return pilots.find((p) => p.comp_pilot_id === who)?.pilot_class ?? null;
  };

  /** Each file with its task and its pilot, as the form stands. */
  const planFor = (files: readonly FileRow[]) => {
    const routed = routeFiles(comps, files, base, { compNamed, preferCompId, pilotClassOf });
    return {
      compId: routed.compId,
      files: routed.rows.map((r) => ({ ...r, pilot: pilotOf(r.row).value })),
    };
  };
  const plan = planFor(rows);

  const selectedComp = useMemo(
    () => comps.find((c) => c.comp_id === compId) ?? null,
    [comps, compId]
  );
  // A competition a link named need not be among the open ones.
  const linkedComp = !!compId && compId === prefill?.compId;
  const compName =
    selectedComp?.name ?? (linkedComp ? (prefill?.compName ?? linkedNames?.compName ?? null) : null);
  /** The name of a task a link named, which need not be in the open list. */
  const linkedTaskName = (taskId: string): string | null =>
    taskId && taskId === prefill?.taskId ? linkedTaskLabel(prefill, linkedNames) : null;

  /** A file's reason is answered: its card stops saying it. */
  const clearRowError = (rowId: string) =>
    setRowErrors((prev) => {
      if (!(rowId in prev)) return prev;
      const { [rowId]: _gone, ...rest } = prev;
      return rest;
    });

  /**
   * The pilot names a file's task: in its list, or by taking the switch a
   * note offers. It is theirs from here on. The file's date may question it,
   * and never replaces it. Naming a task names its competition too, which no
   * file may then move.
   */
  function pickTask(rowId: string, choice: TaskChoice) {
    setBase((b) =>
      b.compId === choice.compId ? b : { compId: choice.compId, taskId: "", source: "default" }
    );
    setCompNamed(true);
    fileRows.update((rs) => rs.map((r) => (r.id === rowId ? { ...r, handTask: choice } : r)));
    clearRowError(rowId);
  }

  // ── Choosing files

  /** These files, in place of whatever was chosen. */
  function replaceFiles(picked: File[]) {
    if (picked.length === 0) return;
    setRowErrors({});
    fileRows.replace(picked);
  }
  function removeFile(rowId: string) {
    fileRows.remove(rowId);
    clearRowError(rowId);
  }

  // Once the reader for a chosen file is on the device too, the service
  // worker is told what this page runs on, so that /submit still opens where
  // there is no signal (src/submit-shell.ts). Not when the reader failed to
  // arrive: an incomplete list would take the place of a complete one.
  useEffect(() => {
    let stopped = false;
    void import("./submit-preflight").then(
      () => {
        if (!stopped) keepSubmitShell();
      },
      () => {}
    );
    return () => {
      stopped = true;
    };
  }, []);

  // A track shared from another app (Android's share sheet) arrives already
  // chosen. Unless the pilot has chosen one by hand in the meantime: theirs
  // wins over the share.
  const chosenByHand = useRef(false);
  useEffect(() => {
    if (!shared) return;
    let cancelled = false;
    void readSharedFiles().then((files) => {
      if (cancelled || chosenByHand.current || files.length === 0) return;
      replaceFiles([files[0]]);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared]);

  /**
   * Send one file. Its own checks first, each answered as a refusal (see
   * ownRefusal); then the upload.
   *
   * `unsent` is a request that got NO ANSWER — dropped, out of time, or a
   * 5xx — handed back whole, for upload() to keep and send later
   * (src/outbox.ts). `offline` skips the attempt: an earlier file of the
   * same press has just found there is nobody to answer.
   */
  async function sendFile(
    toComp: string,
    item: { row: FileRow; taskId: string; pilot: string },
    offline: boolean
  ): Promise<
    | { refused: SubmitResponse }
    | { accepted: SubmitTrackResult }
    | { unsent: { draft: OutboxDraft; body: ArrayBuffer } }
  > {
    const file = item.row.file;
    // A file the browser cannot read is the file's problem, not the
    // connection's: it goes under the file, in its own words.
    let compressed: ArrayBuffer;
    try {
      compressed = await compressIgc(file);
    } catch {
      return { refused: ownRefusal(UNREADABLE_FILE_MESSAGE, "invalid_file") };
    }
    const tooLarge = tooLargeReason(file.size, compressed.byteLength);
    if (tooLarge) return { refused: ownRefusal(tooLarge, "invalid_file") };

    // Which endpoint is decided by the shared rules, so the website and
    // the app can never disagree about it. Signed in: the existing routes,
    // and with them open registration and whatever on-behalf rights this
    // pilot already has. The registration answer is only ever sent when the
    // pilot gave one — the server's own resolution otherwise applies, and
    // it refuses to guess rather than duplicating. Signed out: the pilot the
    // file's logger named and the submitter left on screen, else what they
    // typed.
    const loggerId = item.row.preflight?.loggerId;
    const as: SubmitAs = user
      ? item.pilot !== SELF
        ? { kind: "on-behalf", compPilotId: item.pilot }
        : { kind: "self", registration: chosenRegistration }
      : proposal && loggerId
        ? { kind: "anonymous-logger", loggerId, compPilotId: proposal.comp_pilot_id }
        : { kind: "anonymous", identifierKind, identifierValue };
    const request = submissionRequest(toComp, item.taskId, as);

    const comp = comps.find((c) => c.comp_id === toComp) ?? null;
    const task = comp?.tasks.find((t) => t.task_id === item.taskId) ?? null;
    const about = {
      compId: toComp,
      taskId: item.taskId,
      compName: comp?.name ?? prefill?.compName ?? linkedNames?.compName ?? null,
      taskName: task?.name ?? prefill?.taskName ?? linkedNames?.taskName ?? null,
      timezone: comp?.timezone ?? null,
    };

    // One quick second try absorbs a blip. The same bytes twice are safe: the
    // server answers a file it already holds without changing anything.
    const res =
      offline || navigator.onLine === false
        ? null
        : await postTrack(request, compressed, { attempts: 2 });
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

  /**
   * Send them. The form's own checks first; then each file in turn. One file
   * and several go the same way.
   *
   * Each file is a submission of its own. A refusal about a file or its task
   * is shown on that file's card and the rest are still sent; a refusal about
   * who is submitting would meet every file after it, so it ends the press
   * and is shown once (stopsTheBatch). Files that went are taken out of the
   * form, so pressing Submit again sends only what is left.
   *
   * A file that got no answer is kept on this device to be sent later, and
   * the page says so in place of a receipt ("Saved, not sent yet"). Once one
   * file has met silence the rest of the press are kept without being tried.
   */
  async function upload(): Promise<SubmitResponse | undefined> {
    setRowErrors({});
    if (fileRows.current().length === 0) return ownRefusal("Choose your IGC file.", "invalid_file");
    const notATracklog = (row: FileRow) =>
      row.preflight ? !row.preflight.isIgc : !row.file.name.toLowerCase().endsWith(".igc");
    const notTracklogs = fileRows.current().filter(notATracklog);
    if (notTracklogs.length > 0) {
      setRowErrors(
        Object.fromEntries(
          notTracklogs.map((r) => [r.id, { message: S.notATracklog, about: "file" } as FileRefusal])
        )
      );
      return shownOnCards(S.notATracklog);
    }

    // What is on screen is what is sent. Only a file with no task that is
    // still being read is waited for: its date may be about to choose one.
    let sending = planFor(fileRows.current());
    if (sending.files.some((f) => !f.taskId && !f.row.preflight)) {
      await fileRows.allRead();
      sending = planFor(fileRows.current());
      // The file named another competition, and everything said about who is
      // submitting was said of the first. Let the page catch up.
      if (sending.compId !== compId) return refusal(S.stillReading);
    }
    if (!sending.compId) return refusal(S.chooseCompetition, { field: COMPETITION_FIELD });
    // A linked task not yet looked up, and a file with no task: the file's
    // day is about to be read against that task, and until then the form
    // would say it has none. A file that already has its task does not wait:
    // with no connection the lookup only answers once its retries run out.
    if (prefill?.taskId && linkedNames === null && sending.files.some((f) => !f.taskId)) {
      return refusal(S.stillFindingTask);
    }
    // Until the competition has said whose tracks this person may submit,
    // every file reads as their own, and an organiser's pilot's track would
    // go in under the organiser. So it is settled first: waited for while it
    // is on its way, asked again when the last asking got no answer.
    if (user && navigator.onLine !== false) {
      const rights = await onBehalfAsk.settle();
      if (rights?.compId === sending.compId) {
        // The server answered with an error. Nothing is sent as "Myself" on
        // the strength of it; the next press asks again.
        if (rights.state === "failed") return refusal(UNREACHABLE);
        // The answer came after this press was drawn, and it lets them
        // submit for others: the cards now ask whom each file is for.
        if (
          rights.state === "known" &&
          onBehalf?.compId !== sending.compId &&
          (rights.isAdmin ||
            (rights.openIgcUpload && rights.pilots.some((p) => p.linked_email === user.email)))
        ) {
          return refusal(S.choosePilotFirst);
        }
      }
      // No answer at all is no connection. The track is kept on this device
      // to send later, as anyone's is (docs/interaction-guide.md 5.6).
    }
    // A file with no task, or no pilot, says so on its own card.
    const unanswered: Record<string, FileRefusal> = {};
    for (const f of sending.files) {
      if (!f.taskId) {
        // A file whose day has no open task has nothing to choose: the card
        // already says so, and Submit says it again as the refusal.
        unanswered[f.row.id] = {
          message:
            f.note?.kind === "no-task-that-day"
              ? S.noTaskThatDay(f.note.day, compName)
              : S.chooseTask,
          about: "task",
        };
      }
      else if (f.pilot === "") unanswered[f.row.id] = { message: S.choosePilotFirst, about: "pilot" };
    }
    if (Object.keys(unanswered).length > 0) {
      setRowErrors(unanswered);
      return shownOnCards(Object.values(unanswered)[0].message);
    }
    if (!user && !proposal && identifierValue.trim() === "") {
      return ownRefusal("Tell us who the track is for.", "bad_identifier");
    }
    // Asked and unanswered. A nicety only — the server refuses to guess either
    // way (409 identity_ambiguous) — but being stopped before the upload beats
    // being stopped after it.
    if (
      user &&
      sending.files.some((f) => f.pilot === SELF) &&
      registration?.state === "choose" &&
      !chosenRegistration
    ) {
      return ownRefusal(
        "Tell us which registration is yours, so your track is not filed under a second entry.",
        "identity_ambiguous"
      );
    }
    // Two files for one task and one pilot: only the last sent would stand.
    const clash = collidingRows(
      sending.files.map((f) => ({ id: f.row.id, taskId: f.taskId, pilot: f.pilot }))
    );
    if (clash.size > 0) return refusal(S.sameTaskTwice);

    const went: SubmitTrackResult[] = [];
    // Rows the form is finished with: accepted, or kept to send later.
    const doneRows = new Set<string>();
    const refusedRows: Record<string, FileRefusal> = {};
    let kept = 0;
    let lastTaskId = "";
    /** Keep what has gone, whatever happens to the rest. */
    const settle = () => {
      if (went.length === 0 && kept === 0) return;
      if (shared) void clearSharedFiles();
      if (!user) {
        writeLastSubmission(storage, {
          compId: sending.compId,
          taskId: lastTaskId,
          identifierKind,
          identifierValue: identifierValue.trim(),
        });
      }
      // Only when some are left: with nothing left the page turns to what
      // came of them, and the form is not seen empty on the way.
      if (doneRows.size < sending.files.length) {
        fileRows.update((rs) => rs.filter((r) => !doneRows.has(r.id)));
      }
      if (went.length > 0) setReceipts((prev) => [...prev, ...went]);
      if (kept > 0) setJustSaved(true);
    };

    try {
      for (const item of sending.files) {
        const outcome = await sendFile(sending.compId, item, kept > 0);
        if ("accepted" in outcome) {
          went.push(outcome.accepted);
          doneRows.add(item.row.id);
          lastTaskId = item.taskId;
          continue;
        }
        if ("unsent" in outcome) {
          const saved = await saveToOutbox(outcome.unsent.draft, outcome.unsent.body);
          // Nowhere to keep it: the track is NOT saved, and the page says so.
          if (!saved) return refusal(S.cannotSaveForLater);
          kept++;
          doneRows.add(item.row.id);
          lastTaskId = item.taskId;
          continue;
        }
        const { failure, again } = await readRefusalBody(outcome.refused);
        // About who is submitting: the kit form reads it and places it, once.
        if (stopsTheBatch(failure)) return again;
        // About this file or its task: on its card, and the rest still go.
        refusedRows[item.row.id] = {
          message: failure.error,
          about: refusalField(failure, !!user) === SUBMIT_FIELD.task ? "task" : "file",
          help: <RefusalHelp failure={failure} />,
        };
      }
    } finally {
      settle();
    }

    const refused = Object.values(refusedRows);
    if (refused.length > 0) {
      setRowErrors(refusedRows);
      return shownOnCards(refused[0].message);
    }
    // Everything went, or is kept: the receipts, and what is still to send.
    return undefined;
  }

  /**
   * Where a refusal the kit form was handed is shown: under the field that
   * can fix it, or else in the banner with its help. The sentence is the
   * server's, word for word; a body with none still says something. A
   * refusal the files' cards already show is only a move of focus.
   */
  function shapeRefusal(shown: Refusal, body: unknown): Refusal {
    if (body && typeof body === "object" && ON_THE_CARDS in body) {
      return { message: shown.message, shownOnPage: true };
    }
    const failure = submitErrorFrom(body);
    const field = refusalField(failure, !!user);
    // A refusal about who the track is for, while the form is showing the
    // logger's pilot in place of the fields that ask: the proposal goes, and
    // the fields are there to carry the message.
    if (field === SUBMIT_FIELD.identifier && proposal) {
      flushSync(() => setDismissedProposal(proposal.comp_pilot_id));
    }
    // Opened by the lookup that found nobody, and closed only by one that
    // says registering is not on offer: a refusal about the file must not
    // take away a code the pilot is halfway through typing.
    if (!user && offersRegistration(failure)) setRegisterFor(compId);
    else if (failure.code === "no_pilot_match") setRegisterFor(null);
    return {
      message: failure.error,
      field: field ?? undefined,
      help: <RefusalHelp failure={failure} />,
    };
  }

  // A track kept on this device has gone: sent by the app when a connection
  // came back, or by Send now. Its receipt joins the others.
  const session = useRef(user);
  session.current = user;
  useEffect(
    () =>
      subscribeOutbox((event) => {
        if (event.type !== "sent") return;
        const data = event.data as SubmitAcceptedWire | null;
        if (!data || typeof data.comp_pilot_id !== "string") return;
        const { item } = event;
        const me = session.current;
        const receipt = resultFromAccepted(data, {
          compId: item.compId,
          taskId: item.taskId,
          compName: item.compName,
          taskName: item.taskName,
          timezone: item.timezone,
          submitterName: item.ownerUserId !== null && item.ownerUserId === me?.id ? me.name : null,
        });
        setReceipts((prev) => [...prev, receipt]);
      }),
    []
  );

  /** The form, empty, as it was before anything was chosen. */
  function startAgain() {
    setDone(false);
    setJustSaved(false);
    setReceipts([]);
    setRowErrors({});
    fileRows.clear();
  }

  /**
   * A kept track the server refused, put back in the form with its task and
   * the server's reason, so the pilot can change what was refused without
   * finding the file a second time.
   */
  async function openInForm(item: OutboxItem) {
    const file = await readOutboxFile(item);
    if (!file) return;
    setDone(false);
    setJustSaved(false);
    setBase({ compId: item.compId, taskId: item.taskId, source: "hand" });
    setCompNamed(true);
    chosenByHand.current = true;
    fileRows.replace([file]);
    const row = fileRows.current()[0];
    setRowErrors(
      item.refused && row
        ? { [row.id]: { message: S.outboxRefused(item.refused.error), about: "file" } }
        : {}
    );
    await removeFromOutbox(item.id);
  }

  // The result is at the top of the page it replaced the form on: take the
  // reader there. Its first line is an alert, so it is read out as well.
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!done) return;
    resultRef.current?.scrollIntoView({ block: "start" });
    resultRef.current?.focus({ preventScroll: true });
  }, [done]);

  // Files chosen and not sent: leaving would lose them, and a pilot who
  // thought they had finished would not find out. Back is not asked about
  // (lib/use-unsaved-changes-guard.ts); a link, a reload or a closed tab is.
  useUnsavedChangesGuard(rows.length > 0 && !done, {
    title: S.leaveTitle(rows.length),
    message: S.leaveMessage(rows.length),
    confirmLabel: S.leaveConfirm,
    cancelLabel: S.leaveCancel,
  });

  const outboxPanel = (
    <OutboxPanel
      items={outbox}
      userId={user?.id ?? null}
      justSaved={justSaved}
      onOpenInForm={(item) => void openInForm(item)}
    />
  );

  // ── The result replaces the form, and stays until the pilot leaves. Its
  // first action goes to what was made — the pilot's provisional score card.
  // Nothing is left to submit, so the bar has no commit button. A track that
  // got no answer is first: "Saved, not sent yet" must not be read as done.
  if (done) {
    return (
      <Page bar={<PageBar title={TITLE} />}>
        {/* The margin clears the bar the page scrolls under. */}
        <div
          ref={resultRef}
          tabIndex={-1}
          className="flex scroll-mt-20 flex-col gap-6 outline-none"
        >
          {outboxPanel}
          <TracksAccepted results={receipts} onAnother={startAgain} />
        </div>
      </Page>
    );
  }

  // No connection: the tasks are the copy kept on this device, and say so.
  const keptTasksNote = keptFrom ? (
    <p role="status" className="text-sm text-muted-foreground" data-testid="tasks-kept">
      {S.tasksKept(keptFrom.slice(0, 10))}
    </p>
  ) : null;
  // "Myself" is named as it will be filed: by the entry the account is
  // linked to, when there is one, and that entry is not listed again under
  // its own name.
  const pilotOptions = [
    {
      value: SELF,
      label:
        registration?.state === "linked"
          ? S.ownEntry(
              registration.comp_pilot.registered_pilot_name,
              registration.comp_pilot.pilot_class
            )
          : S.myself(user?.name),
    },
    ...pilots
      .filter((p) => p.comp_pilot_id !== ownEntry)
      .map((p) => ({
        value: p.comp_pilot_id,
        label: `${p.name} (${p.pilot_class})`,
      })),
  ];

  // ── Who each file's pilot is, said and asked on the file's own card
  // (owner's decision, 5 December 2026: everything about a file is on its
  // card). It was a card of its own under the files, "Who is the track
  // for?".
  //
  // What is asked ONCE for all the files (who a signed-out pilot is, which
  // unclaimed roster entry a signed-in one is) is asked on the first card it
  // is about, and every other such card points at that one: the same
  // question on three cards would be three answers to keep in step.
  const askOn = user
    ? (plan.files.find((f) => f.pilot === SELF)?.row.id ?? null)
    : (rows[0]?.id ?? null);
  const samePilot = (
    <p className="text-sm text-muted-foreground">
      {S.samePilotAs(rows.find((r) => r.id === askOn)?.file.name ?? "")}
    </p>
  );
  const pilotBodyOf = (f: (typeof plan.files)[number]): React.ReactNode => {
    const asks = f.row.id === askOn;
    if (user) {
      // A pilot picked from the roster already names an exact registration.
      if (f.pilot !== SELF || !compId) return null;
      // What the page merely knows (the entry they file under, that
      // submitting adds them) is no question, and is true of every file.
      if (!registrationAsks(registration)) {
        return <RegistrationNote registration={registration} accountName={user.name} />;
      }
      return asks ? (
        <RegistrationPicker
          registration={registration}
          chosen={chosenRegistration}
          onChoose={setChosenRegistration}
          onIdentifier={setIdentifierOverride}
          identifierOverride={identifierOverride}
          accountEmail={user.email ?? ""}
          accountName={user.name}
          forOthers={canUploadOnBehalf}
        />
      ) : (
        samePilot
      );
    }
    // A pilot is proposed only when every file's logger points at the same
    // one, so the sentence is true on each card.
    if (proposal) {
      return (
        <LoggerProposal
          pilot={proposal}
          onDismiss={() => setDismissedProposal(proposal.comp_pilot_id)}
        />
      );
    }
    if (!asks) return samePilot;
    return (
      <div className="flex flex-col gap-3">
        {/* Tops aligned, not bottoms: an error under the identifier would
            otherwise lift it above the kind beside it. */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
          <div className="flex flex-col gap-2 sm:w-56">
            <SearchableChoiceList
              label="Identify yourself by"
              value={identifierKind}
              onChange={(v) => {
                setIdentityTyped(true);
                setIdentifierKind(v as IdentifierKind);
              }}
              options={IDENTIFIER_KINDS}
              searchLabel="Identify yourself by"
            />
          </div>
          <TextField
            className="flex-1"
            label={IDENTIFIER_KINDS.find((k) => k.value === identifierKind)?.label}
            name={SUBMIT_FIELD.identifier}
            value={identifierValue}
            autoComplete={identifierKind === "email" ? "email" : "off"}
            inputMode={identifierKind === "email" ? "email" : "text"}
            onChange={(next) => {
              setIdentityTyped(true);
              setIdentifierValue(next);
              setIdentifierKind((k) => inferIdentifierKind(next, k));
            }}
          />
        </div>
        {registerFor === compId ? (
          <RegisterInline
            compName={compName}
            identifier={{ kind: identifierKind, value: identifierValue }}
            onRegistered={() => {
              submitOnceResolved.current = true;
            }}
          />
        ) : null}
      </div>
    );
  };
  // Said BEFORE anything is sent, not after the fact. Both halves are true of
  // every submission that changes anything: the audit log is the
  // competition's public transparency record, and every upload emails the
  // registered pilot when an address is on file (see track-notice-email.ts;
  // issue #802). A file that was already on file changes nothing, so it does
  // neither.
  //
  // It opens by saying the files have NOT gone: a pilot read the line alone,
  // under their file's card, as a receipt, and never pressed Submit
  // (December 2026). Submit is under it, where the reader's eye already is.
  //
  // The kit draws the second Submit under this line, eases the two of them
  // in when the first file is chosen, and decides which Submit is the filled
  // one (FootCommit in rac/form.tsx).
  const notice = (
    <FootCommit data-testid="not-sent-yet">
      <strong className="font-semibold text-foreground">{S.notSentYet}</strong>{" "}
      {S.pressSubmit(rows.length)} {S.loggedAndEmailed}
    </FootCommit>
  );

  return (
    // The form wraps the page, because Submit is in the bar. `contents`, so
    // the bar still sticks to the page (rac/form-page.tsx).
    <Form
      className="contents"
      onSubmit={upload}
      shapeRefusal={shapeRefusal}
      onSuccess={() => setDone(true)}
      // Submit is live once there is a file to send; everything else it needs
      // is asked for when it is pressed. With a file it says how many tracks
      // it sends, in the bar and again at the foot of the form.
      commit={{
        label: rows.length === 0 ? "Submit" : S.submitTracks(rows.length),
        pendingLabel: "Submitting",
        live: rows.length > 0,
      }}
    >
      <Page
        bar={
          // A top-level page: the main menu stays where a form under another
          // page has Cancel.
          <PageBar title={TITLE} commit={<BarCommit />} />
        }
        className="flex flex-col gap-6"
      >
      {/* First in the column, under the bar Submit is in: the kit form focuses
          it and scrolls it into view when a refusal lands here. */}
      <FormErrorBanner title="We could not accept that track" />
      <span ref={formAnchor} hidden />

      {/* Tracks kept on this device because Submit got no answer. */}
      {outboxPanel}

      {/* What has gone while the form is still in use — some of several
          files, or a kept track sent meanwhile — so nobody wonders whether to
          send it again. */}
      {receipts.length > 0 ? (
        <Card data-testid="sent-so-far">
          <h2 className="text-sm font-semibold">{S.severalSubmitted(receipts.length)}</h2>
          <ul className="flex flex-col gap-2">
            {receipts.map((r, i) => (
              <li
                key={`${r.taskId}/${r.compPilotId}/${i}`}
                className="flex flex-wrap items-center justify-between gap-2 text-sm"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">{S.sent}</Badge>
                  {[r.taskName, r.pilotName].filter(Boolean).join(" · ") || r.compName}
                </span>
                <LinkButton
                  variant="outline"
                  size="sm"
                  href={pilotPath(
                    r.compId,
                    r.compName,
                    r.taskId,
                    r.taskName,
                    r.compPilotId,
                    r.pilotName
                  )}
                >
                  {S.viewScoreCard}
                </LinkButton>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <StepBox title="Submit your track log" fields={[SUBMIT_FIELD.file, COMPETITION_FIELD]}>
        <div className="flex flex-col gap-4">
          <IgcFilesField
            hasFiles={rows.length > 0}
            onAdd={(files) => {
              chosenByHand.current = true;
              fileRows.add(files);
            }}
          />
          {/* The files all go to one competition, said once, here. */}
          {rows.length === 0 ? null : (
            <>
              {keptTasksNote}
              <CompetitionLine
                comps={openComps}
                comp={selectedComp}
                name={compName}
                onCompetition={(next) => {
                  // Another competition is another set of tasks: what was
                  // picked for a file in the first is not a pick in the second.
                  setBase({ compId: next, taskId: "", source: "default" });
                  setCompNamed(true);
                  fileRows.update((rs) => rs.map((r) => ({ ...r, handTask: null })));
                }}
              />
            </>
          )}
        </div>
      </StepBox>

      {/* Until a file is chosen the file is the only question on the page
          (owner's decision, 5 December 2026): everything below is answered
          from it, so before it these are questions the pilot would read, and
          maybe answer, only to see them change. What they need is still
          fetched meanwhile, so they arrive answered. */}
      {rows.length === 0 ? null : (
        <>
          {/* A card for each file, one or thirty: its flight, its task and
              its pilot. Nothing about a file is anywhere else on the page. */}
          {plan.files.map((f) => (
            <FileCard
              key={f.row.id}
              row={f.row}
              timezone={selectedComp?.timezone ?? null}
              refusal={rowErrors[f.row.id]}
              onRemove={() => removeFile(f.row.id)}
              comp={selectedComp}
              taskId={f.taskId}
              taskSource={f.taskSource}
              taskName={linkedTaskName(f.taskId)}
              note={f.note}
              onPickTask={(choice) => pickTask(f.row.id, choice)}
              pilot={user ? pilotOf(f.row) : null}
              canChoosePilot={canUploadOnBehalf}
              pilotOptions={pilotOptions}
              pilotBody={pilotBodyOf(f)}
              asksWho={f.row.id === askOn}
              onPickPilot={(value) => {
                fileRows.update((rs) =>
                  rs.map((r) => (r.id === f.row.id ? { ...r, handPilot: value } : r))
                );
                clearRowError(f.row.id);
              }}
            />
          ))}
          {notice}
        </>
      )}
      </Page>
    </Form>
  );
}
