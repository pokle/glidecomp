/**
 * /api/dev/comp-import/* — bring a competition from another GlideComp
 * instance into this one (docs/comp-transfer.md). LOCAL DEVELOPMENT ONLY:
 * these routes exist in dev-router and nowhere else, and dev-router is never
 * deployed.
 *
 * The page at /dev/import-comp drives them in order:
 *
 *   connect  the source's sign-in endpoints, and this instance registered
 *            there as an OAuth client (once per source; the page keeps the id)
 *   token    the code the source's consent page sent back, traded for a
 *            short-lived access token
 *   preview  what the copy holds and what it would replace; writes nothing
 *   tracks   one task's tracklog files, source → local storage
 *   rows     the competition's rows, in one transaction
 *   finish   remove the files no row names; report files the rows name that
 *            did not arrive
 *
 * Whether the person may copy the competition is the SOURCE's decision: they
 * sign in there, see what is asked for, and the source's export routes admit
 * only an organiser of that competition. Nothing here holds a credential
 * between requests; the page carries the token, which lives 15 minutes.
 *
 * Every call to the source goes to the origin of the URL that was pasted, so
 * the source can as well be another dev instance as production.
 */
import Sqids from "sqids";
import { TRACK_STREAM_CONTENT_TYPE, type CompManifest } from "@glidecomp/worker-kit/comp-transfer";
import {
  TransferError,
  importCompRows,
  importTrackBatch,
  previewImport,
  removeOtherFiles,
} from "./comp-import";

export const COMP_IMPORT_PREFIX = "/api/dev/comp-import";

/** The permission asked of the source, and nothing beside it: no refresh token, no profile. */
const SCOPE = "comp:export";

export interface CompImportEnv {
  AUTH_API: Fetcher;
  DB: D1Database;
  R2: R2Bucket;
  SQIDS_ALPHABET: string;
}

/** A refusal with the status and, where one input is at fault, the form field it belongs to. */
class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly field?: string
  ) {
    super(message);
  }
}

function refuse(status: number, message: string, field?: string): never {
  throw new Refusal(status, message, field);
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The source's origin: https anywhere, plain http only on this machine. */
function sourceOrigin(raw: unknown, field?: string): URL {
  let url: URL;
  try {
    url = new URL(String(raw ?? "").trim());
  } catch {
    refuse(400, "Enter the address of a competition page, such as https://glidecomp.com/comp/big-k-2026-kxue.", field);
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname))) {
    refuse(400, "The address must start with https://.", field);
  }
  return url;
}

/**
 * The competition a page URL names: the part after the last hyphen of the
 * segment after /comp/ (`big-k-2026-kxue` → `kxue`), with a hidden
 * competition's share key if it carries one (`kxue_7hq2m9xk4rwd`). The same
 * reading as the frontend's idFromSegment().
 */
export function compRefFromUrl(url: URL): string | null {
  const [first, segment] = url.pathname.split("/").filter(Boolean);
  if (first !== "comp" || !segment) return null;
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Left as typed.
  }
  const ref = decoded.slice(decoded.lastIndexOf("-") + 1);
  return /^[a-z]+(_[a-z0-9]+)?$/.test(ref) ? ref : null;
}

function text(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== "string" || value.trim() === "") refuse(400, `Missing ${name}.`);
  return value.trim();
}

async function fromSource(origin: URL, path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(new URL(path, origin.origin), init);
  } catch (err) {
    refuse(502, `${origin.host} could not be reached: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function jsonFromSource<T>(origin: URL, path: string, what: string, init?: RequestInit): Promise<T> {
  const res = await fromSource(origin, path, init);
  const body = (await res.json().catch(() => null)) as T | null;
  if (res.status === 429) refuse(429, `${origin.host} asked to slow down. Wait a few minutes, then try again.`);
  if (!res.ok || body === null) {
    refuse(
      502,
      `${origin.host} did not answer with ${what} (${res.status}). It may run a version of GlideComp that cannot export a competition.`
    );
  }
  return body;
}

interface SourceAuth {
  issuer: string;
  resource: string;
  authorization_endpoint: string;
  token_endpoint: string;
  registration_endpoint: string;
}

/** The source's sign-in endpoints, from the documents it publishes for any OAuth client. */
async function discover(origin: URL): Promise<SourceAuth> {
  const resource = await jsonFromSource<{ resource?: string; authorization_servers?: string[] }>(
    origin,
    "/.well-known/oauth-protected-resource/mcp",
    "its sign-in details"
  );
  const issuer = resource.authorization_servers?.[0];
  if (!resource.resource || !issuer) refuse(502, `${origin.host} did not say where to sign in.`);
  const server = await jsonFromSource<Partial<SourceAuth>>(
    origin,
    `/.well-known/oauth-authorization-server${new URL(issuer).pathname}`,
    "its sign-in details"
  );
  if (!server.authorization_endpoint || !server.token_endpoint || !server.registration_endpoint) {
    refuse(502, `${origin.host} did not say where to sign in.`);
  }
  // Each endpoint must be the source's own: a document that pointed the
  // token exchange somewhere else would be handing the code to a third party.
  for (const endpoint of [server.authorization_endpoint, server.token_endpoint, server.registration_endpoint]) {
    if (new URL(endpoint).origin !== origin.origin) refuse(502, `${origin.host} names a sign-in address that is not its own.`);
  }
  return {
    issuer: server.issuer ?? issuer,
    resource: resource.resource,
    authorization_endpoint: server.authorization_endpoint,
    token_endpoint: server.token_endpoint,
    registration_endpoint: server.registration_endpoint,
  };
}

/**
 * Whether a client id the page kept from an earlier copy is still registered
 * on the source. The source removes a registration nobody consented to, and
 * a person sent to its consent page with a dead id is stranded there. Asked
 * the standard way: a token request with a code that cannot be valid is
 * refused as `invalid_grant` for a client the server knows, and as
 * `invalid_client` for one it does not. Anything else counts as unknown, and
 * this instance registers again.
 */
async function stillRegistered(origin: URL, auth: SourceAuth, clientId: string, redirectUri: string): Promise<boolean> {
  const res = await fromSource(origin, new URL(auth.token_endpoint).pathname, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: "not-a-code",
      redirect_uri: redirectUri,
      client_id: clientId,
      code_verifier: "not-a-verifier-not-a-verifier-not-a-verifier-0",
      resource: auth.resource,
    }),
  });
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error === "invalid_grant";
}

/** What the source's export routes said, as something to tell the person. */
function exportRefusal(origin: URL, status: number): never {
  if (status === 401) refuse(401, `The sign-in at ${origin.host} has expired. Start the copy again.`);
  if (status === 403) refuse(403, `Only an organiser of the competition can copy it, and ${origin.host} says you are not one.`);
  if (status === 429) refuse(429, `${origin.host} asked to slow down. Wait a minute, then start the copy again.`);
  if (status === 404) {
    refuse(404, `${origin.host} has no such competition to export, or runs a version of GlideComp that cannot export one.`);
  }
  refuse(502, `${origin.host} answered ${status}.`);
}

async function fetchManifest(origin: URL, comp: string, token: string): Promise<CompManifest> {
  if (!/^[a-z]+(_[a-z0-9]+)?$/.test(comp)) refuse(400, "That is not a competition id.");
  const res = await fromSource(origin, `/api/comp/${comp}/export`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) exportRefusal(origin, res.status);
  const manifest = (await res.json().catch(() => null)) as CompManifest | null;
  if (!manifest || typeof manifest !== "object" || !manifest.tables) {
    refuse(502, `${origin.host} did not answer with a competition.`);
  }
  return manifest;
}

/** The local account making the copy: the session auth-api vouches for. */
async function localUser(env: CompImportEnv, request: Request): Promise<{ id: string }> {
  const res = await env.AUTH_API.fetch(
    new Request("http://dev-router/api/auth/me", { headers: { cookie: request.headers.get("cookie") ?? "" } })
  );
  const body = (await res.json().catch(() => null)) as { user?: { id?: string } | null } | null;
  if (!body?.user?.id) refuse(401, "Sign in to this instance first.");
  return { id: body.user.id };
}

type Body = Record<string, unknown>;

const handlers: Record<string, (env: CompImportEnv, body: Body, user: { id: string }) => Promise<unknown>> = {
  async connect(_env, body) {
    const url = sourceOrigin(body.source_url, "source_url");
    const comp = compRefFromUrl(url);
    if (!comp) {
      refuse(400, "That address is not a competition page. Paste one that has /comp/ in it.", "source_url");
    }
    const redirectUri = text(body, "redirect_uri");
    const auth = await discover(url);

    let clientId = typeof body.client_id === "string" && body.client_id ? body.client_id : null;
    if (clientId && !(await stillRegistered(url, auth, clientId, redirectUri))) clientId = null;
    if (!clientId) {
      const registered = await jsonFromSource<{ client_id?: string }>(url, new URL(auth.registration_endpoint).pathname, "a registration", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: `GlideComp dev (${new URL(redirectUri).host})`,
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code"],
          response_types: ["code"],
          scope: SCOPE,
        }),
      });
      if (!registered.client_id) refuse(502, `${url.host} did not register this instance.`);
      clientId = registered.client_id;
    }

    return {
      origin: url.origin,
      host: url.host,
      comp,
      client_id: clientId,
      authorization_endpoint: auth.authorization_endpoint,
      issuer: auth.issuer,
      resource: auth.resource,
      scope: SCOPE,
    };
  },

  async token(_env, body) {
    const origin = sourceOrigin(body.origin);
    const auth = await discover(origin);
    // RFC 9207: the code must come from the server we sent the person to.
    if (typeof body.iss === "string" && body.iss !== auth.issuer) {
      refuse(400, `The sign-in came back from ${body.iss}, not from ${origin.host}. Start the copy again.`);
    }
    const res = await fromSource(origin, new URL(auth.token_endpoint).pathname, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: text(body, "code"),
        redirect_uri: text(body, "redirect_uri"),
        client_id: text(body, "client_id"),
        code_verifier: text(body, "code_verifier"),
        resource: auth.resource,
      }),
    });
    const answer = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!res.ok || !answer?.access_token) {
      refuse(502, `${origin.host} did not complete the sign-in (${res.status}). Start the copy again.`);
    }
    return { access_token: answer.access_token, expires_in: answer.expires_in ?? null };
  },

  async preview(env, body) {
    const origin = sourceOrigin(body.origin);
    const manifest = await fetchManifest(origin, text(body, "comp"), text(body, "access_token"));
    return {
      ...(await previewImport(env.DB, manifest)),
      host: origin.host,
      // This copy's own folder in local storage (copiedTrackKey).
      nonce: crypto.randomUUID().replace(/-/g, "").slice(0, 12),
      batches: manifest.track_batches.filter((b) => b.count > 0),
    };
  },

  async tracks(env, body) {
    const origin = sourceOrigin(body.origin);
    const path = text(body, "path");
    // Only ever the source's tracklog export, whatever the page was told.
    if (!/^\/api\/comp\/[a-z]+(_[a-z0-9]+)?\/export\/tracks\/[a-z]+$/.test(path)) refuse(400, "That is not a tracklog export.");
    const compId = Number(body.comp_id);
    if (!Number.isInteger(compId) || compId <= 0) refuse(400, "Missing comp_id.");
    const res = await fromSource(origin, path, { headers: { Authorization: `Bearer ${text(body, "access_token")}` } });
    if (!res.ok) exportRefusal(origin, res.status);
    if (!res.body || !(res.headers.get("content-type") ?? "").startsWith(TRACK_STREAM_CONTENT_TYPE)) {
      refuse(502, `${origin.host} did not answer with tracklogs.`);
    }
    return importTrackBatch(env.R2, res.body, compId, text(body, "nonce"));
  },

  async rows(env, body, user) {
    const origin = sourceOrigin(body.origin);
    const manifest = await fetchManifest(origin, text(body, "comp"), text(body, "access_token"));
    const result = await importCompRows(env.DB, manifest, user.id, text(body, "nonce"));
    return {
      ...result,
      // This instance's own public id for the competition, for the link to it.
      comp_ref: new Sqids({ alphabet: env.SQIDS_ALPHABET, minLength: 4 }).encode([result.comp_id]),
    };
  },

  async finish(env, body) {
    const compId = Number(body.comp_id);
    if (!Number.isInteger(compId) || compId <= 0) refuse(400, "Missing comp_id.");
    return removeOtherFiles(env.DB, env.R2, compId);
  },
};

/** The answer to a request under COMP_IMPORT_PREFIX. */
export async function handleCompImport(request: Request, env: CompImportEnv): Promise<Response> {
  const step = new URL(request.url).pathname.slice(COMP_IMPORT_PREFIX.length + 1);
  const handler = Object.hasOwn(handlers, step) ? handlers[step] : undefined;
  if (!handler) return Response.json({ error: "Not found" }, { status: 404 });
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
  // A JSON content type, so no other site's form can post here.
  if (!(request.headers.get("content-type") ?? "").startsWith("application/json")) {
    return Response.json({ error: "Send JSON." }, { status: 415 });
  }

  try {
    const user = await localUser(env, request);
    const body = (await request.json().catch(() => null)) as Body | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) refuse(400, "Send a JSON object.");
    return Response.json(await handler(env, body, user));
  } catch (err) {
    if (err instanceof Refusal) {
      return Response.json({ error: err.message, ...(err.field ? { field: err.field } : {}) }, { status: err.status });
    }
    if (err instanceof TransferError) return Response.json({ error: err.message }, { status: 409 });
    console.error("[dev-router] comp import failed", err);
    return Response.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
