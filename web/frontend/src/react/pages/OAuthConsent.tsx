/**
 * /oauth/consent — an organiser deciding whether an MCP client (Claude,
 * ChatGPT, …) may act as them (docs/2026-10-24-mcp-oauth-plan.md §8; the copy
 * is the plan's, as agreed).
 *
 * auth-api's mcp() provider sends the browser here, signed in, with the
 * authorisation request in the query, signed. The page names the client and
 * what it asked for, then posts the answer back with that same signed query;
 * the provider replies with where to go next — the client's redirect URI,
 * carrying a code or an error.
 *
 * The client's name comes from a fetch, and the page waits for it rather than
 * render a stand-in first: "Let An assistant use GlideComp as you?" flashing
 * to "Let Claude…" is exactly the uncertainty a consent screen must not show.
 *
 * Nor does it offer Allow for a client it could not look up. A 4xx is the
 * provider's answer (no such client) and the page says so; a 5xx or no
 * connection is retried, and then said, and asked again when the browser
 * comes back online (CLAUDE.md, "A failure to ask is not an answer").
 */
import { useEffect, useState } from "react";
import { Button } from "@/react/rac/button";
import { Card } from "@/react/rac/card";
import { Loading } from "@/react/rac/progress";
import { NotFound } from "../components/NotFound";
import { fetchWithRetry } from "../lib/retry";
import { useGoToSignIn, useUser } from "../lib/user";
import { useDocumentTitle } from "../lib/use-document-title";

interface PublicClient {
  client_id: string;
  client_name?: string;
}

/** What each GlideComp scope lets the client do, as the consent page says it. */
export const SCOPE_LINES: Record<string, string> = {
  "comp:read": "See competitions and tasks, including hidden ones you organise",
  "task:write": "Create tasks and change their routes in competitions you organise",
  // Asked for by another GlideComp instance, never by an assistant
  // (docs/comp-transfer.md).
  "comp:export": "Copy everything in a competition you organise, including pilots' contact details and tracklogs",
};

/** What asking for the client came to. */
export type ClientLookup =
  | { kind: "named"; client: PublicClient }
  /** The provider answered with a refusal: no such client. */
  | { kind: "refused" }
  /** A 5xx every time, or no connection. */
  | { kind: "unreachable" };

/** Ask the provider which client this is, through fetchWithRetry. */
export async function lookUpClient(
  fetcher: () => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>
): Promise<ClientLookup> {
  try {
    const res = await fetchWithRetry(fetcher);
    if (res.status >= 500) return { kind: "unreachable" };
    if (!res.ok) return { kind: "refused" };
    return { kind: "named", client: (await res.json()) as PublicClient };
  } catch {
    return { kind: "unreachable" };
  }
}

/** The host the client's redirect URI returns to — validated by the provider before it sent us here. */
export function redirectHost(query: URLSearchParams): string | null {
  const uri = query.get("redirect_uri");
  if (!uri) return null;
  try {
    return new URL(uri).host || null;
  } catch {
    return null;
  }
}

export function OAuthConsent() {
  const { user, loading } = useUser();
  const goToSignIn = useGoToSignIn();
  const [query] = useState(() =>
    typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(window.location.search)
  );
  /** undefined while it is being asked. */
  const [lookup, setLookup] = useState<ClientLookup | undefined>(undefined);
  // Bumped to ask again a lookup that got no answer.
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const clientId = query.get("client_id");
  const scopes = (query.get("scope") ?? "").split(" ").filter((s) => s in SCOPE_LINES);

  useDocumentTitle("Connect an assistant");

  // Signed out here means the session ended between the provider's redirect
  // and this page; signing in again resumes the same request.
  useEffect(() => {
    if (!loading && !user && clientId) goToSignIn(window.location.pathname + window.location.search);
  }, [loading, user, clientId, goToSignIn]);

  useEffect(() => {
    if (!clientId || !user) return;
    let cancelled = false;
    void lookUpClient(() =>
      fetch(`/api/auth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`, {
        credentials: "include",
      })
    ).then((got) => {
      if (!cancelled) setLookup(got);
    });
    return () => {
      cancelled = true;
    };
  }, [clientId, user, round]);

  // The connection is back: ask again.
  const unreachable = lookup?.kind === "unreachable";
  useEffect(() => {
    if (!unreachable) return;
    const again = () => setRound((r) => r + 1);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [unreachable]);

  async function answer(accept: boolean) {
    setBusy(accept ? "allow" : "deny");
    setError(null);
    try {
      const res = await fetch("/api/auth/oauth2/consent", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ accept, oauth_query: window.location.search.replace(/^\?/, "") }),
      });
      const body = (await res.json().catch(() => null)) as { url?: string } | null;
      if (!res.ok || !body?.url) {
        setBusy(null);
        setError("That didn't work. Go back to the assistant and connect again.");
        return;
      }
      window.location.assign(body.url);
    } catch {
      setBusy(null);
      setError("GlideComp couldn't be reached. Check your connection and try again.");
    }
  }

  if (!clientId) return <NotFound />;
  if (loading || !user || lookup === undefined) {
    return (
      <div className="mx-auto mt-8 max-w-md">
        <Loading>Loading…</Loading>
      </div>
    );
  }

  // A client the page could not name gets no Allow: the reader would be
  // agreeing to they know not what.
  if (lookup.kind !== "named") {
    return (
      <div className="mx-auto mt-8 max-w-md">
        <Card className="gap-4">
          <h1 className="text-xl font-bold">Connect an assistant</h1>
          <p role="alert" className="text-danger">
            {lookup.kind === "refused"
              ? "That didn't work. Go back to the assistant and connect again."
              : "GlideComp couldn't be reached. Check your connection and try again."}
          </p>
        </Card>
      </div>
    );
  }

  const name = lookup.client.client_name || "An assistant";
  const host = redirectHost(query);

  return (
    <div className="mx-auto mt-8 max-w-md">
      <Card className="gap-4">
        <h1 className="text-xl font-bold">Let {name} use GlideComp as you?</h1>
        <p>
          {name}
          {host ? ` (returns to ${host})` : ""} is asking to:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          {scopes.map((s) => (
            <li key={s}>{SCOPE_LINES[s]}</li>
          ))}
        </ul>
        <p>
          It acts as you. Every change it makes shows in that competition's public activity log under your name,
          marked "via {name}".
        </p>
        <p className="text-sm text-muted-foreground">
          You can disconnect it at any time in Settings → Connected AI Assistants.
        </p>
        {error ? (
          <p role="alert" className="text-danger">
            {error}
          </p>
        ) : null}
        {/* No bar here (#863 decision 9), so the answer stays under the
            question: the way out first, then Allow, last and primary. Both
            44 px at every pointer. */}
        <div className="flex flex-wrap gap-3">
          <Button
            variant="outline"
            className="h-11"
            onPress={() => void answer(false)}
            isPending={busy === "deny"}
            pendingLabel="Declining"
            isDisabled={busy === "allow"}
          >
            Don't allow
          </Button>
          <Button
            className="h-11"
            onPress={() => void answer(true)}
            isPending={busy === "allow"}
            pendingLabel="Allowing"
            isDisabled={busy === "deny"}
          >
            Allow
          </Button>
        </div>
      </Card>
    </div>
  );
}
