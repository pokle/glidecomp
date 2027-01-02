/**
 * Merging two entries for one pilot
 * (/comp/:compId/pilots/:pilotId/merge[?with=<comp_pilot_id>], issue #1048).
 * ADMIN-ONLY and NOT SSR'd, like the pilot's page it is opened from.
 *
 * Two steps, and the step is in the URL, so Back walks them and a reload stays
 * where it was:
 *
 *   1. no `with`: the other pilots on the list, those that look like this one
 *      first;
 *   2. `?with=<id>`: both entries side by side, which one to keep, and, for
 *      each task where both have a result, whose counts.
 *
 * Nothing is chosen to start with. A name may propose two entries and never
 * join them, and the same goes for which of two results is right. Merge is
 * live once every question is answered.
 *
 * What a merge does is decided by the server (competition-api's
 * pilot-merge.ts). The page shows the plan it was given and sends the plan's
 * `state` back, so the server refuses when a row has changed since.
 */
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { NotFound } from "@/react/components/NotFound";
import { Alert, AlertDescription } from "@/react/rac/alert";
import { ChoiceList } from "@/react/rac/choice-list";
import { SearchField } from "@/react/rac/field";
import { FormSection } from "@/react/rac/form";
import { FormPage } from "@/react/rac/form-page";
import { NavList, NavRow } from "@/react/rac/nav-list";
import { Page, PageBar } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import { api } from "../../comp/api";
import type { CompPilot } from "../comp/csv";
import { pilotDetail } from "../comp/PilotList";
import {
  detailRows,
  detailsOutcome,
  lookAlikes,
  notChosenWords,
  resultDetail,
  resultWords,
  unscoredClassWarning,
  type MergeEntry,
  type MergePlan,
  type MergeTask,
} from "../comp/pilot-merge";
import { filterPilots } from "../comp/pilot-search";
import { useRosterAdminPage, type RosterAdminPage } from "../comp/use-roster-admin-page";
import { useConfirm } from "../lib/confirm";
import { underCompPilot, type Crumb } from "../lib/crumbs";
import { countOf, formatTaskDate } from "../lib/format";
import { useLeave } from "../lib/leave";
import { compPilotMergePath, compPilotPath, compPilotsPath, idFromSegment } from "../lib/slug";
import { formatInstant } from "../lib/time";
import { toast } from "../lib/toast";
import { useSeededResource } from "../lib/use-seeded-resource";

/** One line for the bar; the sentence for the title's menu and the trail. */
const TITLE = "Merge pilots";
const FULL_TITLE = "Merge with another pilot";

type ReadyPage = Extract<RosterAdminPage, { ready: true }>;

interface StepProps {
  page: ReadyPage;
  pilot: CompPilot;
  crumbs: Crumb[];
}

export function CompPilotMergePage() {
  const { pilotId: pilotParam } = useParams<{ pilotId: string }>();
  const pilotId = idFromSegment(pilotParam ?? "");
  const page = useRosterAdminPage({
    current: TITLE,
    fullTitle: FULL_TITLE,
    canonicalPath: (urlId, name) => compPilotMergePath(urlId, name, pilotId),
  });
  const [params] = useSearchParams();
  const withId = params.get("with");

  if (!page.ready) return page.element;
  const pilot = page.roster.find((p) => p.comp_pilot_id === pilotId);
  if (!pilot) return <NotFound title="Pilot not found" />;

  const crumbs = underCompPilot(page.urlId, page.comp.name, pilot.comp_pilot_id, pilot.name);
  return withId ? (
    // A fresh form for each pair: an answer about one pair is not about another.
    <Review key={withId} page={page} pilot={pilot} crumbs={crumbs} withId={withId} />
  ) : (
    <ChoosePilot page={page} pilot={pilot} crumbs={crumbs} />
  );
}

/** Step 1: which other entry. */
function ChoosePilot({ page, pilot, crumbs }: StepProps) {
  const leave = useLeave();
  const [query, setQuery] = useState("");
  const others = filterPilots(
    page.roster.filter((p) => p !== pilot),
    query
  );
  const alike = lookAlikes(pilot, others);
  const rest = others.filter((p) => !alike.some((a) => a.pilot === p));
  const row = (p: CompPilot, why?: string) => (
    <NavRow
      key={p.comp_pilot_id}
      to={compPilotMergePath(page.urlId, page.comp.name, pilot.comp_pilot_id, pilot.name, p.comp_pilot_id)}
      label={p.name}
      description={[why, pilotDetail(p)].filter(Boolean).join(" · ")}
      value={p.track_count > 0 ? countOf(p.track_count, "track") : undefined}
    />
  );

  return (
    <Page
      bar={
        <PageBar
          title={TITLE}
          fullTitle={FULL_TITLE}
          trail={crumbs}
          cancel={() => leave(compPilotPath(page.urlId, page.comp.name, pilot.comp_pilot_id, pilot.name))}
          below={
            <SearchField
              variant="floating"
              aria-label="Search pilots"
              placeholder="Search pilots"
              value={query}
              onChange={setQuery}
            />
          }
        />
      }
    >
      <p className="text-sm [overflow-wrap:anywhere] text-muted-foreground">
        For a pilot who is on the list twice. Choose the other entry for {pilot.name}. Nothing
        changes until you have compared the two.
      </p>
      {/* The scroll margin keeps a row reached by keyboard out from under the
          bar and the search field that sticks with it: WCAG 2.4.11. */}
      <div className="mt-6 flex flex-col gap-6 [&_a]:scroll-mt-32">
        {others.length === 0 ? (
          <p role="status" className="text-muted-foreground">
            {page.roster.length === 1 ? "There is no other pilot on the list." : "No pilot matches."}
          </p>
        ) : null}
        {alike.length > 0 ? (
          <NavList label="May be the same pilot" labelAs="h2">
            {alike.map((a) => row(a.pilot, a.why))}
          </NavList>
        ) : null}
        {rest.length > 0 ? (
          <NavList label={alike.length > 0 ? "Everyone else" : "Pilots"} labelAs="h2">
            {rest.map((p) => row(p))}
          </NavList>
        ) : null}
      </div>
    </Page>
  );
}

/** Step 2: the two entries, the questions, and the button that merges them. */
function Review({ page, pilot, crumbs, withId }: StepProps & { withId: string }) {
  const navigate = useNavigate();
  const leave = useLeave();
  const confirm = useConfirm();
  const { data, notFound, current } = useSeededResource<MergePlan>({
    ids: [page.urlId, pilot.comp_pilot_id, withId],
    seed: null,
    load: ([comp_id, comp_pilot_id, other]) =>
      api.api.comp[":comp_id"].pilot[":comp_pilot_id"].merge.$get({
        param: { comp_id, comp_pilot_id },
        query: { with: other },
      }),
  });
  const [keepId, setKeepId] = useState("");
  const [results, setResults] = useState<Record<string, string>>({});
  const [finished, setFinished] = useState(false);
  const chooseAgain = compPilotMergePath(
    page.urlId,
    page.comp.name,
    pilot.comp_pilot_id,
    pilot.name
  );
  const cancel = () => leave(chooseAgain);

  const waiting = (body: React.ReactNode) => (
    <Page bar={<PageBar title={TITLE} fullTitle={FULL_TITLE} trail={crumbs} cancel={cancel} />}>
      {body}
    </Page>
  );
  if (notFound) {
    return waiting(
      <p className="text-muted-foreground">
        That pilot is not on the list any more.{" "}
        <Link className="underline underline-offset-4" to={chooseAgain}>
          Choose another pilot
        </Link>
        .
      </p>
    );
  }
  if (!data || !current) return waiting(<Loading>Comparing the two entries…</Loading>);

  const { entries, tasks, refusal } = data;
  const keep = entries.find((e) => e.comp_pilot_id === keepId) ?? null;
  const remove = keep && entries.find((e) => e !== keep)!;
  const clashes = tasks.filter((t) => t.clash);
  const others = tasks.filter((t) => !t.clash);
  const answered = !!keep && clashes.every((t) => results[t.task_id]);
  const zone = page.comp.timezone ?? undefined;
  const when = (iso: string) => formatInstant(new Date(iso), zone);

  return (
    <FormPage
      crumbs={crumbs}
      title={TITLE}
      fullTitle={FULL_TITLE}
      leaveTo={cancel}
      dirty={!finished && (!!keep || Object.keys(results).length > 0)}
      canCommit={!refusal && answered}
      submitLabel="Merge"
      pendingLabel="Merging"
      guard={{ title: "Discard your choices?", message: "These two pilots are not merged." }}
      onSubmit={async () => {
        if (!keep || !remove) return undefined;
        const ok = await confirm({
          title: `Merge ${remove.name} into ${keep.name}?`,
          message:
            `${remove.name} will be removed from the list, and its results will be ${keep.name}’s. ` +
            `This cannot be undone.`,
          confirmLabel: "Merge",
          destructive: true,
        });
        if (!ok) return undefined;
        return api.api.comp[":comp_id"].pilot[":comp_pilot_id"].merge.$post({
          param: { comp_id: page.urlId, comp_pilot_id: keep.comp_pilot_id },
          json: { remove: remove.comp_pilot_id, state: data.state, results },
        });
      }}
      onSuccess={(res) => {
        if (!res || !keep || !remove) return;
        setFinished(true);
        toast.success(`Merged ${remove.name} into ${keep.name}`);
        // To the list, by a replace, never a Back: this is the second step of
        // the page, and the entry behind it may be about a pilot who is gone.
        navigate(compPilotsPath(page.urlId, page.comp.name), { replace: true });
      }}
    >
      {refusal ? (
        <Alert variant="destructive">
          <AlertDescription>
            <p className="[overflow-wrap:anywhere]">{refusal.message}</p>
            <p className="mt-2 flex flex-wrap gap-x-4">
              {entries.map((e) => (
                <Link
                  key={e.comp_pilot_id}
                  className="inline-flex min-h-11 items-center underline underline-offset-4"
                  to={compPilotPath(page.urlId, page.comp.name, e.comp_pilot_id, e.name)}
                >
                  Open {e.name}
                </Link>
              ))}
            </p>
          </AlertDescription>
        </Alert>
      ) : null}

      <FormSection title="The two entries">
        <EntriesTable entries={entries} />
      </FormSection>

      {refusal ? null : (
        <>
          <div className="flex flex-col gap-2">
            <ChoiceList
              label="Which entry do you keep?"
              name="keep"
              value={keepId}
              onChange={setKeepId}
              options={entries.map((e) => ({
                value: e.comp_pilot_id,
                label: e.name,
                description: [e.pilot_class, countOf(e.track_count, "track")].join(" · "),
              }))}
            />
            {/* Said as soon as an entry is chosen, and read out. */}
            <div role="status" className="text-sm [overflow-wrap:anywhere] text-muted-foreground">
              {keep && remove
                ? detailsOutcome(keep, remove).map((line) => <p key={line}>{line}</p>)
                : null}
            </div>
          </div>

          {clashes.length > 0 ? (
            <section className="flex flex-col gap-5" aria-labelledby="merge-clashes">
              <div>
                <h2 id="merge-clashes" className="text-base font-semibold">
                  Both have a result
                </h2>
                <p className="text-sm text-muted-foreground">
                  Choose whose counts on {clashes.length === 1 ? "this task" : "each of these tasks"}.
                </p>
              </div>
              {clashes.map((t) => (
                <ClashChoice
                  key={t.task_id}
                  task={t}
                  entries={entries}
                  keep={keep}
                  value={results[t.task_id] ?? ""}
                  onChange={(id) => setResults((r) => ({ ...r, [t.task_id]: id }))}
                  when={when}
                />
              ))}
            </section>
          ) : null}

          {others.length > 0 ? (
            <FormSection title="Nothing to choose">
              <ul className="divide-y divide-border text-sm">
                {others.map((t) => (
                  <SettledTask key={t.task_id} task={t} entries={entries} keep={keep} when={when} />
                ))}
              </ul>
            </FormSection>
          ) : null}
        </>
      )}
    </FormPage>
  );
}

/** Both entries' details: a real table, so each value is read with its label
 * and its pilot. */
function EntriesTable({ entries }: { entries: MergeEntry[] }) {
  const cell = "py-2 pl-3 align-top [overflow-wrap:anywhere]";
  return (
    <table className="w-full table-fixed border-collapse text-sm">
      <caption className="sr-only">The details of the two entries</caption>
      <thead>
        <tr className="border-b">
          <th scope="col" className="w-[26%] py-2 text-left font-normal">
            <span className="sr-only">Detail</span>
          </th>
          {entries.map((e) => (
            <th key={e.comp_pilot_id} scope="col" className={`${cell} text-left font-semibold`}>
              {e.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {detailRows(entries).map((row) => (
          <tr key={row.label} className="border-b last:border-b-0">
            <th
              scope="row"
              className="py-2 text-left align-top font-normal [overflow-wrap:anywhere] text-muted-foreground"
            >
              {row.label}
            </th>
            {row.values.map((value, i) => (
              <td key={i} className={cell}>
                {value ?? (
                  <>
                    <span aria-hidden className="text-muted-foreground">
                      –
                    </span>
                    <span className="sr-only">None</span>
                  </>
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const taskTitle = (t: MergeTask) => `${t.name} · ${formatTaskDate(t.task_date)}`;

/** One task where both have a result: whose counts, and where the other goes. */
function ClashChoice({
  task,
  entries,
  keep,
  value,
  onChange,
  when,
}: {
  task: MergeTask;
  entries: MergeEntry[];
  keep: MergeEntry | null;
  value: string;
  onChange: (id: string) => void;
  when: (iso: string) => string;
}) {
  const at = entries.findIndex((e) => e.comp_pilot_id === value);
  const winner = at < 0 ? null : task.records[at]!;
  const loser = at < 0 ? null : task.records[1 - at]!;
  const warning = keep && winner ? unscoredClassWarning(task, keep, winner) : null;
  return (
    <div className="flex flex-col gap-2">
      <ChoiceList
        label={taskTitle(task)}
        name={`result:${task.task_id}`}
        value={value}
        onChange={onChange}
        options={entries.map((e, i) => ({
          value: e.comp_pilot_id,
          label: `${e.name}: ${resultWords(task.records[i]!)}`,
          description: resultDetail(task.records[i]!, when),
        }))}
      />
      {task.same_file ? (
        <p className="text-sm text-muted-foreground">Both tracks are the same file.</p>
      ) : null}
      <div role="status" className="text-sm [overflow-wrap:anywhere] text-muted-foreground">
        {winner && loser ? <p>{notChosenWords(entries[1 - at]!.name, loser, winner)}</p> : null}
        {warning ? <p className="font-medium text-foreground">{warning}</p> : null}
      </div>
    </div>
  );
}

/** One task where one entry has a result, or both say the same. */
function SettledTask({
  task,
  entries,
  keep,
  when,
}: {
  task: MergeTask;
  entries: MergeEntry[];
  keep: MergeEntry | null;
  when: (iso: string) => string;
}) {
  const both = task.records.every(Boolean);
  const at = task.records.findIndex(Boolean);
  const record = task.records[at]!;
  const detail = resultDetail(record, when);
  const warning = keep ? unscoredClassWarning(task, keep, record) : null;
  return (
    <li className="py-2 [overflow-wrap:anywhere] first:pt-0 last:pb-0">
      <p className="font-medium">{taskTitle(task)}</p>
      <p className="text-muted-foreground">
        {both ? "Both" : entries[at]!.name}: {resultWords(record)}
        {detail ? ` · ${detail}` : ""}
      </p>
      {warning ? <p className="font-medium">{warning}</p> : null}
    </li>
  );
}
