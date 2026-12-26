/**
 * Anonymous track submission.
 *
 * A pilot who has just landed should be able to get their file in from the
 * homepage without an account. So instead of proving who they are with a
 * session, they NAME themselves with an identifier the organiser already
 * registered — a CIVL ID, an email address — and the roster does the rest.
 *
 * What that trades away, stated plainly: the identifier is a name, not a
 * secret. `GET /api/comp/:comp_id/pilot` is public and returns every pilot's
 * national IDs, and CIVL ids are on the FAI ranking site besides. Anyone who
 * can read the roster can submit as anyone on it. What contains that:
 *
 *   - the organiser opts in per competition (`open_igc_upload`), the same
 *     switch that already lets registered pilots upload for each other;
 *   - the identifier must ALREADY be on the roster. This route never creates
 *     a `pilot` or a `comp_pilot`, so it cannot grow a competition;
 *   - every submission is in the public audit log, named as anonymous;
 *   - every submission emails the pilot, which is the detection channel, and
 *     one that replaced a track carries a link to put it back;
 *   - the replaced track is kept for 30 days, and an organiser can restore it
 *     too (track-versions.ts);
 *   - it replaces only a track that was itself filed without signing in, and
 *     only when there is an address to tell the pilot at
 *     (`replacementRefusal()` in track-upload.ts);
 *   - it ends two days after the task (`othersTooLate` in submission-gate.ts);
 *   - a file not flown on the task's day is refused (track-day.ts), and
 *     track quality still withholds a wrong-place file from scoring, which
 *     defeats the laziest version of the attack;
 *   - budgets (rate-limit.ts) bound how much any of that can be done.
 *
 * It is a deliberate lowering of a barrier for low-stakes competitions, and
 * the same posture docs/email-submission-spec.md argues for: flag, don't
 * reject.
 *
 * A RECOGNISED LOGGER is one more way to name the pilot (`logger_id`), and it
 * trades the same thing away. The file's A record names the device that wrote
 * it, the tracks already filed say whose device that has been, and the form
 * shows that pilot's name for the submitter to confirm (track-logger.ts). It
 * is no more a secret than a CIVL ID: every track is a public download and
 * opens with its logger's ID, so anyone can write a file that carries one.
 * Everything in the list above contains that exactly as it contains a typed
 * identifier. Two things are particular to it:
 *
 *   - the caller must also name the pilot they were shown (`x-comp-pilot`),
 *     so a logger that has since flown for somebody else cannot file a track
 *     under a name nobody confirmed;
 *   - the FILE must be from the logger the caller named, checked once it is
 *     decompressed, so the claim that admitted the request is about this file.
 *
 * The route lives in its own file rather than in igc.ts because its
 * authorisation story is the whole point of it and should be readable in one
 * screen.
 */

import { Hono } from "hono";
import type { AnonEnv } from "../env";
import { decodeId, encodeId } from "../sqids";
import { sqidsMiddleware } from "../middleware/sqids";
import { ANONYMOUS_ACTOR_NAME } from "../audit";
import {
  PILOT_IDENTIFIER_LABELS,
  findCompPilotsByIdentifier,
  isPilotIdentifierKind,
  type CompPilotMatch,
  type PilotIdentifierKind,
} from "../pilot-linker";
import { ingestTrackSubmission } from "../track-upload";
import { findLoggerPilot, isPlausibleLoggerId } from "../track-logger";
import {
  ANON_REPLACE_PER_ADDRESS,
  ANON_SUBMIT_FUTILE,
  ANON_SUBMIT_PER_COMP,
  ANON_SUBMIT_PER_PILOT,
  addressBucket,
  chargeBudget,
  peekBudget,
} from "../rate-limit";
import {
  anonymousTooLateRefusal,
  organisersOf,
  othersTooLate,
  submissionComp,
  submissionTask,
  SUBMIT_FIELD,
  uploadRejection,
  type GateRefusal,
} from "../submission-gate";
import { rosterIsFull } from "../roster-entry";

/**
 * How the submitter names the pilot. Headers, not the query string: the value
 * can be an email address, and query strings land in access logs, `Referer`
 * and browser history. Same precedent as `x-filename` on /api/user/tracks.
 *
 * Percent-encoded because the Headers API rejects bytes outside 0x20–0x7E,
 * and a pilot's identifier may not be ASCII.
 */
const KIND_HEADER = "x-pilot-ident-kind";
const VALUE_HEADER = "x-pilot-ident";
const MAX_IDENTIFIER_CHARS = 190;

/**
 * The kind that names the pilot by the file's own logger. Deliberately NOT
 * one of `PILOT_IDENTIFIER_KINDS`: those are columns of the roster, and the
 * matcher builds a column name from the kind. A logger is looked up in the
 * tracks instead, and takes a second header naming the pilot the submitter
 * confirmed.
 */
const LOGGER_KIND = "logger_id";
const LOGGER_LABEL = "logger";
/** The pilot the form showed for that logger, as a comp_pilot sqid. */
const CONFIRMED_PILOT_HEADER = "x-comp-pilot";

type SubmitIdentifier =
  | { kind: PilotIdentifierKind; value: string }
  | { kind: typeof LOGGER_KIND; value: string };

/**
 * A repairable failure.
 *
 * `error` is the sentence a person reads; `code` is what the dialog branches
 * on to reopen the step that can fix it; the rest is what it needs to offer
 * the fix. Every failure that a pilot standing on a hill could plausibly
 * repair carries enough to repair it — and where they cannot, it names the
 * organiser who can.
 */
export type AnonSubmitCode =
  | "bad_identifier"
  | "anonymous_not_permitted"
  | "comp_closed"
  | "comp_not_found"
  | "task_not_found"
  | "no_pilot_match"
  | "ambiguous_pilot_match"
  | "invalid_file"
  | "logger_mismatch"
  | "task_pilot_limit"
  | "rate_limited"
  | "submissions_closed"
  | "task_not_started"
  | "anonymous_too_late"
  | "replace_needs_sign_in"
  | "no_flight_in_file"
  | "replaced_too_often";

/** Read and validate the two identifier headers. */
function readIdentifier(
  rawKind: string | undefined,
  rawValue: string | undefined
): SubmitIdentifier | { problem: string } {
  if (!rawKind || !rawValue) {
    return { problem: "Tell us who the track is for." };
  }
  if (rawKind !== LOGGER_KIND && !isPilotIdentifierKind(rawKind)) {
    return { problem: "That is not an identifier we can look up." };
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawValue);
  } catch {
    return { problem: "We could not read the identifier you sent." };
  }
  const value = decoded.trim();
  if (value === "") {
    return { problem: "Enter your identifier so we know whose track this is." };
  }
  if (value.length > MAX_IDENTIFIER_CHARS) {
    return { problem: "That identifier is too long to be one we hold." };
  }
  if (rawKind === LOGGER_KIND && !isPlausibleLoggerId(value)) {
    return { problem: "We could not read which logger recorded this track." };
  }
  return { kind: rawKind, value };
}

export const igcAnonRoutes = new Hono<AnonEnv>().post(
  // "open-submit" rather than a bare word: the sqid alphabet is a–z only, so a
  // hyphenated segment can never collide with a real comp_pilot_id and shadow
  // the sibling on-behalf route.
  "/api/comp/:comp_id/task/:task_id/igc/open-submit",
  // Deliberately NO auth middleware — not even optionalAuth. A cookie must not
  // change the answer, or the route's behaviour becomes two routes.
  sqidsMiddleware,
  async (c) => {
    const compId = c.var.ids.comp_id!;
    const taskId = c.var.ids.task_id!;
    const alphabet = c.env.SQIDS_ALPHABET;
    const db = c.env.DB;
    // Per-address budgets count an IPv6 caller by its /64 (addressBucket).
    const clientIp = addressBucket(c.req.header("cf-connecting-ip") ?? "unknown");

    const rateLimited = (retryAfterSeconds: number, scope: string) =>
      c.json(
        {
          error:
            "That is more submissions than we accept in a day. Try again later, or ask the competition organiser to upload for you.",
          code: "rate_limited" satisfies AnonSubmitCode,
          scope,
          retry_after_seconds: retryAfterSeconds,
        },
        429,
        { "Retry-After": String(retryAfterSeconds) }
      );

    /**
     * Charge the caller's effort budget and hand back the failure.
     *
     * EVERY exit that does not store a track goes through here, so the one
     * per-IP budget on this route is charged for wasted work and nothing else.
     * A pilot who gets their file in pays nothing — which is what makes a
     * per-IP budget safe on a route whose whole point is a hillside full of
     * pilots sharing one connection.
     *
     * A 429 deliberately does NOT go through here: a caller already being
     * turned away by one budget should not also spend another, or a pilot who
     * hits their own six-a-day would burn allowance shared with everybody else
     * at the comp.
     */
    const futile = async <T>(response: T): Promise<T> => {
      await chargeBudget(db, "futile", clientIp, ANON_SUBMIT_FUTILE);
      return response;
    };

    /** The organiser has not opened this comp to anonymous submission. */
    const anonymousNotPermitted = async (found: {
      comp_id: number;
      name: string;
    }): Promise<GateRefusal> => ({
      status: 403,
      body: {
        error: `${found.name} asks pilots to sign in before submitting a track.`,
        code: "anonymous_not_permitted" satisfies AnonSubmitCode,
        comp: { comp_id: encodeId(alphabet, found.comp_id), name: found.name },
        organisers: await organisersOf(db, found.comp_id),
      },
    });

    // ── Cheapest rejections first. Nothing that costs R2 or CPU runs before
    // something cheaper can turn the request away.
    //
    // The budgets below are PEEKED here and charged at the far end, once a
    // track is actually stored (SEC-39). Peeking keeps this rule — a comp or
    // pilot at its cap is still turned away before the body is read — while
    // making the counters unmovable by anyone who is not really uploading.

    const effort = await peekBudget(db, "futile", clientIp, ANON_SUBMIT_FUTILE);
    if (!effort.allowed) {
      return rateLimited(effort.retryAfterSeconds, "attempts");
    }

    const identifier = readIdentifier(
      c.req.header(KIND_HEADER),
      c.req.header(VALUE_HEADER)
    );
    if ("problem" in identifier) {
      return futile(
        c.json(
          {
            error: identifier.problem,
            code: "bad_identifier" satisfies AnonSubmitCode,
            field: SUBMIT_FIELD.identifier,
            accepted_kinds: Object.keys(PILOT_IDENTIFIER_LABELS),
          },
          400
        )
      );
    }

    // The same gate the signed-in routes pass, answered in the same words.
    // There is no caller, so a hidden test comp answers exactly as a missing
    // one does and this route never becomes a way to discover that one
    // exists. The one rule of this route's own — the organiser has to have
    // opened the comp to anonymous submission — is asked before the close
    // date, as it always was.
    const gate = await submissionComp(db, alphabet, compId, null, async (found) =>
      found.open_igc_upload ? null : await anonymousNotPermitted(found)
    );
    if ("refusal" in gate) {
      return futile(c.json(gate.refusal.body, gate.refusal.status));
    }
    const { comp } = gate;

    // A hard stop on a closed task, and on one whose day has not come: this
    // route has no admin concept to bypass with, and an anonymous caller is
    // exactly who the organiser meant to stop.
    const opened = await submissionTask(db, alphabet, comp, taskId, async () => false);
    if ("refusal" in opened) {
      return futile(c.json(opened.refusal.body, opened.refusal.status));
    }
    const { task } = opened;

    // Two days on, the pilot signs in. Before the identifier is looked up, so
    // an old competition answers nothing about who is on its roster.
    if (othersTooLate(task.task_date, comp.timezone)) {
      const late = await anonymousTooLateRefusal(db, alphabet, comp, task);
      return futile(c.json(late.body, late.status));
    }

    // Now that the competition is known to be real, open and running, its
    // shared allowance is worth consulting. Peeked, never charged here: a
    // comp_id is public in its own URL, so charging on arrival let anyone
    // spend a competition's whole day without uploading anything.
    const compBudget = await peekBudget(db, "comp", compId, ANON_SUBMIT_PER_COMP);
    if (!compBudget.allowed) {
      return rateLimited(compBudget.retryAfterSeconds, "comp");
    }

    // ── Who is this?

    const who = await (async (): Promise<
      | { pilot: Pick<CompPilotMatch, "comp_pilot_id" | "registered_pilot_name" | "pilot_class">; label: string }
      | { response: Response }
    > => {
      if (identifier.kind === LOGGER_KIND) {
        // The logger proposes; the submitter confirmed a name. Both have to
        // point at the same roster entry NOW, or the name on the screen was
        // not the one this would file under. The answers are deliberately one
        // refusal: which of the two failed tells a prober which loggers we
        // know.
        const confirmed = decodeId(alphabet, c.req.header(CONFIRMED_PILOT_HEADER) ?? "");
        const proposed = await findLoggerPilot(db, compId, identifier.value);
        if (confirmed === null || !proposed || proposed.comp_pilot_id !== confirmed) {
          return {
            response: c.json(
              {
                error:
                  "We could not match this logger to that pilot. Tell us who the track is for instead.",
                code: "logger_mismatch" satisfies AnonSubmitCode,
                field: SUBMIT_FIELD.identifier,
                comp: { comp_id: encodeId(alphabet, compId), name: comp.name },
              },
              409
            ),
          };
        }
        return { pilot: proposed, label: LOGGER_LABEL };
      }

      const matches = await findCompPilotsByIdentifier(
        db,
        compId,
        identifier.kind,
        identifier.value
      );
      const label = PILOT_IDENTIFIER_LABELS[identifier.kind];

      if (matches.length === 0) {
        // The effort budget carries the enumeration guard the old miss-only
        // budget existed for: without a cost on failure, this answers "is that
        // address registered here?" as fast as anyone can ask.
        return {
          response: c.json(
            {
              error: `No pilot with that ${label} is registered for ${comp.name}.`,
              code: "no_pilot_match" satisfies AnonSubmitCode,
              field: SUBMIT_FIELD.identifier,
              comp: { comp_id: encodeId(alphabet, compId), name: comp.name },
              identifier_kind: identifier.kind,
              identifier_label: label,
              // The way out for a pilot who is on nobody's roster: this route
              // never registers anyone, but a signed-in upload does while the
              // comp has open registration on and has room. The form offers a sign-in in
              // place when this is true. Nothing is given away: the pilots
              // list says "Open registration" to anyone who reads it.
              may_register: !!comp.open_registration && !(await rosterIsFull(db, compId)),
              organisers: await organisersOf(db, compId),
            },
            404
          ),
        };
      }

      if (matches.length > 1) {
        // Two roster rows answering to one identifier is the organiser's to
        // fix. Guessing would file the track against the wrong person.
        return {
          response: c.json(
            {
              error: `That ${label} matches more than one pilot registered for ${comp.name}, so we cannot tell which is you.`,
              code: "ambiguous_pilot_match" satisfies AnonSubmitCode,
              comp: { comp_id: encodeId(alphabet, compId), name: comp.name },
              match_count: matches.length,
              organisers: await organisersOf(db, compId),
            },
            409
          ),
        };
      }

      return { pilot: matches[0], label };
    })();
    if ("response" in who) return futile(who.response);

    const { pilot, label } = who;
    const pilotName = pilot.registered_pilot_name;

    // Peeked, not charged: six a day is small, and an identifier that resolves
    // is public on the roster, so charging on arrival meant six empty POSTs
    // could take a named pilot's whole landing day.
    const pilotBudget = await peekBudget(
      db,
      "cp",
      pilot.comp_pilot_id,
      ANON_SUBMIT_PER_PILOT
    );
    if (!pilotBudget.allowed) {
      return rateLimited(pilotBudget.retryAfterSeconds, "pilot");
    }

    // ── The file. From here on this is the same pipeline the signed-in
    // routes run — see track-upload.ts.

    const ingested = await ingestTrackSubmission(c, {
      compId,
      taskId,
      compPilotId: pilot.comp_pilot_id,
      comp,
      task,
      body: await c.req.arrayBuffer(),
      filedForName: pilotName,
      // No user: there is no account to point at, and inventing one would make
      // the record lie. `audit()` records actor_name "system" for a null user,
      // so the sentence below carries the anonymity itself.
      actor: null,
      replacer: "anonymous",
      // How many tracks this address may replace in a day. A first upload is
      // never charged for or stopped, and only the pipeline knows which this
      // is. Charged by asking, just before the store, so requests sent
      // together cannot all be admitted on the last one left.
      takeReplacement: async () =>
        (await chargeBudget(db, "replace", clientIp, ANON_REPLACE_PER_ADDRESS)).allowed,
      uploader: { userId: null, name: ANONYMOUS_ACTOR_NAME },
      submitter: { kind: "anonymous", identifierLabel: label },
      // Identifier LABEL only, never the value — the log is public, and the
      // value is either personal data or the key that granted the action.
      describeUpload: ({ replaced, size, previously }) =>
        `${replaced ? "Replaced" : "Uploaded"} IGC for ${pilotName} by anonymous ` +
        `submission, matched on ${label} (${size})${previously}`,
      ...(identifier.kind === LOGGER_KIND ? { expectedLoggerId: identifier.value } : {}),
    });

    if (!ingested.ok) {
      const refusal = await uploadRejection(db, compId, ingested.rejection);
      return futile(c.json(refusal.body, refusal.status));
    }

    const answer = () =>
      c.json(
        {
          ...ingested.result,
          comp_id: encodeId(alphabet, compId),
          task_id: encodeId(alphabet, taskId),
          // Echoed so the dialog can ask "submitting for Jane Smith — is that
          // you?" before the pilot walks away from the screen.
          pilot_class: pilot.pilot_class,
          matched_on: identifier.kind,
        },
        ingested.status
      );

    // The same bytes again (`alreadySubmitted()` in track-upload.ts): nothing
    // was stored, so there is no damage to charge for and the pilot keeps
    // their six a day. It did cost a decompress and a parse, and it is an exit
    // that stores nothing, so it pays what every such exit pays.
    if (ingested.result.duplicate) return futile(answer());

    // ── The track is in. THIS is the damage the budgets peeked at above
    // bound, so this is where they are charged — not on arrival, where a
    // caller who never uploaded anything could spend them (SEC-39).
    //
    // The verdicts are deliberately ignored: the peeks admitted this request,
    // the file is already stored, and turning it away now would leave a track
    // in R2 that the pilot was told never arrived.
    await chargeBudget(db, "comp", compId, ANON_SUBMIT_PER_COMP);
    await chargeBudget(db, "cp", pilot.comp_pilot_id, ANON_SUBMIT_PER_PILOT);

    return answer();
  }
);
