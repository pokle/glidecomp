/**
 * Competition detail page — the comp "hub" (IA v2 #277): a pilot bookmarks
 * this one URL and every job is served here or one click away. Tasks (as a
 * date → class tree), inline competition scores, pilots, activity, admins.
 * It changes one thing itself, and only for an organiser: the task warnings'
 * "Remove … from N tasks" (comp/RemoveDroppedClasses.tsx), which sits under
 * the warning it settles. Creating a task, the mutation it used to host in a
 * dialog, is a page of its own (pages/CompNewTaskPage.tsx).
 *
 * Built on the RAC kit (src/react/rac/) like the task detail page.
 */
import { Fragment, useEffect } from "react";
import { useLocation, useNavigationType, useParams } from "react-router-dom";
import {
  CalendarDaysIcon,
  ChartColumnIcon,
  CopyIcon,
  EyeOffIcon,
  FileTextIcon,
  MapPinIcon,
  SettingsIcon,
  TrophyIcon,
  UsersIcon,
} from "lucide-react";
import { NotFound } from "@/react/components/NotFound";
import { Card } from "@/react/rac/card";
import { Loading } from "@/react/rac/progress";
import { api } from "../../comp/api";
import { categoryLabel, formatTaskDateRange, scoringFormatLabel, todayInZone } from "../lib/format";
import { PlaceList, type Place } from "@/react/rac/nav-list";
import { type BarAction, Page, PageBar } from "@/react/rac/page-bar";
import { COMP_ANALYSIS_LABEL, compCrumbs, compPages } from "../lib/crumbs";
import { isBackOrForward } from "../lib/scroll-restoration";
import { submitTrackAction } from "../comp/submit-track";
import {
  compAnalysisPath,
  compCopyPath,
  compNewTaskPath,
  compPath,
  compPilotsPath,
  compScoresPath,
  compScoresPdfPath,
  compSettingsPath,
  compUrlId,
  compWaypointsPath,
  idFromSegment,
  submitTrackPath,
} from "../lib/slug";
import { SectionHeader } from "../components/SectionHeader";
import { ActivitySection } from "../comp/ActivitySection";
import { CompScoresSummary } from "../comp/CompScoresSummary";
import { CompSetupProgress, useSetupGuideHidden } from "../comp/CompSetupProgress";
import { CompWrapUp, useWrapUpMemory, wrapUpDue, type WrapUpMemory } from "../comp/CompWrapUp";
import { compMainAction } from "../comp/organiser-action";
import {
  type CompDetailData,
  fetchWithRetry,
  isPastCloseDate,
  type TaskSummary,
} from "../comp/types";
import { useInitialData } from "../lib/initial-data";
import { useMounted } from "../lib/use-mounted";
import type { CompDetailLoaderData, CompScores } from "../loaders";
import { LinkifiedText } from "../components/LinkifiedText";
import { useCompPage } from "../lib/use-comp-page";
import { readJson } from "../lib/read-json";
import { ClassWarnings } from "../comp/ClassWarnings";
import { TasksList } from "../comp/TasksList";
import { WhereTheDaysWent } from "../comp/WhereTheDaysWent";

export function CompDetail() {
  const { compId: compParam } = useParams<{ compId: string }>();
  // The route param may be a `${slug}-${id}` — the id is what the API needs.
  const compId = idFromSegment(compParam ?? "");
  const location = useLocation();
  const navigationType = useNavigationType();
  // SSR seed: the server ran loadCompDetail for this URL, so render the comp in
  // the first paint and hydrate the same markup. Null on client boot / SPA nav.
  const initial = useInitialData<CompDetailLoaderData>();
  // Settles the address bar on the canonical `${slug}-${id}` once the name
  // loads (for THIS id, not the one the page was on before).
  const {
    comp,
    urlId,
    notFound,
    isAdmin,
    setComp: setData,
  } = useCompPage({
    compId,
    seed: initial?.comp ?? null,
    title: (c) => `GlideComp - ${c.name}`,
    path: (id, c) => compPath(id, c.name),
  });

  // Read the competition again after the one change this page makes (the task
  // warnings' "Remove … from N tasks"). The change has already been made, so
  // a read that fails must not be shown as the action failing: the page keeps
  // what it had until the next load.
  const reload = async () => {
    try {
      const res = await fetchWithRetry(() =>
        api.api.comp[":comp_id"].$get({ param: { comp_id: compId } })
      );
      // Untyped on purpose, as useSeededResource reads it: the client's
      // inferred body and CompDetailData name the same JSON two ways.
      if (res.ok) setData(await readJson<CompDetailData>(res));
    } catch {
      // Every retry was dropped.
    }
  };

  // Deep links like /comp/:id#scores (the old /scores page redirects there):
  // scroll once the sections exist. Keyed on the history entry as well as the
  // hash, so pressing the Tasks row a second time scrolls again even though
  // the hash has not changed. Back or Forward to an entry the reader has
  // already been on is the scroll restorer's (lib/scroll-restoration.ts):
  // they return to where they were, not to the top of the section.
  useEffect(() => {
    if (!comp || !location.hash) return;
    if (isBackOrForward(navigationType)) return;
    document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [comp, location.hash, location.key, navigationType]);

  // This page is server-rendered, so anything clock-dependent has to settle
  // after hydration rather than differ from the server's markup.
  const mounted = useMounted();

  // What this browser remembers of the two cards an organiser can put away.
  // Held here because the bar's main button follows the same two. The server
  // cannot know it, so nothing drawn from it may show before `mounted`.
  const [guideHidden, hideGuide] = useSetupGuideHidden(compId);
  const wrapUp = useWrapUpMemory(compId);

  if (notFound) {
    return <NotFound title="Competition not found" />;
  }

  // Submitting is the one thing a pilot comes to a live comp to DO, so it is
  // their bar's labelled button and not a row of ⋯. An organiser has the next
  // thing to set up there, and this at the foot and in ⋯. It goes to /submit with the
  // comp prefilled: from the comp page the task is still an open question, and
  // that page is where it is answered. Mount-gated because the close date is
  // read against the visitor's clock and this page is server-rendered. Not for
  // a hidden comp's link visitors: the link is for reading a draft, and every
  // write route refuses anyone but its admins.
  const submit =
    comp && mounted && !isPastCloseDate(comp.close_date) && (!comp.test || isAdmin)
      ? submitTrackAction(submitTrackPath(urlId))
      : undefined;

  // An organiser's main button (comp/organiser-action.ts). After mount, for
  // the clock and for what the browser remembers.
  const organise =
    comp && isAdmin && mounted
      ? compMainAction({
          urlId,
          comp,
          today: todayInCompZone(comp.timezone),
          guideHidden,
          recordDue: wrapUpDue(comp, wrapUp.over),
          onRecordSaved: wrapUp.onSaved,
        })
      : undefined;
  const primary = isAdmin ? organise : submit;

  // The SSR seed ("today" + scores), when the server rendered this URL.
  const seeded = initial;

  // The bar is there before the competition is, under a stand-in name, so
  // the page does not jump when it arrives — and the bar is never remounted,
  // which would drop the focus the router put on its <h1>.
  return (
    <Page
      width="wide"
      bar={
        <PageBar
          title={comp?.name ?? "Competition"}
          trail={compCrumbs()}
          related={compPages(urlId, comp, isAdmin)}
          // The bar's button is not a row of ⋯ as well.
          actions={
            comp ? compActions(urlId, comp, isAdmin).filter((a) => a.to !== primary?.to) : []
          }
          // The page lists the competition's tasks, so making a new one is
          // the bar's +, as on every other page that lists what it adds to
          // (owner's decision, 28 November 2026). It was a row of ⋯. Not
          // while it is the main button: one way to do a thing.
          add={
            comp && isAdmin && organise?.id !== "new-task"
              ? { label: "New task", to: compNewTaskPath(urlId, comp.name) }
              : undefined
          }
          primary={primary}
        />
      }
      foot={
        comp
          ? [
              submit,
              {
                label: "Waypoints",
                icon: MapPinIcon,
                to: compWaypointsPath(urlId, comp.name),
              },
              ...(comp.tasks.length > 0
                ? [
                    {
                      label: COMP_ANALYSIS_LABEL,
                      icon: ChartColumnIcon,
                      to: compAnalysisPath(urlId, comp.name),
                    },
                    resultsRecord(urlId, comp),
                  ]
                : []),
            ]
          : undefined
      }
    >
      {comp ? (
        <CompDetailView
          compId={compId}
          comp={comp}
          isAdmin={isAdmin}
          mounted={mounted}
          onChanged={reload}
          guideHidden={guideHidden}
          onHideGuide={hideGuide}
          wrapUp={wrapUp}
          today={seeded?.today}
          initialScores={seeded?.scores ?? undefined}
          initialScoresEtag={seeded?.scoresEtag ?? undefined}
        />
      ) : (
        <Loading>Loading competition…</Loading>
      )}
    </Page>
  );
}

/** The results record: a row of ⋯, and a button at the foot. */
const resultsRecord = (urlId: string, comp: CompDetailData) => ({
  label: "Download the results record (PDF)",
  icon: FileTextIcon,
  to: compScoresPdfPath(urlId, comp.name),
  download: true,
});

/**
 * The competition page's actions, under ⋯ (issue #863): the page is for
 * information, and every action goes in the bar. The main one is the bar's own
 * button, beside ⋯, and "New task" is the bar's +.
 */
function compActions(
  urlId: string,
  comp: CompDetailData,
  isAdmin: boolean
): BarAction[] {
  const actions: BarAction[] = [];
  // The results record is every task's scores: with no task there is nothing
  // to keep.
  if (comp.tasks.length > 0) {
    actions.push({ id: "record", ...resultsRecord(urlId, comp), group: true });
  }
  if (isAdmin) {
    actions.push(
      {
        id: "copy",
        icon: CopyIcon,
        label: "Copy to a new competition…",
        to: compCopyPath(urlId, comp.name),
        group: true,
      },
      {
        id: "settings",
        icon: SettingsIcon,
        label: "Settings",
        to: compSettingsPath(urlId, comp.name),
      }
    );
  }
  return actions;
}

function CompDetailView({
  compId,
  comp,
  isAdmin,
  mounted,
  onChanged,
  guideHidden,
  onHideGuide,
  wrapUp,
  today,
  initialScores,
  initialScoresEtag,
}: {
  compId: string;
  comp: CompDetailData;
  isAdmin: boolean;
  /** False on the server and in the first render (`useMounted`). */
  mounted: boolean;
  /** Reloads the competition after a change made on this page. */
  onChanged: () => Promise<void>;
  /** The reader put the setup guide away. */
  guideHidden: boolean;
  onHideGuide: () => void;
  wrapUp: WrapUpMemory;
  /** SSR-computed "today" (comp tz) so the section order matches across
   *  hydration. Omitted on client navigations. */
  today?: string;
  /** SSR-seeded whole-comp scores + ETag (first render only). */
  initialScores?: CompScores;
  initialScoresEtag?: string | null;
}) {
  // As it goes in URLs: a hidden comp's share key rides along.
  const urlId = compUrlId(comp, compId);
  // Creating a task is a page of its own (#819), not a dialog over this one.
  const newTaskHref = compNewTaskPath(urlId, comp.name);

  // Credit the people who run THIS competition, in the order its settings
  // list them. A site super admin is here only if an organiser listed them.
  const organisers = comp.admins;

  const facts = [
    categoryLabel(comp.category),
    scoringFormatLabel(comp.scoring_format),
    comp.pilot_classes.join(", "),
  ];
  const taskDates = comp.tasks.map((t) => t.task_date).sort();
  if (taskDates.length > 0) {
    facts.push(formatTaskDateRange(taskDates[0], taskDates[taskDates.length - 1]));
  }

  // Once the last task date is behind us the visitor's job flips from "what
  // am I flying today?" to "who won?" — scores lead, tasks follow.
  // Derived from the loader-injected "today", so SSR and hydration agree.
  const finished = isCompFinished(comp.tasks, comp.timezone, today);

  // Who is flying, what they fly, the results, then the rest.
  const places: Place[] = [
    ...(isAdmin
      ? [
          {
            label: "Pilots",
            description: "Who is registered",
            icon: UsersIcon,
            to: compPilotsPath(urlId, comp.name),
            value: comp.pilot_count,
          },
        ]
      : []),
    // The one row that stays on this page: it scrolls to the Tasks section
    // below (the hash effect above does the scrolling).
    {
      label: "Tasks",
      description: "The route for each day",
      icon: CalendarDaysIcon,
      to: "#tasks",
      value: comp.tasks.length,
    },
    {
      label: "Scores",
      description: "Overall, and for each day",
      icon: TrophyIcon,
      to: compScoresPath(urlId, comp.name),
    },
    {
      label: "Waypoints",
      description: "On a map, or to download",
      icon: MapPinIcon,
      to: compWaypointsPath(urlId, comp.name),
      value: comp.waypoint_count,
    },
    {
      label: COMP_ANALYSIS_LABEL,
      description: "Every task’s analysis, together",
      icon: ChartColumnIcon,
      to: compAnalysisPath(urlId, comp.name),
    },
  ];

  const tasksSection = (
    // break-before-page: when printing, each major section starts a fresh page.
    <Card id="tasks" className="scroll-mt-24 break-before-page">
      {/* "New task" is the bar's +. */}
      <SectionHeader title="Tasks" />
      {/* Above the list so the row badges' "see Task warnings above" holds. */}
      <ClassWarnings
        warnings={comp.class_coverage_warnings}
        tasks={comp.tasks}
        compId={compId}
        pilotClasses={comp.pilot_classes}
        isAdmin={isAdmin}
        onChanged={onChanged}
      />
      <TasksList
        tasks={comp.tasks}
        pilotClasses={comp.pilot_classes}
        compId={compId}
        compName={comp.name}
        isAdmin={isAdmin}
        newTaskHref={newTaskHref}
      />
    </Card>
  );

  const scoresSection = (
    <CompScoresSummary
      compId={compUrlId(comp, compId)}
      compName={comp.name}
      scoringFormat={comp.scoring_format}
      timezone={comp.timezone}
      initialScores={initialScores}
      initialScoresEtag={initialScoresEtag}
      isAdmin={isAdmin}
      tasks={comp.tasks}
    />
  );

  // Not there until a task has been flown.
  const mapSection = <WhereTheDaysWent comp={comp} urlId={urlId} />;

  return (
    <div>
      {/* The name is the bar's <h1>; what kind of competition it is leads
          the page. */}
      <div>
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{facts.join(" · ")}</p>
          {/* A hidden comp says so, and says who can see it. Its URL carries
              the share key (lib/slug.ts compUrlId), so the organiser's own
              address bar is the link to send; a visitor is told why they can
              see a competition nobody can find — and that it is not yet
              published, so a draft is never taken for official results. */}
          {comp.test ? (
            <p className="mt-1 flex items-start gap-1.5 text-sm text-muted-foreground">
              <EyeOffIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                {isAdmin
                  ? "Hidden. Anyone you send this page’s link to can see it."
                  : "Not yet published. You can see this competition because someone shared its link with you."}
              </span>
            </p>
          ) : null}
          {/* Organiser credit sits with the facts: who runs the day is a
              companion to what kind of day it is. The scores page's "Ask the
              comp admins" links to #admins here. Names are the mailto — no
              separate address, so the line stays one compact sentence.
              The subject is the comp's name, so an organiser who runs several
              knows which one the email is about. */}
          {organisers.length > 0 ? (
            <p id="admins" className="scroll-mt-24 text-sm text-muted-foreground">
              Organised by{" "}
              {organisers.map((admin, i) => (
                <Fragment key={admin.email}>
                  {i > 0
                    ? i === organisers.length - 1
                      ? " and "
                      : ", "
                    : null}
                  <a
                    className="text-foreground underline underline-offset-4"
                    href={`mailto:${admin.email}?subject=${encodeURIComponent(comp.name)}`}
                  >
                    {admin.name}
                  </a>
                </Fragment>
              ))}
            </p>
          ) : null}
          {/* The organiser's standing notes (migration 0037), edited in
              Settings → General. Plain text; line breaks kept. Absent on a
              payload cached before the column existed. */}
          {comp.organiser_notes?.trim() ? (
            <p
              className="mt-2 max-w-prose whitespace-pre-line text-sm"
              data-testid="organiser-notes"
            >
              <LinkifiedText text={comp.organiser_notes.trim()} />
            </p>
          ) : null}
        </div>
      </div>

      {/* The pages under this competition, as rows: the strip of section
          links that stuck under the old header is gone (issue #863, decision
          4), and its links are here and in the menu under the bar's title.
          Activity is a section of this page, below, and so is Tasks, whose
          row scrolls down to it rather than opening a page. Real links, so
          they are in the server's HTML. Pilots is an organiser's page and
          appears once the user resolves. */}
      <PlaceList label="This competition" places={places} className="mt-4" />

      {/* After mount, like the bar's main button. The server knows an
          organiser from their cookies but not that they put a card away, so
          drawing one there failed to hydrate for everyone who had (#1069). */}
      {isAdmin && mounted ? (
        <CompSetupProgress urlId={urlId} comp={comp} hidden={guideHidden} onHide={onHideGuide} />
      ) : null}
      {/* The other end of the same idea: after the close date, the next job
          is keeping the results record. */}
      {isAdmin && mounted ? <CompWrapUp compId={compId} comp={comp} memory={wrapUp} /> : null}

      {/* The card stack owns the rhythm between sections, which is why
          SectionHeader no longer carries a margin of its own. */}
      <div className="mt-6 flex flex-col gap-6">
        {finished ? (
          <>
            {scoresSection}
            {tasksSection}
          </>
        ) : (
          <>
            {tasksSection}
            {scoresSection}
          </>
        )}
        {mapSection}

        <Card id="activity" className="scroll-mt-24 break-before-page">
          <ActivitySection compId={compId} collapsible />
        </Card>
      </div>

    </div>
  );
}

/**
 * True once every task date is behind us in the comp's own timezone — the
 * comp has finished flying, so the page leads with the scores.
 *
 * The task list itself makes nothing of the calendar: every task is presented
 * alike, whether it flew last year or flies tomorrow.
 */
function isCompFinished(
  tasks: TaskSummary[],
  timezone: string | null,
  /** SSR-computed "today" (comp tz); pass through so the verdict is identical
   *  server- and client-side on hydration. Omitted on client navigations. */
  injectedToday?: string
): boolean {
  if (tasks.length === 0) return false;
  const today = injectedToday ?? todayInCompZone(timezone);
  return tasks.every((t) => t.task_date < today);
}

/**
 * Today where the competition is flown. A comp carrying a timezone the
 * runtime doesn't know would throw: fall back to the visitor's own zone
 * rather than blanking the page.
 */
function todayInCompZone(timezone: string | null): string {
  try {
    return todayInZone(timezone);
  } catch {
    return todayInZone(null);
  }
}
