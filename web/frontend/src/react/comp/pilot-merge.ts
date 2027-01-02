/**
 * The words and the small decisions of "Merge with another pilot"
 * (pages/CompPilotMergePage.tsx). What a merge does is competition-api's
 * pilot-merge.ts, which the page's plan comes from; this only says it.
 */
import type { CompPilot } from "./csv";
import { fold } from "./pilot-search";
import { linkNote } from "./pilot-edit";
import { submittedBy } from "./submitted-by";

/** What one entry has on one task. */
export interface MergeRecord {
  track: {
    active: boolean;
    uploaded_at: string;
    uploaded_by_name: string | null;
    igc_pilot_name: string | null;
    /** "penalty of 10 points", or null. */
    penalty: string | null;
    penalty_reason: string | null;
    earlier_tracks: number;
  } | null;
  manual_flight: { made_goal: boolean; distance: number; set_by_name: string } | null;
  status_key: string | null;
  status_note: string | null;
}

export interface MergeTask {
  task_id: string;
  name: string;
  task_date: string;
  pilot_classes: string[];
  /** Both have a result, so the organiser chooses. */
  clash: boolean;
  same_file: boolean;
  /** In the order of `entries`. */
  records: (MergeRecord | null)[];
}

export type MergeEntry = CompPilot & {
  /** What becomes of the details when this is the entry that stays. */
  if_kept: { filled: string[]; lost: string[] };
};

/** GET /api/comp/:comp_id/pilot/:comp_pilot_id/merge?with= */
export interface MergePlan {
  state: string;
  refusal: { code: string; message: string } | null;
  entries: MergeEntry[];
  tasks: MergeTask[];
}

// ---------------------------------------------------------------------------
// Two entries that look like one pilot
// ---------------------------------------------------------------------------

const IDS = [
  ["civl_id", "CIVL ID"],
  ["safa_id", "SAFA ID"],
  ["ushpa_id", "USHPA ID"],
  ["bhpa_id", "BHPA ID"],
  ["dhv_id", "DHV ID"],
  ["ffvl_id", "FFVL ID"],
  ["fai_id", "FAI ID"],
] as const;

const words = (name: string) => fold(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** Every word of the shorter name is in the longer one, a letter counting as
 * an initial: "Tom" and "Tom Smith", "J Smith" and "SMITH Jane". */
function similarNames(a: string, b: string): boolean {
  const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length);
  const left = [...long!];
  let whole = false;
  for (const word of short!) {
    let at = left.indexOf(word);
    if (at >= 0) whole ||= word.length > 1;
    else {
      at = left.findIndex(
        (other) => (word.length === 1 || other.length === 1) && word[0] === other[0]
      );
    }
    if (at < 0) return false;
    left.splice(at, 1);
  }
  return whole;
}

/**
 * Why two entries look like one pilot, or null. It puts likely ones first in a
 * list an organiser chooses from, and points at them from a pilot's page. It
 * never chooses: two people share a name, and a family an address.
 */
export function likeness(a: CompPilot, b: CompPilot): string | null {
  if (a.email && b.email && a.email.toLowerCase() === b.email.toLowerCase()) return "Same email";
  const id = IDS.find(([key]) => a[key] && a[key] === b[key]);
  if (id) return `Same ${id[1]}`;
  return similarNames(a.name, b.name) ? "Similar name" : null;
}

/** The other entries that may be this pilot, in the roster's order. */
export function lookAlikes(pilot: CompPilot, roster: CompPilot[]): { pilot: CompPilot; why: string }[] {
  return roster.flatMap((other) => {
    if (other.comp_pilot_id === pilot.comp_pilot_id) return [];
    const why = likeness(pilot, other);
    return why ? [{ pilot: other, why }] : [];
  });
}

// ---------------------------------------------------------------------------
// The details, side by side
// ---------------------------------------------------------------------------

function accountWords(e: MergeEntry): string | null {
  if (!e.linked) return null;
  const who = [e.linked_name, e.linked_username ? `@${e.linked_username}` : null, e.linked_email]
    .filter(Boolean)
    .join(" · ");
  const note = linkNote(e);
  return (who || "Linked") + (note ? ` (${note})` : "");
}

/** The details either entry has, one row each. */
export function detailRows(entries: MergeEntry[]): { label: string; values: (string | null)[] }[] {
  const rows: [string, (e: MergeEntry) => string | number | null][] = [
    ["Class", (e) => e.pilot_class],
    ["Account", accountWords],
    ["Email", (e) => e.email],
    ...IDS.map(([key, label]): [string, (e: MergeEntry) => string | null] => [label, (e) => e[key]]),
    ["Glider", (e) => e.glider],
    ["Team", (e) => e.team_name],
    ["Driver", (e) => e.driver_contact],
    ["WPRS points", (e) => e.wprs_points],
    ["Start order", (e) => e.first_start_order],
  ];
  return rows
    .map(([label, of]) => ({
      label,
      values: entries.map((e) => {
        const value = of(e);
        return value === null || value === "" ? null : String(value);
      }),
    }))
    .filter((row) => row.values.some((v) => v !== null));
}

/** What becomes of the two entries' details, once one is chosen to keep. */
export function detailsOutcome(keep: MergeEntry, remove: MergeEntry): string[] {
  const { filled } = keep.if_kept;
  const lost = keep.if_kept.lost.filter((label) => label !== "name");
  const out = [`${keep.name} stays on the list, and ${remove.name} is removed.`];
  if (filled.length) out.push(`Filled in from ${remove.name}: ${filled.join(", ")}.`);
  if (lost.length) out.push(`Not kept from ${remove.name}: ${lost.join(", ")}.`);
  if (remove.linked) {
    out.push(
      `The GlideComp account linked to ${remove.name} moves to ${keep.name}` +
        (remove.link_state === "unconfirmed" ? ", and is still not confirmed." : ".")
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// The results
// ---------------------------------------------------------------------------

const STATUS: Record<string, string> = { absent: "Absent", dnf: "Did Not Fly", landed: "Landed" };
const statusWords = (key: string | null) => (key === null ? "Present" : (STATUS[key] ?? key));

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What counts for the pilot in this record: a track, a manual flight or a status. */
export function resultWords(record: MergeRecord): string {
  if (record.track?.active) return "Track";
  if (record.manual_flight) return "Manual flight";
  return statusWords(record.status_key);
}

/** The facts that tell this result from the other one. */
export function resultDetail(record: MergeRecord, when: (iso: string) => string): string {
  const { track, manual_flight } = record;
  const parts: string[] = [];
  if (track) {
    if (!track.active) parts.push("Has a track that does not count");
    parts.push(`${submittedBy(track.uploaded_by_name)}, ${when(track.uploaded_at)}`);
    if (track.igc_pilot_name) parts.push(`Pilot in the file: ${track.igc_pilot_name}`);
    if (track.penalty) {
      parts.push(capital(track.penalty) + (track.penalty_reason ? `: ${track.penalty_reason}` : ""));
    }
  }
  if (manual_flight) {
    if (manual_flight.made_goal) parts.push("In goal");
    parts.push(`Entered by ${manual_flight.set_by_name}`);
  }
  if (record.status_note) parts.push(`Note: ${record.status_note}`);
  return parts.join(" · ");
}

/** Where the result that was not chosen goes. */
export function notChosenWords(name: string, loser: MergeRecord, winner: MergeRecord): string {
  const out: string[] = [];
  if (loser.track && winner.track) {
    out.push(
      `${name}’s track is kept for 30 days, under Earlier tracks on the pilot’s page for this task.`
    );
    if (loser.track.penalty) out.push(`Its ${loser.track.penalty} does not move.`);
  } else if (loser.track) {
    out.push(`${name}’s track stays on file and does not count.`);
  }
  if (loser.manual_flight) out.push(`${name}’s manual flight no longer counts.`);
  if (loser.status_key === "dnf" || loser.status_key === "absent") {
    out.push(`${name}’s ${statusWords(loser.status_key)} is removed.`);
  }
  return out.join(" ");
}

/** A warning where the class of the entry kept is not one the task scores:
 * the result goes with the pilot, and out of the scores. */
export function unscoredClassWarning(
  task: MergeTask,
  keep: MergeEntry,
  result: MergeRecord | null
): string | null {
  const flew = result?.track?.active || result?.manual_flight;
  if (!flew || task.pilot_classes.includes(keep.pilot_class)) return null;
  return `${task.name} is not for the class ${keep.pilot_class}, so this flight will not be scored.`;
}
