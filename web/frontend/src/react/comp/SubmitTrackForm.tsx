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
 * Several files are sent one after another to one competition, each against
 * the task of its own day. They are several days of one pilot, or, from an
 * organiser, a day's files for several pilots. Each file is then a card of
 * its own, with its flight, its task and (for an organiser) its pilot in one
 * place; only a question asked once for all of them is a step after the cards.
 *
 * Until a file is chosen, the file step is the only one on the page. The
 * rest appears with it, answered where the file could answer it.
 *
 * A step that arrives answered shows its answer with a Change button rather
 * than disappearing: the commonest failure of a flow like this is filing a
 * track against yesterday's task without ever being shown which task it was.
 *
 * Which endpoint gets used is decided in one place, by whether there is a
 * session — signed-in pilots keep the existing authenticated routes (and with
 * them open registration and the on-behalf picker), and everyone else goes to
 * the anonymous route, which matches the typed identifier, or the file's
 * logger, against the comp's roster.
 *
 * It is the kit form (`rac/form.tsx`, #820). A refusal that one step can fix
 * — a wrong identifier, a bad file, a task closed for the day — is shown
 * under that step's field, which is focused, and the step's border turns red.
 * A refusal no field can fix — a sign-in, a wait, a duplicated roster row, a
 * closed comp — is in the banner at the top of the page, under the bar Submit
 * is in (#863), focused and scrolled into view, with its help: the sign-in,
 * when to try again, the organisers to write to. The form's own checks are read the
 * same way as the server's refusals, so they land by the same rule.
 * docs/track-submission.md, "Errors are repairable".
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LinkButton } from "@/react/rac/button";
import { Card } from "@/react/rac/card";
import { Label, TextField } from "@/react/rac/field";
import { SearchableChoiceList } from "@/react/rac/choice-list";
import {
  Form,
  FormErrorBanner,
  SubmitButton,
  refusal,
  type Refusal,
  type SubmitResponse,
} from "@/react/rac/form";
import { Page, PageBar, commitClass } from "@/react/rac/page-bar";
import { pilotPath } from "../lib/slug";
import { useAdminView, useUser } from "../lib/user";
import { compressIgc } from "./types";
import { clearSharedFiles, readSharedFiles } from "../../share-target";
import { keepSubmitShell } from "../../submit-shell";
import {
  collidingRows,
  routeFiles,
  stopsTheBatch,
  type FileRow,
  type LoggerPilot,
  type TaskSelection,
} from "./submit-files";
import { SUBMIT_STRINGS as S } from "./submit-strings";
import {
  IDENTIFIER_KINDS,
  NOT_AN_IGC_MESSAGE,
  UNREADABLE_FILE_MESSAGE,
  igcPilotNameFromText,
  inferIdentifierKind,
  offersRegistration,
  readLastSubmission,
  refusalField,
  resultFromAccepted,
  submissionRequest,
  submitErrorFrom,
  taskLine,
  tooLargeReason,
  unnamedClasses,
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
  RegistrationPicker,
  StepBox,
  TaskPicker,
  TracksAccepted,
} from "./SubmitTrackSteps";
import {
  CompetitionLine,
  FileCard,
  IgcFilesField,
  LoggerProposal,
  TaskNoteLine,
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
const WHO_TITLE = "Who is the track for?";
const WHO_FIELDS = [SUBMIT_FIELD.identifier, SUBMIT_FIELD.registration] as const;

/**
 * A refusal the form makes itself, with the code the server would have sent
 * (kit `refusal()`), so it lands by the same rule: under the field that can
 * fix it, or else in the banner at the top of the page.
 */
const ownRefusal = (error: string, code: SubmitError["code"]): SubmitResponse =>
  refusal(error, { code });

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
  // The pilot opened the task list, or picked in it. Once open it stays open;
  // nothing they do in the list closes it.
  const [taskListPinned, setTaskListPinned] = useState(false);

  // The open competitions, and the form's first guess at the task. A guess,
  // and kept as one: a chosen file's date replaces it. A task the pilot picked
  // while the list was loading is theirs and stands.
  const { openComps, keptFrom } = useOpenComps(
    { compId: prefill?.compId, taskId: prefill?.taskId },
    (pick) => setBase((b) => (b.source === "default" ? { ...pick, source: "default" } : b))
  );
  // Names looked up for a task the caller gave by id alone (a QR code, a
  // poster).
  const linkedNames = useLinkedNames(prefill ?? {});

  // ── The files
  const fileRows = useFileRows();
  const rows = fileRows.rows;
  // Several files: why the server would not take one of them, on its row.
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  // Every track accepted since the form was opened: by this form, or from
  // the tracks kept on the device (src/outbox.ts). A line each while the form
  // is still in use, and the full receipts once it is done.
  const [receipts, setReceipts] = useState<SubmitTrackResult[]>([]);

  // ── Who it is for
  const [identifierKind, setIdentifierKind] = useState<IdentifierKind>("email");
  const [identifierValue, setIdentifierValue] = useState("");
  // Which roster entry a signed-in submitter picked in "Submitting for", once
  // they have picked: until then a file's logger may choose (pilotOf).
  const [onBehalfOf, setOnBehalfOf] = useState(SELF);
  const [onBehalfPicked, setOnBehalfPicked] = useState(false);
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

  const prefilledComp = prefill?.compId != null;
  const comps = openComps ?? [];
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
  // comp, and the roster they would choose from.
  const onBehalf = useOnBehalfRoster(user, compId);
  useEffect(() => {
    // Another competition is another roster: nobody picked from this one yet.
    setOnBehalfOf(SELF);
    setOnBehalfPicked(false);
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
  const pilotOf = (row: FileRow): { value: string; fromLogger: string | null } => {
    if (!canUploadOnBehalf) return { value: SELF, fromLogger: null };
    if (row.handPilot !== null) return { value: row.handPilot, fromLogger: null };
    if (single && onBehalfPicked) return { value: onBehalfOf, fromLogger: null };
    const id = row.preflight?.loggerId;
    const pilot = id ? known[id] : null;
    if (pilot && pilots.some((p) => p.comp_pilot_id === pilot.comp_pilot_id)) {
      return pilot.comp_pilot_id === ownEntry
        ? { value: SELF, fromLogger: null }
        : { value: pilot.comp_pilot_id, fromLogger: pilot.name };
    }
    return { value: single || !actsAsAdmin ? SELF : "", fromLogger: null };
  };
  // The one-file picker, which is also the picker before any file.
  const formPilot = rows[0] && single ? pilotOf(rows[0]) : { value: onBehalfOf, fromLogger: null };
  const anySelf = single ? formPilot.value === SELF : rows.some((r) => pilotOf(r).value === SELF);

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
  const only = single ? (plan.files[0] ?? null) : null;
  // One file, or none yet: the one task the form is showing.
  const taskId = only ? only.taskId : base.taskId;
  const taskSource = only ? only.taskSource : base.source;

  const selectedComp = useMemo(
    () => openComps?.find((c) => c.comp_id === compId) ?? null,
    [openComps, compId]
  );
  const selectedTask = useMemo(
    () => selectedComp?.tasks.find((t) => t.task_id === taskId) ?? null,
    [selectedComp, taskId]
  );
  const compName = selectedComp?.name ?? prefill?.compName ?? linkedNames?.compName ?? null;

  /** A task's name as the list says it, for a note that points at it. */
  const taskNameOf = (choice: TaskChoice): string | null => {
    const task = comps
      .find((c) => c.comp_id === choice.compId)
      ?.tasks.find((t) => t.task_id === choice.taskId);
    if (!task) return null;
    const extra = unnamedClasses(task.name, task.pilot_classes);
    return extra ? `${task.name} (${extra})` : task.name;
  };

  /**
   * The pilot names the task: in the list, or by taking the switch a note
   * offers. It is theirs from here on. A file's date may question it, and
   * never replaces it.
   */
  function pickTask(choice: TaskChoice) {
    setBase({ ...choice, source: "hand" });
    setCompNamed(true);
    // Said of the file that is chosen, too, so it is still that file's task
    // when a second file is added.
    fileRows.update((rs) => rs.map((r, i) => (i === 0 ? { ...r, handTask: choice } : r)));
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
    setRowErrors(({ [rowId]: _gone, ...rest }) => rest);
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
   * Send them. The form's own checks first; then each file in turn.
   *
   * One file is answered as it always was: its refusal goes to the kit form,
   * which shows it under the step that can fix it, or in the banner.
   *
   * Several are several submissions. A refusal about one file or its task is
   * shown on that file's row and the rest are still sent; a refusal about who
   * is submitting would meet every file after it, so it ends the batch and is
   * shown once (stopsTheBatch). Files that went are taken out of the form, so
   * pressing Submit again sends only what is left.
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
    if (fileRows.current().some(notATracklog)) return ownRefusal(NOT_AN_IGC_MESSAGE, "invalid_file");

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
    const several = sending.files.length > 1;
    if (!sending.compId || sending.files.some((f) => !f.taskId)) {
      return several
        ? refusal(S.chooseEveryTask)
        : ownRefusal("Choose the task you flew.", "task_not_found");
    }
    if (!user && !proposal && identifierValue.trim() === "") {
      return ownRefusal("Tell us who the track is for.", "bad_identifier");
    }
    if (sending.files.some((f) => f.pilot === "")) return refusal(S.chooseEveryPilot);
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
    const refusedRows: Record<string, string> = {};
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
      if (several) fileRows.update((rs) => rs.filter((r) => !doneRows.has(r.id)));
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
        // One file: the kit form reads the refusal and places it.
        if (!several) return outcome.refused;
        const { failure, again } = await readRefusalBody(outcome.refused);
        if (stopsTheBatch(failure)) return again;
        refusedRows[item.row.id] = failure.error;
      }
    } finally {
      settle();
    }

    const refusedCount = Object.keys(refusedRows).length;
    if (refusedCount > 0) {
      setRowErrors(refusedRows);
      return refusal(S.someNotAccepted(refusedCount, sending.files.length));
    }
    // Everything went, or is kept: the receipts, and what is still to send.
    return undefined;
  }

  /**
   * Where a refusal is shown: under the field of the step that can fix it, or
   * else in the banner with its help. The sentence is the server's, word for
   * word; a body with none still says something.
   */
  function shapeRefusal(_refusal: Refusal, body: unknown): Refusal {
    const failure = submitErrorFrom(body);
    const field = refusalField(failure, !!user);
    // A collapsed task step has no field to show it under. Open it first, so
    // the list is there when the form looks for the field.
    if (field === SUBMIT_FIELD.task) flushSync(() => setTaskListPinned(true));
    // The same for a refusal about who the track is for, while the form is
    // showing the logger's pilot in place of the fields that ask: the
    // proposal goes, and the fields are there to carry the message.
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
    setRowErrors(item.refused && row ? { [row.id]: S.outboxRefused(item.refused.error) } : {});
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

  // The task step is one line when a person named the task, or the file did:
  // an answer to check, with Change beside it. The form's own guess, or
  // nothing chosen, is a question, and the list is open to answer it.
  const taskCollapsed = single && !taskListPinned && !!taskId && taskSource !== "default";
  // No connection: the tasks are the copy kept on this device, and say so.
  const keptTasksNote = keptFrom ? (
    <p role="status" className="text-sm text-muted-foreground" data-testid="tasks-kept">
      {S.tasksKept(keptFrom.slice(0, 10))}
    </p>
  ) : null;
  const taskNote = (
    <>
      {keptTasksNote}
      <TaskNoteLine note={only?.note ?? null} nameOf={taskNameOf} onSwitch={pickTask} />
    </>
  );
  const pilotOptions = [
    { value: SELF, label: user?.name ? `Myself (${user.name})` : "Myself" },
    ...pilots.map((p) => ({
      value: p.comp_pilot_id,
      label: `${p.name} (${p.pilot_class})`,
    })),
  ];

  // ── Who the track is for: what is asked ONCE, however many files there
  // are. With several files and a submitter who may submit for others, each
  // file's pilot is on its own card, and this is nothing — unless one of the
  // files is the submitter's own, whose registration is theirs to confirm.
  const perFilePilots = !single && canUploadOnBehalf;
  const who: React.ReactNode = user ? (
    perFilePilots && !(anySelf && compId) ? null : (
      <div className="flex flex-col gap-4">
        {/* A collapsed list, not a popover (#638): a roster runs to dozens of
            pilots, and on a phone a floating list of them opens over the form
            and can be covered by the keyboard the search box summons.
            Collapsed it is one row either way. */}
        {perFilePilots ? null : canUploadOnBehalf ? (
          <SearchableChoiceList
            label="Submitting for"
            // The file's logger chose, and says so; a pick stands.
            description={formPilot.fromLogger ? S.pilotFromLogger(formPilot.fromLogger) : undefined}
            value={formPilot.value}
            onChange={(v) => {
              setOnBehalfOf(v || SELF);
              setOnBehalfPicked(true);
            }}
            options={pilotOptions}
            searchLabel="Search pilots"
            searchPlaceholder="Type a pilot's name"
          />
        ) : (
          // Nobody else to choose: a control with one option is a sentence
          // pretending to be a choice.
          <div className="flex flex-col gap-2">
            <Label>Submitting for</Label>
            <p className="text-sm text-muted-foreground">
              {user.name ? `Myself (${user.name})` : "Myself"}
            </p>
          </div>
        )}
        {/* Only when submitting as themselves: a pilot picked from the roster
            already names an exact registration. */}
        {anySelf && compId ? (
          <RegistrationPicker
            registration={registration}
            chosen={chosenRegistration}
            onChoose={setChosenRegistration}
            onIdentifier={setIdentifierOverride}
            identifierOverride={identifierOverride}
            accountEmail={user.email ?? ""}
          />
        ) : null}
      </div>
    )
  ) : proposal ? (
    <LoggerProposal
      pilot={proposal}
      fileCount={rows.length}
      onDismiss={() => setDismissedProposal(proposal.comp_pilot_id)}
    />
  ) : (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        No account needed — we&rsquo;ll find you on the roster.
      </p>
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
  // Said BEFORE anything is sent, not after the fact. Both halves are true of
  // every submission that changes anything: the audit log is the
  // competition's public transparency record, and every upload emails the
  // registered pilot (see track-notice-email.ts). A file that was already on
  // file changes nothing, so it does neither.
  const notice = (
    <p className="text-sm text-muted-foreground">
      Submissions are logged publicly and emailed to the registered pilot.
    </p>
  );

  return (
    // The form wraps the page, because Submit is in the bar. `contents`, so
    // the bar still sticks to the page (components/SettingsForm.tsx).
    <Form
      className="contents"
      onSubmit={upload}
      shapeRefusal={shapeRefusal}
      onSuccess={() => setDone(true)}
    >
      <Page
        bar={
          // A top-level page: the main menu stays where a form under another
          // page has Cancel. Submit is live once there is a file to send;
          // everything else it needs is asked for when it is pressed.
          <PageBar
            title={TITLE}
            commit={
              <SubmitButton
                className={commitClass}
                pendingLabel="Submitting"
                isDisabled={rows.length === 0}
              >
                Submit
              </SubmitButton>
            }
          />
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
                <span>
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

      <StepBox n={1} title="Your IGC file" fields={[SUBMIT_FIELD.file]}>
        <div className="flex flex-col gap-4">
          <IgcFilesField
            rows={rows}
            rowErrors={rowErrors}
            timezone={selectedComp?.timezone ?? null}
            onReplace={(files) => {
              chosenByHand.current = true;
              replaceFiles(files);
            }}
            onAdd={(files) => {
              chosenByHand.current = true;
              fileRows.add(files);
            }}
          />
          {/* Several files all go to one competition, said once, here. */}
          {single ? null : (
            <>
              {keptTasksNote}
              <CompetitionLine
                comps={comps}
                comp={selectedComp}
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
      {rows.length === 0 ? null : single ? (
        <>
          <StepBox
            n={2}
            title="Which task did you fly?"
            answered={
              taskCollapsed ? taskLine(selectedComp, selectedTask, prefill, linkedNames) : null
            }
            onChange={prefilledComp && !openComps ? undefined : () => setTaskListPinned(true)}
            note={taskNote}
            fields={[SUBMIT_FIELD.task]}
          >
            <div className="flex flex-col gap-3">
              {taskNote}
              <TaskPicker
                comps={openComps}
                compId={compId}
                taskId={taskId}
                onPick={(nextComp, nextTask) => {
                  pickTask({ compId: nextComp, taskId: nextTask });
                  // Deliberately does NOT collapse the step. Picking a task is
                  // not finishing with it: a pilot who has just chosen wants to
                  // see the dates either side to confirm, and changing their
                  // mind should not cost a Change button. The list stays until
                  // they leave the page.
                  setTaskListPinned(true);
                }}
              />
            </div>
          </StepBox>
          <StepBox n={3} title={WHO_TITLE} fields={WHO_FIELDS}>
            <div className="flex flex-col gap-3">
              {who}
              {notice}
            </div>
          </StepBox>
        </>
      ) : (
        <>
          {/* Several files: a card each, holding the file's flight, its task
              and, when the submitter may submit for others, its pilot. */}
          {plan.files.map((f) => (
            <FileCard
              key={f.row.id}
              row={f.row}
              timezone={selectedComp?.timezone ?? null}
              error={rowErrors[f.row.id]}
              onRemove={() => removeFile(f.row.id)}
              comp={selectedComp}
              taskId={f.taskId}
              note={f.note}
              onPickTask={(choice) =>
                fileRows.update((rs) =>
                  rs.map((r) => (r.id === f.row.id ? { ...r, handTask: choice } : r))
                )
              }
              pilot={canUploadOnBehalf ? pilotOf(f.row) : null}
              pilotOptions={pilotOptions}
              onPickPilot={(value) =>
                fileRows.update((rs) =>
                  rs.map((r) => (r.id === f.row.id ? { ...r, handPilot: value } : r))
                )
              }
            />
          ))}
          {/* What is asked once for all the files. With a pilot on every
              card and none of them the submitter, nothing is left to ask. */}
          {who ? (
            <StepBox n={2} title={WHO_TITLE} fields={WHO_FIELDS}>
              <div className="flex flex-col gap-3">
                {who}
                {notice}
              </div>
            </StepBox>
          ) : (
            notice
          )}
        </>
      )}
      </Page>
    </Form>
  );
}
