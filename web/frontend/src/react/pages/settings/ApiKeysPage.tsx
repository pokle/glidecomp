import { PlusIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/react/rac/button";
import { TextField } from "@/react/rac/field";
import { ActionErrorBanner, type Refusal, useAction } from "@/react/rac/form";
import { Page, PageBar } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import { Cell, Column, Row, Table, TableBody, TableHeader } from "@/react/rac/table";
import { useConfirm } from "../../lib/confirm";
import { underSettings } from "../../lib/crumbs";
import { FormPage } from "@/react/rac/form-page";
import { readJson } from "../../lib/read-json";
import { fetchWithRetry } from "@/react/lib/retry";
import { useCopyFeedback } from "@/react/lib/use-copy-feedback";
import { formatDate, viewerTimeZone } from "../../lib/format";
import { SettingsPage } from "../../components/SettingsPage";
import { useGoToSignIn, useUser } from "../../lib/user";
import { GroupLoading } from "./GroupLoading";
import { groupTitle, NEW_API_KEY_PATH, underApiKeys } from "./nav";
import { useDocumentTitle } from "../../lib/use-document-title";

interface ApiKey {
  id: string;
  name: string | null;
  createdAt: string;
  updatedAt: string;
  /** When the key last made a request: the api-key plugin's own field name. */
  lastRequest?: string | null;
  /** Every key made since SEC-57 has one; auth-api's API_KEY_LIFETIME_DAYS. */
  expiresAt?: string | null;
}

/**
 * The longest label the api-key plugin takes (its `maximumNameLength`, left at
 * the plugin's default in auth-api's auth.ts). Stated here only to word the
 * refusal; the server is what enforces it, and settings-api-keys.spec.ts types
 * one character more to hold the two together.
 */
const API_KEY_LABEL_MAX = 32;

/**
 * auth-api answers a refusal in Better Auth's shape, `{ code, message }`, words
 * for a developer — so the kit form shows the form's own `fallback` for it, as
 * Revoke does. A code that is about the label is the exception: it lands under
 * the Label field (`name`, which is also the server's name for it). A body
 * already in the kit's shape — GlideComp's own routes in auth-api, its rate
 * limits — is read as it is.
 */
const KEY_LABEL_REFUSALS: Record<string, string> = {
  INVALID_NAME_LENGTH: `A label can be at most ${API_KEY_LABEL_MAX} characters.`,
};

function keyLabelRefusal(refusal: Refusal, body: unknown): Refusal {
  const code = (body as { code?: unknown } | null)?.code;
  return typeof code === "string" && code in KEY_LABEL_REFUSALS
    ? { message: KEY_LABEL_REFUSALS[code], field: "name" }
    : refusal;
}

export function ApiKeysPage() {
  const confirm = useConfirm();
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Revoke's refusal, beside the list it was pressed in (rac/form.tsx).
  const revoke = useAction();
  const mountedRef = useRef(true);
  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  const loadKeys = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoadError(null);
    try {
      // Through fetchWithRetry: a dropped request or 5xx is not a failure (#481).
      const res = await fetchWithRetry(
        () =>
          fetch("/api/auth/api-key/list", {
            credentials: "include",
            signal: controller.signal,
          }),
        { signal: controller.signal }
      );
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      if (!res.ok) {
        setLoadError("Failed to load API keys.");
        return;
      }
      const data = (await res.json()) as { apiKeys: ApiKey[] };
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setKeys(data.apiKeys);
    } catch {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setLoadError("Network error loading API keys.");
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadKeys();
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
      loadAbortRef.current?.abort();
    };
  }, [loadKeys]);

  async function handleRevoke(keyId: string) {
    const confirmed = await confirm({
      title: "Revoke this API key?",
      message: "Agents using this key will lose access immediately.",
      confirmLabel: "Revoke",
      destructive: true,
    });
    if (!confirmed) return;
    // Better Auth's api-key plugin refuses in `{ code, message }`, words for
    // a developer, so the refusal is in this page's own words. The list is
    // reloaded inside the action, so the row stays busy until it is gone.
    await revoke.run(
      async () => {
        const res = await fetch("/api/auth/api-key/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ keyId }),
        });
        if (res.ok) await loadKeys();
        return res;
      },
      { fallback: "Failed to revoke key. Please try again.", key: keyId }
    );
  }

  return (
    <Page
      bar={
        <PageBar
          title={groupTitle("api-keys")}
          trail={underSettings()}
          add={{ label: "Create API key", to: NEW_API_KEY_PATH }}
        />
      }
      foot={[{ label: "Create API key", icon: PlusIcon, to: NEW_API_KEY_PATH }]}
      className="flex flex-col gap-6"
    >
      <p className="text-sm text-muted-foreground">
        Grant scoring agents programmatic access to your account. Keys expire after 90 days
        and can't manage your account — creating keys, renaming or deleting the account
        needs you signed in here. See the{" "}
        <a
          href="https://github.com/pokle/glidecomp/blob/master/docs/api.md"
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-4 hover:text-foreground"
        >
          API documentation
        </a>{" "}
        for endpoints, examples, and rate limits.
      </p>

      <ActionErrorBanner action={revoke} />
      <div>
        {loadError ? (
          <p role="alert">{loadError}</p>
        ) : keys === null ? (
          <Loading>Loading API keys…</Loading>
        ) : keys.length === 0 ? (
          // An empty state is an invitation to act, not a dead end.
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-muted-foreground">
            No API keys yet. Create one to let a scoring agent reach your account.
          </p>
        ) : (
          <div className="rounded-lg border">
            <Table aria-label="API keys">
              <TableHeader>
                <Column isRowHeader>Label</Column>
                <Column>Created</Column>
                <Column>Last used</Column>
                <Column>Expires</Column>
                <Column>
                  <span className="sr-only">Actions</span>
                </Column>
              </TableHeader>
              <TableBody>
                {keys.map((key) => (
                  <Row key={key.id} id={key.id}>
                    <Cell>{key.name ?? <em>Unnamed</em>}</Cell>
                    {/* Dates read down the column, so they get the figure face. */}
                    <Cell className="font-mono tabular-nums">
                      {formatDate(key.createdAt, viewerTimeZone())}
                    </Cell>
                    <Cell className="font-mono tabular-nums">
                      {key.lastRequest
                        ? formatDate(key.lastRequest, viewerTimeZone())
                        : "Never"}
                    </Cell>
                    <Cell className="font-mono tabular-nums">
                      {!key.expiresAt
                        ? "—"
                        : new Date(key.expiresAt).getTime() <= Date.now()
                          ? "Expired"
                          : formatDate(key.expiresAt, viewerTimeZone())}
                    </Cell>
                    <Cell>
                      <Button
                        variant="outline"
                        size="sm"
                        isPending={revoke.pendingKey === key.id}
                        pendingLabel="Revoking this key"
                        onPress={() => void handleRevoke(key.id)}
                      >
                        Revoke
                      </Button>
                    </Cell>
                  </Row>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </Page>
  );
}

/**
 * /settings/api-keys/new — the form that makes a key: Create in the bar. A
 * page, not a dialog (#821): a dialog with a text field is the overlay
 * docs/interaction-guide.md rules out, for the iPhone keyboard's sake. A kit form, so a
 * refusal lands under Label and never in a toast.
 *
 * The key is the result, and it takes the form's place on this page: there is
 * nothing left to create, so the bar has Back to the list where it had Cancel
 * and Create.
 */
export function NewApiKeyPage() {
  const { user, loading } = useUser();
  const goToSignIn = useGoToSignIn();
  const [keyName, setKeyName] = useState("");
  // The new key's secret, shown in place until the reader leaves. React state
  // ONLY: never the URL, history state or storage, so a reload — or Back and
  // Forward — shows the form without it, as the warning beside it promises.
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const { copied, copy } = useCopyFeedback();
  const createdRef = useRef<HTMLHeadingElement>(null);

  useDocumentTitle("New API key");
  useEffect(() => {
    if (!loading && !user) goToSignIn(NEW_API_KEY_PATH);
  }, [loading, user, goToSignIn]);

  // Take the reader to the key: scrolled into view, and focused so a screen
  // reader hears that it exists before anything else is pressed.
  useEffect(() => {
    if (!createdKey) return;
    createdRef.current?.scrollIntoView({ block: "center" });
    createdRef.current?.focus({ preventScroll: true });
  }, [createdKey]);

  if (!user) return <GroupLoading title="New API key" crumbs={underApiKeys()} />;

  if (createdKey) {
    return (
      <SettingsPage crumbs={underApiKeys()} title="New API key">
        {/* A live region around a named region: read out when it appears,
            and somewhere to go back to by landmark. */}
        <div role="status">
        <section
          aria-labelledby="api-key-created"
          className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4"
        >
          <div>
            <h2
              id="api-key-created"
              ref={createdRef}
              tabIndex={-1}
              className="font-medium outline-none"
            >
              API key created
            </h2>
            <p className="text-sm text-muted-foreground">
              Copy this key now — it won't be shown again.
            </p>
          </div>
          <code className="block rounded-md border bg-muted px-3 py-2 font-mono text-sm break-all">
            {createdKey}
          </code>
          <div>
            <Button onPress={() => void copy(createdKey)}>
              {copied ? "Copied!" : "Copy"}
            </Button>
          </div>
        </section>
        </div>
      </SettingsPage>
    );
  }

  return (
    <FormPage
      crumbs={underApiKeys()}
      title="New API key"
      onSubmit={() =>
        fetch("/api/auth/api-key/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ name: keyName.trim() || undefined }),
        })
      }
      shapeRefusal={keyLabelRefusal}
      fallback="Failed to create the key. Please try again."
      onSuccess={async (res) => {
        const data = await readJson<{ key: string }>(res);
        setKeyName("");
        setCreatedKey(data.key);
      }}
      dirty={keyName !== ""}
      // The label is optional: there is always a key to create.
      canCommit
      submitLabel="Create"
      pendingLabel="Creating the key"
      guard={{
        title: "Discard this key?",
        message: "The key has not been created. Leaving this page will discard its label.",
      }}
    >
      <TextField
        name="name"
        label="Label (optional)"
        value={keyName}
        onChange={setKeyName}
        placeholder="e.g. My scoring agent"
        description="This key will expire in 90 days. Create a new one when it does."
      />
    </FormPage>
  );
}
