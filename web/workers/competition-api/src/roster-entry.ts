/**
 * Which roster entry a signed-in pilot's track is for — and NEVER, silently,
 * a second one.
 *
 * In two steps, because a refused track must leave the roster as it was:
 *
 *   `findEntry()`    works it out. READ-ONLY, and asked before the body is
 *                    read, so a question the pilot has to answer costs a
 *                    header parse and not a megabyte.
 *   `settleEntry()`  links or makes the entry. Called by the upload pipeline
 *                    (`ingestTrackSubmission`) once the file has passed every
 *                    check, just before it is stored.
 *
 * What the split and the order prevent: a pilot the organiser registered with
 * a mistyped email, whose own profile carries no national ids, matches
 * nothing. Making them a fresh entry would register them twice — the
 * organiser's entry sitting empty, a self-made one carrying the track — and
 * the pilot count feeds launch validity (S7F §10.1), so the phantom is a
 * scoring input too. So if there is ANY unclaimed registration in the comp,
 * the answer is "ask the pilot" (step 4). That rule looks at no names at all —
 * see `nameAffinity` for why names order the question but never answer it.
 */

import { linkEntry, type EntryLink } from "@glidecomp/worker-kit/entry-links";
import {
  ID_FIELDS,
  PILOT_IDENTIFIER_LABELS,
  entriesToLink,
  findUnclaimedRegistrations,
  linkSentence,
  orderByLikelihood,
  type EntryMatch,
} from "./pilot-linker";
import { maskEmail } from "./submission-gate";
import { MAX_PILOTS_PER_COMP } from "./validators";

/**
 * Which registration a signed-in pilot says this track belongs to.
 *
 * `auto` is the ordinary case — nothing was said, so the server works it out
 * (and refuses to guess when it cannot). The other two come from the
 * `x-comp-pilot` header, and are the pilot answering the question.
 */
export type SelfClaim =
  | { kind: "auto" }
  | { kind: "row"; compPilotId: number }
  | { kind: "new" };

/** A registration the pilot might be, offered when the server will not guess. */
export interface IdentityCandidate {
  comp_pilot_id: number;
  registered_pilot_name: string;
  pilot_class: string;
  /** Masked, so a pilot can recognise their own old address without the
   *  roster becoming an address book. */
  notify_email_masked: string | null;
}

/** The entry the track is for, once there is an answer. */
export type EntryPlan =
  /** On the roster under this account already. */
  | { outcome: "existing"; compPilotId: number; name: string; confirmed: boolean }
  /** An entry the account's email or an ID matches. */
  | { outcome: "matched"; link: EntryMatch }
  /** An entry the pilot pointed at themselves. */
  | { outcome: "chosen"; link: EntryLink }
  /** A new entry, after declining this many unclaimed ones. */
  | { outcome: "register"; declined: number };

export type EntryAnswer =
  | EntryPlan
  | { outcome: "ambiguous"; candidates: IdentityCandidate[] }
  | { outcome: "registration-closed" }
  | { outcome: "full" }
  | {
      outcome: "claim-rejected";
      reason: "not_found" | "already_claimed" | "already_registered" | "unlinked";
    };

/** Has the competition as many pilots as one can hold? */
export async function rosterIsFull(db: D1Database, compId: number): Promise<boolean> {
  const roster = await db
    .prepare("SELECT COUNT(*) AS cnt FROM comp_pilot WHERE comp_id = ?")
    .bind(compId)
    .first<{ cnt: number }>();
  return (roster?.cnt ?? 0) >= MAX_PILOTS_PER_COMP;
}

export async function findEntry(
  db: D1Database,
  compId: number,
  pilot: { pilotId: number; name: string; email: string },
  /** False when `comp.open_registration` is off — an unknown pilot is refused
   *  rather than added. Claiming an existing pre-registration still works:
   *  that pilot IS on the roster, the account just had not been linked yet. */
  mayRegister: boolean,
  claim: SelfClaim = { kind: "auto" }
): Promise<EntryAnswer> {
  const { pilotId } = pilot;
  // 1. Already on the roster under this account.
  const existing = await db
    .prepare(
      `SELECT comp_pilot_id, registered_pilot_name, link_basis
       FROM comp_pilot WHERE comp_id = ? AND pilot_id = ?`
    )
    .bind(compId, pilotId)
    .first<{ comp_pilot_id: number; registered_pilot_name: string; link_basis: string | null }>();
  if (existing) {
    if (claim.kind === "row" && claim.compPilotId !== existing.comp_pilot_id) {
      // They are already somebody here. Silently moving the track to another
      // row would either hide a genuine roster duplicate (the organiser's job)
      // or act on a mis-tap. Say so instead.
      return { outcome: "claim-rejected", reason: "already_registered" };
    }
    return {
      outcome: "existing",
      compPilotId: existing.comp_pilot_id,
      name: existing.registered_pilot_name,
      confirmed: existing.link_basis !== null,
    };
  }

  // 2. The pilot named a row. Only one that nobody has, and that no organiser
  //    has unlinked them from. Strict on purpose: a wrong track is recoverable
  //    (the replaced one is kept, and can be restored), but a wrong CLAIM is a
  //    persistent identity link that redirects every future upload and shows a
  //    stranger's comp in the pilot's own flights.
  if (claim.kind === "row") {
    const row = await db
      .prepare(
        `SELECT cp.comp_pilot_id, cp.registered_pilot_name, cp.registered_pilot_email, cp.pilot_id,
                EXISTS (SELECT 1 FROM comp_pilot_unlinked un
                        WHERE un.comp_pilot_id = cp.comp_pilot_id AND un.pilot_id = ?) AS unlinked
         FROM comp_pilot cp WHERE cp.comp_pilot_id = ? AND cp.comp_id = ?`
      )
      .bind(pilotId, claim.compPilotId, compId)
      .first<{
        comp_pilot_id: number;
        registered_pilot_name: string;
        registered_pilot_email: string | null;
        pilot_id: number | null;
        unlinked: number;
      }>();
    if (!row) return { outcome: "claim-rejected", reason: "not_found" };
    if (row.unlinked) return { outcome: "claim-rejected", reason: "unlinked" };
    if (row.pilot_id !== null) return { outcome: "claim-rejected", reason: "already_claimed" };
    const theirAddress =
      row.registered_pilot_email?.toLowerCase() === pilot.email.toLowerCase();
    return {
      outcome: "chosen",
      link: {
        comp_pilot_id: row.comp_pilot_id,
        comp_id: compId,
        registered_pilot_name: row.registered_pilot_name,
        linked_to: null,
        basis: theirAddress ? "email" : null,
      },
    };
  }

  // 3. An exact email or ID match is the organiser's own entry for them. If
  //    they were registered twice in one comp, the first is taken and the
  //    other stays unlinked, for the organiser to resolve.
  const [match] = await entriesToLink(db, pilotId, { comp_id: compId });
  if (match) return { outcome: "matched", link: match };

  // 4. THE GUARANTEE. While there is anything on this roster the pilot could
  //    be, and they have not said "none of these", nobody is registered.
  const unclaimed = await findUnclaimedRegistrations(db, compId, pilotId);
  if (unclaimed.length > 0 && claim.kind !== "new") {
    return {
      outcome: "ambiguous",
      candidates: orderByLikelihood(unclaimed, pilot.name).map((r) => ({
        comp_pilot_id: r.comp_pilot_id,
        registered_pilot_name: r.registered_pilot_name,
        pilot_class: r.pilot_class,
        notify_email_masked: maskEmail(r.registered_pilot_email),
      })),
    };
  }

  // 5. Nothing to be, and the comp does not accept self-registration.
  if (!mayRegister) return { outcome: "registration-closed" };

  // 6. Genuinely new, if there is room for one more.
  if (await rosterIsFull(db, compId)) return { outcome: "full" };
  return { outcome: "register", declined: unclaimed.length };
}

/** Is the entry this account's for certain, once the plan is carried out? */
export function planConfirms(plan: EntryPlan): boolean {
  switch (plan.outcome) {
    case "existing":
      return plan.confirmed;
    case "register":
      return true;
    default:
      return plan.link.basis !== null;
  }
}

export type SettledEntry =
  /** `audit` is the line for the log, or null when nothing was written. */
  | { ok: true; compPilotId: number; audit: string | null }
  | { ok: false; reason: "taken" | "full" };

/**
 * Carry out the plan: link the entry, or add it. Not ok when somebody else
 * got there between the two steps.
 */
export async function settleEntry(
  db: D1Database,
  compId: number,
  pilot: { pilotId: number; name: string },
  pilotClass: string,
  plan: EntryPlan
): Promise<SettledEntry> {
  if (plan.outcome === "existing") {
    return { ok: true, compPilotId: plan.compPilotId, audit: null };
  }
  if (plan.outcome === "register") return register(db, compId, pilot, pilotClass, plan.declined);

  const { link } = plan;
  if (!(await linkEntry(db, pilot.pilotId, link))) return { ok: false, reason: "taken" };
  return {
    ok: true,
    compPilotId: link.comp_pilot_id,
    // A claim is the PILOT'S assertion and not a match the server made, and
    // the log says which it was.
    audit:
      plan.outcome === "matched"
        ? linkSentence(plan.link, pilot.pilotId, "on first upload")
        : `${pilot.name} claimed the registration for "${link.registered_pilot_name}" when ` +
          `uploading a track${link.basis === null ? " (not confirmed)" : ""}`,
  };
}

/**
 * Add the pilot to the roster. The entry takes the IDs the pilot's own profile
 * holds: the roster is what an organiser reads and exports, and an entry with
 * a name and nothing else left them to ask each self-registered pilot for a
 * CIVL ID by hand. The IDs are the pilot's own claim, as they are on the
 * profile; the audit line names the ones that came.
 *
 * The limit is part of the INSERT, so two pilots cannot both take the last
 * place, and a second upload sent at the same moment gets the first one's
 * entry.
 */
async function register(
  db: D1Database,
  compId: number,
  pilot: { pilotId: number; name: string },
  pilotClass: string,
  declined: number
): Promise<SettledEntry> {
  const profile = await db
    .prepare(`SELECT ${ID_FIELDS.join(", ")} FROM pilot WHERE pilot_id = ?`)
    .bind(pilot.pilotId)
    .first<Record<(typeof ID_FIELDS)[number], string | null>>();
  const ids = ID_FIELDS.map((kind) => profile?.[kind]?.trim() || null);
  const res = await db
    .prepare(
      `INSERT INTO comp_pilot (comp_id, pilot_id, link_basis, registered_pilot_name, pilot_class,
         ${ID_FIELDS.map((kind) => `registered_pilot_${kind}`).join(", ")})
       SELECT ?1, ?2, 'self', ?3, ?4, ${ID_FIELDS.map((_, i) => `?${i + 6}`).join(", ")}
       WHERE (SELECT COUNT(*) FROM comp_pilot WHERE comp_id = ?1) < ?5
       ON CONFLICT DO NOTHING`
    )
    .bind(compId, pilot.pilotId, pilot.name, pilotClass, MAX_PILOTS_PER_COMP, ...ids)
    .run();
  if (!res.meta.changes) {
    const already = await db
      .prepare("SELECT comp_pilot_id FROM comp_pilot WHERE comp_id = ? AND pilot_id = ?")
      .bind(compId, pilot.pilotId)
      .first<{ comp_pilot_id: number }>();
    return already
      ? { ok: true, compPilotId: already.comp_pilot_id, audit: null }
      : { ok: false, reason: "full" };
  }

  // Open registration just put someone on the roster. Without a line the
  // transparency record shows a track uploaded for a pilot it never saw join.
  // Mirrors the wording the admin registration routes use, plus how it
  // happened. (Migration 0047 finds self-registrations by this line.)
  const named = ID_FIELDS.flatMap((kind, i) =>
    ids[i] ? [`${PILOT_IDENTIFIER_LABELS[kind]} ${ids[i]}`] : []
  );
  const note = declined
    ? `, declining ${declined} unclaimed registration${declined === 1 ? "" : "s"} already on the roster`
    : "";
  return {
    ok: true,
    compPilotId: res.meta.last_row_id,
    audit:
      `Registered pilot "${pilot.name}" (class: ${pilotClass}` +
      `${named.length ? `, ${named.join(", ")}` : ""}) on first upload${note}`,
  };
}
