/**
 * /dev/import-comp — DEVELOPMENT AND E2E BUILDS ONLY (routes.tsx).
 *
 * Bring a whole competition from another GlideComp instance into this one:
 * settings, waypoints, tasks and routes, the roster, tracks with their
 * penalties and overrides, statuses, manual flights, weather and the audit
 * log. It keeps the competition's id and replaces a local competition that
 * has it. For reproducing a production problem locally
 * (docs/comp-transfer.md).
 *
 * The page is two steps with a trip to the source between them:
 *
 * 1. A form: paste the competition's address, **Load**. The browser goes to
 *    the SOURCE's consent page, where the person signs in as themselves and
 *    allows this instance to copy competitions they organise. Whether they
 *    may is the source's decision; this page never sees a password or a key.
 * 2. Back here with a code: what was found, and what it would replace.
 *    **Import** copies the tracklog files, then the rows, then tidies up.
 *
 * Everything that talks to the source or writes here is the dev-router's
 * `/api/dev/comp-import/*` (workers/dev-router), which no deployed worker
 * has. This page holds the 15-minute access token in memory only.
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { SettingsForm } from "@/react/components/SettingsForm";
import { Alert, AlertDescription, AlertTitle } from "@/react/rac/alert";
import { Button } from "@/react/rac/button";
import { TextField } from "@/react/rac/field";
import { ActionErrorBanner, refusal, useAction, type SubmitResponse } from "@/react/rac/form";
import { Page, PageBar, commitClass } from "@/react/rac/page-bar";
import { Loading, ProgressBar } from "@/react/rac/progress";
import { compCrumbs } from "../lib/crumbs";
import { useLeave } from "../lib/leave";
import { compPath, compUrlId } from "../lib/slug";
import { useGoToSignIn, useUser } from "../lib/user";

const PATH = "/dev/import-comp";
const TITLE = "Import a competition";
const API = "/api/dev/comp-import";

/** What the form remembers across the trip to the source's consent page. */
const PENDING_KEY = "gc-dev-import-pending";
/** This instance's client id at each source, so it registers there once. */
const clientKey = (origin: string) => `gc-dev-import-client:${origin}`;

interface Pending {
  origin: string;
  host: string;
  comp: string;
  client_id: string;
  issuer: string;
  verifier: string;
  state: string;
}

interface Batch {
  task_name: string;
  path: string;
  count: number;
  bytes: number;
}

interface Preview {
  comp_id: number;
  name: string;
  test: boolean;
  replaces: string | null;
  tasks: number;
  pilots: number;
  tracks: number;
  track_bytes: number;
  audit_entries: number;
  host: string;
  nonce: string;
  batches: Batch[];
}

interface Imported {
  name: string;
  comp_ref: string;
  test: boolean;
  share_key: string | null;
  counts: { tasks: number; pilots: number; tracks: number; accounts_created: number };
  missing: string[];
}

function post(step: string, body: unknown): Promise<Response> {
  return fetch(`${API}/${step}`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** The words of a step that failed, as the dev-router gave them. */
async function failure(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return body?.error ?? `The import failed (${res.status}).`;
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function megabytes(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(bytes < 10_000_000 ? 1 : 0)} MB`;
}

function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

interface Returned {
  code: string | null;
  state: string | null;
  iss: string | null;
  error: string | null;
}

/** What the source's consent page sent back in the address, if this is that return. */
function readReturn(): Returned | null {
  const query = new URLSearchParams(window.location.search);
  if (!query.has("code") && !query.has("error")) return null;
  return {
    code: query.get("code"),
    state: query.get("state"),
    iss: query.get("iss"),
    error: query.get("error_description") ?? query.get("error"),
  };
}

type Read =
  | { ok: true; pending: Pending; token: string; preview: Preview }
  | { ok: false; message: string };

/**
 * One exchange per code, however often the page mounts: the code is
 * single-use, and the page mounts again when the session loads (and twice
 * under StrictMode). A reload starts a new module, the code is spent, and the
 * source's refusal says to start again.
 */
const reads = new Map<string, Promise<Read>>();

function readOnce(returned: Returned): Promise<Read> {
  const key = returned.code ?? `error:${returned.state ?? ""}`;
  let read = reads.get(key);
  if (!read) {
    read = readCompetition(returned);
    reads.set(key, read);
  }
  return read;
}

async function readCompetition(returned: Returned): Promise<Read> {
  const stored = window.sessionStorage.getItem(PENDING_KEY);
  const pending = stored ? (JSON.parse(stored) as Pending) : null;
  if (!pending || returned.state !== pending.state) {
    return { ok: false, message: "This is not the copy that was started in this tab." };
  }
  if (!returned.code) {
    return {
      ok: false,
      message: returned.error
        ? `${pending.host} did not allow the copy: ${returned.error}`
        : `${pending.host} did not allow the copy.`,
    };
  }
  try {
    const tokenRes = await post("token", {
      origin: pending.origin,
      client_id: pending.client_id,
      redirect_uri: `${window.location.origin}${PATH}`,
      code: returned.code,
      code_verifier: pending.verifier,
      ...(returned.iss ? { iss: returned.iss } : {}),
    });
    if (!tokenRes.ok) return { ok: false, message: await failure(tokenRes) };
    const token = ((await tokenRes.json()) as { access_token: string }).access_token;
    const previewRes = await post("preview", { origin: pending.origin, comp: pending.comp, access_token: token });
    if (!previewRes.ok) return { ok: false, message: await failure(previewRes) };
    return { ok: true, pending, token, preview: (await previewRes.json()) as Preview };
  } catch {
    return { ok: false, message: "This instance's API could not be reached. Is `bun run dev` still running?" };
  }
}

export function DevImportCompPage() {
  const { user, loading } = useUser();
  const goToSignIn = useGoToSignIn();
  const [returned] = useState(readReturn);

  useEffect(() => {
    document.title = `GlideComp - ${TITLE}`;
  }, []);

  if (loading || !user) {
    return (
      <Page bar={<PageBar title={TITLE} trail={compCrumbs()} />} className="flex flex-col gap-6">
        {loading ? (
          <Loading>Loading…</Loading>
        ) : (
          <div>
            <Button type="button" variant="outline" onPress={() => goToSignIn(PATH)}>
              Sign in to import a competition
            </Button>
          </div>
        )}
      </Page>
    );
  }

  return returned ? <Review returned={returned} /> : <Ask />;
}

/** Step 1: which competition, then off to the source to be allowed. */
function Ask() {
  const [address, setAddress] = useState("");

  return (
    <SettingsForm
      crumbs={compCrumbs()}
      title={TITLE}
      description="Development only. Copies a whole competition from another GlideComp instance into this one, keeping its id. A competition here with the same id is replaced."
      dirty={address !== ""}
      canCommit={address.trim() !== ""}
      submitLabel="Load"
      pendingLabel="Loading"
      guard={{ title: "Discard the address?", message: "Leaving will discard the address you entered." }}
      onSubmit={async () => {
        let origin: string;
        try {
          origin = new URL(address.trim()).origin;
        } catch {
          return refusal("Enter the address of a competition page, such as https://glidecomp.com/comp/big-k-2026-kxue.", {
            field: "source_url",
          });
        }
        return post("connect", {
          source_url: address.trim(),
          redirect_uri: `${window.location.origin}${PATH}`,
          client_id: window.localStorage.getItem(clientKey(origin)),
        });
      }}
      onSuccess={async (res) => {
        const found = (await res!.json()) as Omit<Pending, "verifier" | "state"> & {
          authorization_endpoint: string;
          resource: string;
          scope: string;
        };
        const pending: Pending = {
          origin: found.origin,
          host: found.host,
          comp: found.comp,
          client_id: found.client_id,
          issuer: found.issuer,
          verifier: randomToken(),
          state: randomToken(),
        };
        window.localStorage.setItem(clientKey(found.origin), found.client_id);
        window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));

        const authorize = new URL(found.authorization_endpoint);
        for (const [key, value] of Object.entries({
          response_type: "code",
          client_id: found.client_id,
          redirect_uri: `${window.location.origin}${PATH}`,
          scope: found.scope,
          state: pending.state,
          code_challenge: await pkceChallenge(pending.verifier),
          code_challenge_method: "S256",
          resource: found.resource,
        })) {
          authorize.searchParams.set(key, value);
        }
        // To the source's sign-in and consent page. The submit stays busy
        // until the browser has left.
        window.location.assign(authorize.toString());
        await new Promise(() => {});
      }}
    >
      <TextField
        label="Competition address"
        name="source_url"
        type="url"
        value={address}
        onChange={setAddress}
        placeholder="https://glidecomp.com/comp/big-k-2026-kxue"
        description="Any page of the competition, copied from the address bar. You'll sign in there and be asked to allow the copy; only an organiser of the competition can."
        autoFocus
      />
    </SettingsForm>
  );
}

type Stage =
  | { at: "reading" }
  | { at: "failed"; message: string }
  | { at: "ready"; preview: Preview }
  | { at: "running"; preview: Preview; done: number; doing: string }
  | { at: "done"; imported: Imported };

/** Step 2: what came back from the source, and the import itself. */
function Review({ returned }: { returned: Returned }) {
  const leave = useLeave();
  const action = useAction();
  const [stage, setStage] = useState<Stage>({ at: "reading" });
  const session = useRef<{ pending: Pending; token: string } | null>(null);

  useEffect(() => {
    let current = true;
    void readOnce(returned).then((read) => {
      if (!current) return;
      if (!read.ok) {
        setStage({ at: "failed", message: read.message });
        return;
      }
      session.current = { pending: read.pending, token: read.token };
      setStage((was) => (was.at === "reading" ? { at: "ready", preview: read.preview } : was));
    });
    return () => {
      current = false;
    };
  }, [returned]);

  async function runImport(preview: Preview): Promise<SubmitResponse> {
    const { pending, token } = session.current!;
    const source = { origin: pending.origin, access_token: token };
    const steps = preview.batches.length + 2;
    let done = 0;
    const doing = (text: string) => setStage({ at: "running", preview, done: done / steps, doing: text });

    // Files first: until the rows go in, the competition that is here now is
    // untouched, so a copy that stops half way has changed nothing.
    for (const batch of preview.batches) {
      doing(`Copying ${count(batch.count, "tracklog")} of ${batch.task_name}`);
      const res = await post("tracks", { ...source, path: batch.path, comp_id: preview.comp_id, nonce: preview.nonce });
      if (!res.ok) return res;
      done++;
    }

    doing("Writing the competition");
    const rows = await post("rows", { ...source, comp: pending.comp, nonce: preview.nonce });
    if (!rows.ok) return rows;
    const imported = (await rows.json()) as Omit<Imported, "missing">;
    done++;

    doing("Tidying up");
    const finish = await post("finish", { comp_id: preview.comp_id });
    if (!finish.ok) return finish;
    const { missing } = (await finish.json()) as { missing: string[] };

    window.sessionStorage.removeItem(PENDING_KEY);
    setStage({ at: "done", imported: { ...imported, missing } });
    return rows;
  }

  // To the list: this page's own address still carries the spent code.
  const cancel = () => leave(compCrumbs()[0]!.to);
  const preview = stage.at === "ready" || stage.at === "running" ? stage.preview : null;

  return (
    <Page
      bar={
        <PageBar
          title={TITLE}
          trail={compCrumbs()}
          cancel={stage.at === "done" ? undefined : cancel}
          commit={
            stage.at === "ready" ? (
              <Button
                className={commitClass}
                isPending={action.pending}
                pendingLabel="Importing"
                onPress={async () => {
                  const ready = stage.preview;
                  const res = await action.run(() => runImport(ready), {
                    fallback: "The import failed. The competition that was here is unchanged.",
                  });
                  // A refusal part way: back to the summary, with the reason above it.
                  if (!res) setStage({ at: "ready", preview: ready });
                }}
              >
                Import
              </Button>
            ) : undefined
          }
        />
      }
      className="flex flex-col gap-6"
    >
      <ActionErrorBanner action={action} />

      {stage.at === "reading" ? <Loading>Reading the competition…</Loading> : null}

      {stage.at === "failed" ? (
        <Alert variant="destructive">
          <AlertTitle>The competition was not loaded</AlertTitle>
          <AlertDescription>
            <p>{stage.message}</p>
            <p>
              <Link to={PATH} reloadDocument className="underline underline-offset-4">
                Start again
              </Link>
            </p>
          </AlertDescription>
        </Alert>
      ) : null}

      {preview ? (
        <>
          <div>
            <h2 className="text-lg font-semibold">{preview.name}</h2>
            <p className="text-sm text-muted-foreground">
              From {preview.host}
              {preview.test ? " · hidden" : ""}
            </p>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
            <dt className="text-muted-foreground">Tasks</dt>
            <dd className="tabular-nums">{preview.tasks}</dd>
            <dt className="text-muted-foreground">Pilots</dt>
            <dd className="tabular-nums">{preview.pilots}</dd>
            <dt className="text-muted-foreground">Tracklogs</dt>
            <dd className="tabular-nums">
              {preview.tracks}
              {preview.tracks > 0 ? ` (${megabytes(preview.track_bytes)})` : ""}
            </dd>
            <dt className="text-muted-foreground">Activity log entries</dt>
            <dd className="tabular-nums">{preview.audit_entries}</dd>
          </dl>
          <p className="text-sm text-muted-foreground">
            The copy keeps the competition's id. Tasks, pilots and tracks get new ids, so links to them from{" "}
            {preview.host} will not open here. Scores and analysis are worked out again by this instance.
          </p>
          {preview.replaces !== null ? (
            <Alert>
              <AlertTitle>This replaces a competition that is here now</AlertTitle>
              <AlertDescription>
                "{preview.replaces}" has the same id. It will be deleted, with its tasks, pilots and tracks, and
                the copy put in its place.
              </AlertDescription>
            </Alert>
          ) : null}
        </>
      ) : null}

      {stage.at === "running" ? (
        <ProgressBar
          aria-label="Import progress"
          value={Math.round(stage.done * 100)}
          label={<span role="status">{stage.doing}…</span>}
        />
      ) : null}

      {stage.at === "done" ? <Done imported={stage.imported} /> : null}
    </Page>
  );
}

function Done({ imported }: { imported: Imported }) {
  const to = compPath(
    compUrlId({ comp_id: imported.comp_ref, test: imported.test, share_key: imported.share_key }, imported.comp_ref),
    imported.name
  );
  return (
    <>
      <div role="status">
        <h2 className="text-lg font-semibold">{imported.name} is here</h2>
        <p className="text-sm text-muted-foreground">
          {count(imported.counts.tasks, "task")}, {count(imported.counts.pilots, "pilot")} and{" "}
          {count(imported.counts.tracks, "tracklog")} copied. You are one of its organisers on this instance.
          {imported.counts.accounts_created > 0
            ? ` ${count(imported.counts.accounts_created, "account")} that organisers or pilots use ${
                imported.counts.accounts_created === 1 ? "was" : "were"
              } created here, with a name and an email only.`
            : ""}
        </p>
      </div>
      {imported.missing.length > 0 ? (
        <Alert variant="destructive">
          <AlertTitle>{count(imported.missing.length, "tracklog file")} did not arrive</AlertTitle>
          <AlertDescription>
            <p>The source's records name these files, but they were not copied:</p>
            <ul className="list-disc pl-5">
              {imported.missing.map((label) => (
                <li key={label}>{label}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      <p>
        <Link to={to} className="underline underline-offset-4">
          Open {imported.name}
        </Link>
      </p>
    </>
  );
}
