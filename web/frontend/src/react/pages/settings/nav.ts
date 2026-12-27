/** The account settings' groups, their paths and titles (pages/Settings.tsx). */
import { type Crumb, underSettings } from "../../lib/crumbs";

/**
 * The groups, in the index's order. `account` marks the ones that need a
 * signed-in reader; the other two are this device's own.
 */
export const GROUPS = [
  { id: "account", title: "Account", account: true },
  { id: "profile", title: "Profile", account: true },
  { id: "appearance", title: "Appearance", account: false },
  { id: "units", title: "Units", account: false },
  { id: "assistants", title: "Connected AI Assistants", account: true },
  { id: "api-keys", title: "API keys", account: true },
] as const;

export type SettingsGroup = (typeof GROUPS)[number]["id"];

export const groupPath = (group: SettingsGroup) => `/settings/${group}`;

export const NEW_API_KEY_PATH = `${groupPath("api-keys")}/new`;

export const groupTitle = (group: SettingsGroup) => GROUPS.find((g) => g.id === group)!.title;

/** Ancestors of the page that makes a key: Settings, then the list of keys. */
export const underApiKeys = (): Crumb[] => [
  ...underSettings(),
  { label: groupTitle("api-keys"), to: groupPath("api-keys") },
];
