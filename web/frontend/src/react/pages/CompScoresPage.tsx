/**
 * Dedicated competition scores page (/comp/:id/scores) — the canonical public
 * scores surface. The comp page keeps only a compact scores summary that
 * links here; this page holds the full apparatus: the Overall standings per
 * class, By task (the public per-task scores surface — task pages link here
 * with ?task=<id>), Top 3 and Teams. Every view is a list whose whole rows
 * are the links; a standings row opens the pilot's own scores
 * (pages/CompPilotScoresPage), whose task rows open the report cards.
 *
 * Server-rendered like the other public comp pages (loadCompScores +
 * functions/comp/[[path]].ts); the views themselves live in
 * comp/CompScoresSection so this page and the comp summary share one
 * implementation.
 *
 * The page is the scores; what a reader can DO with them is in the bar (issue
 * #863): the downloads and, for an organiser, "Recompute scores" under ⋯, and
 * the view tabs in the bar's second layer, where they stay in reach down a
 * long table.
 */
import { Link, useParams } from "react-router-dom";
import { NotFound } from "@/react/components/NotFound";
import { ActionErrorBanner } from "@/react/rac/form";
import { Page, PageBar, type BarAction } from "@/react/rac/page-bar";
import type { FootActions } from "@/react/rac/page-foot";
import { Loading, Spinner } from "@/react/rac/progress";
import { Tabs, TabsContent } from "@/react/rac/tabs";
import { api } from "../../comp/api";
import { COMP_ANALYSIS_LABEL, compPages, underComp } from "../lib/crumbs";
import {
  compAnalysisPath,
  compPath,
  compScoresPath,
  idFromSegment,
  submitTrackPath,
} from "../lib/slug";
import {
  hasPracticeScores,
  ScoresEmptyState,
  useCompScores,
  useScoresViews,
} from "../comp/CompScoresSection";
import { ScoreFreshness } from "../comp/ScoreFreshness";
import { useScoresDownload } from "../comp/ScoresDownload";
import { submitTrackAction } from "../comp/submit-track";
import { isPastCloseDate } from "../comp/types";
import { useInitialData } from "../lib/initial-data";
import { useMounted } from "../lib/use-mounted";
import type { CompScoresLoaderData } from "../loaders";
import { ChartColumnIcon, RefreshCwIcon } from "lucide-react";
import { useCompPage } from "../lib/use-comp-page";

export function CompScoresPage() {
  const { compId: compParam } = useParams<{ compId: string }>();
  const compId = idFromSegment(compParam ?? "");
  // SSR seed: the server ran loadCompScores for this URL. Null on client
  // boot / SPA navigations, where the effects below fetch instead.
  const initial = useInitialData<CompScoresLoaderData>();
  // `urlId` is as it goes in URLs: a hidden comp's share key rides along.
  const { comp, urlId, notFound, isAdmin } = useCompPage({
    compId,
    seed: initial?.comp ?? null,
    title: (c) => `GlideComp - ${c.name} scores`,
    path: (id, c) => compScoresPath(id, c.name),
  });

  const { state, rescoring, rescore } = useCompScores(
    compId ?? "",
    initial?.scores ?? undefined,
    initial?.scoresEtag ?? undefined
  );


  const download = useScoresDownload({
    compId: urlId,
    compName: comp?.name,
    isTestComp: comp?.test,
  });

  // There is something to download, or to recompute, once a class has scores.
  const hasScores = !!comp && state.kind === "ready" && state.scores.class_scores.length > 0;
  // Before the first task that counts, a practice day may have some.
  const practiceOnly =
    !!comp && state.kind === "ready" && !hasScores && hasPracticeScores(comp.tasks);
  const views = useScoresViews({
    scores: state.kind === "ready" && (hasScores || practiceOnly) ? state.scores : null,
    // Never read before the comp is in: both wait for it.
    scoringFormat: comp?.scoring_format ?? "gap",
    compId: urlId,
    compName: comp?.name ?? null,
    timezone: comp?.timezone ?? null,
    tasks: comp?.tasks ?? [],
    map: comp?.map,
    defaultTaskId: null,
  });

  const mounted = useMounted();

  if (notFound) {
    return <NotFound title="Competition not found" />;
  }

  const actions: BarAction[] = [];
  if (hasScores) {
    actions.push(...download.actions);
    if (isAdmin) {
      actions.push({
        id: "recompute",
        icon: RefreshCwIcon,
        label: "Recompute scores",
        group: true,
        // One recompute at a time: the bar's spinner says it is under way.
        isDisabled: rescoring.pending,
        onAction: () => void rescore(),
      });
    }
  }

  // The same row as in ⋯, which moves it up from the other downloads.
  const record = download.actions.find((a) => a.id === "pdf");
  const foot: FootActions | undefined =
    comp && state.kind !== "loading"
      ? [
          // As on the competition page, whose button it is.
          mounted &&
            !isPastCloseDate(comp.close_date) &&
            (!comp.test || isAdmin) &&
            submitTrackAction(submitTrackPath(urlId)),
          comp.tasks.length > 0 && {
            label: COMP_ANALYSIS_LABEL,
            icon: ChartColumnIcon,
            to: compAnalysisPath(urlId, comp.name),
          },
          hasScores &&
            !!record?.to &&
            !!record.icon && {
              label: record.label,
              icon: record.icon,
              to: record.to,
              download: record.download,
            },
        ]
      : undefined;

  // The Tabs wraps the page, so the tab strip can be the bar's second layer
  // and the panels the page's content. It is there (and empty) before the
  // scores are, so the bar is never remounted.
  return (
    <Tabs {...views.tabsProps} className="gap-0">
      <Page
        width="wide"
        bar={
          <PageBar
            title="Scores"
            trail={underComp(urlId, comp?.name)}
            related={compPages(urlId, comp, isAdmin, "Scores")}
            status={rescoring.pending ? <Spinner label="Recomputing scores" /> : undefined}
            actions={actions}
            below={views.tabList ?? undefined}
          />
        }
        foot={foot}
      >
        <TabsContent>
        <ActionErrorBanner action={rescoring} className="mb-3" />
        {download.dialog}

        {!comp ? (
          <Loading>Loading scores…</Loading>
        ) : state.kind === "loading" ? (
          <Loading>Loading scores…</Loading>
        ) : state.kind === "unavailable" ? (
          <ScoresEmptyState
            isAdmin={isAdmin}
            tasksHref={`${compPath(urlId, comp.name)}#tasks`}
          />
        ) : (
          /* The lists sit on the page, each its own card, as the settings
             lists do: the one card that used to hold the whole apparatus
             would put a card inside a card. The scroll margin keeps a row
             reached by keyboard out from under the bar and the views that
             stick with it (WCAG 2.4.11, Focus Not Obscured). */
          <div className="flex flex-col gap-4 [&_a]:scroll-mt-44 [&_button]:scroll-mt-44">
            <ScoreFreshness
              computedAt={state.scores.computed_at}
              stale={state.scores.stale}
              timezone={comp.timezone}
              etag={state.etag}
              pollUrl={`/api/comp/${encodeURIComponent(compId)}/scores`}
            />
            {!hasScores && !practiceOnly ? (
              <ScoresEmptyState
                isAdmin={isAdmin}
                tasksHref={`${compPath(urlId, comp.name)}#tasks`}
              />
            ) : (
              <>
                {views.panels}
                <p className="text-sm text-muted-foreground">
                  Questions about a score?{" "}
                  <Link
                    to={`${compPath(urlId, comp.name)}#admins`}
                    className="underline underline-offset-4"
                  >
                    Ask the organisers
                  </Link>
                  .
                </p>
              </>
            )}
          </div>
        )}
        </TabsContent>
      </Page>
    </Tabs>
  );
}
