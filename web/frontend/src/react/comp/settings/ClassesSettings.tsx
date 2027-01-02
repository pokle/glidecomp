/**
 * Pilot classes sub-page: the class list and the default class. These two
 * stay together because the server validates them jointly (the default must
 * be one of the classes). Copy carried over verbatim from the old settings
 * dialog.
 *
 * A class that comes off the competition comes off its tasks in the same save
 * (competition-api task-classes.ts): the scorer reads a task's own classes, so
 * leaving them would go on scoring and publishing a class the competition no
 * longer lists. That changes scores, so the save asks first.
 *
 * A class the competition gains is not on the tasks that exist, so its pilots
 * have no scores there. The save asks whether to add it to them, and the
 * organiser may add the class alone (../added-classes.ts).
 */
import { useState } from "react";
import { FormPage } from "@/react/rac/form-page";
import { api } from "@/comp/api";
import { underCompSettings } from "@/react/lib/crumbs";
import { ChoiceList } from "@/react/rac/choice-list";
import { useChoice, useConfirm } from "@/react/lib/confirm";
import { classAddition, saveAdditionQuestion } from "../added-classes";
import { classRemoval, saveRemovalQuestion } from "../dropped-classes";
import { PilotClassesField } from "../fields";
import {
  SETTINGS_GROUP_TITLES,
  canSaveSettings,
  type SettingsGroupProps,
} from "./CompSettingsIndex";
import { splitPilotClasses } from "../comp-fields";

export function ClassesSettings({ compId, comp, onSaved }: SettingsGroupProps) {
  const confirm = useConfirm();
  const choose = useChoice();
  const savedText = comp.pilot_classes.join(", ");
  const [pilotClassesText, setPilotClassesText] = useState(savedText);
  const [defaultClass, setDefaultClass] = useState(comp.default_pilot_class);

  // Live class list for the default-class dropdown.
  const classes = splitPilotClasses(pilotClassesText);
  // When the chosen default disappears from the class list, fall back to the
  // first option.
  const effectiveDefault = classes.includes(defaultClass)
    ? defaultClass
    : (classes[0] ?? "");

  const dirty =
    pilotClassesText !== savedText ||
    effectiveDefault !== comp.default_pilot_class;

  return (
    <FormPage
      crumbs={underCompSettings(compId, comp.name)}
      title={SETTINGS_GROUP_TITLES.classes}
      fullTitle={`${SETTINGS_GROUP_TITLES.classes} settings`}
      dirty={dirty}
      canCommit={canSaveSettings(comp, dirty)}
      validate={() => ({
        pilot_classes: classes.length === 0 && "At least one pilot class is required",
      })}
      onSubmit={async () => {
        const removal = classRemoval(comp.tasks, classes);
        if (removal) {
          const confirmed = await confirm({
            ...saveRemovalQuestion(removal),
            confirmLabel: "Remove",
            destructive: true,
          });
          // No answer from the server means nothing was sent: see onSuccess.
          if (!confirmed) return undefined;
        }
        const addition = classAddition(comp.tasks, comp.pilot_classes, classes);
        const answer = addition ? await choose(saveAdditionQuestion(addition)) : "other";
        if (answer === "cancel") return undefined;
        return api.api.comp[":comp_id"].$patch({
          param: { comp_id: compId },
          json: {
            pilot_classes: classes,
            ...(addition && answer === "confirm"
              ? { add_classes_to_tasks: addition.classes }
              : {}),
            default_pilot_class: effectiveDefault,
          },
        });
      }}
      // A save the organiser declined stays on the page, with its changes.
      onSuccess={(res) => {
        if (res) onSaved();
      }}
    >
      {/* Named as the API names them, so a refusal lands under its field. */}
      <PilotClassesField
        value={pilotClassesText}
        onChange={setPilotClassesText}
        wing={comp.category === "pg" ? "pg" : "hg"}
      />

      <ChoiceList
        label="Default pilot class"
        name="default_pilot_class"
        value={effectiveDefault}
        onChange={setDefaultClass}
        options={classes.map((cls) => ({ value: cls, label: cls }))}
        description="Assigned to auto-registered pilots"
      />
    </FormPage>
  );
}
