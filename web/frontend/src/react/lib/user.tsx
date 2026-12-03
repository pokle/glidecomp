/**
 * Current-user context: one getCurrentUser() fetch per page load, shared by
 * the nav and every page (mirrors what initNav() returned in the vanilla app).
 *
 * Also hosts the superadmin "Preview as" support: a site super admin can view
 * the app as a signed-out visitor, a plain pilot, or a comp admin without
 * changing their real session. Presentation-only — the API still authenticates
 * the real superadmin, so nothing here grants or removes any actual access.
 */
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  getCurrentUserOnce,
  patchCurrentUser,
  refetchCurrentUser,
  type AuthUser,
} from "../../auth/client";
import { safeNext } from "./safe-next";

/**
 * "actual" is no preview (render the real role). "admin" renders comp-admin
 * controls on every comp (the API lets a superadmin act on any comp, so the
 * buttons work); "pilot" hides them everywhere; "out" presents the user as
 * signed out.
 */
export type PreviewRole = "actual" | "admin" | "pilot" | "out";

const PREVIEW_KEY = "glidecomp:preview-role";

function readPreviewRole(): PreviewRole {
  try {
    const v = sessionStorage.getItem(PREVIEW_KEY);
    return v === "admin" || v === "pilot" || v === "out" ? v : "actual";
  } catch {
    return "actual";
  }
}

function writePreviewRole(role: PreviewRole) {
  try {
    if (role === "actual") sessionStorage.removeItem(PREVIEW_KEY);
    else sessionStorage.setItem(PREVIEW_KEY, role);
  } catch {
    // Session storage unavailable — preview just won't persist.
  }
}

interface UserState {
  /** The user as presented (null while previewing "signed out"). */
  user: AuthUser | null;
  /** True until the /api/auth/me round trip settles. */
  loading: boolean;
  /**
   * True when a signed-out view is only a preview — pages that normally
   * redirect straight into OAuth should show their sign-in prompt instead.
   */
  previewingSignedOut: boolean;
  /** Active preview role ("actual" = none). */
  previewRole: PreviewRole;
  /** True for real site super admins — reveals the "Preview as" pill. */
  isSuperAdmin: boolean;
  setPreviewRole: (role: PreviewRole) => void;
  /**
   * Fold a just-saved account change into the shared user, so the header (and
   * the static-page hint behind it) stop showing a value the server has
   * already replaced. Settings' display name is the only caller today — see
   * issue #539. Pass what the server said it stored, never what was typed.
   */
  patchUser: (patch: Partial<AuthUser>) => void;
  /**
   * Ask who is signed in again, and hand back the answer. For a sign-in made
   * without a page load — the submit page's registration, where a reload
   * would drop the chosen file. Null is "signed out" or "could not tell":
   * the caller, which has just signed in, knows which.
   */
  refreshUser: () => Promise<AuthUser | null>;
}

const UserContext = createContext<UserState>({
  user: null,
  loading: true,
  previewingSignedOut: false,
  previewRole: "actual",
  isSuperAdmin: false,
  setPreviewRole: () => {},
  patchUser: () => {},
  refreshUser: async () => null,
});

/** One whoami round trip per page load, only made once a user is known. */
let whoamiPromise: Promise<boolean> | null = null;
function fetchIsSuperAdminOnce(): Promise<boolean> {
  whoamiPromise ??= fetch("/api/admin/whoami", { credentials: "include" })
    .then((res) => (res.ok ? res.json() : { is_super_admin: false }))
    .then((data) => (data as { is_super_admin?: boolean }).is_super_admin === true)
    .catch(() => false);
  return whoamiPromise;
}

export function useUser(): UserState {
  return useContext(UserContext);
}

/**
 * Applies the preview role to a real comp-admin check. Call it wherever the
 * UI decides whether to show admin controls.
 */
export function useAdminView(realIsAdmin: boolean): boolean {
  const { previewRole, isSuperAdmin } = useUser();
  if (!isSuperAdmin || previewRole === "actual") return realIsAdmin;
  return previewRole === "admin";
}

/**
 * Sign-in entry point for every "Sign in" button and auth-guard redirect:
 * navigates to the /signin page (Google + email code) rather than straight
 * into Google OAuth. Pass `next` (an internal path) to return the user where
 * they started after signing in.
 */
export function useGoToSignIn(): (next?: string) => void {
  const navigate = useNavigate();
  return useCallback(
    (next?: string) => {
      // While a superadmin previews a signed-out/pilot view, "Sign in" means
      // "back to my real self", not a real sign-in round trip. This one stays
      // a real reload: the preview role is read out of sessionStorage at boot.
      if (readPreviewRole() !== "actual") {
        writePreviewRole("actual");
        window.location.reload();
        return;
      }
      // Validate `next` down to a same-origin path with the same parser the
      // browser uses (safeNext) — the naive startsWith("/") guard let a
      // backslash-folded "/\\host" through (see safe-next.ts). Empty fallback
      // so an off-origin `next` degrades to a plain /signin rather than a
      // bogus link.
      const validated = safeNext(next, "");
      // A client-side hop, not window.location: /signin is a route in this
      // same SPA, so a real navigation threw away the loaded app and re-booted
      // it — bundle re-parse, providers remounted, every boot fetch repeated.
      //
      // Safe in this direction only. The reverse (SignIn -> `next`, after a
      // successful sign-in) must stay a full page load, because the current
      // user is resolved once per page load and a client-side hop would carry
      // the stale signed-out answer into the signed-in page. See SignIn.tsx.
      navigate(
        validated ? `/signin?next=${encodeURIComponent(validated)}` : "/signin"
      );
    },
    [navigate]
  );
}

/**
 * True only in a local dev build (Vite replaces `import.meta.env.DEV` with a
 * static boolean at build time — `false` in the production and SSR bundles).
 * The dev sign-in button is gated on this so it never renders in production,
 * and the endpoint it calls (`/api/auth/dev-login`) 404s there regardless.
 */
export const DEV_SIGN_IN_ENABLED = import.meta.env.DEV;

/**
 * Dev/test-only sign-in that skips Google OAuth — the same path the e2e
 * tests use. Calls the auth worker's `/api/auth/dev-login` (enabled only when
 * `BETTER_AUTH_URL` is localhost) to mint a real session for a fixed account,
 * then reloads into the app. The default identity matches the repo's
 * super-admin allowlist (`SUPER_ADMIN_EMAILS`) so the dev session has admin
 * rights, which is what local testing usually needs.
 *
 * Resolves with `{ error }` when the sign-in failed, for the caller to show:
 * a failure that only reached the console made the button look dead.
 */
export async function signInAsDev(
  name = "Tushar Pokle",
  email = "tushar.pokle@gmail.com",
  next = "/comp"
): Promise<{ error: string | null }> {
  writePreviewRole("actual");
  let res: Response;
  try {
    res = await fetch("/api/auth/dev-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ name, email }),
    });
  } catch {
    return { error: "Dev sign-in failed: the auth worker did not answer. Is it running?" };
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error("dev sign-in failed", res.status, body);
    let detail = body;
    try {
      const parsed = JSON.parse(body) as { message?: string; error?: string };
      detail = parsed.message ?? parsed.error ?? body;
    } catch {
      // Not JSON: show the text as it came.
    }
    return { error: `Dev sign-in failed (${res.status})${detail ? `: ${detail}` : "."}` };
  }
  window.location.href = next;
  return { error: null };
}

export function UserProvider({
  children,
  initialUser,
}: {
  children: React.ReactNode;
  /**
   * The visitor as the server already resolved them, for the server-rendered
   * comp pages. `undefined` means "unknown" (a classic SPA boot) and triggers
   * the round trip; `null` means a known signed-out visitor and does not.
   * Distinguishing the two is the whole point — treating unknown as signed
   * out would render the wrong chrome and then flip.
   */
  initialUser?: AuthUser | null;
}) {
  const knownUpFront = initialUser !== undefined;
  const [me, setMe] = useState<{ user: AuthUser | null; loading: boolean }>(
    // Seeded state must be identical on server and client or hydration
    // mismatches: both read the same value out of __SSR_DATA__.
    knownUpFront ? { user: initialUser ?? null, loading: false } : { user: null, loading: true }
  );
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [previewRole, setPreviewRoleState] = useState<PreviewRole>(readPreviewRole);

  useEffect(() => {
    let cancelled = false;
    const settle = (user: AuthUser | null) => {
      if (user) {
        fetchIsSuperAdminOnce().then((isSuper) => {
          if (!cancelled) setIsSuperAdmin(isSuper);
        });
      }
    };
    if (knownUpFront) {
      // The server already answered; asking again would undo the saving.
      settle(initialUser ?? null);
    } else {
      getCurrentUserOnce().then((user) => {
        if (cancelled) return;
        setMe({ user, loading: false });
        settle(user);
      });
    }
    return () => {
      cancelled = true;
    };
  }, []);

  function setPreviewRole(role: PreviewRole) {
    writePreviewRole(role);
    setPreviewRoleState(role);
  }

  function patchUser(patch: Partial<AuthUser>) {
    // Both halves matter: the module-level cache answers everyone who asks
    // later in this page's life, and this state is what re-renders the header
    // now.
    patchCurrentUser(patch);
    setMe((m) => (m.user ? { ...m, user: { ...m.user, ...patch } } : m));
  }

  async function refreshUser() {
    const user = await refetchCurrentUser();
    // A failure to ask is not an answer: only a real account replaces what
    // the page holds. Signing out is a page load, so it never comes here.
    if (user) setMe({ user, loading: false });
    return user;
  }

  // The preview only ever *reduces* what a real superadmin sees; for
  // everyone else it is inert (and the pill that sets it never renders).
  const previewing = isSuperAdmin && previewRole !== "actual";
  const state: UserState = {
    user: previewing && previewRole === "out" ? null : me.user,
    loading: me.loading,
    previewingSignedOut: previewing && previewRole === "out",
    previewRole: previewing ? previewRole : "actual",
    isSuperAdmin,
    setPreviewRole,
    patchUser,
    refreshUser,
  };

  return <UserContext.Provider value={state}>{children}</UserContext.Provider>;
}
