/**
 * What the pilot page sends when Done is pressed, worked out without the
 * sheet: the draft is the same ParsedRow the CSV import uses, so the
 * trimming, the blank-means-null rule and the WPRS parsing are the import's
 * own (csv.ts), not a second copy.
 *
 * An existing pilot is saved with a PATCH of the fields that CHANGED, and
 * nothing else. The server audits each field it is sent and re-decides the
 * pilot's account link only when an identity field moves, so sending the
 * whole row would be heard as an edit to every field (see nextPilotLink in
 * competition-api's routes/pilot.ts).
 */
import {
  normalizeRow,
  parsedRowToBulk,
  parsePoints,
  pilotToRow,
  type BulkPilotRow,
  type CompPilot,
  type ParsedRow,
} from "./csv";

/** The editable fields, in the order the bulk row names them. */
type EditableKey = Exclude<keyof BulkPilotRow, "comp_pilot_id">;

/** The PATCH body for an edited pilot: only the fields that changed. */
export function patchBody(original: CompPilot, draft: ParsedRow): Partial<BulkPilotRow> {
  const before = parsedRowToBulk(normalizeRow(pilotToRow(original)));
  const after = parsedRowToBulk(normalizeRow(draft));
  const out: Partial<Record<EditableKey, unknown>> = {};
  for (const key of Object.keys(after) as EditableKey[]) {
    if (key === ("comp_pilot_id" as string)) continue;
    if ((before[key] ?? null) !== (after[key] ?? null)) out[key] = after[key] ?? null;
  }
  return out as Partial<BulkPilotRow>;
}

/** The POST body for a new pilot. */
export function createBody(draft: ParsedRow): BulkPilotRow {
  const { comp_pilot_id: _drop, ...row } = parsedRowToBulk(normalizeRow(draft));
  return row;
}

/** Whether the draft holds anything at all — a new pilot left blank is no pilot. */
export function isBlankDraft(draft: ParsedRow): boolean {
  const row = normalizeRow(draft);
  return Object.entries(row).every(
    ([key, value]) => key === "pilot_class" || value === null || value === ""
  );
}

/** Whether a draft differs from what it started as. */
export function isDirtyDraft(start: ParsedRow, draft: ParsedRow): boolean {
  return (
    JSON.stringify(parsedRowToBulk(normalizeRow(start))) !==
    JSON.stringify(parsedRowToBulk(normalizeRow(draft)))
  );
}

/** A deliberately loose shape check; the server holds the real rule. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Field-by-field reasons the draft cannot be saved. Empty when it can. */
export function draftProblems(
  draft: ParsedRow,
  compClasses: string[]
): Partial<Record<"name" | "pilot_class" | "email" | "wprs_points", string>> {
  const row = normalizeRow(draft);
  const problems: Partial<Record<"name" | "pilot_class" | "email" | "wprs_points", string>> = {};
  if (!row.name) problems.name = "Enter the pilot's name.";
  if (!row.pilot_class || !compClasses.includes(row.pilot_class)) {
    problems.pilot_class = "Choose a class.";
  }
  if (row.email && !EMAIL_SHAPE.test(row.email)) {
    problems.email = "Enter an email address like name@example.com.";
  }
  if (row.wprs_points !== null && parsePoints(row.wprs_points) === null) {
    problems.wprs_points =
      "Enter World Pilot Ranking Scheme points as a number above 0, like 261.5.";
  }
  return problems;
}

/** What an entry's page knows of its link, as the server answers it. */
export type EntryLinkFacts = Pick<
  CompPilot,
  "linked" | "link_state" | "linked_account" | "linked_name" | "linked_email" | "linked_username"
>;

/**
 * What an organiser is told about a link that nothing has confirmed: the pilot
 * registered themselves, or an account was matched by an ID or chose the
 * entry. Null when there is nothing to say.
 */
export function linkNote(link: EntryLinkFacts): "added themselves" | "not confirmed" | null {
  if (link.link_state === "self") return "added themselves";
  if (link.link_state === "unconfirmed") return "not confirmed";
  return null;
}

/**
 * The Contact section's first line for a pilot whose roster entry is linked
 * to an account, or null when it is not.
 *
 * It names the account as far as an organiser may know it: its name, its
 * @username, and its email address where they entered that address here
 * themselves.
 *
 * Plain text, not a link: `/u/:username` shows the VIEWER's own flights
 * whatever name is in it, so there is no page of the account's to link to.
 */
export function linkedAccountLine(link: EntryLinkFacts): string | null {
  if (!link.linked) return null;
  const parts = [
    link.linked_name,
    link.linked_username ? `@${link.linked_username}` : null,
    link.linked_email,
  ].filter((v): v is string => !!v);
  const account =
    parts.length === 0
      ? "Linked to a GlideComp account"
      : `Linked to the GlideComp account ${parts.join(" · ")}`;
  const note = linkNote(link);
  if (note === "added themselves") return `${account}. They added themselves.`;
  return note ? `${account}, ${note}` : account;
}

/** What confirming an account changes, said beside the button that does it. */
export function confirmHint(pilot: CompPilot): string {
  return (
    `Confirm it if the account is ${pilot.name}’s. Until then it cannot change a result that ` +
    `somebody else entered` +
    (pilot.email
      ? `, and emails about their tracks go to the address below.`
      : `, and it is not sent the link that puts a replaced track back.`)
  );
}

/**
 * The Contact section's first line for an entry with nobody, when that is news:
 * an organiser unlinked the account that has the address on it.
 */
export const NOT_LINKED = "Not linked to a GlideComp account";

/** Said beside Link account: what the button is for. */
export const LINK_AGAIN_HINT =
  "The account with the email address below was unlinked. It stays unlinked until you press Link account.";

/** The toast after Link account. */
export function linkedAgain(name: string, link: EntryLinkFacts): string {
  return `Linked ${name} to ${accountHandle(link) ?? "their GlideComp account"}`;
}

/** What the Email field says it is for. It decides which account gets the entry. */
export function emailHint(link: EntryLinkFacts | null): string {
  if (link?.link_state === "unlinked") {
    return "The address they sign in with. Change it if they use another.";
  }
  if (!link?.linked) return "The address they sign in with — it's how their tracks find them.";
  if (link.linked_email) return "The address of their account. It links them to this entry.";
  if (link.link_state === "unconfirmed") {
    return "The address they sign in with. The account that has it gets this entry.";
  }
  return (
    "Leave empty unless you hold a different address for them. Their account already connects " +
    "them to their tracks."
  );
}

/** How the unlink action names a linked account: its handle, its address, or its name. */
function accountHandle(link: EntryLinkFacts): string | null {
  return (
    (link.linked_username ? `@${link.linked_username}` : link.linked_email) ||
    (link.linked_name ? `${link.linked_name}’s account` : null)
  );
}

/**
 * The words of "Unlink account" on a linked pilot's page: its confirmation and
 * the toast after it. Only the link goes — the entry, its tracks and its
 * scores stay. The confirmation says where this entry's emails go next, where
 * that changes (track-notice-email.ts), that the account cannot
 * come back by itself, and how an organiser brings it back: with its address on
 * the entry already, by the button that takes this one's place.
 */
export function unlinkWords(
  pilot: CompPilot,
  link: EntryLinkFacts = pilot
): {
  title: string;
  message: string;
  done: string;
} {
  const account = accountHandle(link);
  const name = pilot.name;
  const emails =
    link.link_state === "unconfirmed" || link.linked_email
      ? ""
      : pilot.email
        ? ", and emails about this entry will go to the address below instead"
        : ", and nobody will be emailed about this entry until you add an address";
  return {
    title: account ? `Unlink ${name} from ${account}?` : `Unlink ${name} from their GlideComp account?`,
    message:
      `Their tracks and scores stay as they are. Tracks submitted as “Myself” from ` +
      `${account ?? "that account"} will no longer go to ${name}${emails}. ` +
      (link.linked_email
        ? `The account stays unlinked until you press Link account.`
        : `The account cannot be linked to this entry again unless you enter its email address here.`),
    done: account ? `Unlinked ${name} from ${account}` : `Unlinked ${name} from their GlideComp account`,
  };
}
