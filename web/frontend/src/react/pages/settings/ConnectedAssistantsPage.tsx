import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/react/rac/button";
import { ActionErrorBanner, useAction } from "@/react/rac/form";
import { Loading } from "@/react/rac/progress";
import { fetchWithRetry } from "@/react/lib/retry";
import { useCopyFeedback } from "@/react/lib/use-copy-feedback";
import { underSettings } from "../../lib/crumbs";
import { formatDate, viewerTimeZone } from "../../lib/format";
import { SettingsPage } from "../../components/SettingsPage";
import { groupTitle } from "./nav";

/** One MCP client this account has let act as it (auth-api's mcp-grants.ts). */
interface ConnectedAssistant {
  client_id: string;
  name: string | null;
  scopes: string[];
  connected_at: string | null;
}

/** "24 Oct 2026" — the date a grant was made, in the copy's own format. */
function connectedOn(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : formatDate(iso, viewerTimeZone());
}

// Settings → Connected AI Assistants (docs/mcp.md): the MCP clients (Claude,
// ChatGPT, …) this account has let act as it, each with Disconnect.
// Disconnecting revokes the grant on the next request, refresh tokens
// included, so the copy can say "straight away". Above API Keys: connecting an
// assistant is the way most people will reach GlideComp from outside it. The
// address to connect is always shown, not only while the list is empty — the
// second assistant needs it as much as the first.
export function ConnectedAssistantsPage() {
  const mcpUrl = `${typeof window === "undefined" ? "" : window.location.origin}/mcp`;
  const { copied, copy } = useCopyFeedback();
  const [assistants, setAssistants] = useState<ConnectedAssistant[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Disconnect's refusal, beside the list it was pressed in (rac/form.tsx).
  const disconnect = useAction();
  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoadError(null);
    try {
      // Through fetchWithRetry: a dropped request or 5xx is not a failure (#481).
      const res = await fetchWithRetry(
        () =>
          fetch("/api/auth/connected-assistants", {
            credentials: "include",
            signal: controller.signal,
          }),
        { signal: controller.signal }
      );
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      if (!res.ok) {
        setLoadError("Failed to load connected assistants.");
        return;
      }
      const data = (await res.json()) as { assistants: ConnectedAssistant[] };
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setAssistants(data.assistants);
    } catch {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setLoadError("Network error loading connected assistants.");
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
      loadAbortRef.current?.abort();
    };
  }, [load]);

  async function handleDisconnect(clientId: string) {
    await disconnect.run(
      async () => {
        const res = await fetch(
          `/api/auth/connected-assistants/${encodeURIComponent(clientId)}`,
          { method: "DELETE", credentials: "include" }
        );
        // "Not connected": already gone, which is what was asked for.
        const done = res.status === 404 ? new Response(null, { status: 204 }) : res;
        if (done.ok) await load();
        return done;
      },
      { fallback: "Failed to disconnect. Please try again.", key: clientId }
    );
  }

  return (
    <SettingsPage
      crumbs={underSettings()}
      title={groupTitle("assistants")}
      description="Assistants you've let act as you. Disconnecting one stops it straight away."
    >
      <ActionErrorBanner action={disconnect} />
      <div>
        {loadError ? (
          <p role="alert">{loadError}</p>
        ) : assistants === null ? (
          <Loading>Loading connected assistants…</Loading>
        ) : assistants.length === 0 ? (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-muted-foreground">
            No assistants connected yet.
          </p>
        ) : (
          <ul className="divide-y rounded-lg border" aria-label="Connected AI Assistants">
            {assistants.map((a) => {
              const name = a.name || "Unnamed assistant";
              const on = connectedOn(a.connected_at);
              const can = a.scopes.includes("comp:export")
                ? "can copy competitions"
                : a.scopes.includes("task:write")
                  ? "can change tasks"
                  : "can see competitions";
              return (
                <li key={a.client_id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <p>
                    <span className="font-medium">{name}</span>
                    <span className="text-muted-foreground">
                      {on ? ` · connected ${on}` : ""} · {can}
                    </span>
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    isPending={disconnect.pendingKey === a.client_id}
                    pendingLabel={`Disconnecting ${name}`}
                    onPress={() => void handleDisconnect(a.client_id)}
                  >
                    Disconnect
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-4 text-sm text-muted-foreground">
          To connect one, add <span className="font-mono break-all text-foreground">{mcpUrl}</span>{" "}
          <Button
            variant="outline"
            size="sm"
            className="align-middle"
            onPress={() => void copy(mcpUrl)}
          >
            {copied ? "Copied!" : "Copy"}
          </Button>{" "}
          to it as a connector.{" "}
          <a href="/assistant" className="font-medium text-foreground underline underline-offset-2">
            How to connect your assistant
          </a>
        </p>
      </div>
    </SettingsPage>
  );
}
