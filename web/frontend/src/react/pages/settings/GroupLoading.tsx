/** A settings group's page while the reader is still being found out. */
import { Loading } from "@/react/rac/progress";
import { type Crumb, underSettings } from "../../lib/crumbs";
import { SettingsPage } from "../../components/SettingsPage";

export function GroupLoading({ title, crumbs = underSettings() }: { title: string; crumbs?: Crumb[] }) {
  return (
    <SettingsPage crumbs={crumbs} title={title}>
      <Loading>Loading…</Loading>
    </SettingsPage>
  );
}
