import { underSettings } from "../../lib/crumbs";
import { SettingsPage } from "../../components/SettingsPage";
import { useUser } from "../../lib/user";
import { groupTitle } from "./nav";

// Read-only identity summary. The email is the account's anchor: both Google
// OAuth and email-code sign-in resolve to the account holding this address.
export function AccountPage() {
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
