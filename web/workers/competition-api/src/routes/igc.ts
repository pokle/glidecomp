import { Hono } from "hono";
import { KML_MIME_TYPE, trackKmlFilename, trackToKML } from "@glidecomp/engine";
import type { AuthedEnv } from "../env";
import { encodeId, decodeId } from "../sqids";
import { sqidsMiddleware } from "../middleware/sqids";
import { requireAuth, optionalAuth, requireCompAdmin } from "../middleware/auth";
import { isCompAdmin } from "../super-admin";
import {
  updatePenaltySchema,
  trackQualityOverrideSchema,
  moveTrackSchema,
  restoreTrackSchema,
  validated,
} from "../validators";
import { audit } from "../audit";
import { describePenalty, describePenaltyChange } from "../penalty-audit";
import { bumpAndRevalidateScores, storedBodyCacheControl } from "../score-store";
import { fetchIgcFile } from "../scoring";
import { getStoredObject, hasBody, storedObjectResponse } from "../stored-file";
import {
  ID_FIELDS as ROSTER_ID_KINDS,
  PILOT_IDENTIFIER_LABELS,
  findUnclaimedRegistrations,
  linkExistingRegistrations,
  orderByLikelihood,
} from "../pilot-linker";

type RosterIdKind = (typeof ROSTER_ID_KINDS)[number];
import {
  supersedeActiveManualFlights,
  markLandedFromEvidence,
} from "../manual-flight-store";
import {
  ingestTrackSubmission,
  igcSha256Hex,
  parseUploadedIgc,
  MAX_PILOTS_PER_TASK,
} from "../track-upload";
import { validateAndDecompressIgc } from "../igc-validation";
import { applyStatusOnTrackUpload } from "./pilot-status";
import { trackPlacementRefusal, formatCalendarDay } from "../track-day";
import { deleteWithTrackFiles, trackFilesOf } from "../track-files";
import { restorableTrack, restoreTrackVersion } from "../track-restore";
import { endRestoreLinks, keptUntil, keptVersions, trackFileId } from "../track-versions";
import {
  maskEmail,
  organisersOf,
  othersTooLate,
  othersTooLateRefusal,
  submissionComp,
  submissionTask,
  SUBMIT_FIELD,
  uploadRejection,
} from "../submission-gate";
import { firstRow, readVisibleComp, visibleComp } from "../comp-visibility";

/**
 * Ensure a `pilot` row exists for the given user. Returns the pilot_id.
 */
async function ensurePilot(
  db: D1Database,
  userId: string,
  userName: string
): Promise<number> {
  const existing = await db
    .prepare("SELECT pilot_id FROM pilot WHERE user_id = ?")
    .bind(userId)
    .first<{ pilot_id: number }>();
  if (existing) return existing.pilot_id;

  const res = await db
    .prepare("INSERT INTO pilot (user_id, name) VALUES (?, ?)")
    .bind(userId, userName)
    .run();
  return res.meta.last_row_id;
}

/**
 * How a signed-in pilot names the registration this track is for.
 *
 * A header, not a query string, for the same reason igc-anon.ts gives: this
 * identifies a person, and query strings land in access logs, `Referer` and
 * browser history.
 *
 * `new-pilot` is hyphenated deliberately. The sqid alphabet is a–z only, so a
 * hyphenated sentinel can never collide with a real comp_pilot_id — the same
 * trick as the `open-submit` and `open-now` route segments. A bare word like
 * "new" WOULD be a decodable id and must not be used.
 */
const COMP_PILOT_HEADER = "x-comp-pilot";
const NEW_PILOT_SENTINEL = "new-pilot";

/** Parse the header into a claim. "invalid" means the value was not readable. */
function readSelfClaim(
  raw: string | undefined,
  alphabet: string
): SelfClaim | "invalid" {
  const value = raw?.trim();
  if (!value) return { kind: "auto" };
  if (value === NEW_PILOT_SENTINEL) return { kind: "new" };
  const id = decodeId(alphabet, value);
  if (id === null) return "invalid";
  return { kind: "row", compPilotId: id };
}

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

export type EnsureResult =
  | { outcome: "existing"; compPilotId: number }
  /** An exact id/email match claimed the organiser's row. */
  | { outcome: "claimed"; compPilotId: number; preRegName: string }
  /** The pilot pointed at the row themselves. */
  | { outcome: "claimed-by-choice"; compPilotId: number; preRegName: string }
  | {
      outcome: "registered";
      compPilotId: number;
      declined: number;
      /** The profile's IDs the new roster entry took, worded for the audit log. */
      ids: string[];
    }
  | { outcome: "ambiguous"; candidates: IdentityCandidate[] }
  | { outcome: "registration-closed" }
  | {
      outcome: "claim-rejected";
      reason: "not_found" | "already_claimed" | "already_registered";
      compPilotId?: number;
    };

/**
 * Find, claim or create this pilot's registration in a competition — and
 * NEVER silently create a second one.
 *
 * The bug this exists to prevent: a pilot the organiser registered with a
 * mistyped email, whose own profile carries no national ids, matches nothing.
 * The old code inserted a fresh roster row, so the pilot was registered twice
 * — the organiser's entry sitting empty, a self-made one carrying the track —
 * and nobody was told. The pilot count feeds launch validity (S7F §10.1), so
 * the phantom is a scoring input too.
 *
 * The fix is step 4 below: if there is ANY unclaimed registration in this
 * comp, the answer is "ask the pilot", not "make a new one". That rule looks
 * at no names at all — see `nameAffinity` for why names order the question but
 * never answer it.
 */
async function ensureCompPilot(
  db: D1Database,
  compId: number,
  pilotId: number,
  pilotName: string,
  defaultPilotClass: string,
  /** False when `comp.open_registration` is off — an unknown pilot is refused
   *  rather than added. Claiming an existing pre-registration still works:
   *  that pilot IS on the roster, the account just had not been linked yet. */
  mayRegister: boolean,
  claim: SelfClaim = { kind: "auto" }
): Promise<EnsureResult> {
  // 1. Already on the roster under this account.
  const existing = await db
    .prepare(
      "SELECT comp_pilot_id FROM comp_pilot WHERE comp_id = ? AND pilot_id = ?"
    )
    .bind(compId, pilotId)
    .first<{ comp_pilot_id: number }>();
  if (existing) {
    if (claim.kind === "row" && claim.compPilotId !== existing.comp_pilot_id) {
      // They are already somebody here. Silently moving the track to another
      // row would either hide a genuine roster duplicate (the organiser's job)
      // or act on a mis-tap. Say so instead.
      return {
        outcome: "claim-rejected",
        reason: "already_registered",
        compPilotId: existing.comp_pilot_id,
      };
    }
    return { outcome: "existing", compPilotId: existing.comp_pilot_id };
  }

  // 2. The pilot named a row. Claim it, but only if it is genuinely unclaimed.
  //    Strict on purpose: a wrong track is recoverable (the replaced one is
  //    kept, and can be restored), but a wrong CLAIM is a persistent identity
  //    link that redirects every future upload and shows a stranger's comp in
  //    the pilot's own flights.
  if (claim.kind === "row") {
    const row = await db
      .prepare(
        `SELECT comp_pilot_id, registered_pilot_name, pilot_id
         FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?`
      )
      .bind(claim.compPilotId, compId)
      .first<{
        comp_pilot_id: number;
        registered_pilot_name: string;
        pilot_id: number | null;
      }>();
    if (!row) return { outcome: "claim-rejected", reason: "not_found" };
    if (row.pilot_id !== null) {
      return { outcome: "claim-rejected", reason: "already_claimed" };
    }
    // The same guarded update the linker uses, so a concurrent claim behaves
    // identically here: whoever writes first wins, the loser is told.
    const res = await db
      .prepare(
        "UPDATE comp_pilot SET pilot_id = ? WHERE comp_pilot_id = ? AND pilot_id IS NULL"
      )
      .bind(pilotId, row.comp_pilot_id)
      .run();
    if (!res.meta.changes) {
      return { outcome: "claim-rejected", reason: "already_claimed" };
    }
    return {
      outcome: "claimed-by-choice",
      compPilotId: row.comp_pilot_id,
      preRegName: row.registered_pilot_name,
    };
  }

  // 3. An exact id/email match claims the organiser's row by itself. Today's
  //    happy path, untouched.
  const claimed = await linkExistingRegistrations(db, pilotId, { comp_id: compId });
  if (claimed.length > 0) {
    // Take the first match — if admins pre-registered the same person
    // twice in one comp, subsequent ones will stay unlinked and still
    // show up in admin tools to resolve.
    const first = claimed[0];
    return {
      outcome: "claimed",
      compPilotId: first.comp_pilot_id,
      preRegName: first.registered_pilot_name,
    };
  }

  // 4. THE GUARANTEE. While there is anything on this roster the pilot could
  //    be, and they have not said "none of these", the INSERT below is
  //    unreachable.
  const unclaimed = await findUnclaimedRegistrations(db, compId);
  if (unclaimed.length > 0 && claim.kind !== "new") {
    return {
      outcome: "ambiguous",
      candidates: orderByLikelihood(unclaimed, pilotName).map((r) => ({
        comp_pilot_id: r.comp_pilot_id,
        registered_pilot_name: r.registered_pilot_name,
        pilot_class: r.pilot_class,
        notify_email_masked: maskEmail(r.registered_pilot_email),
      })),
    };
  }

  // 5. Nothing to be, and the comp does not accept self-registration.
  if (!mayRegister) return { outcome: "registration-closed" };

  // 6. Genuinely new. The roster entry takes the IDs the pilot's own profile
  //    holds: the roster is what an organiser reads and exports, and an entry
  //    with a name and nothing else left them to ask each self-registered
  //    pilot for a CIVL ID by hand. The IDs are the pilot's own claim, as
  //    they are on the profile; the audit entry names the ones that came.
  const profile = await db
    .prepare(
      `SELECT civl_id, safa_id, ushpa_id, bhpa_id, dhv_id, ffvl_id, fai_id
       FROM pilot WHERE pilot_id = ?`
    )
    .bind(pilotId)
    .first<Record<RosterIdKind, string | null>>();
  const ids = ROSTER_ID_KINDS.map((kind) => profile?.[kind]?.trim() || null);
  const res = await db
    .prepare(
      `INSERT INTO comp_pilot (comp_id, pilot_id, registered_pilot_name, pilot_class,
         ${ROSTER_ID_KINDS.map((kind) => `registered_pilot_${kind}`).join(", ")})
       VALUES (?, ?, ?, ?, ${ROSTER_ID_KINDS.map(() => "?").join(", ")})`
    )
    .bind(compId, pilotId, pilotName, defaultPilotClass, ...ids)
    .run();
  return {
    outcome: "registered",
    compPilotId: res.meta.last_row_id,
    declined: unclaimed.length,
    ids: ROSTER_ID_KINDS.flatMap((kind, i) =>
      ids[i] ? [`${PILOT_IDENTIFIER_LABELS[kind]} ${ids[i]}`] : []
    ),
  };
}

export const igcRoutes = new Hono<AuthedEnv>()
  // ── POST /api/comp/:comp_id/task/:task_id/igc ── Upload IGC
  .post(
    "/api/comp/:comp_id/task/:task_id/igc",
    requireAuth,
    sqidsMiddleware,
    async (c) => {
      const user = c.var.user;
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const alphabet = c.env.SQIDS_ALPHABET;

      // The comp: real, visible to this caller (a hidden test comp answers
      // exactly as a missing one does), and not past its close date.
      const gate = await submissionComp(c.env.DB, alphabet, compId, user);
      if ("refusal" in gate) return c.json(gate.refusal.body, gate.refusal.status);
      const { comp } = gate;

      // The task: this comp's, and not closed for the day — which the comp's
      // organisers pass. Before the body read: a refusal should cost a header
      // parse, not a megabyte and a decompression.
      const opened = await submissionTask(c.env.DB, alphabet, comp, taskId, () =>
        isCompAdmin(c.env.DB, compId, user)
      );
      if ("refusal" in opened) return c.json(opened.refusal.body, opened.refusal.status);
      const { task } = opened;

      // WHO before WHAT. Identity is resolved ahead of the body read so an
      // unanswerable one costs a header parse rather than a megabyte and a
      // decompression — the same cheapest-rejection-first order igc-anon.ts
      // states. It also means the 409 below can be answered without the pilot
      // having uploaded anything yet.
      const parsedClaim = readSelfClaim(c.req.header(COMP_PILOT_HEADER), alphabet);
      if (parsedClaim === "invalid") {
        return c.json(
          { error: "That is not a registration we can look up.", field: SUBMIT_FIELD.registration },
          400
        );
      }

      const pilotId = await ensurePilot(c.env.DB, user.id, user.name);
      const ensured = await ensureCompPilot(
        c.env.DB,
        compId,
        pilotId,
        user.name,
        comp.default_pilot_class,
        !!comp.open_registration,
        parsedClaim
      );

      if (ensured.outcome === "registration-closed") {
        // Name who can fix it: the pilot cannot add themselves, so an answer
        // without a person in it is a dead end.
        return c.json(
          {
            error: `You are not registered for ${comp.name}, and it does not accept pilots registering themselves. Ask the organiser to add you.`,
            code: "registration_closed",
            comp: { comp_id: encodeId(alphabet, compId), name: comp.name },
            organisers: await organisersOf(c.env.DB, compId),
          },
          403
        );
      }

      if (ensured.outcome === "ambiguous") {
        // The server will not guess which registration this is. This is the
        // SAFETY NET rather than the flow — the form asks before the pilot
        // ever chooses a file — so it is reachable only from a stale bundle or
        // a scripted client.
        return c.json(
          {
            error: `Which registration are you in ${comp.name}?`,
            code: "identity_ambiguous",
            field: SUBMIT_FIELD.registration,
            comp: { comp_id: encodeId(alphabet, compId), name: comp.name },
            candidates: ensured.candidates.map((cand) => ({
              ...cand,
              comp_pilot_id: encodeId(alphabet, cand.comp_pilot_id),
            })),
            organisers: await organisersOf(c.env.DB, compId),
          },
          409
        );
      }

      if (ensured.outcome === "claim-rejected") {
        const message =
          ensured.reason === "already_claimed"
            ? "Somebody has already claimed that registration. Ask the organiser if it should be yours."
            : ensured.reason === "already_registered"
              ? `You are already registered in ${comp.name} under a different entry.`
              : "That registration is not part of this competition.";
        return c.json(
          {
            error: message,
            code: "claim_rejected",
            field: SUBMIT_FIELD.registration,
            reason: ensured.reason,
            comp: { comp_id: encodeId(alphabet, compId), name: comp.name },
            organisers: await organisersOf(c.env.DB, compId),
          },
          409
        );
      }

      const compPilotId = ensured.compPilotId;
      // The name the track is FILED under, which is not always the account's:
      // a pilot who just claimed "Jane Smith" is Jane Smith on this roster.
      const filedForName =
        ensured.outcome === "claimed" || ensured.outcome === "claimed-by-choice"
          ? ensured.preRegName
          : user.name;

      const body = await c.req.arrayBuffer();

      if (ensured.outcome === "claimed") {
        await audit(c.env.DB, user, compId, {
          subject_type: "pilot",
          subject_id: compPilotId,
          subject_name: ensured.preRegName,
          description: `Linked pre-registered pilot "${ensured.preRegName}" to GlideComp account on first upload`,
        });
      } else if (ensured.outcome === "claimed-by-choice") {
        // Says it was the PILOT'S assertion, not a match the server made. That
        // distinction is the whole basis of the permissive model: nothing here
        // was verified, so the record has to show who claimed what.
        await audit(c.env.DB, user, compId, {
          subject_type: "pilot",
          subject_id: compPilotId,
          subject_name: ensured.preRegName,
          description: `${user.name} claimed the registration for "${ensured.preRegName}" when uploading a track`,
        });
      } else if (ensured.outcome === "registered") {
        // Open registration just put someone on the roster. Without this the
        // transparency record shows a track uploaded for a pilot it never saw
        // join — and the pilot count feeds launch validity (S7F §10.1), so this
        // is a scoring input arriving unannounced. Mirrors the wording the
        // admin registration routes use, plus how it happened.
        const declined = ensured.declined
          ? `, declining ${ensured.declined} unclaimed registration${ensured.declined === 1 ? "" : "s"} already on the roster`
          : "";
        await audit(c.env.DB, user, compId, {
          subject_type: "pilot",
          subject_id: compPilotId,
          subject_name: user.name,
          description: `Registered pilot "${user.name}" (class: ${comp.default_pilot_class}${ensured.ids.length ? `, ${ensured.ids.join(", ")}` : ""}) on first upload${declined}`,
        });
      }

      const ingested = await ingestTrackSubmission(c, {
        compId,
        taskId,
        compPilotId,
        comp,
        task,
        body,
        filedForName,
        actor: user,
        replacer: "pilot",
        uploader: { userId: user.id, name: user.name },
        submitter: { kind: "person", name: user.name },
        // Claimed by an ID as much as by choice: either way the account was
        // linked just now.
        claimedRegistration:
          ensured.outcome === "claimed-by-choice" || ensured.outcome === "claimed",
        registeredNow: ensured.outcome === "registered",
        submitterEmail: user.email,
        describeUpload: ({ replaced, size, previously }) =>
          `${replaced ? "Replaced" : "Uploaded"} IGC for ${filedForName} (${size})${previously}`,
      });
      if (!ingested.ok) {
        const refusal = await uploadRejection(c.env.DB, compId, ingested.rejection);
        return c.json(refusal.body, refusal.status);
      }

      return c.json(ingested.result, ingested.status);
    }
  )

  // ── POST /api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id ── Upload on behalf
  // Authorised if the caller is either (a) a comp admin or (b) a registered
  // pilot in this comp AND comp.open_igc_upload is enabled.
  .post(
    "/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id",
    requireAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const user = c.var.user;
      const alphabet = c.env.SQIDS_ALPHABET;

      // As the self route: a hidden test comp is missing to everyone but its
      // admins, whichever pilot the track is being filed for. The comp row
      // carries open_igc_upload, which gates the authorisation below.
      const gate = await submissionComp(c.env.DB, alphabet, compId, user);
      if ("refusal" in gate) return c.json(gate.refusal.body, gate.refusal.status);
      const { comp } = gate;

      // Authorisation: admin OR registered pilot (when open_igc_upload enabled)
      const isAdmin = await isCompAdmin(c.env.DB, compId, user);
      let isOwn = false;
      if (!isAdmin) {
        if (!comp.open_igc_upload) {
          return c.json(
            { error: "Only admins can upload on behalf of other pilots in this competition" },
            403
          );
        }
        // Caller must be a registered pilot in this comp
        const callerPilot = await c.env.DB.prepare(
          `SELECT cp.comp_pilot_id FROM comp_pilot cp
           JOIN pilot p ON cp.pilot_id = p.pilot_id
           WHERE cp.comp_id = ? AND p.user_id = ?`
        )
          .bind(compId, user.id)
          .first<{ comp_pilot_id: number }>();
        if (!callerPilot) {
          return c.json(
            { error: "Only registered pilots can upload on behalf of others in this competition" },
            403
          );
        }
        isOwn = callerPilot.comp_pilot_id === compPilotId;
      }

      // The task, and whether it is closed for the day. `isAdmin` is already
      // resolved above, so the organiser bypass costs nothing extra here.
      const opened = await submissionTask(
        c.env.DB,
        alphabet,
        comp,
        taskId,
        async () => isAdmin
      );
      if ("refusal" in opened) return c.json(opened.refusal.body, opened.refusal.status);
      const { task } = opened;

      // Verify comp_pilot exists and belongs to this comp
      const cp = await c.env.DB.prepare(
        "SELECT comp_pilot_id, registered_pilot_name FROM comp_pilot WHERE comp_pilot_id = ? AND comp_id = ?"
      )
        .bind(compPilotId, compId)
        .first<{ comp_pilot_id: number; registered_pilot_name: string }>();

      if (!cp) {
        return c.json({ error: "Pilot not found in this competition" }, 404);
      }

      const targetPilotName = cp.registered_pilot_name;

      // Two days on, a track comes from its pilot or from an organiser.
      if (!isAdmin && !isOwn && othersTooLate(task.task_date, comp.timezone)) {
        const late = await othersTooLateRefusal(c.env.DB, alphabet, comp, task, targetPilotName);
        return c.json(late.body, late.status);
      }

      const ingested = await ingestTrackSubmission(c, {
        compId,
        taskId,
        compPilotId,
        comp,
        task,
        body: await c.req.arrayBuffer(),
        filedForName: targetPilotName,
        actor: user,
        replacer: isAdmin ? "organiser" : isOwn ? "pilot" : "other",
        uploader: { userId: user.id, name: user.name },
        // Tell the pilot somebody else filed for them. Until this route was
        // brought onto the shared pipeline it was the biggest silent gap in
        // the flow: a STRANGER'S anonymous replacement emailed you, but a
        // fellow registered pilot overwriting your track did not.
        submitter: { kind: "person", name: user.name },
        submitterEmail: user.email,
        describeUpload: ({ replaced, size, previously }) =>
          `${replaced ? "Replaced" : "Uploaded"} IGC for ${targetPilotName} on behalf (${size})${previously}`,
      });
      if (!ingested.ok) {
        const refusal = await uploadRejection(c.env.DB, compId, ingested.rejection);
        return c.json(refusal.body, refusal.status);
      }

      return c.json(ingested.result, ingested.status);
    }
  )

  // ── GET /api/comp/:comp_id/task/:task_id/igc ── List tracks
  .get(
    "/api/comp/:comp_id/task/:task_id/igc",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const alphabet = c.env.SQIDS_ALPHABET;

      // Check comp exists and handle test visibility
      const comp = await visibleComp(c, compId);
      if (!comp) return c.json({ error: "Not found" }, 404);

      // Verify task belongs to comp
      const task = await c.env.DB.prepare(
        "SELECT task_id FROM task WHERE task_id = ? AND comp_id = ?"
      )
        .bind(taskId, compId)
        .first();

      if (!task) {
        return c.json({ error: "Task not found" }, 404);
      }

      const tracks = await c.env.DB.prepare(
        `SELECT tt.task_track_id, tt.comp_pilot_id, tt.igc_filename,
                tt.uploaded_at, tt.file_size, tt.penalty_points, tt.penalty_percent,
                tt.penalty_reason, tt.igc_pilot_name, tt.uploaded_by_user_id, tt.uploaded_by_name,
                tt.active, tt.quality_override,
                cp.registered_pilot_name as pilot_name,
                cp.pilot_class
         FROM task_track tt
         JOIN comp_pilot cp ON tt.comp_pilot_id = cp.comp_pilot_id
         WHERE tt.task_id = ?
         ORDER BY tt.uploaded_at ASC`
      )
        .bind(taskId)
        .all<{
          task_track_id: number;
          comp_pilot_id: number;
          igc_filename: string;
          uploaded_at: string;
          file_size: number;
          penalty_points: number;
          penalty_percent: number;
          penalty_reason: string | null;
          igc_pilot_name: string | null;
          uploaded_by_user_id: string | null;
          uploaded_by_name: string | null;
          active: number;
          quality_override: number | null;
          pilot_name: string;
          pilot_class: string;
        }>();

      // The tracks each of these replaced, for the organisers, who can put one
      // back (`…/restore`). Nobody else is told that they exist.
      const earlier = (await isCompAdmin(c.env.DB, compId, c.var.user))
        ? await Promise.all(
            (
              await keptVersions(
                c.env.DB,
                "v.task_track_id IN (SELECT task_track_id FROM task_track WHERE task_id = ?)",
                [taskId]
              )
            ).map(async (v) => ({ v, version_id: await trackFileId(v) }))
          )
        : null;

      return c.json({
        tracks: tracks.results.map((t) => ({
          task_track_id: encodeId(alphabet, t.task_track_id),
          comp_pilot_id: encodeId(alphabet, t.comp_pilot_id),
          pilot_name: t.pilot_name,
          igc_pilot_name: t.igc_pilot_name,
          pilot_class: t.pilot_class,
          uploaded_at: t.uploaded_at,
          file_size: t.file_size,
          penalty_points: t.penalty_points,
          penalty_percent: t.penalty_percent,
          penalty_reason: t.penalty_reason,
          uploaded_by_name: t.uploaded_by_name,
          /** False when superseded by DNF/Absent/Present or a manual flight
           * (retained, not scored, restorable). */
          active: !!t.active,
          /** True when an organiser ruled this track scored despite a failed
           * data-quality check (FAI S7A §4.4.6, the route below). Read here,
           * fresh, because the score that says the track is withheld can be
           * a rescore behind. */
          quality_override: !!t.quality_override,
          /**
           * True when an IGC was uploaded by someone other than the pilot
           * it belongs to. Computed server-side so the UI can just show
           * attribution without comparing names or checking user IDs.
           */
          uploaded_on_behalf:
            t.uploaded_by_name !== null &&
            t.uploaded_by_name !== t.pilot_name,
          /** Organisers only: the tracks this one replaced in the last 30
           * days, most recently replaced first. */
          ...(earlier
            ? {
                earlier_tracks: earlier
                  .filter(({ v }) => v.task_track_id === t.task_track_id)
                  .map(({ v, version_id }) => ({
                    version_id,
                    uploaded_at: v.uploaded_at,
                    uploaded_by_name: v.uploaded_by_name,
                    file_size: v.file_size,
                    replaced_at: v.replaced_at,
                    kept_until: keptUntil(v.replaced_at),
                  })),
              }
            : {}),
        })),
      });
    }
  )

  // ── GET /api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/download ── Download track
  .get(
    "/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/download",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;

      // Check comp exists and handle test visibility
      const comp = await visibleComp(c, compId);
      if (!comp) return c.json({ error: "Not found" }, 404);

      // Get track
      const track = await c.env.DB.prepare(
        `SELECT tt.igc_filename
         FROM task_track tt
         JOIN task t ON tt.task_id = t.task_id
         JOIN comp_pilot cp ON tt.comp_pilot_id = cp.comp_pilot_id
         WHERE tt.task_id = ? AND tt.comp_pilot_id = ? AND t.comp_id = ?
           AND cp.comp_id = t.comp_id`
      )
        .bind(taskId, compPilotId, compId)
        .first<{ igc_filename: string }>();

      if (!track) {
        return c.json({ error: "Track not found" }, 404);
      }

      const object = await getStoredObject(c.env.R2, track.igc_filename, c.req.raw);
      if (!object) {
        return c.json({ error: "File not found in storage" }, 404);
      }

      // The tag is the stored object's, so a replaced or restored track has a
      // new one. Cache-Control follows the score
      // responses (storedBodyCacheControl): an anonymous reader may keep the
      // file and revalidate on every use, so a repeat visit is a 304; a
      // signed-in reader keeps nothing. A hidden comp's track is never
      // public, whoever asks; a share-link request is forced to
      // `private, no-store` by sqidsMiddleware as well.
      const headers = {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${compPilotId}.igc"`,
        ETag: object.httpEtag,
        "Cache-Control": comp.hidden
          ? "private, no-store"
          : storedBodyCacheControl(!!c.var.user),
      };
      if (!hasBody(object)) return new Response(null, { status: 304, headers });
      return storedObjectResponse(object, { headers });
    }
  )

  // ── GET /api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/kml ── The track for Google Earth
  .get(
    "/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/kml",
    optionalAuth,
    sqidsMiddleware,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;

      // One D1 round trip: the gate and the track in one batch.
      const read = await readVisibleComp(
        c,
        compId,
        "name",
        c.env.DB.prepare(
          `SELECT tt.igc_filename, t.name AS task_name, t.task_date,
                  cp.registered_pilot_name
           FROM task_track tt
           JOIN task t ON tt.task_id = t.task_id
           JOIN comp_pilot cp ON tt.comp_pilot_id = cp.comp_pilot_id
           WHERE tt.task_id = ? AND tt.comp_pilot_id = ? AND t.comp_id = ?
             AND cp.comp_id = t.comp_id`
        ).bind(taskId, compPilotId, compId)
      );
      if (!read) return c.json({ error: "Not found" }, 404);
      const track = firstRow<{
        igc_filename: string;
        task_name: string;
        task_date: string;
        registered_pilot_name: string;
      }>(read.rows[0]);
      if (!track) return c.json({ error: "Track not found" }, 404);

      const igc = await fetchIgcFile(c.env.R2, track.igc_filename);
      if (!igc) return c.json({ error: "This track has no positions to show" }, 404);

      const about = [track.registered_pilot_name, track.task_name, track.task_date];
      return c.body(trackToKML(igc.fixes, about.join(", ")), 200, {
        "Content-Type": KML_MIME_TYPE,
        "Content-Disposition": `inline; filename="${trackKmlFilename(...about)}"`,
        "Cache-Control": "no-store",
      });
    }
  )

  // ── PATCH /api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id ── Update penalty
  .patch(
    "/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", updatePenaltySchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const body = c.req.valid("json");

      // The ACTIVE track: a superseded one is not scored, so a penalty on it
      // would change nothing a reader can see (the move route carries a
      // penalty with its track; restoring one brings its penalty back).
      const track = await c.env.DB.prepare(
        `SELECT tt.task_track_id, tt.penalty_points AS old_points,
                tt.penalty_percent AS old_percent, tt.penalty_reason AS old_reason, cp.registered_pilot_name,
                c.scoring_format
         FROM task_track tt
         JOIN task t ON tt.task_id = t.task_id
         JOIN comp c ON c.comp_id = t.comp_id
         JOIN comp_pilot cp ON tt.comp_pilot_id = cp.comp_pilot_id
         WHERE tt.task_id = ? AND tt.comp_pilot_id = ? AND t.comp_id = ?
           AND cp.comp_id = t.comp_id
           AND tt.active = 1`
      )
        .bind(taskId, compPilotId, compId)
        .first<{
          task_track_id: number;
          old_points: number;
          old_percent: number;
          old_reason: string | null;
          registered_pilot_name: string;
          scoring_format: string | null;
        }>();

      if (!track) {
        return c.json({ error: "Track not found" }, 404);
      }

      // A request that leaves the percentage out keeps it: callers from
      // before #265 send the points alone.
      const percent = body.penalty_percent ?? track.old_percent;
      const none = body.penalty_points === 0 && percent === 0;
      const description = describePenaltyChange(
        track.registered_pilot_name,
        { points: track.old_points, percent: track.old_percent, reason: track.old_reason },
        { points: body.penalty_points, percent, reason: body.penalty_reason ?? null },
        track.scoring_format === "open_distance" ? "m" : "pts"
      );
      // Nothing changed: no write, no rescore and no line in the public log.
      if (!description) return c.json({ success: true });

      await c.env.DB.prepare(
        `UPDATE task_track SET penalty_points = ?, penalty_percent = ?, penalty_reason = ?
         WHERE task_track_id = ?`
      )
        .bind(
          body.penalty_points,
          percent,
          // No penalty, no reason: a removed penalty leaves nothing behind
          // for the report card to print.
          none ? null : (body.penalty_reason ?? null),
          track.task_track_id
        )
        .run();

      await bumpAndRevalidateScores(c, [taskId]);

      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "track",
        subject_id: track.task_track_id,
        subject_name: track.registered_pilot_name,
        description,
      });

      return c.json({ success: true });
    }
  )

  // ── PATCH …/igc/:comp_pilot_id/quality-override ── Scorekeeper's ruling on
  // a tracklog that an automatic data-quality check withheld from scoring.
  //
  // FAI S7A §4.4.6 (Rejection of Track Log) makes this the ORGANISER's
  // judgement, not the software's — the automatic verdict is a default, and
  // this is how a scorekeeper overrules it. Setting the override scores and
  // analyses the track normally; its findings still show on the pilot's page.
  .patch(
    "/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/quality-override",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", trackQualityOverrideSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const { quality_override, uploaded_at } = c.req.valid("json");

      const track = await c.env.DB.prepare(
        `SELECT tt.task_track_id, tt.igc_filename, tt.uploaded_at,
                tt.quality_override AS old_override,
                cp.registered_pilot_name
         FROM task_track tt
         JOIN task t ON tt.task_id = t.task_id
         JOIN comp_pilot cp ON tt.comp_pilot_id = cp.comp_pilot_id
         WHERE tt.task_id = ? AND tt.comp_pilot_id = ? AND t.comp_id = ?
           AND cp.comp_id = t.comp_id
           AND tt.active = 1`
      )
        .bind(taskId, compPilotId, compId)
        .first<{
          task_track_id: number;
          igc_filename: string;
          uploaded_at: string;
          old_override: number;
          registered_pilot_name: string;
        }>();

      if (!track) {
        return c.json({ error: "Track not found" }, 404);
      }
      // A ruling is about one file, the one the organiser was looking at.
      const changed = () =>
        c.json(
          {
            error: `${track.registered_pilot_name}'s track has been replaced since you opened this page. Look at the new one, then decide.`,
            code: "track_changed",
          },
          409
        );
      if (uploaded_at !== undefined && uploaded_at !== track.uploaded_at) return changed();
      // Already so (a second press, or a re-send on a weak connection): no
      // rescore and no second line in the public log.
      if (!!track.old_override === quality_override) {
        return c.json({ success: true, quality_override });
      }

      const ruled = await c.env.DB.prepare(
        "UPDATE task_track SET quality_override = ? WHERE task_track_id = ? AND igc_filename = ?"
      )
        .bind(quality_override ? 1 : 0, track.task_track_id, track.igc_filename)
        .run();
      if (!ruled.meta.changes) return changed();

      await bumpAndRevalidateScores(c, [taskId]);

      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "track",
        subject_id: track.task_track_id,
        subject_name: track.registered_pilot_name,
        description: quality_override
          ? `Accepted ${track.registered_pilot_name}'s tracklog despite a failed ` +
            `data-quality check — it is scored and analysed normally (FAI S7A §4.4.6)`
          : `Withdrew the data-quality acceptance of ${track.registered_pilot_name}'s ` +
            `tracklog — it returns to being withheld from scoring`,
      });

      return c.json({ success: true, quality_override });
    }
  )

  // ── DELETE /api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id ── Delete track
  .delete(
    "/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;

      // Verify track exists; capture pilot name
      const track = await c.env.DB.prepare(
        `SELECT tt.task_track_id, cp.registered_pilot_name
         FROM task_track tt
         JOIN task t ON tt.task_id = t.task_id
         JOIN comp_pilot cp ON tt.comp_pilot_id = cp.comp_pilot_id
         WHERE tt.task_id = ? AND tt.comp_pilot_id = ? AND t.comp_id = ?
           AND cp.comp_id = t.comp_id`
      )
        .bind(taskId, compPilotId, compId)
        .first<{ task_track_id: number; registered_pilot_name: string }>();

      if (!track) {
        return c.json({ error: "Track not found" }, 404);
      }

      // The row, its file, and the earlier tracks it replaced, which cascade.
      await deleteWithTrackFiles(
        c.env.DB,
        c.env.R2,
        [trackFilesOf(c.env.DB, "task_track_id = ?", track.task_track_id)],
        [
          c.env.DB.prepare("DELETE FROM task_track WHERE task_track_id = ?").bind(
            track.task_track_id
          ),
        ]
      );

      await bumpAndRevalidateScores(c, [taskId]);
      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "track",
        subject_id: track.task_track_id,
        subject_name: track.registered_pilot_name,
        description: `Deleted IGC for ${track.registered_pilot_name}`,
      });

      return c.json({ success: true });
    }
  )

  // ── POST /api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/move ──
  // Move a track that is on file against the wrong task to the task it was
  // flown on. Admin-only: this is how an organiser repairs a track filed
  // before the upload routes refused a wrong day (track-day.ts).
  //
  // It is a second way for a file to arrive on a task, so it asks the same
  // question an upload does — `trackPlacementRefusal()` against the TARGET —
  // and an organiser cannot move a track onto a day it was not flown.
  //
  // The row moves whole (its upload record, its penalty, the earlier tracks
  // it replaced), except the scorekeeper's quality overrides, which were
  // rulings about another task. The file stays where it is: its key names it
  // and nothing else.
  // Not gated by task.submissions_closed or by a task's day: like restore,
  // it corrects evidence the competition already holds.
  .post(
    "/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/move",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    validated("json", moveTrackSchema),
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const db = c.env.DB;

      const toTaskId = decodeId(c.env.SQIDS_ALPHABET, c.req.valid("json").to_task_id);
      const target =
        toTaskId === null || toTaskId === taskId
          ? null
          : await db
              .prepare("SELECT task_id, name, task_date FROM task WHERE task_id = ? AND comp_id = ?")
              .bind(toTaskId, compId)
              .first<{ task_id: number; name: string; task_date: string }>();
      if (!target) {
        return c.json(
          { error: "Choose another task of this competition to move the track to.", field: "to_task_id" },
          400
        );
      }

      const track = await db
        .prepare(
          `SELECT tt.task_track_id, tt.igc_filename, tt.penalty_points,
                  tt.penalty_percent, t.name AS task_name, cp.registered_pilot_name
           FROM task_track tt
           JOIN task t ON tt.task_id = t.task_id
           JOIN comp_pilot cp ON tt.comp_pilot_id = cp.comp_pilot_id
           WHERE tt.task_id = ? AND tt.comp_pilot_id = ? AND t.comp_id = ?
             AND cp.comp_id = t.comp_id`
        )
        .bind(taskId, compPilotId, compId)
        .first<{
          task_track_id: number;
          igc_filename: string;
          penalty_points: number | null;
          penalty_percent: number | null;
          task_name: string;
          registered_pilot_name: string;
        }>();
      if (!track) {
        return c.json({ error: "Track not found" }, 404);
      }
      const pilotName = track.registered_pilot_name;

      // One pilot has one track for a task. Whatever is there — active or
      // not — is the organiser's to remove first, on purpose.
      const occupied = await db
        .prepare("SELECT 1 FROM task_track WHERE task_id = ? AND comp_pilot_id = ?")
        .bind(target.task_id, compPilotId)
        .first();
      if (occupied) {
        return c.json(
          {
            error: `${pilotName} already has a track on file for ${target.name}. Delete that one first.`,
            code: "target_occupied",
            field: "to_task_id",
          },
          409
        );
      }
      const targetCount = await db
        .prepare("SELECT COUNT(*) as cnt FROM task_track WHERE task_id = ?")
        .bind(target.task_id)
        .first<{ cnt: number }>();
      if (targetCount && targetCount.cnt >= MAX_PILOTS_PER_TASK) {
        return c.json({ error: `Maximum ${MAX_PILOTS_PER_TASK} pilots per task` }, 400);
      }

      const object = await c.env.R2.get(track.igc_filename);
      if (!object) {
        return c.json({ error: "The track's file is missing, so it cannot be moved." }, 404);
      }
      let igcText: string;
      try {
        igcText = await validateAndDecompressIgc(await object.arrayBuffer());
      } catch {
        return c.json({ error: "The track's file could not be read, so it cannot be moved." }, 400);
      }
      const igc = parseUploadedIgc(igcText);
      const igcSha256 = await igcSha256Hex(igcText);

      // The same rule as an upload, asked of the target. The track's own row
      // is on the source task; the move takes it off, so it is not "already
      // on another task" on its own account.
      const misplaced = await trackPlacementRefusal(db, {
        compId,
        taskId: target.task_id,
        igc,
        igcSha256,
        ignoreTaskTrackId: track.task_track_id,
      });
      if (misplaced) {
        const refusal = await uploadRejection(db, compId, misplaced);
        return c.json({ ...refusal.body, field: "to_task_id" }, refusal.status);
      }

      const [moved] = await db.batch([
        // The file whose day was just judged, or none.
        db
          .prepare(
            `UPDATE task_track
             SET task_id = ?, igc_sha256 = ?, active = 1, quality_override = 0
             WHERE task_track_id = ? AND igc_filename = ?`
          )
          .bind(target.task_id, igcSha256, track.task_track_id, track.igc_filename),
        db
          .prepare(
            `UPDATE task_track_version SET quality_override = 0
             WHERE task_track_id = (SELECT task_track_id FROM task_track
                                    WHERE task_track_id = ? AND task_id = ?)`
          )
          .bind(track.task_track_id, target.task_id),
        // Every stored analysis was made against the old task's route.
        db.prepare("DELETE FROM track_analysis WHERE task_track_id = ?").bind(track.task_track_id),
      ]);
      if (!moved.meta.changes) {
        return c.json(
          {
            error: `${pilotName}'s track changed while it was being moved. Try again.`,
            code: "track_changed",
          },
          409
        );
      }

      await bumpAndRevalidateScores(c, [taskId, target.task_id]);
      const movedPenalty = describePenalty({
        points: track.penalty_points ?? 0,
        percent: track.penalty_percent ?? 0,
      });
      await audit(db, c.var.user, compId, {
        subject_type: "track",
        subject_id: track.task_track_id,
        subject_name: pilotName,
        description:
          `Moved the track for ${pilotName} from "${track.task_name}" to "${target.name}", ` +
          `the task of the day it was flown (${formatCalendarDay(target.task_date)})` +
          (movedPenalty ? `. Its ${movedPenalty} moved with it` : ""),
      });
      await applyStatusOnTrackUpload(db, c.var.user, compId, target.task_id, compPilotId, pilotName);

      return c.json({
        success: true,
        task_id: encodeId(c.env.SQIDS_ALPHABET, target.task_id),
        task_track_id: encodeId(c.env.SQIDS_ALPHABET, track.task_track_id),
      });
    }
  )

  // ── POST /api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/restore ──
  // Put a pilot's track back. Two kinds, one route:
  //
  // - with `version_id`: an earlier track, in place of the one that replaced
  //   it (track-restore.ts). The two change places, so this can be undone.
  // - without: the track that is on file but no longer counts (e.g. after
  //   they were marked DNF, which deactivated it). It is the active evidence
  //   again, supersedes any active manual flight, and resolves the outcome to
  //   Landed.
  //
  // Admin-only — this overrides a status an admin set. A pilot restores their
  // own from the link in the email (routes/track-restore.ts).
  //
  // Deliberately NOT gated by task.submissions_closed: restoring a file the
  // task already holds is a correction, not a submission.
  .post(
    "/api/comp/:comp_id/task/:task_id/igc/:comp_pilot_id/restore",
    requireAuth,
    sqidsMiddleware,
    requireCompAdmin,
    async (c) => {
      const compId = c.var.ids.comp_id!;
      const taskId = c.var.ids.task_id!;
      const compPilotId = c.var.ids.comp_pilot_id!;
      const user = c.var.user;

      const parsed = restoreTrackSchema.safeParse(await c.req.json().catch(() => ({})));
      if (!parsed.success) return c.json({ error: "Choose which track to restore." }, 400);
      if (parsed.data.version_id !== undefined) {
        const current = await restorableTrack(
          c.env.DB,
          "tt.task_id = ? AND tt.comp_pilot_id = ? AND t.comp_id = ?",
          taskId,
          compPilotId,
          compId
        );
        if (!current) return c.json({ error: "Track not found" }, 404);
        const restored = await restoreTrackVersion(c, {
          track: current,
          versions: await keptVersions(c.env.DB, "v.task_track_id = ?", [current.task_track_id]),
          versionId: parsed.data.version_id,
          actor: user,
          lock: false,
        });
        if (!restored.ok) {
          const { kind, message } = restored.refusal;
          return c.json({ error: message, code: kind }, kind === "version_gone" ? 404 : 409);
        }
        return c.json({ success: true });
      }

      const track = await c.env.DB.prepare(
        `SELECT tt.task_track_id, tt.active, cp.registered_pilot_name
         FROM task_track tt
         JOIN task t ON tt.task_id = t.task_id
         JOIN comp_pilot cp ON tt.comp_pilot_id = cp.comp_pilot_id
         WHERE tt.task_id = ? AND tt.comp_pilot_id = ? AND t.comp_id = ?
           AND cp.comp_id = t.comp_id`
      )
        .bind(taskId, compPilotId, compId)
        .first<{
          task_track_id: number;
          active: number;
          registered_pilot_name: string;
        }>();

      if (!track) {
        return c.json({ error: "Track not found" }, 404);
      }
      if (track.active) {
        return c.json({ error: "Track is already active" }, 400);
      }

      const manualSuperseded = await supersedeActiveManualFlights(
        c.env.DB,
        taskId,
        compPilotId
      );
      // An organiser's ruling, which no link sent before it undoes.
      await c.env.DB.batch([
        c.env.DB.prepare("UPDATE task_track SET active = 1 WHERE task_track_id = ?").bind(
          track.task_track_id
        ),
        endRestoreLinks(c.env.DB, taskId, compPilotId),
      ]);
      await markLandedFromEvidence(c.env.DB, user, compId, taskId, compPilotId);

      await bumpAndRevalidateScores(c, [taskId]);
      const supersededNote = manualSuperseded
        ? " (superseded their manual flight)"
        : "";
      await audit(c.env.DB, c.var.user, compId, {
        subject_type: "track",
        subject_id: track.task_track_id,
        subject_name: track.registered_pilot_name,
        description: `Restored track for ${track.registered_pilot_name} (back to Landed)${supersededNote}`,
      });

      return c.json({ success: true });
    }
  );
