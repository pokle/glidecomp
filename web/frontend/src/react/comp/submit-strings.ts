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

/** "3 tracks" / "1 track". */
const tracks = (n: number) => `${n} ${n === 1 ? "track" : "tracks"}`;

export const SUBMIT_STRINGS = {
  // ── The files ─────────────────────────────────────────────────────────────
  chooseFile: "Choose IGC file…",
  addAnotherFile: "Add another file…",
  /** A file's button, and the name a screen reader is given for it. */
  remove: "Remove",
  removeFile: (name: string) => `Remove ${name}`,
  readingFile: "Reading the file…",
  /** A file with no flight the browser could read. It may still be sent. */
  noFlightInFile: "We could not read a flight in this file. You can still submit it.",
  notATracklog: "This is not an IGC tracklog.",
  /** The line that opens a file's facts. */
  flownOn: (isoDay: string) => `Flown ${day(isoDay)}`,

  // ── The competition ───────────────────────────────────────────────────────
  competitionLabel: "Competition",
  /** A button that says only "Change": what a screen reader is given for it. */
  changeCompetition: "Change competition",
  findingCompetitions: "Finding competitions flying now…",
  noCompetitionsOpen:
    "No competitions are open for submissions right now. Open your competition's task page and submit from there.",
  /** No connection: the task list is the copy kept on the device. */
  tasksKept: (isoDay: string) =>
    `We could not reach GlideComp. These are the tasks as they were on ${day(isoDay)}.`,

  // ── A file's task ─────────────────────────────────────────────────────────
  /** The heading of the task, in a file's card. */
  fileTask: "Task",
  /** A task a link named, before its name is known. */
  selectedTask: "Selected task",
  /** A task the file's day names: "Day 4 · Thu, 3 Dec 2026". A fact, not a choice. */
  taskOfTheDay: (taskName: string, isoDay: string) => `${taskName} · ${day(isoDay)}`,
  taskPickOne: (isoDay: string, count: number) => `${count} tasks were flown on ${day(isoDay)}.`,
  /** The file's day has no open task in the competition: nothing to choose. */
  noTaskThatDay: (isoDay: string, compName: string | null) =>
    `This track was flown on ${day(isoDay)}. ${compName ?? "This competition"} has no task open for that day.`,
  /** What a screen reader is given for one file's task list. */
  taskForFile: (name: string) => `Task for ${name}`,

  // ── Who ───────────────────────────────────────────────────────────────────
  /** Signed out: the logger's pilot, shown for the submitter to confirm. */
  loggerReason: (name: string) => `The logger that recorded this file last flew for ${name}.`,
  notThisPilot: (name: string) => `Not ${name}?`,
  /** Signed in, choosing a registration: the entry the logger points at. */
  loggerMatchedEntry: "the logger that recorded your file last flew for this entry",
  /** Submitting for others: one file's pilot, chosen by its logger. */
  pilotFromLogger: "Chosen from the file's logger.",
  /** The heading of the pilot, in a file's card. */
  filePilot: "Pilot",
  /**
   * The submitter's own roster entry, named as it is filed: by the entry's
   * name, not the account's. "Myself (Tushar Pokle)" over an entry named
   * Rohan Holtkamp read both ways (Big K 2026).
   */
  ownEntry: (name: string, pilotClass: string) => `${name} (${pilotClass}) — your entry`,
  /** Not on the roster yet: "Myself" is the account, which submitting adds. */
  myself: (accountName: string | null | undefined) =>
    accountName ? `Myself (${accountName})` : "Myself",
  /**
   * Under "Which of these is you?", for somebody who may file for others:
   * answering it with another pilot's entry links that entry to their own
   * account, and every "Myself" upload after it goes there.
   */
  notForOthers:
    "Filing for someone else? Choose them under Pilot instead. Picking their entry here links it to your account.",
  /** Under the submitter's own entry, when it carries another name than their account. */
  entryNotYours: (accountName: string) =>
    `This entry is linked to your account (${accountName}). If it isn't you, ask the organiser to unlink it.`,
  /**
   * Read out after "Task" and "Pilot" in a file's card, and not shown: the
   * card's own heading is the file's name.
   */
  ofFile: (name: string) => ` for ${name}`,
  /** On a file's pilot row, before one is chosen. */
  choosePilot: "Choose a pilot",
  /**
   * Under "Pilot" on every card but the one that asks who the pilot is: the
   * question is asked once, on the first file it is about.
   */
  samePilotAs: (fileName: string) => `The same pilot as ${fileName}.`,

  // ── Not sent yet ──────────────────────────────────────────────────────────
  // A pilot read the form, with their file's card on it, as done, and never
  // pressed Submit (December 2026). Until it is pressed the page says, on
  // every card and under the last one, that nothing has gone.
  /** The commit button, once there is a file: "Submit 1 track". */
  submitTracks: (n: number) => `Submit ${tracks(n)}`,
  /** What follows "Submit" on the bar's button: "1 track". */
  trackCount: tracks,
  /** On each file's card, until it has gone. */
  notSent: "Not sent",
  /** On each file that has gone, in the list of what went. */
  sent: "Sent",
  /** Under the last card, before the line about what a submission does. */
  notSentYet: "Not sent yet.",
  pressSubmit: (n: number) =>
    `Press Submit to send ${n === 1 ? "this track" : "these tracks"} to the organiser.`,
  /**
   * Said before anything is sent, so it must be true of every pilot. A pilot
   * with no email on the roster and no account is not emailed (issue #802),
   * and the form must not say which pilots those are: that would tell anyone
   * whom they could submit as unseen.
   */
  loggedAndEmailed:
    "Submissions are logged publicly and emailed to the registered pilot when we have their address.",
  /** Asked when the pilot leaves with files chosen and not sent. */
  leaveTitle: (n: number) => (n === 1 ? "Your track has not been sent" : "Your tracks have not been sent"),
  leaveMessage: (n: number) =>
    `If you leave now, ${n === 1 ? "it" : "they"} will not reach the organiser.`,
  leaveConfirm: "Leave without submitting",
  leaveCancel: "Stay",

  // ── The form's own refusals ───────────────────────────────────────────────
  chooseCompetition: "Choose a competition.",
  /** On the card of a file with no task, or no pilot, when Submit is pressed. */
  chooseTask: "Choose a task.",
  choosePilotFirst: "Choose a pilot.",
  sameTaskTwice:
    "Two of your files are set for the same task, and only one track can stand for it. Remove one, or change its task.",
  stillReading: "We are still reading your file. Try again in a moment.",

  // ── The receipt ───────────────────────────────────────────────────────────
  alreadySubmitted: "Track already submitted",
  alreadySubmittedBody: "This exact file was already on file, so nothing has changed.",
  loggerLastFlewFor: (other: string) =>
    `The logger that recorded this file last flew for ${other} in this competition. If this is ${other}'s track, ask the organiser to move it.`,
  severalSubmitted: (n: number) => `${files(n)} submitted`,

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
