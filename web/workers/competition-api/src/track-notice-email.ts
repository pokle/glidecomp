/**
 * "Something happened to your track" notice — pure builder, unit-tested in
 * test/track-notice-email.test.ts.
 *
 * GlideComp lets people submit tracks without proving very much: anonymously
 * by naming an identifier, on behalf of a fellow pilot, or by claiming a
 * registration an organiser made. That is a deliberate choice — pilots are
 * trusted and self-service matters more than gates — and what keeps it honest
 * is that nothing happens quietly. The audit log is the public record; this
 * email is the one that reaches the person with the strongest reason to read
 * it.
 *
 * It goes out on EVERY submission, not only the ones that look suspicious. A
 * pilot filing their own track gets a harmless confirmation; the notice is
 * only worth anything if its ABSENCE is meaningful.
 *
 * Sent via the Cloudflare Email Service `send_email` binding (EMAIL in
 * wrangler.toml). Plain content only: no images, no tracking, both text and
 * HTML parts (deliverability + screen readers).
 */

import { KEPT_DAYS } from "./track-versions";

/**
 * Message shape accepted by the Email Service Workers binding's send().
 *
 * Structurally identical to the one in `auth-api/src/otp-email.ts` — the two
 * workers are separate build units, and three duplicated lines beat a
 * cross-worker import.
 */
export interface EmailMessage {
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSendBinding {
  send(message: EmailMessage): Promise<unknown>;
}

export const NOTICE_FROM_ADDRESS = "no-reply@glidecomp.com";

/** Where a stranger who got this by mistake writes — the privacy contact
 *  named on /legal. `no-reply@` cannot be the answer to "this isn't me". */
export const PRIVACY_CONTACT_ADDRESS = "tushar.pokle@gmail.com";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Who sent it. Shapes the sentence, and is the whole point of the notice. */
export type NoticeSubmitter =
  /** No account. `identifierLabel` is HOW they named the pilot ("CIVL ID"),
   *  never the value — the address this goes to is not proof of anything. */
  | { kind: "anonymous"; identifierLabel: string }
  /** A signed-in account. Named, because a name is what makes "was that you?"
   *  answerable without asking the organiser. */
  | { kind: "person"; name: string };

export interface TrackNoticeInput {
  to: string;
  pilotName: string;
  compName: string;
  taskName: string;
  submitter: NoticeSubmitter;
  /** True when the track REPLACED one already on file. */
  replaced: boolean;
  /** True when an account whose link to the registration is not confirmed
   *  files its first track for it — a bigger deal than one track, because the
   *  link outlasts it. Sent to the address the organiser entered, and signing
   *  in with that address moves the registration to it (worker-kit's
   *  entry-links.ts). */
  claimedRegistration?: boolean;
  /** Where the pilot can look at what is now on file. */
  taskUrl: string;
  /** The page where the pilot can put the replaced track back. Absent on a
   *  first upload, and when an organiser made the replacement. */
  restoreUrl?: string;
  organisers: { name: string; email: string }[];
}

function organiserSentence(organisers: { name: string; email: string }[]): string {
  if (organisers.length === 0) return "contact the competition organiser";
  const parts = organisers.map((o) => `${o.name} (${o.email})`);
  if (parts.length === 1) return `contact ${parts[0]}`;
  return `contact ${parts.slice(0, -1).join(", ")} or ${parts[parts.length - 1]}`;
}

export function buildTrackNoticeEmail(input: TrackNoticeInput): EmailMessage {
  const {
    to,
    pilotName,
    compName,
    taskName,
    submitter,
    replaced,
    claimedRegistration,
    taskUrl,
    restoreUrl,
    organisers,
  } = input;

  // Who, in a form a pilot can act on. An anonymous submitter cannot be named,
  // so say how they named the PILOT instead — that is the detail somebody
  // recognises ("nobody knows my SAFA number") or does not.
  const who =
    submitter.kind === "anonymous"
      ? `a submission made without signing in, identifying you by your ${submitter.identifierLabel}`
      : `${submitter.name}`;

  const what = replaced
    ? `Your tracklog for ${taskName} at ${compName} has just been replaced`
    : `A tracklog has just been filed for you on ${taskName} at ${compName}`;

  const lead =
    submitter.kind === "anonymous"
      ? `${what} by ${who}.`
      : `${what} by ${who}.`;

  const claimLine = claimedRegistration
    ? `They also linked their GlideComp account to your registration in this competition, which means their future uploads will go to it too. If it was not you, sign in to GlideComp with this email address, and the registration is linked to you instead.`
    : "";

  const consequence = replaced
    ? `If that was you, there is nothing to do — the new track is the one that will be scored.`
    : `If that was you, there is nothing to do.`;

  // What the pilot can do about it. The link opens a page with a button, and
  // never does the thing itself: mail scanners fetch every link in a message.
  // `versionForKey()` in track-versions.ts says when it ends.
  const organiserCan = replaced
    ? `The organiser can restore your earlier track for ${KEPT_DAYS} days.`
    : `The organiser can remove it.`;
  const undo = `If it was not you, you can put your earlier track back. The link works for ${KEPT_DAYS} days. It ends sooner if the task or the competition closes, or an organiser changes your track or status. Do not forward it: anyone who has it can use it.`;

  // The address came from an organiser's roster, and organisers mistype. A
  // mailto rather than a one-click "not me" action: mail scanners fetch every
  // link in a message, and would press such a button for the recipient.
  const wrongRecipient = `Not ${pilotName}? An organiser may have entered your email address by mistake. Please let them know, or write to ${PRIVACY_CONTACT_ADDRESS} and we will remove it.`;

  const text = [
    `Hi ${pilotName},`,
    ``,
    lead,
    ...(claimLine ? [``, claimLine] : []),
    ``,
    consequence,
    ``,
    ...(restoreUrl
      ? [undo, ``, `See both tracks and choose:`, restoreUrl, ``, `Or ${organiserSentence(organisers)}.`]
      : [`If it was not you, please ${organiserSentence(organisers)}.`]),
    `${organiserCan} Every submission is recorded`,
    `in the competition's public activity log.`,
    ``,
    `See what is on file now:`,
    taskUrl,
    ``,
    wrongRecipient,
    ``,
    `— GlideComp`,
  ].join("\n");

  const organiserHtml =
    organisers.length === 0
      ? "contact the competition organiser"
      : "contact " +
        organisers
          .map(
            (o) =>
              `${escapeHtml(o.name)} (<a href="mailto:${escapeHtml(o.email)}">${escapeHtml(o.email)}</a>)`
          )
          .join(" or ");

  const html = [
    `<p>Hi ${escapeHtml(pilotName)},</p>`,
    `<p>${escapeHtml(lead)}</p>`,
    ...(claimLine ? [`<p>${escapeHtml(claimLine)}</p>`] : []),
    `<p>${escapeHtml(consequence)}</p>`,
    ...(restoreUrl
      ? [
          `<p>${escapeHtml(undo)}</p>`,
          `<p><a href="${escapeHtml(restoreUrl)}">See both tracks and choose</a></p>`,
          `<p>Or ${organiserHtml}.`,
        ]
      : [`<p>If it was not you, please ${organiserHtml}.`]),
    ` ${escapeHtml(organiserCan)}`,
    ` Every submission is recorded in the competition's public activity log.</p>`,
    `<p><a href="${escapeHtml(taskUrl)}">See what is on file now</a></p>`,
    `<p>Not ${escapeHtml(pilotName)}? An organiser may have entered your email address by mistake.`,
    ` Please let them know, or write to <a href="mailto:${PRIVACY_CONTACT_ADDRESS}">${PRIVACY_CONTACT_ADDRESS}</a> and we will remove it.</p>`,
    `<p>— GlideComp</p>`,
  ].join("");

  return {
    to,
    from: NOTICE_FROM_ADDRESS,
    subject: claimedRegistration
      ? `Your registration for ${compName} was claimed`
      : replaced
        ? `Your track for ${taskName} was replaced`
        : `A track was submitted for you at ${compName}`,
    text,
    html,
  };
}

/**
 * Send the notice, if this deployment can send at all.
 *
 * No-ops when the binding is absent, which is what makes local dev and the
 * worker tests work without a mail mock — the same seam auth-api uses. Never
 * throws: the upload has already succeeded by the time this runs, and a mail
 * failure must not turn that into an error the pilot sees.
 */
export async function sendTrackNotice(
  binding: EmailSendBinding | undefined,
  message: EmailMessage
): Promise<void> {
  if (!binding) return;
  try {
    await binding.send(message);
  } catch (err) {
    console.error("track notice failed to send", err);
  }
}

/** The two addresses a pilot may have, and what is known of the account's. */
export interface PilotAddresses {
  /** On the roster, from the organiser. */
  registered_pilot_email: string | null;
  /** Of the account that is linked to the registration. */
  account_email: string | null;
  /** The linked account, or null. */
  account_user_id: string | null;
  /** That link is confirmed (worker-kit's entry-links.ts). */
  account_confirmed: number;
  /** That account has filed a track for this registration before. */
  account_has_filed: number;
}

/**
 * Where to write to a pilot about their own track, or null when no address is
 * known to be theirs.
 *
 * **The account's address**, once the link between the account and the
 * registration is confirmed. The registered address may be a typo, and writing
 * to it would tell a stranger each time that Jane Smith flew. The account's is
 * one the pilot demonstrably reads.
 *
 * **The address the organiser entered** until then. Linking takes only an
 * identifier, and many of those are public, so a link says nothing by itself
 * about whose account it is.
 *
 * Only this address is sent the link that undoes a replacement.
 */
export function noticeAddress(row: PilotAddresses): string | null {
  return (
    (row.account_confirmed ? row.account_email || row.registered_pilot_email : row.registered_pilot_email) ||
    null
  );
}

/** The addresses of one roster entry. Asked before a track is stored:
 * afterwards the account has always filed one. */
export async function pilotAddresses(
  db: D1Database,
  compPilotId: number
): Promise<PilotAddresses> {
  const row = await db
    .prepare(
      `SELECT cp.registered_pilot_email, u.email AS account_email, u.id AS account_user_id,
              (cp.pilot_id IS NOT NULL AND cp.link_basis IS NOT NULL) AS account_confirmed,
              EXISTS (SELECT 1 FROM task_track tt
                      WHERE tt.comp_pilot_id = cp.comp_pilot_id
                        AND (tt.uploaded_by_user_id = u.id
                             OR EXISTS (SELECT 1 FROM task_track_version v
                                        WHERE v.task_track_id = tt.task_track_id
                                          AND v.uploaded_by_user_id = u.id))) AS account_has_filed
       FROM comp_pilot cp
       LEFT JOIN pilot p ON p.pilot_id = cp.pilot_id
       LEFT JOIN "user" u ON u.id = p.user_id
       WHERE cp.comp_pilot_id = ?`
    )
    .bind(compPilotId)
    .first<PilotAddresses>();
  return (
    row ?? {
      registered_pilot_email: null,
      account_email: null,
      account_user_id: null,
      account_confirmed: 0,
      account_has_filed: 0,
    }
  );
}

/**
 * Tell the registered pilot their track was submitted — on EVERY upload.
 *
 * One function because three routes need it (self, on-behalf, anonymous) and
 * the promise made on the submit form is unconditional: "we email the
 * registered pilot to tell them about it". A route that quietly skipped it
 * would make that copy a lie, and nothing in the UI would show it.
 *
 * Deliberately fire-and-forget via `waitUntil`: the upload has already
 * succeeded, and a mail failure must not turn a stored track into an error.
 *
 * Returns what to tell the client, and — when there is nobody to write to —
 * writes the audit line itself, because the log then becomes the ONLY record
 * that the notice never went out.
 */
export async function noticeOnUpload(
  ctx: {
    email: EmailSendBinding | undefined;
    waitUntil: (p: Promise<unknown>) => void;
    origin: string;
  },
  args: {
    compId: number;
    taskId: number;
    compPilotId: number;
    /** Where to write, by `noticeAddress()`. Null when there is no address. */
    to: string | null;
    /** The address on the roster entry. The submitter is told where the notice
     *  went only when it went there: an account's own address is the account's. */
    registeredEmail: string | null;
    taskUrl: string;
    compName: string;
    taskName: string;
    pilotName: string;
    submitter: NoticeSubmitter;
    replaced: boolean;
    claimedRegistration?: boolean;
    /** The submitter is the account linked to the registration. */
    ownEntry?: boolean;
    /** Makes the link that puts the replaced track back. Called only when
     *  there is a message to put it in, so no key exists that nobody was
     *  sent. Null when the track has changed again since. */
    restoreLink?: (sentTo: string) => Promise<string | null>;
    organisers: { name: string; email: string }[];
    /** Suppresses the mail when the address is provably the submitter's own —
     *  they are looking at the confirmation screen as it would arrive. */
    submitterEmail?: string | null;
    audit: (description: string) => Promise<void>;
  }
): Promise<{ emailed: boolean; reason?: string; masked_to?: string }> {
  const { to } = args;
  if (!to) {
    // Nobody to write to. The upload still stands — refusing it would punish
    // exactly the pilots whose organiser did the least data entry — but the
    // audit log has to say so, because it is now the only record.
    await args.audit(
      `Could not advise ${args.pilotName} about this submission — no email address is registered for them`
    );
    // The account itself is not told that its own pilot has no address.
    return {
      emailed: false,
      reason: args.ownEntry ? "own_entry_no_email" : "no_registered_email",
    };
  }

  if (
    args.submitterEmail &&
    to.toLowerCase() === args.submitterEmail.toLowerCase()
  ) {
    // Writing to somebody about a thing they just did, at the address they are
    // signed in with, on the screen that already says it. Not a notice.
    return { emailed: false, reason: "submitter_is_recipient" };
  }

  const restoreUrl = await args.restoreLink?.(to).catch((err) => {
    // The notice matters more than the link in it.
    console.error("restore link not made", err);
    return undefined;
  });
  ctx.waitUntil(
    sendTrackNotice(
      ctx.email,
      buildTrackNoticeEmail({
        to,
        pilotName: args.pilotName,
        compName: args.compName,
        taskName: args.taskName,
        submitter: args.submitter,
        replaced: args.replaced,
        claimedRegistration: args.claimedRegistration,
        taskUrl: args.taskUrl,
        restoreUrl: restoreUrl ?? undefined,
        organisers: args.organisers,
      })
    )
  );
  return to.toLowerCase() === args.registeredEmail?.toLowerCase()
    ? { emailed: true, masked_to: maskEmailForNotice(to) }
    : { emailed: true };
}

/** Local copy of the mask so this module has no route-layer imports. */
function maskEmailForNotice(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "***";
  return `${local.slice(0, 1)}***@${domain}`;
}
