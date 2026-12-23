/**
 * The competition settings index — grouped tappable rows, each opening a
 * focused sub-page (see pages/CompSettingsPage.tsx for the why). Row values
 * summarise the stored settings so an admin can see the state of the comp
 * without opening every group.
 *
 * "Delete competition" lives here as a destructive row rather than on a
 * sub-page: it is an action, not a setting, and burying it a level down
 * would only make it easier to press by accident next to a Save button.
 * "Copy to a new competition" is the other action here; it opens a page
 * (pages/CompCopyPage.tsx) and changes nothing about this competition.
 */
import { accessSummary, scoringSummary } from "./scoring-settings";
import { useNavigate } from "react-router-dom";
import { NavActionRow, NavList, NavRow } from "@/react/rac/nav-list";
import { SettingsPage } from "@/react/components/SettingsPage";
import { api } from "@/comp/api";
import { ActionErrorBanner, useAction } from "@/react/rac/form";
import { useConfirm } from "@/react/lib/confirm";
import { compPages, underComp } from "@/react/lib/crumbs";
import { compCopyPath, compSettingsPath } from "@/react/lib/slug";
import type { CompDetailData } from "../types";
import { GeneralSettings } from "./GeneralSettings";
import { ClassesSettings } from "./ClassesSettings";
import { ScoringSettings } from "./ScoringSettings";
import { AccessSettings } from "./AccessSettings";
import { deleteCompMessage } from "./delete-comp-message";

export const SETTINGS_GROUPS = [
  "general",
  "access",
  "classes",
  "scoring",
] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

/** Each group's name: its row here, and its own page's title. */
export const SETTINGS_GROUP_TITLES: Record<SettingsGroup, string> = {
  general: "General",
  access: "Access",
  classes: "Pilot classes",
  scoring: "Scoring",
};

export interface SettingsGroupProps {
  compId: string;
  comp: CompDetailData;
  /** Called after a successful save; the caller refreshes and goes up. */
  onSaved: () => void;
}

/**
 * Whether a group's Save is live. Only when there is something to commit
 * (issue #863): a change — or, on a competition whose settings nobody has
 * saved yet, the review itself. The server counts any settings save as
 * "settings reviewed" for the setup guide (competition-api routes/comp.ts),
 * and a new competition starts from sound defaults, so an organiser who
 * reads a page and agrees with it must still be able to say so.
 */
export function canSaveSettings(comp: CompDetailData, dirty: boolean): boolean {
  return dirty || !comp.settings_reviewed;
}

/** One sub-page component per group, dispatched by the route param. */
export function SettingsGroupPage({
  group,
  ...props
}: SettingsGroupProps & { group: SettingsGroup }) {
  switch (group) {
    case "general":
      return <GeneralSettings {...props} />;
    case "access":
      return <AccessSettings {...props} />;
    case "classes":
      return <ClassesSettings {...props} />;
    case "scoring":
      return <ScoringSettings {...props} />;
  }
}

export function CompSettingsIndex({
  compId,
  comp,
}: {
  compId: string;
  comp: CompDetailData;
}) {
  const navigate = useNavigate();
  const confirm = useConfirm();

  const deletion = useAction();

  async function deleteComp() {
    const confirmed = await confirm({
      title: "Delete this competition?",
      message: deleteCompMessage(Date.now()),
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!confirmed) return;
    const res = await deletion.run(
      () => api.api.comp[":comp_id"].$delete({ param: { comp_id: compId } }),
      { fallback: "Failed to delete the competition." }
    );
    // A replace: the settings of a competition that no longer exists must
    // not be the page behind the list.
    if (res) navigate("/comp", { replace: true });
  }

  const groupPath = (group: SettingsGroup) =>
    compSettingsPath(compId, comp.name, group);

  return (
    <SettingsPage
      crumbs={underComp(compId, comp.name)}
      title="Settings"
      related={compPages(compId, comp, true, "Settings")}
    >
      <NavList>
        <NavRow to={groupPath("general")} label={SETTINGS_GROUP_TITLES.general} value={comp.name} />
        <NavRow
          to={groupPath("access")}
          label={SETTINGS_GROUP_TITLES.access}
          value={accessSummary(comp)}
        />
        <NavRow
          to={groupPath("classes")}
          label={SETTINGS_GROUP_TITLES.classes}
          value={comp.pilot_classes.join(", ")}
        />
        <NavRow
          to={groupPath("scoring")}
          label={SETTINGS_GROUP_TITLES.scoring}
          value={scoringSummary(comp)}
        />
      </NavList>
      {/* An action rather than a setting, like Delete below, but it changes
          nothing here: it starts a new competition from this one. */}
      <NavList>
        <NavRow
          to={compCopyPath(compId, comp.name)}
          label="Copy to a new competition"
          description="Its settings, waypoints and pilots, for the next event"
        />
      </NavList>
      <NavList label="Danger zone">
        <NavActionRow
          destructive
          label="Delete competition"
          isPending={deletion.pending}
          pendingLabel="Deleting the competition"
          onPress={() => void deleteComp()}
        />
      </NavList>
      <ActionErrorBanner action={deletion} />
    </SettingsPage>
  );
}
