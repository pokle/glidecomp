/**
 * Which competition, and which task (`/organise/…`): where the organiser
 * guide's "In the app" links go. Not SSR'd: `public/_redirects` serves the
 * app shell.
 *
 * The guide links to a page with the ids left out, `/organise/task/route`
 * (lib/organiser-places.ts). This page asks for what is missing and opens the
 * real one:
 *
 * - the competition, from the ones the reader manages;
 * - then the task, for a page of a task: `?comp=` holds the competition, so
 *   Back returns to the list, and a reload asks for the task again.
 *
 * A question with one answer is not asked. The page then replaces itself, so
 * Back from where the reader lands is the guide.
 */
import { Link, Navigate, useLocation, useParams, useSearchParams } from "react-router-dom";
import { LinkButton } from "@/react/rac/button";
import { NavList, NavRow } from "@/react/rac/nav-list";
import { Page, PageBar } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import { ManagedCompsPage, useManagedComps } from "../components/ManagedCompsPage";
import { NotFound } from "../components/NotFound";
import { taskRowSummary } from "../comp/task-row-facts";
import { compCrumbs, underComp } from "../lib/crumbs";
import { formatTaskDate, todayInZone } from "../lib/format";
import { organiserPlace, tasksToChoose, type TaskPlace } from "../lib/organiser-places";
import { compNewTaskPath, compUrlId, newCompPath } from "../lib/slug";
import { useCompPage } from "../lib/use-comp-page";
import { useDocumentTitle } from "../lib/use-document-title";
import { useUser } from "../lib/user";

const CHOOSE_TASK = "Choose a task";

export function OrganiserPlacePage() {
  const { "*": key = "" } = useParams();
  const { pathname, search } = useLocation();
  const [params] = useSearchParams();
  const { user } = useUser();
  const comps = useManagedComps();
  const place = organiserPlace(key.replace(/\/$/, ""));
  const chosen = params.get("comp");

  if (!place) return <NotFound />;
  if ("to" in place) return <Navigate replace to={place.to} />;

  const only = user && comps?.length === 1 ? comps[0]! : null;
  if ("comp" in place) {
    if (only) return <Navigate replace to={place.comp(compUrlId(only, only.comp_id), only.name)} />;
  } else {
    const compId = user && chosen ? chosen : only && compUrlId(only, only.comp_id);
    if (compId) return <ChooseTask key={compId} place={place} compId={compId} />;
  }

  return (
    <ManagedCompsPage
      title="Choose a competition"
      trail={compCrumbs()}
      intro={
        <>
          To open <Place label={place.label} />, choose the competition
          {"task" in place ? ", then the task" : null}.
        </>
      }
      comps={comps}
      signIn={{ label: "Sign in to choose a competition", next: `${pathname}${search}` }}
      none={
        <>
          You do not manage any competitions.{" "}
          <Link className="underline underline-offset-4 hover:text-foreground" to={newCompPath()}>
            Start one
          </Link>
          , or ask an organiser to add you under Settings → Access.
        </>
      }
      to={(c) => {
        const id = compUrlId(c, c.comp_id);
        return "comp" in place
          ? place.comp(id, c.name)
          : `${pathname}?comp=${encodeURIComponent(id)}`;
      }}
    />
  );
}

/** The second question, for a page of a task. */
function ChooseTask({ place, compId }: { place: TaskPlace; compId: string }) {
  const { comp, urlId, notFound } = useCompPage({ compId });
  useDocumentTitle(CHOOSE_TASK);

  const today = comp ? todayInZone(comp.timezone ?? null) : "";
  const tasks = comp ? tasksToChoose(comp.tasks, comp.pilot_classes, today) : [];
  const href = (t: (typeof tasks)[number]) => place.task(urlId, comp?.name ?? "", t.task_id, t.name);

  if (tasks.length === 1) return <Navigate replace to={href(tasks[0]!)} />;

  return (
    <Page bar={<PageBar title={CHOOSE_TASK} trail={underComp(urlId, comp?.name)} />}>
      <p className="text-sm text-muted-foreground">
        To open <Place label={place.label} />, choose the task.
      </p>
      <div className="mt-6 [&_a]:scroll-mt-20">
        {notFound ? (
          <p className="text-muted-foreground">Could not load this competition. Try again.</p>
        ) : !comp ? (
          <Loading>Loading the tasks…</Loading>
        ) : tasks.length === 0 ? (
          <div className="text-muted-foreground">
            <p>{comp.name} has no tasks yet.</p>
            <LinkButton
              variant="outline"
              size="sm"
              className="mt-3"
              href={compNewTaskPath(urlId, comp.name)}
            >
              New task
            </LinkButton>
          </div>
        ) : (
          <NavList label={comp.name}>
            {tasks.map((t) => (
              <NavRow
                key={t.task_id}
                to={href(t)}
                label={t.name}
                value={t.task_date === today ? "Today" : undefined}
                description={[
                  formatTaskDate(t.task_date),
                  taskRowSummary(t, comp.pilot_classes)?.text,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              />
            ))}
          </NavList>
        )}
      </div>
    </Page>
  );
}

function Place({ label }: { label: string }) {
  return <span className="font-medium text-foreground">{label}</span>;
}
