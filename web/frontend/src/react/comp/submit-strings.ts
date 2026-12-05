/**
 * Every sentence the file-first submit form added, in one place.
 *
 * Wording is the owner's call (CLAUDE.md, "Propose UI wording before you
 * change it"). These were proposed with the change that built them and listed
 * in its pull request, so that changing one is an edit to this file and to
 * nothing else: no component, test or e2e assertion spells any of them out a
 * second time — they import the function.
 *
 * The form's older copy (the step titles, the refusals, the receipt) stays
 * where it was, in SubmitTrackSteps.tsx and submit-track.ts.
 */
import { formatTaskDate } from "../lib/format";

/** "Sat, 5 Dec 2026": a flight's day, said the way a task's date is. */
const day = (isoDay: string) => formatTaskDate(isoDay);

/** "3 files" / "1 file". */
const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

export const SUBMIT_STRINGS = {
  // ── Step 1: the file ──────────────────────────────────────────────────────
  /** Under the button, before anything is chosen. */
  severalFilesHint: "You can choose several files at once.",
  addAnotherFile: "Add another file…",
  /** A row's button, and the name a screen reader is given for it. */
  remove: "Remove",
  removeFile: (name: string) => `Remove ${name}`,
  readingFile: "Reading the file…",
  /** A file with no flight the browser could read. It may still be sent. */
  noFlightInFile:
    "We could not read a flight in this file. You can still submit it, and the organiser will see it as it is.",
  notATracklog: "This is not an IGC tracklog. Choose the file your logger saved.",
  /** The line that opens a row's facts. */
  flownOn: (isoDay: string) => `Flown ${day(isoDay)}`,

  // ── Step 2: the task ──────────────────────────────────────────────────────
  taskFromFile: (isoDay: string) => `Chosen from your file, which was flown on ${day(isoDay)}.`,
  taskDisagrees: (isoDay: string, taskName: string | null) =>
    taskName
      ? `Your file was flown on ${day(isoDay)}. That is the day of ${taskName}, not of the task chosen here.`
      : `Your file was flown on ${day(isoDay)}, which is not the day of the task chosen here. Check the file and the task.`,
  switchTask: (taskName: string) => `Switch to ${taskName}`,
  taskPickOne: (isoDay: string, count: number) =>
    `${count} tasks were flown on ${day(isoDay)}. Choose the one you flew.`,
  noTaskThatDay: (isoDay: string) =>
    `Your file was flown on ${day(isoDay)}. No task that is open for tracks was flown that day. Check you chose the right file.`,
  /** Several files: the heading of one file's task, in that file's card. */
  fileTask: "Task",
  /** What a screen reader is given for one file's task list. */
  taskForFile: (name: string) => `Task for ${name}`,
  /** The name a screen reader is given for one file's Change button. */
  changeTaskForFile: (name: string) => `Change the task for ${name}`,
  chooseTaskForFile: "Choose the task this file is for.",
  /** No connection: the task list is the copy kept on the device. */
  tasksKept: (isoDay: string) =>
    `We could not reach GlideComp. These are the tasks as they were on ${day(isoDay)}.`,
  changeCompetition: "Change competition",
  competitionLabel: "Competition",

  // ── Step 3: who ───────────────────────────────────────────────────────────
  /** Signed out: the logger's pilot, shown for the submitter to confirm. */
  submittingFor: "Submitting for",
  loggerReason: (name: string, fileCount = 1) =>
    fileCount === 1
      ? `The logger that recorded this file last flew for ${name}. Submitting confirms that this is ${name}'s track.`
      : `The logger that recorded these files last flew for ${name}. Submitting confirms that these are ${name}'s tracks.`,
  notThisPilot: (name: string) => `Not ${name}?`,
  /** Signed in, choosing a registration: the entry the logger points at. */
  loggerMatchedEntry: "the logger that recorded your file last flew for this entry",
  /** Submitting for others: one file's pilot, chosen by its logger. */
  pilotFromLogger: (name: string) =>
    `Chosen from the file's logger, which last flew for ${name}. Change it if that is wrong.`,
  /** Several files: the heading of one file's pilot, in that file's card. */
  filePilot: "Pilot",
  /**
   * Read out after "Task" and "Pilot" in a file's card, and not shown: the
   * card's own heading is the file's name.
   */
  ofFile: (name: string) => ` for ${name}`,
  choosePilotForFile: "Choose the pilot this file is for.",
  /** On a file's pilot row, before one is chosen. */
  choosePilot: "Choose a pilot",

  // ── The form's own refusals ───────────────────────────────────────────────
  chooseEveryTask: "Choose the task for each file.",
  chooseEveryPilot: "Choose the pilot for each file.",
  sameTaskTwice:
    "Two of your files are set for the same task, and only one track can stand for it. Remove one, or change its task.",
  stillReading: "We are still reading your file. Try again in a moment.",

  // ── The receipt ───────────────────────────────────────────────────────────
  alreadySubmitted: "Track already submitted",
  alreadySubmittedBody: "This exact file was already on file, so nothing has changed.",
  loggerLastFlewFor: (other: string) =>
    `The logger that recorded this file last flew for ${other} in this competition. If this is ${other}'s track, ask the organiser to move it.`,
  severalSubmitted: (n: number) => `${files(n)} submitted`,
  someNotAccepted: (refused: number, total: number) =>
    `${refused} of ${total} tracks ${refused === 1 ? "was" : "were"} not accepted. ${refused === 1 ? "It is" : "They are"} still below, with the reason.`,

  // ── A track that got no answer (src/outbox.ts) ────────────────────────────
  outboxTitle: "Not sent yet",
  /** Right after Submit, when no answer came back. */
  savedNotSent: "Saved, not sent yet",
  savedNotSentBody:
    "We could not reach GlideComp, so your track is saved on this device. It has not reached the organiser. We will send it when GlideComp is open and there is a connection.",
  outboxWaiting: "Saved on this device. Waiting for a connection.",
  sendNow: "Send now",
  sendingNow: "Sending",
  removeSaved: (name: string) => `Remove ${name}`,
  /** A saved track the server answered with a refusal. */
  outboxRefused: (reason: string) => `Not accepted: ${reason}`,
  openInForm: "Open it in the form",
  /** Saved under one account, and another is signed in now. */
  outboxOtherAccount:
    "Saved while another account was signed in. Sign in to that account to send it, or remove it.",
  outboxSignIn: "Saved while you were signed in. Sign in to send it.",
  /** A toast, on whatever page the pilot is on when a saved track goes. */
  sentInBackground: (taskName: string | null) =>
    taskName ? `Your saved track for ${taskName} has been sent.` : "Your saved track has been sent.",
  /** A toast that only points at /submit, where the reason is. */
  refusedInBackground: "A saved track was not accepted. Open Submit your track to see why.",
  viewScoreCard: "View score card",
  cannotSaveForLater:
    "Could not reach GlideComp, and this browser cannot keep the track to send later. Check your connection, then try again.",
} as const;
