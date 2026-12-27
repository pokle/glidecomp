// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
// credentials:true means we MUST NOT reflect arbitrary origins — the
// allowlist is shared with the other Workers so it cannot drift.
import { allowedOrigin } from "@glidecomp/worker-kit/cors";
import { isValidNameText, normaliseNameText, NAME_TEXT_ERROR } from "@glidecomp/worker-kit/name-text";
import { bodyLimit } from "hono/body-limit";
import { APIError } from "better-auth/api";
import {
  API_KEY_HEADER,
  createAuth,
  getDevOtp,
  isLocalDev,
  runWithExecutionCtx,
  TRANSFER_SCOPES,
  type AuthEnv,
} from "./auth";
import { bearerJwt } from "@glidecomp/worker-kit/access-token";
import { isSuperAdminEmail } from "@glidecomp/worker-kit/super-admin";
import {
  disconnectAssistant,
  listConnectedAssistants,
  registrationAllowed,
  resolveAccessToken,
} from "./mcp-grants";
import {
  isDiscoveryPath,
  isServedAuthEndpoint,
  issuerDiscoveryPath,
  requiresBrowserSession,
} from "./endpoints";
import {
  normalizeEmail,
  OAUTH_REGISTRATION_LIMITS,
  otpSendAllowed,
  otpVerifyAllowed,
  registerOtpVerifyFailure,
} from "./rate-limit";
import { mountPreferencesRoutes } from "./routes/preferences";

const app = new Hono<{ Bindings: AuthEnv }>();


app.use(
  "/api/auth/*",
  cors({
    origin: allowedOrigin,
    credentials: true,
    allowMethods: ["GET", "POST", "PUT", "OPTIONS"],
    allowHeaders: ["Content-Type", "Authorization"],
  })
);

// Cap request-body size at the HTTP layer so oversize bodies are rejected
// while streaming, before any handler buffers them (the preferences route's
// own 64 KiB check runs only after c.req.text() has buffered the whole
// body). Better Auth payloads (sign-in, set-username, API-key ops) and the
// preferences blob are all far below this cap. (Not exported: workerd
// requires every named export of the entry module to be a handler.)
const MAX_BODY_BYTES = 128 * 1024;
app.use(
  "*",
  bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: "Request body too large" }, 413),
  })
);

// Every 429 leaving this worker must carry Retry-After so API clients can
// back off deterministically instead of blind-retrying (SEC-08). The apiKey
// plugin's window is 60s, so that's the conservative fallback when a handler
// didn't set a more precise value.
app.use("/api/auth/*", async (c, next) => {
  await next();
  if (c.res.status === 429 && !c.res.headers.has("Retry-After")) {
    const res = new Response(c.res.body, c.res);
    res.headers.set("Retry-After", "60");
    c.res = res;
  }
});

// An API key is not a way to manage the account (SEC-57): it cannot create,
// list or revoke keys, rename the account or its handle, or delete it. The
// plugin decides a request is an API-key session by this header alone — over
// any session cookie sent with it — so its presence is the whole test. A
// browser never sends it (CORS does not allow it cross-origin, and the app
// does not set it). Registered ahead of every route it guards.
app.use("/api/auth/*", async (c, next) => {
  const credential = c.req.raw.headers.has(API_KEY_HEADER) || bearerJwt(c.req.header("authorization"));
  if (credential && requiresBrowserSession(c.req.path)) {
    return c.json(
      {
        code: "BROWSER_SESSION_REQUIRED",
        error:
          "An API key or a connected assistant cannot manage the account. Sign in to GlideComp in a browser to manage API keys and connected assistants, change your name or username, or delete your account.",
      },
      403
    );
  }
  await next();
});

// Surface unhandled exceptions as a JSON body instead of Hono's bare
// "Internal Server Error" — mirrors competition-api so any 500 in CI
// traces or wrangler tail points at the real cause. Stack is logged
// server-side; only the message goes to the client.
app.onError((err, c) => {
  console.error("[auth-api] unhandled error", err);
  const message = err instanceof Error ? err.message : String(err);
  return c.json({ error: message }, 500);
});

/**
 * Copy the Set-Cookie headers Better Auth produced onto this response.
 *
 * `auth.api.*` calls return data, not a response, so the cookies Better Auth
 * sets along the way are dropped unless asked for with `returnHeaders` and
 * passed on. For /me that includes the `session_data` cookie cache: without
 * it the browser would never be handed one after sign-in, and every request
 * would fall back to reading D1.
 */
function passSetCookies(c: Context, headers: Headers | null | undefined): void {
  // An API-key session comes back with no headers at all.
  if (!headers) return;
  // workerd has getSetCookie(); the pinned workers-types baseline predates it.
  const setCookies = (headers as Headers & { getSetCookie(): string[] }).getSetCookie();
  for (const cookie of setCookies) {
    c.header("Set-Cookie", cookie, { append: true });
  }
}

/**
 * Re-read the session from D1, skipping the cookie cache, and pass on the
 * fresh `session_data` cookie it issues.
 *
 * For routes that write `"user"` directly rather than through Better Auth:
 * the cached cookie still carries the old values, and /me — and every worker
 * that checks the cookie itself — would serve them until it expired. The
 * onboarding gate reads the name and username, so a stale copy would bounce
 * a user who had just finished onboarding straight back into it.
 *
 * Called AFTER the write, so if it throws the caller sees a 500 for a change
 * that was saved. Both callers' writes are idempotent (set-username's
 * uniqueness check excludes the user's own row, and competition-api retries
 * set-name), so a retry puts things right.
 */
async function refreshSessionCache(c: Context<{ Bindings: AuthEnv }>): Promise<void> {
  const { headers } = await createAuth(c.env).api.getSession({
    headers: c.req.raw.headers,
    query: { disableCookieCache: true },
    returnHeaders: true,
  });
  passSetCookies(c, headers);
}

// GET /api/auth/me — return current user or null
//
// Answered from the `session_data` cookie cache when it is fresh (no D1 at
// all), otherwise from D1 — which also re-issues that cookie, so the
// browser's next few minutes of requests, here and at competition-api, need
// no D1 read for identity.
app.get("/api/auth/me", async (c) => {
  const auth = createAuth(c.env);

  // An MCP access token (docs/2026-10-24-mcp-oauth-plan.md §3), forwarded by
  // competition-api's resolveUser like an API key. Answered with the grant
  // beside the user, so competition-api can fence what the token reaches;
  // honoured only while its consent stands (mcp-grants.ts). A bearer value
  // that isn't JWT-shaped (an API key sent as `Authorization: Bearer glc_…`)
  // falls through to the session lookup below.
  const bearer = bearerJwt(c.req.header("authorization"));
  if (bearer) {
    const answer = await resolveAccessToken(c.env, bearer);
    if (answer.status === "limited") {
      c.header("Retry-After", String(answer.retryAfterSeconds));
      return c.json({ user: null, error: "Rate limit exceeded" }, 429);
    }
    if (answer.status === "none") return c.json({ user: null });
    return c.json({ user: answer.user, grant: answer.grant });
  }

  let session;
  try {
    const result = await auth.api.getSession({
      headers: c.req.raw.headers,
      returnHeaders: true,
    });
    session = result.response;
    passSetCookies(c, result.headers);
  } catch (err) {
    // The apiKey plugin's enableSessionForAPIKeys hook throws (rather than
    // resolving a null session) when an x-api-key credential is rate-limited,
    // invalid, expired, or revoked.
    if (err instanceof APIError) {
      if (err.statusCode === 429) {
        // The plugin reports tryAgainIn in milliseconds; the Retry-After
        // middleware above fills in the 60s window default if this is absent.
        const tryAgainIn = (
          err.body as { details?: { tryAgainIn?: number } } | undefined
        )?.details?.tryAgainIn;
        if (typeof tryAgainIn === "number" && tryAgainIn > 0) {
          c.header("Retry-After", String(Math.ceil(tryAgainIn / 1000)));
        }
        return c.json({ user: null, error: "Rate limit exceeded" }, 429);
      }
      // A bad API key resolves to "no session", mirroring a garbage cookie.
      return c.json({ user: null });
    }
    throw err;
  }
  if (!session) {
    return c.json({ user: null });
  }
  // is_super_admin saves the client a second request on every signed-in
  // page load: it used to ask competition-api's /api/admin/whoami.
  return c.json({
    user: { ...session.user, is_super_admin: isSuperAdminEmail(session.user.email) },
  });
});

const MAX_NAME_LENGTH = 128;

// POST /api/auth/set-username — set username (and optionally display name)
// for the authenticated user.
//
// The name half exists because onboarding is the only place that asks for it:
// an email-OTP sign-up arrives with `name: ""` (Better Auth's email-otp route
// has no name to work from), and `"user".name` is otherwise written only at
// sign-up. Onboarding sends both in one request so the account can never come
// out of it half-set — a username with no name would bounce the user straight
// back in, because that pair IS the onboarding gate (see needsOnboarding() in
// src/auth/client.ts). The pilot-profile copy of the name is a separate write
// to competition-api's PATCH /api/comp/pilot.
app.post("/api/auth/set-username", async (c) => {
  const auth = createAuth(c.env);
  const session = await auth.api.getSession({
    headers: c.req.raw.headers,
  });
  if (!session) {
    return c.json({ error: "Not authenticated" }, 401);
  }

  const body = await c.req.json<{ username: string; name?: string }>();
  const username = body.username?.trim();
  let name = typeof body.name === "string" ? body.name.trim() : undefined;

  // Absent name = "leave it alone" (the pre-existing callers send no name);
  // present but empty is a caller trying to clear it, which would put the
  // account back through the gate it just came out of.
  if (name !== undefined && (name.length === 0 || name.length > MAX_NAME_LENGTH)) {
    return c.json(
      { error: `Name must be 1-${MAX_NAME_LENGTH} characters` },
      400
    );
  }
  // SEC-49: same control-char/angle-bracket check + NFC normalisation every
  // other user-entered name field gets (competition-api's `nameText`, issue
  // #232) — this column feeds the public audit log's `actor_name`.
  if (name !== undefined) {
    if (!isValidNameText(name)) {
      return c.json({ error: `Name ${NAME_TEXT_ERROR}` }, 400);
    }
    name = normaliseNameText(name);
  }

  // Validate username format. Two rules, and each is checked once: the length,
  // then the shape (alphanumeric with interior hyphens). There were three
  // checks here, of which the third was unreachable — the code said so itself
  // — and the second carried a `&& username.length > 2` guard that the length
  // check above had already guaranteed.
  if (!username || username.length < 3 || username.length > 20) {
    return c.json({ error: "Username must be 3-20 characters" }, 400);
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]*[a-zA-Z0-9]$/.test(username)) {
    return c.json(
      { error: "Username can only contain letters, numbers, and hyphens (no leading/trailing hyphens)" },
      400
    );
  }

  // Check uniqueness
  const existing = await c.env.glidecomp_auth.prepare(
    'SELECT id FROM "user" WHERE username = ? AND id != ?'
  )
    .bind(username, session.user.id)
    .first();

  if (existing) {
    return c.json({ error: "Username is already taken" }, 409);
  }

  // Update user — one statement, so a name can never land without its
  // username or the other way round.
  await c.env.glidecomp_auth.prepare(
    name === undefined
      ? 'UPDATE "user" SET username = ?, "updatedAt" = ? WHERE id = ?'
      : 'UPDATE "user" SET username = ?, name = ?, "updatedAt" = ? WHERE id = ?'
  )
    .bind(
      ...(name === undefined ? [username] : [username, name]),
      new Date().toISOString(),
      session.user.id
    )
    .run();

  await refreshSessionCache(c);
  return c.json({ username, name: name ?? session.user.name });
});

// POST /api/auth/set-name — update the authenticated account's display name.
//
// `"user".name` is what /api/auth/me answers, so it is the name the account
// menu, the static Astro chrome and — the one that matters — the audit log's
// `actor_name` all show. Before this route existed the only writer after
// sign-up was set-username, which onboarding calls once and nothing calls
// again, so editing the display name in Settings moved the PILOT PROFILE's
// name and left the account holding the sign-up one forever (issue #539).
//
// The caller is competition-api's PATCH /api/comp/pilot, over the service
// binding, forwarding the browser's own credential — so the rename travels
// with the pilot-profile write that provoked it and neither field can be
// updated without the other. It authenticates the session here rather than
// trusting a "this is user X" header, exactly as /api/auth/me does.
//
// Empty is refused, not stored: `name` is half of the onboarding gate (see
// needsOnboarding() in src/auth/client.ts), so clearing it would bounce the
// account back into onboarding on its next page load.
app.post("/api/auth/set-name", async (c) => {
  const auth = createAuth(c.env);
  const session = await auth.api.getSession({
    headers: c.req.raw.headers,
  });
  if (!session) {
    return c.json({ error: "Not authenticated" }, 401);
  }

  const body = await c.req
    .json<{ name?: unknown }>()
    .catch(() => ({ name: undefined }));
  const trimmed = typeof body.name === "string" ? body.name.trim() : "";
  if (trimmed.length === 0 || trimmed.length > MAX_NAME_LENGTH) {
    return c.json(
      { error: `Name must be 1-${MAX_NAME_LENGTH} characters` },
      400
    );
  }
  // SEC-49: same control-char/angle-bracket check + NFC normalisation every
  // other user-entered name field gets (competition-api's `nameText`, issue
  // #232) — this column feeds the public audit log's `actor_name`.
  if (!isValidNameText(trimmed)) {
    return c.json({ error: `Name ${NAME_TEXT_ERROR}` }, 400);
  }
  const name = normaliseNameText(trimmed);

  await c.env.glidecomp_auth.prepare(
    'UPDATE "user" SET name = ?, "updatedAt" = ? WHERE id = ?'
  )
    .bind(name, new Date().toISOString(), session.user.id)
    .run();

  // The caller is competition-api, which passes these Set-Cookie headers
  // back to the browser with its own response.
  await refreshSessionCache(c);
  return c.json({ name });
});

// POST /api/auth/delete-account — delete user and all associated data
app.post("/api/auth/delete-account", async (c) => {
  const auth = createAuth(c.env);
  // From D1, not the cookie cache: an irreversible action should not be
  // taken on the word of a session that may have been revoked minutes ago.
  const session = await auth.api.getSession({
    headers: c.req.raw.headers,
    query: { disableCookieCache: true },
  });
  if (!session) {
    return c.json({ error: "Not authenticated" }, 401);
  }

  // Revoke Google OAuth grant so re-login shows consent screen
  const account = await c.env.glidecomp_auth.prepare(
    'SELECT "accessToken" FROM "account" WHERE "userId" = ? AND "providerId" = ?'
  )
    .bind(session.user.id, "google")
    .first<{ accessToken: string | null }>();

  if (account?.accessToken) {
    // Best-effort revocation — don't block deletion if it fails
    try {
      await fetch(
        `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(account.accessToken)}`,
        { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" } }
      );
    } catch {
      // Revocation failed (network error, expired token, etc.) — proceed with deletion
    }
  }

  // Delete every R2 object under this user's prefix BEFORE removing the user
  // row. D1 CASCADE wipes the metadata in user_track / user_task /
  // user_annotation, but R2 lives in a separate system and would otherwise
  // be orphaned.
  const prefix = `u/${session.user.id}/`;
  let cursor: string | undefined;
  do {
    const listed = await c.env.R2.list({ prefix, cursor, limit: 1000 });
    if (listed.objects.length > 0) {
      await c.env.R2.delete(listed.objects.map((o) => o.key));
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);

  // Four columns reference "user" WITHOUT ON DELETE CASCADE, so any of them
  // pointing at this user would make the DELETE below fail with a FOREIGN KEY
  // constraint error. These are historical/attribution records that must
  // outlive the account (each keeps a denormalized *_name fallback), so we
  // de-link them rather than delete them. test/delete-account.test.ts reads
  // the schema and fails when a migration adds a fifth that this batch does
  // not name — which is how task_manual_flight (migration 0014) went missing
  // from it, and an organiser who had ever recorded a manual flight could not
  // delete their account. Everything else cascades: session,
  // account, apikey, pilot, comp_admin, user_preferences, user_track,
  // user_task, user_annotation. Run it all as one batch (a single implicit
  // transaction) so the user row and its de-links commit together.
  const userId = session.user.id;

  // Sign out first: it deletes this session and expires the browser's
  // session_token AND session_data cookies. The cascade below would delete
  // the session row anyway, but not the cached cookie, which would otherwise
  // keep vouching for a deleted account at competition-api until it expired.
  const signedOut = await auth.api.signOut({
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  passSetCookies(c, signedOut.headers);

  await c.env.glidecomp_auth.batch([
    c.env.glidecomp_auth
      .prepare("UPDATE task_track SET uploaded_by_user_id = NULL WHERE uploaded_by_user_id = ?")
      .bind(userId),
    c.env.glidecomp_auth
      .prepare("UPDATE audit_log SET actor_user_id = NULL WHERE actor_user_id = ?")
      .bind(userId),
    c.env.glidecomp_auth
      .prepare("UPDATE task_pilot_status SET set_by_user_id = NULL WHERE set_by_user_id = ?")
      .bind(userId),
    c.env.glidecomp_auth
      .prepare("UPDATE task_manual_flight SET set_by_user_id = NULL WHERE set_by_user_id = ?")
      .bind(userId),
    c.env.glidecomp_auth.prepare('DELETE FROM "user" WHERE id = ?').bind(userId),
  ]);

  return c.json({ success: true });
});

// POST /api/auth/dev-login — dev/test-only: create session without OAuth
app.post("/api/auth/dev-login", async (c) => {
  if (!isLocalDev(c.env)) {
    return c.notFound();
  }

  let name: string, email: string;
  try {
    ({ name, email } = await c.req.json<{ name: string; email: string }>());
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }
  if (!name || !email) {
    return c.json({ error: "name and email are required" }, 400);
  }

  const auth = createAuth(c.env);
  const password = "dev";

  const ctx = await auth.$context;
  const existing = await ctx.internalAdapter.findUserByEmail(email);
  if (!existing) {
    await auth.api.signUpEmail({
      body: { email, password, name },
    });
  } else {
    // An account a Google or email-code sign-in created has no password, so
    // signing in with the dev one would answer 401. Give it the dev password
    // the way Better Auth's own set-password route does.
    const credential = await ctx.internalAdapter.findCredentialAccount(existing.user.id);
    if (!credential) {
      await ctx.internalAdapter.linkAccount({
        userId: existing.user.id,
        providerId: "credential",
        accountId: existing.user.id,
        password: await ctx.password.hash(password),
      });
    } else if (!credential.password) {
      await ctx.internalAdapter.updateAccount(credential.id, {
        password: await ctx.password.hash(password),
      });
    }
  }

  // Sign in via Better Auth to get a properly signed session cookie
  return auth.api.signInEmail({
    body: { email, password },
    asResponse: true,
  });
});

// GET /api/auth/dev-last-otp — dev/test-only: read back the last sign-in OTP
// sent to an email, so local flows and the e2e suite can sign in without a
// mailbox. Gated on isLocalDev like dev-login (404 in production; OTPs are
// hashed at rest there, so there is nothing to read back anyway).
app.get("/api/auth/dev-last-otp", (c) => {
  if (!isLocalDev(c.env)) {
    return c.notFound();
  }
  const email = c.req.query("email");
  if (!email) {
    return c.json({ error: "email query param is required" }, 400);
  }
  const otp = getDevOtp(email);
  if (!otp) {
    return c.json({ error: "No OTP recorded for this email" }, 404);
  }
  return c.json({ otp });
});

// API key create/list/delete are handled by the @better-auth/api-key plugin
// via the catch-all handler below, for a browser session only (SEC-57, the
// guard near the top of this file). Programmatic clients verify API keys by
// calling GET /api/auth/me with the x-api-key header — enableSessionForAPIKeys
// makes this return the user associated with the key.

// Per-user preferences storage (registered before the better-auth catch-all
// so /api/auth/preferences resolves here, not to better-auth's handler).
mountPreferencesRoutes(app);

// The jwt plugin's bearer-token endpoint. Nothing here uses its tokens, and
// it would hand page scripts a JWT signed with the session-cache key — the
// httpOnly session cookie exists precisely so they never hold a credential.
// (endpoints.ts would refuse it too; the explicit 404 keeps the reason here.)
app.get("/api/auth/token", (c) => c.notFound());

// ── Email-OTP budgets keyed on the address (SEC-56) ──────────────────────────
//
// Both run BEFORE Better Auth's handler. Better Auth's own limiter counts per
// client address, which a distributed guesser escapes for free (a single IPv6
// /48 is 65,536 of its buckets), and it mints a fresh code — three more
// guesses — before our sendVerificationOTP hook runs. So the budgets that
// count per ACCOUNT have to stand in front of it: a spent address gets no new
// code, and an address that has taken too many wrong codes gets no more tries.

const OTP_ERROR_CODES_THAT_COUNT = new Set(["INVALID_OTP", "OTP_EXPIRED", "TOO_MANY_ATTEMPTS"]);
/** RFC 5321's ceiling on a deliverable address: anything longer is nobody's,
 * and refusing it up front keeps a 100 KB "address" out of the budget table. */
const MAX_EMAIL_LENGTH = 254;

/**
 * The JSON body of a request bound for Better Auth (the email-OTP and social
 * sign-in guards), read from a copy so Better Auth can still read the
 * original; `null` for anything else.
 *
 * Better Auth's router accepts only JSON on these endpoints today (its
 * default `allowedMediaTypes`; some of its other endpoints also take form
 * bodies). The guards refuse any other shape themselves rather than rely on
 * that, so a body they could not read can never reach a handler that can.
 */
async function jsonRequestBody(req: Request): Promise<Record<string, unknown> | null> {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return null;
  try {
    const body: unknown = await req.clone().json();
    return body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function otpAddress(body: Record<string, unknown>): string | null {
  const email = body.email;
  return typeof email === "string" && email.length > 0 && email.length <= MAX_EMAIL_LENGTH
    ? email
    : null;
}

app.post("/api/auth/email-otp/send-verification-otp", async (c, next) => {
  const body = await jsonRequestBody(c.req.raw);
  if (!body) return c.json({ code: "UNSUPPORTED_MEDIA_TYPE", message: "Expected a JSON body" }, 415);
  // Sign-in codes are the only kind this app uses; a code of any other type
  // would be one more thing to guess at for a flow nothing serves.
  if (body.type !== "sign-in") return c.json({ code: "BAD_REQUEST", message: "Invalid OTP type" }, 400);
  const email = otpAddress(body);
  if (!email) return c.json({ code: "INVALID_EMAIL", message: "Invalid email" }, 400);
  if (!(await otpSendAllowed(c.env.glidecomp_auth, email))) {
    console.warn("[auth-api] OTP send throttled for", normalizeEmail(email));
    // Better Auth's own answer to a sent code: refusing visibly would say
    // which addresses someone is busy with.
    return c.json({ success: true });
  }
  await next();
});

app.post("/api/auth/sign-in/email-otp", async (c, next) => {
  const body = await jsonRequestBody(c.req.raw);
  if (!body) return c.json({ code: "UNSUPPORTED_MEDIA_TYPE", message: "Expected a JSON body" }, 415);
  // A first sign-in may carry a display name and avatar URL into the new
  // account, around the checks /set-name applies (SEC-55). The app sends
  // neither; onboarding asks for the name.
  if ("name" in body || "image" in body) {
    return c.json({ code: "BAD_REQUEST", message: "Unexpected field" }, 400);
  }
  const email = otpAddress(body);
  if (!email) return c.json({ code: "INVALID_EMAIL", message: "Invalid email" }, 400);
  const db = c.env.glidecomp_auth;
  const verdict = await otpVerifyAllowed(db, email);
  if (!verdict.allowed) {
    c.header("Retry-After", String(verdict.retryAfterSeconds));
    return c.json({ code: "TOO_MANY_REQUESTS", message: "Too many incorrect codes" }, 429);
  }
  await next();
  // Charge only a code Better Auth actually refused. Its per-IP 429 checked no
  // code, and its 400 for a malformed body names no account worth a row.
  if (c.res.status === 400 || c.res.status === 403) {
    const err = (await c.res.clone().json().catch(() => null)) as { code?: unknown } | null;
    if (typeof err?.code === "string" && OTP_ERROR_CODES_THAT_COUNT.has(err.code)) {
      await registerOtpVerifyFailure(db, email);
    }
  }
});

// ── Social sign-in: what nobody may ask for ──
//
// The website signs in with Google through Better Auth's redirect flow. Two
// things that endpoint would otherwise accept are refused here:
//
// - a callback URL that is not a web address or a path on this site. A
//   custom scheme can be registered by any app on a phone, so a redirect to
//   one would hand the session to whichever app claims it (RFC 8252 §8.1);
// - an ID token. Sign-in with a provider's ID token is for native apps, and
//   GlideComp has none since the app was removed; nothing here sends one.
//   Refusing the field outright keeps a token that was never bound to a
//   nonce from this site from signing anyone in, and keeps out the token's
//   `user` (a provider-supplied name), which would name a new account around
//   /set-name's checks. Onboarding asks for the name instead.

const CALLBACK_FIELDS = ["callbackURL", "newUserCallbackURL", "errorCallbackURL"] as const;

/** A path on this site, or an http(s) URL — never a custom scheme. */
function isWebCallback(value: unknown): boolean {
  if (typeof value !== "string") return false;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

app.post("/api/auth/sign-in/social", async (c, next) => {
  const body = await jsonRequestBody(c.req.raw);
  if (!body) return c.json({ code: "UNSUPPORTED_MEDIA_TYPE", message: "Expected a JSON body" }, 415);
  for (const field of CALLBACK_FIELDS) {
    if (field in body && !isWebCallback(body[field])) {
      return c.json({ code: "BAD_REQUEST", message: `Invalid ${field}` }, 400);
    }
  }
  if ("idToken" in body) {
    return c.json({ code: "BAD_REQUEST", message: "Unexpected field" }, 400);
  }
  await next();
});

// MCP client registration is open (RFC 7591), so it is bounded here before
// the provider stores anything: a small body, a short name, and a ceiling on
// clients nobody has consented to yet (OAUTH_REGISTRATION_LIMITS).
app.post("/api/auth/oauth2/register", async (c, next) => {
  const text = await c.req.raw.clone().text();
  if (new TextEncoder().encode(text).byteLength > OAUTH_REGISTRATION_LIMITS.maxBodyBytes) {
    return c.json({ error: "invalid_client_metadata", error_description: "Registration too large" }, 400);
  }
  const body = await jsonRequestBody(c.req.raw);
  if (!body) return c.json({ code: "UNSUPPORTED_MEDIA_TYPE", message: "Expected a JSON body" }, 415);
  const name = body.client_name;
  if (name !== undefined && (typeof name !== "string" || name.length > OAUTH_REGISTRATION_LIMITS.maxClientNameLength)) {
    return c.json({ error: "invalid_client_metadata", error_description: "client_name is too long" }, 400);
  }
  if (!(await registrationAllowed(c.env.glidecomp_auth))) {
    console.warn("[auth-api] MCP client registration refused: pending ceiling reached");
    c.header("Retry-After", "3600");
    return c.json({ error: "temporarily_unavailable", error_description: "Too many registrations; try again later" }, 429);
  }
  // A client registers before anyone has signed in to it, so who sent the
  // request says nothing about the client. Drop the request's credentials, and
  // every registration is stored the same way: belonging to nobody.
  const headers = new Headers(c.req.raw.headers);
  for (const name of ["Cookie", API_KEY_HEADER, "Authorization"]) headers.delete(name);
  c.req.raw = new Request(c.req.raw, { headers });
  await next();
});

// Better Auth catch-all handler — for the endpoints endpoints.ts lists, and
// nothing else (SEC-55). The ExecutionContext lets sendVerificationOTP hand
// the outbound email to waitUntil instead of blocking the response on it.
// Settings → Connected AI Assistants: the MCP clients this account has let act
// as it (mcp-grants.ts). Browser sessions only — requiresBrowserSession lists
// these, so neither an API key nor an access token can see or revoke grants.
app.get("/api/auth/connected-assistants", async (c) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Not authenticated" }, 401);
  return c.json({ assistants: await listConnectedAssistants(c.env.glidecomp_auth, session.user.id) });
});

app.delete("/api/auth/connected-assistants/:clientId", async (c) => {
  const session = await createAuth(c.env).api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Not authenticated" }, 401);
  const removed = await disconnectAssistant(c.env.glidecomp_auth, session.user.id, c.req.param("clientId"));
  if (!removed) return c.json({ error: "Not connected" }, 404);
  return c.json({ ok: true });
});

// OAuth discovery for MCP clients, at the origin root (endpoints.ts says which
// paths). In production a Pages Function forwards these here; in dev the Vite
// proxy and dev-router do.
app.on(["GET", "HEAD"], "/.well-known/*", async (c) => {
  if (!isDiscoveryPath(c.req.method, c.req.path)) return c.notFound();
  const url = new URL(c.req.url);
  url.pathname = issuerDiscoveryPath(url.pathname);
  const res = await createAuth(c.env).handler(new Request(url, c.req.raw));
  return c.req.method === "GET" ? withoutTransferScopes(res) : res;
});

/**
 * A discovery document without TRANSFER_SCOPES. The documents advertise what
 * an ASSISTANT may ask for. `comp:export` is granted by the same provider but
 * is not one of those, and some clients request every scope they are shown.
 */
async function withoutTransferScopes(res: Response): Promise<Response> {
  if (!res.ok) return res;
  const doc = (await res.clone().json().catch(() => null)) as { scopes_supported?: unknown } | null;
  if (!doc || !Array.isArray(doc.scopes_supported)) return res;
  const hidden: readonly string[] = TRANSFER_SCOPES;
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(
    JSON.stringify({ ...doc, scopes_supported: doc.scopes_supported.filter((s) => !hidden.includes(String(s))) }),
    { status: res.status, headers }
  );
}

app.all("/api/auth/*", async (c) => {
  if (!isServedAuthEndpoint(c.req.method, c.req.path)) return c.notFound();
  const auth = createAuth(c.env);
  const res = await runWithExecutionCtx(c.executionCtx, () => auth.handler(c.req.raw));
  // The provider serves its discovery documents under its own path too.
  const discovery = c.req.method === "GET" && c.req.path.startsWith("/api/auth/.well-known/");
  return discovery ? withoutTransferScopes(res) : res;
});

export default app;
