/**
 * Creating a task (/comp/:compId/task/new) — ADMIN-ONLY and NOT SSR'd
 * (functions/comp/[[path]].ts serves it a noindex shell, ahead of the public
 * task route whose URL shape it shares; `new` is never a task's id, because a
 * sqid is at least four letters).
 *
 * **A page, not a dialog over the comp** (issue #819). The overlays rule in
 * docs/interaction-guide.md: a dialog with a text field brings up the keyboard over a layer
 * fixed to a scrolled page, which is how the pilot sheet came to stop
 * answering taps on an iPhone. A page gets the keyboard, Back and focus from
 * the browser.
 *
 * Create is in the bar (issue #863), live once the task has a name, a date
 * and a class.
 *
 * Reached by the comp page's "New task" links, so Back is the browser's own
 * and returns to the comp. Create REPLACES this entry with the task it made:
 * Back from the new task goes to the comp, not to a filled-in form whose
 * second Create would make the task twice.
 *
 * The form is a kit `Form` (rac/form.tsx): its own checks and the server's
 * refusals land under the field they are about. The server's names for the
 * fields (`name`, `task_date`, `pilot_classes` — validated() and the create
 * route's own refusals both say which) are the fields' `name`s here, so there
 * is nothing to map.
 */
import { useId, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { NotFound } from "@/react/components/NotFound";
import { OrganisersOnly } from "@/react/components/OrganisersOnly";
import { FormPage } from "@/react/rac/form-page";
import { SettingsPage } from "@/react/components/SettingsPage";
import { CheckList } from "@/react/rac/choice-list";
import { DatePicker } from "@/react/rac/date-picker";
import { Label, TextField } from "@/react/rac/field";
import { Loading } from "@/react/rac/progress";
import { SwitchList } from "@/react/rac/switch";
import { api } from "../../comp/api";
import { PracticeSwitch } from "../comp/PracticeDay";
import type { CompDetailData } from "../comp/types";
import { underComp } from "../lib/crumbs";
import { todayInZone } from "../lib/format";
import { compNewTaskPath, compPath, idFromSegment, taskPath } from "../lib/slug";
import { useUser } from "../lib/user";
import { useCompPage } from "../lib/use-comp-page";

const TITLE = "Create task";

export function CompNewTaskPage() {
  const { compId: compParam } = useParams<{ compId: string }>();
  const compId = idFromSegment(compParam ?? "");
  const { loading } = useUser();

  // `urlId`: the share key rides in every link a hidden comp's page builds.
  const { comp, urlId, notFound, isAdmin } = useCompPage({
    compId,
    title: (c) => `GlideComp - ${c.name} new task`,
    path: (id, c) => compNewTaskPath(id, c.name),
  });

  if (notFound) return <NotFound title="Competition not found" />;
  if (!comp || loading) {
    // The bar is there before the data, so the page does not jump.
    return (
      <SettingsPage crumbs={underComp(urlId, comp?.name)} title={TITLE}>
        <Loading>Loading competition…</Loading>
      </SettingsPage>
    );
  }

  if (!isAdmin) return <OrganisersOnly to={compPath(urlId, comp.name)} />;

  return <NewTaskForm compId={urlId} comp={comp} />;
}

function NewTaskForm({ compId, comp }: { compId: string; comp: CompDetailData }) {
  const navigate = useNavigate();
  const dateId = useId();
  const [name, setName] = useState("");
  // Today where the competition is flown, not where the organiser's laptop is.
  const [today] = useState(() => todayInZone(comp.timezone));
  const [taskDate, setTaskDate] = useState(today);
  // Every class ticked to begin with: most tasks are flown by the whole comp.
  const [selectedClasses, setSelectedClasses] = useState<string[]>(comp.pilot_classes);
  const [practice, setPractice] = useState(false);

  return (
    <FormPage
      crumbs={underComp(compId, comp.name)}
      title={TITLE}
      // Something typed or changed is something Cancel would throw away.
      dirty={
        name !== "" ||
        taskDate !== today ||
        practice ||
        selectedClasses.length !== comp.pilot_classes.length
      }
      // A form that makes something new: live once the required fields are in.
      canCommit={name.trim() !== "" && !!taskDate && selectedClasses.length > 0}
      submitLabel="Create"
      pendingLabel="Creating"
      validate={() => ({
        name: name.trim() ? null : "Enter a task name",
        task_date: taskDate ? null : "Enter a date",
        pilot_classes:
          selectedClasses.length > 0 ? null : "Select at least one pilot class",
      })}
      onSubmit={() =>
        api.api.comp[":comp_id"].task.$post({
          param: { comp_id: compId },
          json: {
            name: name.trim(),
            task_date: taskDate,
            pilot_classes: selectedClasses,
            practice,
          },
        })
      }
      onSuccess={async (res) => {
        const task = await res.json();
        // Replace, not push: see the note at the top.
        navigate(taskPath(compId, comp.name, task.task_id, task.name), { replace: true });
      }}
    >
      <TextField
        label="Name"
        name="name"
        maxLength={128}
        placeholder="e.g. Day 1 - Ridge Run"
        value={name}
        onChange={setName}
        autoComplete="off"
      />
      {/* The same two controls the task's settings page uses (#638), so a
          task looks the same the moment after it is created as it does
          when it is next edited. */}
      <div className="flex flex-col gap-2">
        <Label id={dateId}>Date</Label>
        <DatePicker
          inline
          name="task_date"
          aria-labelledby={dateId}
          value={taskDate}
          onChange={setTaskDate}
        />
      </div>
      <CheckList
        label="Pilot classes"
        name="pilot_classes"
        value={selectedClasses}
        onChange={setSelectedClasses}
        options={comp.pilot_classes.map((cls) => ({ value: cls, label: cls }))}
      />
      <SwitchList>
        <PracticeSwitch checked={practice} onChange={setPractice} />
      </SwitchList>
    </FormPage>
  );
}
