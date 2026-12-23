/**
 * Who each chosen file is for, which logger pilot is proposed, and the
 * resulting task/pilot plan across the batch.
 *
 * Pure and DOM-free so the proposal, on-behalf rights and routing rules are
 * tested directly (submit-pilot-plan.test.ts) without rendering the form.
 * SubmitTrackForm holds what a person said and asks these rules on every
 * render what follows from it.
 */
import {
  SELF,
  filePilot,
  loggerConsensus,
  pilotClassFor,
  routeFiles,
  type FilePilot,
  type FileRow,
  type LoggerPilot,
  type RoutedRow,
  type TaskSelection,
} from "./submit-files";
import { SUBMIT_STRINGS as S } from "./submit-strings";
import type { OpenComp, RegistrationState } from "./submit-track";
import type { OnBehalfRoster } from "./use-submit-data";

/** A file with its routed task, its note, and the pilot it is for. */
export interface PlannedFile extends RoutedRow {
  pilot: string;
}

/** The competition and per-file task/pilot plan derived from the current form state. */
export interface SubmitPlan {
  compId: string;
  files: PlannedFile[];
}

/**
 * Whether a known on-behalf roster answer lets this person submit for other
 * pilots of the competition (as an admin, or as a listed pilot when the
 * competition has `open_igc_upload` on).
 */
export function rosterGrantsOnBehalf(
  rights: Pick<Extract<OnBehalfRoster, { state: "known" }>, "openIgcUpload" | "pilots">,
  email: string | null | undefined,
  isAdmin: boolean
): boolean {
  return (
    isAdmin ||
    (rights.openIgcUpload && rights.pilots.some((p) => p.linked_email === email))
  );
}

/** The roster entry the signed-in account is linked to, if any. */
export function ownEntryOf(registration: RegistrationState | null): string | null {
  return registration?.state === "linked" ? registration.comp_pilot.comp_pilot_id : null;
}

/**
 * The pilot class of the signed-in submitter's own registration, when known
 * (either linked, or chosen in the registration picker).
 */
export function ownClassOf(
  registration: RegistrationState | null,
  chosenRegistration: string | null
): string | null {
  if (registration?.state === "linked") return registration.comp_pilot.pilot_class;
  if (registration?.state === "choose") {
    return (
      registration.candidates.find((c) => c.comp_pilot_id === chosenRegistration)?.pilot_class ??
      null
    );
  }
  return null;
}

/**
 * Signed out: the one pilot EVERY chosen file's logger last flew for, and
 * whether that proposal is still shown in place of the fields that ask who
 * the track is for. One file with no logger, or two loggers that flew for
 * two pilots, and nobody is proposed.
 */
export function proposedLoggerPilot({
  signedIn,
  rows,
  known,
  identityTyped,
  dismissedProposal,
}: {
  signedIn: boolean;
  rows: readonly FileRow[];
  known: Readonly<Record<string, LoggerPilot | null>>;
  identityTyped: boolean;
  dismissedProposal: string | null;
}): { offered: LoggerPilot | null; proposal: LoggerPilot | null } {
  const offered = signedIn ? null : loggerConsensus(rows, known);
  const proposal =
    offered && !identityTyped && dismissedProposal !== offered.comp_pilot_id ? offered : null;
  return { offered, proposal };
}

/**
 * Options for the per-file pilot picker: "Myself" (named as the linked entry
 * when there is one) followed by every other pilot on the roster.
 */
export function pilotOptionsFor({
  pilots,
  ownEntry,
  registration,
  accountName,
}: {
  pilots: readonly { comp_pilot_id: string; name: string; pilot_class: string }[];
  ownEntry: string | null;
  registration: RegistrationState | null;
  accountName: string | null | undefined;
}): { value: string; label: string }[] {
  return [
    {
      value: SELF,
      label:
        registration?.state === "linked"
          ? S.ownEntry(
              registration.comp_pilot.registered_pilot_name,
              registration.comp_pilot.pilot_class
            )
          : S.myself(accountName),
    },
    ...pilots
      .filter((p) => p.comp_pilot_id !== ownEntry)
      .map((p) => ({
        value: p.comp_pilot_id,
        label: `${p.name} (${p.pilot_class})`,
      })),
  ];
}

/**
 * Build the per-file pilot resolver and batch planner for the current form
 * state. Keeps the class lookup, logger fallback and task routing consistent
 * between what the page renders and what `upload()` submits.
 */
export function createSubmitPlanner({
  signedIn,
  comps,
  base,
  compNamed,
  preferCompId,
  canUploadOnBehalf,
  pilots,
  registration,
  chosenRegistration,
  known,
  proposal,
  single,
  actsAsAdmin,
}: {
  signedIn: boolean;
  comps: readonly OpenComp[];
  base: TaskSelection;
  compNamed: boolean;
  preferCompId: string | null;
  canUploadOnBehalf: boolean;
  pilots: readonly { comp_pilot_id: string; pilot_class: string }[];
  registration: RegistrationState | null;
  chosenRegistration: string | null;
  known: Readonly<Record<string, LoggerPilot | null>>;
  proposal: LoggerPilot | null;
  single: boolean;
  actsAsAdmin: boolean;
}): {
  ownEntry: string | null;
  ownClass: string | null;
  pilotOf: (row: FileRow) => FilePilot;
  pilotClassOf: (row: FileRow) => string | null;
  planFor: (files: readonly FileRow[]) => SubmitPlan;
} {
  const ownEntry = ownEntryOf(registration);
  const ownClass = ownClassOf(registration, chosenRegistration);

  const pilotOf = (row: FileRow): FilePilot =>
    filePilot(row, {
      forOthers: canUploadOnBehalf,
      ownEntry,
      known,
      roster: pilots,
      single,
      actsAsAdmin,
    });

  // The class of the pilot a file is for, which settles which of two classes'
  // tasks flown the same day is theirs.
  const pilotClassOf = (row: FileRow): string | null =>
    signedIn ? pilotClassFor(pilotOf(row).value, ownClass, pilots) : (proposal?.pilot_class ?? null);

  const planFor = (files: readonly FileRow[]): SubmitPlan => {
    const routed = routeFiles(comps, files, base, { compNamed, preferCompId, pilotClassOf });
    return {
      compId: routed.compId,
      files: routed.rows.map((r) => ({ ...r, pilot: pilotOf(r.row).value })),
    };
  };

  return { ownEntry, ownClass, pilotOf, pilotClassOf, planFor };
}
