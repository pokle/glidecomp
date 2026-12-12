/**
 * Account settings: a list of groups with a page each, as a competition's
 * settings are (comp/settings/CompSettingsIndex.tsx, issue #863 decision 8).
 *
 *   /settings                the index: one row per group
 *   /settings/:group         account · profile · appearance · units ·
 *                            assistants · api-keys
 *   /settings/api-keys/new   the form that makes a key
 *
 * It was one page of eight cards, each with its own way of saving. Now a group
 * that is a form has Save in the bar (`FormPage`), Appearance and Units
 * included (#870: they applied each click at once until 2026-12), and a list
 * has + in the bar.
 * The site admin pages (/admin/users, /admin/cache) hang under this index for
 * a super admin, and "Delete account" stays on it: an action, not a setting.
 *
 * Appearance and Units are kept on the device, so they open signed out; every
 * other group sends a signed-out reader to sign in and back.
 */
import { useEffect } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Link as AriaLink } from "react-aria-components";
import { NavList, NavRow, navRowClass } from "@/react/rac/nav-list";
import { Loading } from "@/react/rac/progress";
import { NotFound } from "../components/NotFound";
import { SettingsPage } from "../components/SettingsPage";
import { useGoToSignIn, useUser } from "../lib/user";
import { useTheme } from "../lib/theme";
import { useUnits } from "../lib/units";
import { AccountPage } from "./settings/AccountPage";
import { ApiKeysPage } from "./settings/ApiKeysPage";
import { AppearancePage, THEME_OPTIONS } from "./settings/AppearancePage";
import { ConnectedAssistantsPage } from "./settings/ConnectedAssistantsPage";
import { DangerZone } from "./settings/DangerZone";
import { groupPath, GROUPS, groupTitle, type SettingsGroup } from "./settings/nav";
import { GroupLoading } from "./settings/GroupLoading";
import { ProfilePage } from "./settings/ProfilePage";
import { UNIT_GROUPS, UnitsPage } from "./settings/UnitsPage";

export function Settings() {
  const { user, loading, isSuperAdmin, previewRole } = useUser();
  const location = useLocation();
  const navigate = useNavigate();
  const [theme] = useTheme();
  const units = useUnits();

  useEffect(() => {
    document.title = "GlideComp - Settings";
  }, []);

  // /settings#connected-ai-assistants is the link /assistant gives for
  // disconnecting one, from when this was one page of sections.
  useEffect(() => {
    if (location.hash === "#connected-ai-assistants") {
      navigate(groupPath("assistants"), { replace: true });
    }
  }, [location.hash, navigate]);

  const row = (group: SettingsGroup, value?: React.ReactNode) => (
    <NavRow to={groupPath(group)} label={groupTitle(group)} value={value} />
  );
  const device = (
    <NavList>
      {row("appearance", THEME_OPTIONS.find((o) => o.value === theme)?.label)}
      {row(
        "units",
        UNIT_GROUPS.map(
          (g) => g.options.find((o) => o.value === units[g.key])?.label ?? units[g.key]
        ).join(" · ")
      )}
    </NavList>
  );

  return (
    <SettingsPage crumbs={[]} title="Settings">
      {loading ? (
        <Loading>Loading settings…</Loading>
      ) : !user ? (
        <>
          <p className="text-muted-foreground">Sign in to manage your account</p>
          {device}
        </>
      ) : (
        <>
          <NavList>
            {row("account", user.email)}
            {row("profile", user.name)}
          </NavList>
          {device}
          <NavList>
            {row("assistants")}
            {row("api-keys")}
          </NavList>
          {isSuperAdmin && previewRole === "actual" ? (
            <NavList label="Superadmin">
              <NavRow to="/admin/users" label="Users" />
              <NavRow to="/admin/cache" label="Cache" />
              {/* A Pages Function, not a react-router route. `download` (no
                  value) forces a save under the server's Content-Disposition
                  filename, and keeps RAC from client-navigating a URL the SPA
                  has no route for. */}
              <li>
                <AriaLink href="/civl-rankings.csv" download="" className={navRowClass}>
                  <span className="min-w-0 flex-1 font-medium">CIVL rankings (CSV)</span>
                </AriaLink>
              </li>
            </NavList>
          ) : null}
          <DangerZone />
        </>
      )}
    </SettingsPage>
  );
}

/** /settings/:group — one page per group, dispatched by the route param. */
export function SettingsGroupPage() {
  const { group: param } = useParams<{ group: string }>();
  const { user, loading } = useUser();
  const goToSignIn = useGoToSignIn();
  const { pathname } = useLocation();
  const group = GROUPS.find((g) => g.id === param);
  const needsSignIn = !!group?.account && !loading && !user;

  useEffect(() => {
    if (group) document.title = `GlideComp - ${group.title}`;
  }, [group]);
  useEffect(() => {
    if (needsSignIn) goToSignIn(pathname);
  }, [needsSignIn, goToSignIn, pathname]);

  if (!group) return <NotFound />;
  // The bar before the account: the page does not jump when it resolves.
  if (group.account && !user) return <GroupLoading title={group.title} />;

  switch (group.id) {
    case "account":
      return <AccountPage />;
    case "profile":
      return <ProfilePage />;
    case "appearance":
      return <AppearancePage />;
    case "units":
      return <UnitsPage />;
    case "assistants":
      return <ConnectedAssistantsPage />;
    case "api-keys":
      return <ApiKeysPage />;
  }
}
