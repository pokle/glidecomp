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
 * that is a form has Save in the bar (`SettingsForm`), Appearance and Units
 * included (#870: they applied each click at once until 2026-12), and a list
 * has + in the bar.
 * The site admin pages (/admin/users, /admin/cache) hang under this index for
 * a super admin, and "Delete account" stays on it: an action, not a setting.
 *
 * Appearance and Units are kept on the device, so they open signed out; every
 * other group sends a signed-out reader to sign in and back.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Link as AriaLink } from "react-aria-components";
import { Button } from "@/react/rac/button";
import { CardGrid } from "@/react/rac/card";
import { FieldGroup, TextField } from "@/react/rac/field";
import {
  ActionErrorBanner,
  refusal,
  useAction,
  type Refusal,
  type SubmitResponse,
} from "@/react/rac/form";
import { NavActionRow, NavList, NavRow, navRowClass } from "@/react/rac/nav-list";
import { Page, PageBar } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import { Radio, RadioGroup } from "@/react/rac/radio-group";
import { Cell, Column, Row, Table, TableBody, TableHeader } from "@/react/rac/table";
import { api } from "../../comp/api";
import { deleteAccount } from "../../auth/client";
import { storage } from "../../analysis/storage";
import { useConfirm } from "../lib/confirm";
import { underSettings, type Crumb } from "../lib/crumbs";
import { NotFound } from "../components/NotFound";
import { SettingsForm } from "../components/SettingsForm";
import { SettingsPage } from "../components/SettingsPage";
import { useGoToSignIn, useUser } from "../lib/user";
import { type ThemePreference, useTheme } from "../lib/theme";
import { saveUnits, useUnits, useUnitsReady, type UnitPreferences } from "../lib/units";
import { ID_FIELDS, NAME_CONTACT_FIELDS, PROFILE_FIELDS } from "../../auth/account";

/**
 * The groups, in the index's order. `account` marks the ones that need a
 * signed-in reader; the other two are this device's own.
 */
const GROUPS = [
  { id: "account", title: "Account", account: true },
  { id: "profile", title: "Profile", account: true },
  { id: "appearance", title: "Appearance", account: false },
  { id: "units", title: "Units", account: false },
  { id: "assistants", title: "Connected AI Assistants", account: true },
  { id: "api-keys", title: "API keys", account: true },
] as const;
type SettingsGroup = (typeof GROUPS)[number]["id"];

const groupPath = (group: SettingsGroup) => `/settings/${group}`;
const NEW_API_KEY_PATH = `${groupPath("api-keys")}/new`;
const groupTitle = (group: SettingsGroup) => GROUPS.find((g) => g.id === group)!.title;

/** Ancestors of the page that makes a key: Settings, then the list of keys. */
const underApiKeys = (): Crumb[] => [
  ...underSettings(),
  { label: groupTitle("api-keys"), to: groupPath("api-keys") },
];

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
 * Transient "Saved ✓" confirmation for the instant-apply sections (Appearance,
 * Units), sitting in the card's action slot. Those sections persist on every
 * click, but a moved radio pill is quiet feedback — this makes the model
 * legible without a toast per click. `nonce` bumps on each save; the label
 * shows for a moment and fades. The live region stays mounted so screen
 * readers announce the change ("Saved") politely.
 */
function SavedFlash({ nonce }: { nonce: number }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (nonce === 0) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 2000);
    return () => clearTimeout(t);
  }, [nonce]);
  return (
    // Content (not just opacity) tracks visibility so each save re-announces
    // in the live region — identical text would only be read out once.
    <span
      role="status"
      className={`text-sm text-muted-foreground transition-opacity duration-300 ${
        visible ? "opacity-100" : "opacity-0"
      }`}
    >
      {visible ? "Saved ✓" : ""}
    </span>
  );
}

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

function GroupLoading({ title, crumbs = underSettings() }: { title: string; crumbs?: Crumb[] }) {
  return (
    <SettingsPage crumbs={crumbs} title={title}>
      <Loading>Loading…</Loading>
    </SettingsPage>
  );
}


// Read-only identity summary. The email is the account's anchor: both Google
// OAuth and email-code sign-in resolve to the account holding this address.
function AccountPage() {
  const { user } = useUser();
  if (!user) return null;

  const rows = [
    { label: "Email", value: user.email },
    { label: "Username", value: user.username ?? "—" },
  ];

  return (
    <SettingsPage
      crumbs={underSettings()}
      title={groupTitle("account")}
      description="Sign in with Google or an emailed code — both use this address."
    >
      <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-[auto_1fr]">
        {rows.map((row) => (
          <div key={row.label} className="contents">
            <dt className="text-sm text-muted-foreground">{row.label}</dt>
            <dd className="font-mono text-sm break-all">{row.value}</dd>
          </div>
        ))}
      </dl>
    </SettingsPage>
  );
}

// Device-local colour-scheme preference (persisted in localStorage, not the
// account) — applied immediately via ../lib/theme.
const THEME_OPTIONS: { value: ThemePreference; label: string; description: string }[] = [
  { value: "light", label: "Light", description: "Always use the light theme" },
  { value: "dark", label: "Dark", description: "Always use the dark theme" },
  { value: "auto", label: "Auto", description: "Follow your device settings" },
];

function AppearancePage() {
  const [theme, setTheme] = useTheme();
  // What is chosen on this page, until Save. Every other settings page has
  // Save in the bar; this one applied each click at once until 2026-12 (#870).
  const [draft, setDraft] = useState<ThemePreference>(theme);
  const [savedNonce, setSavedNonce] = useState(0);

  return (
    <SettingsForm
      crumbs={underSettings()}
      title={groupTitle("appearance")}
      description="How GlideComp looks on this device."
      // Kept on the device: there is no request to send.
      onSubmit={async () => setTheme(draft)}
      onSuccess={() => setSavedNonce((n) => n + 1)}
      dirty={draft !== theme}
      guard={{
        title: "Discard this change?",
        message: "The theme you chose has not been saved. Leaving this page will discard it.",
      }}
    >
      {/* RAC's Radio IS the label, so the card styling goes on the Radio
          itself rather than a wrapping <label> with htmlFor. */}
      <RadioGroup
        value={draft}
        onChange={(value) => setDraft(value as ThemePreference)}
        aria-label="Theme"
        // Three short options side by side rather than stacked full-width —
        // they drop to one column on their own when the card gets narrow.
        className="grid grid-cols-[repeat(auto-fit,minmax(min(12rem,100%),1fr))] gap-3"
      >
        {THEME_OPTIONS.map((option) => (
          <Radio
            key={option.value}
            value={option.value}
            className="w-full cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors data-hovered:bg-muted/60 data-selected:border-primary data-selected:bg-primary/5 data-selected:data-hovered:bg-primary/5"
          >
            <span className="grid gap-1">
              <span className="text-sm leading-none font-medium">{option.label}</span>
              <span className="text-sm text-muted-foreground">{option.description}</span>
            </span>
          </Radio>
        ))}
      </RadioGroup>
      <SavedFlash nonce={savedNonce} />
    </SettingsForm>
  );
}

// Preferred display units, shared with the analysis page and 3D replay via
// the glidecomp:preferences store (device-local, cloud-synced to the account
// when signed in). Changing a unit here updates every open surface live.
const UNIT_GROUPS: {
  key: keyof UnitPreferences;
  label: string;
  description: string;
  options: { value: string; label: string }[];
}[] = [
  {
    key: "speed",
    label: "Speed",
    description: "Ground speed and wind",
    options: [
      { value: "km/h", label: "km/h" },
      { value: "mph", label: "mph" },
      { value: "knots", label: "kts" },
    ],
  },
  {
    key: "altitude",
    label: "Altitude",
    description: "Heights and altitude gains",
    options: [
      { value: "m", label: "m" },
      { value: "ft", label: "ft" },
    ],
  },
  {
    key: "climbRate",
    label: "Climb",
    description: "Climb and sink rates",
    options: [
      { value: "m/s", label: "m/s" },
      { value: "ft/min", label: "fpm" },
      { value: "knots", label: "kts" },
    ],
  },
  {
    key: "distance",
    label: "Distance",
    description: "Task and flown distances",
    options: [
      { value: "km", label: "km" },
      { value: "mi", label: "mi" },
      { value: "nmi", label: "NM" },
    ],
  },
];

const UNITS_DESCRIPTION =
  "How speeds, altitudes, climb rates and distances are displayed. Synced to your account when you're signed in.";

function UnitsPage() {
  // The account's own units. Until it has answered, the device may hold
  // another's choices, or the defaults: the page waits, where it used to
  // draw what the device had and could change under the reader (#870).
  const ready = useUnitsReady();
  if (!ready) return <GroupLoading title={groupTitle("units")} />;
  return <UnitsForm />;
}

function UnitsForm() {
  const units = useUnits();
  // What is chosen on this page, until Save (#870).
  const [draft, setDraft] = useState<UnitPreferences>(units);
  const [savedNonce, setSavedNonce] = useState(0);
  // The device took a save and the account did not: Save stays live, so the
  // reader can try again without changing something first.
  const [unsynced, setUnsynced] = useState(false);
  const dirty = UNIT_GROUPS.some((g) => draft[g.key] !== units[g.key]);

  return (
    <SettingsForm
      crumbs={underSettings()}
      title={groupTitle("units")}
      description={UNITS_DESCRIPTION}
      onSubmit={async () => {
        const outcome = await saveUnits(draft);
        setUnsynced(outcome === "failed");
        return outcome === "failed"
          ? refusal(
              "Your units are saved on this device, but could not be saved to your account. Try again."
            )
          : undefined;
      }}
      onSuccess={() => setSavedNonce((n) => n + 1)}
      dirty={dirty}
      canCommit={dirty || unsynced}
      pendingLabel="Saving your units"
      guard={{
        title: "Discard these changes?",
        message: "The units you chose have not been saved. Leaving this page will discard them.",
      }}
    >
      <div className="grid gap-1">
        {UNIT_GROUPS.map((group) => (
          // The group's own label + description ARE the RadioGroup's label
          // and description slots now, so there is no aria-labelledby to wire.
          <RadioGroup
            key={group.key}
            value={draft[group.key]}
            onChange={(value) => setDraft((d) => ({ ...d, [group.key]: value }))}
            aria-label={group.label}
            // An iOS-style grouped row: label left, control right, hairline
            // between rows rather than a gap. The four rows then read as one
            // list instead of four floating clusters.
            //
            // `flex-row` is load-bearing: RadioGroup's own base is `flex-col`,
            // and `flex-wrap` does NOT override it (different CSS property, so
            // tailwind-merge keeps both) — which is why these rows were
            // stacking and centring rather than sitting label-left/control-right.
            className="flex flex-row flex-wrap items-center justify-between gap-x-8 gap-y-2 border-b border-border py-3 first:pt-0 last:border-b-0 last:pb-0"
          >
            <span className="grid gap-1">
              <span className="text-sm leading-none font-medium">{group.label}</span>
              <span className="text-sm text-muted-foreground">{group.description}</span>
            </span>
            {/* Segmented control: one bordered track, the selected pill filled.
                Short mutually-exclusive options read better joined than as
                separate outlined chips — and it halves the width they take. */}
            <span className="flex shrink-0 flex-row overflow-hidden rounded-lg bg-muted p-0.5">
              {group.options.map((option) => (
                <Radio
                  key={option.value}
                  value={option.value}
                  // The radio dot is hidden INSIDE the track: the raised pill
                  // is already the selected indicator, and drawing both says
                  // the same thing twice in a 40px-wide chip. It stays a real
                  // radio — RAC keeps the roving focus and aria-checked.
                  //
                  // Selection is carried by fill, elevation, a ring AND text
                  // colour, never by hue alone. `bg-card` on a `bg-muted`
                  // track is what separates them in BOTH themes; the earlier
                  // `bg-muted/40` track put the pill within a hair of its own
                  // background in dark mode and the selection vanished.
                  className="min-h-11 cursor-pointer items-center rounded-md px-4 font-mono text-[0.8rem] font-medium text-muted-foreground tabular-nums transition-colors [&>span[aria-hidden]]:hidden data-hovered:text-foreground data-selected:bg-card data-selected:text-foreground data-selected:shadow-card data-selected:ring-1 data-selected:ring-border"
                >
                  {option.label}
                </Radio>
              ))}
            </span>
          </RadioGroup>
        ))}
      </div>
      <SavedFlash nonce={savedNonce} />
    </SettingsForm>
  );
}

// Names and contact details on one side, pilot registration IDs on the other —
// two groups that lay out multi-column on wider screens. The field lists live
// in auth/account.ts.

type ProfileValues = Record<(typeof PROFILE_FIELDS)[number]["key"], string>;

const EMPTY_VALUES = Object.fromEntries(
  PROFILE_FIELDS.map((f) => [f.key, ""])
) as ProfileValues;

function ProfilePage() {
  // The display name is saved to the pilot profile AND to the account (the
  // server keeps the two in step — issue #539), so the header has to be told
  // rather than left holding the name this page load started with.
  const { patchUser } = useUser();
  const [values, setValues] = useState<ProfileValues>(EMPTY_VALUES);
  // The last-saved values, for dirty tracking: Save only enables (and the
  // navigation guards only arm) while the form differs from these.
  const [savedValues, setSavedValues] = useState<ProfileValues>(EMPTY_VALUES);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  // "Profile saved", from a save until the next edit. A failed save is the
  // kit form's to report (rac/form.tsx) — under the field the server refused,
  // or in the banner at the top of the page — never here, and never a toast.
  const [savedMessage, setSavedMessage] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await api.api.comp.pilot.$get();
        if (!res.ok) {
          setState("error");
          return;
        }
        const profile = (await res.json()) as Record<string, string | null>;
        const loaded = Object.fromEntries(
          PROFILE_FIELDS.map((f) => [f.key, profile[f.key] ?? ""])
        ) as ProfileValues;
        setValues(loaded);
        setSavedValues(loaded);
        setState("ready");
      } catch {
        setState("error");
      }
    })();
  }, []);

  const dirty =
    state === "ready" &&
    PROFILE_FIELDS.some((f) => values[f.key] !== savedValues[f.key]);

  /** The PATCH: every field, a cleared one as null rather than "". */
  function save() {
    const payload: Record<string, string | null> = {};
    for (const field of PROFILE_FIELDS) {
      const value = values[field.key].trim();
      payload[field.key] = value === "" ? null : value;
    }
    return api.api.comp.pilot.$patch({ json: payload as never });
  }

  async function saved(res: SubmitResponse | undefined) {
    const stored = (await res!.json()) as Record<string, string | null>;
    // What the server stored (trimmed) becomes the new baseline, so the
    // form is clean again and the Save button disables.
    const normalized = Object.fromEntries(
      PROFILE_FIELDS.map((f) => [f.key, values[f.key].trim()])
    ) as ProfileValues;
    setValues(normalized);
    setSavedValues(normalized);
    // The name the SERVER stored, not the one typed: it is the account's
    // now as well, and the main menu is showing the old one until told.
    if (typeof stored.name === "string") patchUser({ name: stored.name });
    setSavedMessage(true);
  }

  // The keyboard each field asks a phone for. A phone number gets the phone
  // pad and is offered from the reader's own contact card; the emergency
  // contact's number gets the pad but is somebody else's, so it is not. The
  // CIVL ID is digits, as on the organiser's pilot page (comp/PilotForm.tsx).
  const PROFILE_INPUT: Partial<
    Record<
      (typeof PROFILE_FIELDS)[number]["key"],
      { type?: "tel"; inputMode?: "tel" | "numeric"; autoComplete?: string }
    >
  > = {
    phone: { type: "tel", inputMode: "tel", autoComplete: "tel" },
    emergency_contact_phone: { type: "tel", inputMode: "tel", autoComplete: "off" },
    civl_id: { inputMode: "numeric", autoComplete: "off" },
  };

  const renderField = (field: (typeof PROFILE_FIELDS)[number]) => (
    <TextField
      key={field.key}
      // Also the server's name for it, so a refusal lands under the field.
      name={field.key}
      label={field.label}
      // The display name reads better full-width above the paired contact rows.
      // `1 / -1` rather than `col-span-2`: an auto-fit grid may resolve to a
      // SINGLE column, and spanning 2 there would conjure an implicit second
      // one and push the field off the card.
      className={field.key === "name" ? "[grid-column:1/-1]" : undefined}
      value={values[field.key]}
      onChange={(value) => {
        setValues((v) => ({ ...v, [field.key]: value }));
        // A stale "Profile saved" next to re-edited fields reads as a lie.
        setSavedMessage(false);
      }}
      isRequired={field.key === "name"}
      {...PROFILE_INPUT[field.key]}
    />
  );

  const description = "Your pilot details, used when you register for competitions.";
  if (state !== "ready") {
    return (
      <SettingsPage crumbs={underSettings()} title={groupTitle("profile")} description={description}>
        {state === "loading" ? (
          <Loading>Loading your profile…</Loading>
        ) : (
          <p role="alert">Failed to load profile</p>
        )}
      </SettingsPage>
    );
  }

  return (
    // The form page: Save in the bar, live only while the fields differ from
    // what is stored, and the guard against silently losing edits
    // (lib/use-unsaved-changes-guard).
    <SettingsForm
      crumbs={underSettings()}
      title={groupTitle("profile")}
      description={description}
      onSubmit={save}
      onSuccess={saved}
      validate={() => ({
        name: values.name.trim() === "" && "Display name is required",
      })}
      dirty={dirty}
      pendingLabel="Saving your profile"
      guard={{
        title: "Discard profile changes?",
        message: "Your profile has unsaved changes. Leaving this page will discard them.",
      }}
    >
      <FieldGroup label="Name &amp; contact">
        <CardGrid min="15rem">{NAME_CONTACT_FIELDS.map(renderField)}</CardGrid>
      </FieldGroup>

      {/* Seven short codes — they pack tighter than the contact fields, so
          a narrower floor lets more sit on a row when there is room. */}
      <FieldGroup label="Pilot IDs">
        <CardGrid min="10rem">{ID_FIELDS.map(renderField)}</CardGrid>
      </FieldGroup>

      {savedMessage ? (
        <p role="status" className="text-sm text-muted-foreground">
          Profile saved. Any matching competition registrations have been linked to this
          account.
        </p>
      ) : null}
    </SettingsForm>
  );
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

function ApiKeysPage() {
  const confirm = useConfirm();
  const [keys, setKeys] = useState<ApiKey[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Revoke's refusal, beside the list it was pressed in (rac/form.tsx).
  const revoke = useAction();

  const loadKeys = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch("/api/auth/api-key/list", { credentials: "include" });
      if (!res.ok) {
        setLoadError("Failed to load API keys.");
        return;
      }
      const data = (await res.json()) as { apiKeys: ApiKey[] };
      setKeys(data.apiKeys);
    } catch {
      setLoadError("Network error loading API keys.");
    }
  }, []);

  useEffect(() => {
    void loadKeys();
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
                      {new Date(key.createdAt).toLocaleDateString()}
                    </Cell>
                    <Cell className="font-mono tabular-nums">
                      {key.lastRequest
                        ? new Date(key.lastRequest).toLocaleDateString()
                        : "Never"}
                    </Cell>
                    <Cell className="font-mono tabular-nums">
                      {!key.expiresAt
                        ? "—"
                        : new Date(key.expiresAt).getTime() <= Date.now()
                          ? "Expired"
                          : new Date(key.expiresAt).toLocaleDateString()}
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
  const [copied, setCopied] = useState(false);
  const createdRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = "GlideComp - New API key";
  }, []);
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
            <Button
              onPress={() => {
                void navigator.clipboard.writeText(createdKey).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                });
              }}
            >
              {copied ? "Copied!" : "Copy"}
            </Button>
          </div>
        </section>
        </div>
      </SettingsPage>
    );
  }

  return (
    <SettingsForm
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
        const data = (await res!.json()) as { key: string };
        setKeyName("");
        setCopied(false);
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
    </SettingsForm>
  );
}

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
  return Number.isNaN(d.getTime())
    ? null
    : d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
}

// Settings → Connected AI Assistants (docs/mcp.md): the MCP clients (Claude,
// ChatGPT, …) this account has let act as it, each with Disconnect.
// Disconnecting revokes the grant on the next request, refresh tokens
// included, so the copy can say "straight away". Above API Keys: connecting an
// assistant is the way most people will reach GlideComp from outside it. The
// address to connect is always shown, not only while the list is empty — the
// second assistant needs it as much as the first.
function ConnectedAssistantsPage() {
  const mcpUrl = `${window.location.origin}/mcp`;
  const [copied, setCopied] = useState(false);
  const [assistants, setAssistants] = useState<ConnectedAssistant[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Disconnect's refusal, beside the list it was pressed in (rac/form.tsx).
  const disconnect = useAction();

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch("/api/auth/connected-assistants", { credentials: "include" });
      if (!res.ok) {
        setLoadError("Failed to load connected assistants.");
        return;
      }
      const data = (await res.json()) as { assistants: ConnectedAssistant[] };
      setAssistants(data.assistants);
    } catch {
      setLoadError("Network error loading connected assistants.");
    }
  }, []);

  useEffect(() => {
    void load();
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
            onPress={() => {
              void navigator.clipboard.writeText(mcpUrl).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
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


/**
 * "Delete account", on the index as a destructive row (as "Delete
 * competition" is on a competition's): an action, not a setting, and a level
 * down it would sit beside a Save button.
 */
function DangerZone() {
  const confirm = useConfirm();
  // The refusal beside Delete account: the server's own words where it has
  // some, this page's where it has none (rac/form.tsx).
  const action = useAction();
  // Set once the account is gone, so the button stays busy until the page
  // leaves rather than flicker back for a moment.
  const [leaving, setLeaving] = useState(false);

  async function handleDeleteAccount() {
    const confirmed = await confirm({
      title: "Delete Account",
      message:
        "This will permanently delete your account and all associated data. This action cannot be undone.",
      confirmLabel: "Delete my account",
      destructive: true,
    });
    if (!confirmed) return;
    const res = await action.run(deleteAccount, {
      fallback: "Failed to delete account. Please try again.",
    });
    if (!res) return;
    setLeaving(true);
    localStorage.clear();
    storage.close();
    indexedDB.deleteDatabase("glidecomp");
    window.location.href = "/";
  }

  return (
    <>
      <NavList label="Danger zone">
        <NavActionRow
          destructive
          label="Delete account"
          description="Permanently delete your account and all associated data. This cannot be undone."
          isPending={action.pending || leaving}
          pendingLabel="Deleting your account"
          onPress={() => void handleDeleteAccount()}
        />
      </NavList>
      <ActionErrorBanner action={action} />
    </>
  );
}
