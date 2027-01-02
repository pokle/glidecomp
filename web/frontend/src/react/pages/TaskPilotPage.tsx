/**
 * One pilot on one task, for the organiser.
 *
 * /comp/:compId/task/:taskId/pilot/:pilotId/manage — what a row of the task
 * page's "Manage pilots & tracks" opens (issue #860). Everything an organiser
 * does to a pilot on a task is here: their status, uploading or replacing
 * their track, recording a manual flight, their penalty (a page of its own,
 * TaskPilotPenaltyPage.tsx), the ruling on a track a data-quality check
 * withheld (FAI S7A §4.4.6, #799), moving their track to another day (a page
 * of its own, TaskPilotMovePage.tsx) or removing it (#1047), restoring a
 * superseded or replaced track, and the way to their score card. The list had all of it as buttons in every
 * row, which made each row 180px of a phone.
 *
 * Its actions are ON the page, not in the bar's ⋯: they are what the page is
 * for (docs/interaction-guide.md, "The page is for information, and every action goes in the
 * bar", and its exception for a page whose content IS its actions). ⋯ has
 * only what is at the foot: the next pilot, and the score card.
 *
 * A PAGE with its own URL, never an overlay. The pilot is named by the URL
 * and everything is fetched here (comp/task-pilots.tsx), so a reload and a
 * shared link open the same page. Admin-only and never server-rendered;
 * anyone else is sent to the task page (components/OrganisersOnly.tsx).
 */
import { ArrowRightIcon, ReceiptTextIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { NotFound } from "@/react/components/NotFound";
import { OrganisersOnly } from "@/react/components/OrganisersOnly";
import { Card } from "@/react/rac/card";
import { ActionErrorBanner, useAction, type SubmitResponse } from "@/react/rac/form";
import { NavActionRow, NavFileRow, NavList, NavRow } from "@/react/rac/nav-list";
import { Page, PageBar } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import { SimpleSelect } from "@/react/rac/select";
import { api } from "../../comp/api";
import { CompNameProvider } from "../comp/comp-name-context";
import { ScoreFreshness } from "../comp/ScoreFreshness";
import {
  NOT_AN_IGC_MESSAGE,
  UNREADABLE_FILE_MESSAGE,
  describeUploadOutcome,
  tooLargeReason,
  type TrackQualityWire,
} from "../comp/submit-track";
import { PilotFacts, useTaskPilots, type AuxList } from "../comp/task-pilots";
import type { RowPilot } from "../comp/task-pilot-rows";
import {
  compressIgc,
  isPastCloseDate,
  type EarlierTrack,
  type PilotStatusEntry,
} from "../comp/types";
import { useConfirm } from "../lib/confirm";
import { underTask } from "../lib/crumbs";
import {
  idFromSegment,
  manualFlightPath,
  pilotPath,
  taskPath,
  taskPilotMovePath,
  taskPilotPath,
  taskPilotPenaltyPath,
} from "../lib/slug";
import { RULING_STRINGS } from "../comp/ruling-strings";
import { FILING_STRINGS, moveTargets, removeTrackMessage } from "../comp/track-filing";
import { penaltyRowWords, trackRuling } from "../comp/track-ruling";
import { unscoredReason } from "../comp/cancelled-words";
import { submittedBy } from "../comp/submitted-by";
import { formatDate } from "../lib/format";
import { useFocusRescue } from "../lib/route-focus";
import { formatInstant } from "../lib/time";
import { toast } from "../lib/toast";
import { useCanonicalPath } from "../lib/use-canonical-path";
import { useAdminView, useUser } from "../lib/user";
import { useTaskPage } from "../lib/use-task-page";

export function TaskPilotPage() {
  const {
    compId: compParam,
    taskId: taskParam,
    pilotId: pilotParam,
  } = useParams<{ compId: string; taskId: string; pilotId: string }>();
  const compId = idFromSegment(compParam ?? "");
  const taskId = idFromSegment(taskParam ?? "");
  const compPilotId = idFromSegment(pilotParam ?? "");
  const { loading } = useUser();

  // No `path`: the canonical path needs the pilot's name, settled below.
  const { comp, task, urlId, notFound, current } = useTaskPage({ compId, taskId });

  const pilots = useTaskPilots({ compId, taskId, pilotClasses: task?.pilot_classes });
  const row =
    pilots.classes.flatMap((c) => c.rows).find((r) => r.compPilotId === compPilotId) ?? null;

  useCanonicalPath(
    comp && task && row && current
      ? taskPilotPath(urlId, comp.name, taskId, task.name, compPilotId, row.name)
      : null
  );

  const isAdmin = useAdminView(!!comp?.is_admin);

  if (notFound || !compPilotId) {
    return <NotFound title="Task not found" />;
  }

  const bar = (
    <PageBar
      title={row?.name ?? "Pilot"}
      trail={underTask(compId, comp?.name, taskId, task?.name)}
    />
  );

  if (!comp || !task || loading || pilots.state === "loading") {
    return (
      <Page bar={bar}>
        <Loading>Loading…</Loading>
      </Page>
    );
  }

  const taskHref = taskPath(urlId, comp.name, taskId, task.name);
  if (!isAdmin) return <OrganisersOnly to={taskHref} />;

  if (pilots.state === "unavailable") {
    return (
      <Page bar={bar}>
        <p className="text-muted-foreground">Pilot management not available</p>
      </Page>
    );
  }
  // The pilots are in hand, and none in this task's classes is this one.
  if (!row) return <NotFound title="Pilot not found" />;

  const isOpenDistance = comp.scoring_format === "open_distance";
  const scored = row.outcome === "landed" && !!row.score;
  // The next pilot of this one's class, in the order of the task page's list.
  const rows = pilots.classes.find((c) => c.rows.includes(row))?.rows ?? [];
  const next = rows[rows.indexOf(row) + 1];

  return (
    <Page
      bar={bar}
      foot={[
        next && {
          label: `Next pilot: ${next.name}`,
          icon: ArrowRightIcon,
          to: taskPilotPath(urlId, comp.name, taskId, task.name, next.compPilotId, next.name),
        },
        scored && {
          label: "Score card",
          icon: ReceiptTextIcon,
          to: pilotPath(urlId, comp.name, taskId, task.name, row.compPilotId, row.name),
        },
      ]}
      className="flex flex-col gap-6"
    >
      <Card className="gap-2">
        <PilotFacts row={row} isOpenDistance={isOpenDistance} greyed={pilots.greyed} />
        {/* The consequence of everything below: the one thing the controls
            themselves do not say. */}
        <p className="text-sm text-muted-foreground">
          {pilots.score
            ? "Every change here recomputes the task\u2019s scores."
            : task.cancelled
              ? "This task was cancelled, so nothing here is scored."
              : "This task has no route, so nothing here is scored."}
        </p>
        {pilots.score ? (
          <ScoreFreshness
            computedAt={pilots.score.computed_at}
            stale={pilots.greyed}
            timezone={comp.timezone ?? null}
            etag={pilots.etag}
            pollUrl={`/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}/score`}
          />
        ) : null}
      </Card>

      <CompNameProvider value={comp.name}>
        <PilotActions
          row={row}
          compId={compId}
          compName={comp.name}
          taskId={taskId}
          taskName={task.name}
          isOpenDistance={isOpenDistance}
          isClosed={isPastCloseDate(comp.close_date ?? null)}
          timezone={comp.timezone ?? null}
          isScored={
            unscoredReason(!!task.xctsk && task.xctsk.turnpoints.length > 0, task.cancelled) === null
          }
          canMove={moveTargets(comp.tasks, taskId, row.pilotClass).length > 0}
          statuses={pilots.statuses}
          onMutated={pilots.afterMutation}
        />
      </CompNameProvider>
    </Page>
  );
}

/**
 * What an organiser does to the pilot: set their status, upload or replace
 * their track, record a manual flight and restore superseded evidence.
 */
function PilotActions({
  row,
  compId,
  compName,
  taskId,
  taskName,
  isOpenDistance,
  isClosed,
  timezone,
  isScored,
  canMove,
  statuses,
  onMutated,
}: {
  row: RowPilot;
  compId: string;
  compName: string;
  taskId: string;
  taskName: string;
  /** Penalties are metres off an open-distance score, points off a GAP one. */
  isOpenDistance: boolean;
  /** Past the competition's close date: nothing here changes any more. */
  isClosed: boolean;
  /** The competition's zone, for when a track was filed. */
  timezone: string | null;
  /** The task has a route and was not cancelled. A manual flight needs a route
   * to measure against, and a penalty needs a score to come off. */
  isScored: boolean;
  /** The competition has another task this pilot's class flies. */
  canMove: boolean;
  statuses: Map<string, PilotStatusEntry>;
  /** Names the lists the action changed, so only those are fetched again. */
  onMutated: (changed?: readonly AuxList[]) => void;
}) {
  // Every action on the page shares one: one press at a time, and a refusal
  // shown beside the controls — where the organiser just pressed — not in a
  // toast that is gone before it is read (rac/form.tsx, `useAction`).
  const action = useAction();
  const busy = action.pending;

  async function uploadTrackFile(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".igc")) {
      action.refuse(NOT_AN_IGC_MESSAGE);
      return;
    }
    let compressed: ArrayBuffer;
    try {
      compressed = await compressIgc(file);
    } catch {
      // Nothing was sent: the file could not be read, which is not a
      // dropped connection.
      action.refuse(UNREADABLE_FILE_MESSAGE);
      return;
    }
    // The size rule is the server's, both halves of it.
    const tooLarge = tooLargeReason(file.size, compressed.byteLength);
    if (tooLarge) {
      action.refuse(tooLarge);
      return;
    }
    const res = await action.run(
      () =>
        fetch(
          `/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}/igc/${encodeURIComponent(row.compPilotId)}`,
          { method: "POST", credentials: "include", body: compressed }
        ),
      { key: "upload" }
    );
    if (!res) return;
    const data = (await res.json().catch(() => ({}))) as {
      replaced?: boolean;
      track_quality?: TrackQualityWire | null;
    };
    // A withheld track must not be announced as a plain success — the pilot
    // it belongs to is not here to notice, so the admin is the only one who
    // can act on it. The upload itself succeeded, so this stays a toast.
    const outcome = describeUploadOutcome(row.name, !!data.replaced, data.track_quality);
    toast[outcome.tone](outcome.message);
    onMutated();
  }

  // The status the admin controls directly: Present (clear) / Absent / DNF.
  // Landed is derived from evidence and never hand-set. A refused change
  // leaves the select showing the stored status, with the reason beneath.
  const statusKey = statuses.get(row.compPilotId)?.status_key ?? "";
  const statusValue = statusKey === "absent" || statusKey === "dnf" ? statusKey : "";

  async function setStatus(next: string) {
    const param = { comp_id: compId, task_id: taskId, comp_pilot_id: row.compPilotId };
    const endpoint =
      api.api.comp[":comp_id"].task[":task_id"]["pilot-status"][":comp_pilot_id"];
    // Two routes, one answer read: only whether it was ok.
    const res = await action.run<SubmitResponse>(() =>
      next === ""
        ? endpoint.$delete({ param })
        : endpoint.$put({
            param,
            json: { status_key: next as "absent" | "dnf", note: null },
          })
    );
    if (res) onMutated(["statuses"]);
  }

  /** The track that no longer counts or, with `earlier`, one that was replaced. */
  async function restoreTrack(earlier?: EarlierTrack) {
    const res = await action.run(
      () =>
        fetch(
          `/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}/igc/${encodeURIComponent(row.compPilotId)}/restore`,
          {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(earlier ? { version_id: earlier.version_id } : {}),
          }
        ),
      { key: earlier?.version_id ?? "restore" }
    );
    if (!res) return;
    if (earlier) toast.success(`Earlier track restored for ${row.name}`);
    onMutated();
  }

  // The organiser's ruling on a track a data-quality check withheld (FAI
  // S7A §4.4.6, docs/track-quality.md). Whether they overruled it is read
  // fresh from the track; whether a check withholds it comes from the score,
  // which is a rescore behind for a moment after each press. So the page
  // remembers its own last ruling and the check's reasons, and the row does
  // not vanish while the rescore lands.
  const [justWithheld, setJustWithheld] = useState(false);
  const reasonsSeen = useRef<string[]>([]);
  if (row.score?.track_excluded?.reasons.length) {
    reasonsSeen.current = row.score.track_excluded.reasons;
  }
  const ruling = trackRuling({
    hasTrack: row.evidence === "track" && !!row.activeTrack,
    overruled: !!row.activeTrack?.quality_override,
    excluded: row.score?.track_excluded ?? null,
    justWithheld,
    reasons: reasonsSeen.current,
  });

  async function rule(scoreIt: boolean) {
    const res = await action.run(
      () =>
        fetch(
          `/api/comp/${encodeURIComponent(compId)}/task/${encodeURIComponent(taskId)}/igc/${encodeURIComponent(row.compPilotId)}/quality-override`,
          {
            method: "PATCH",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              quality_override: scoreIt,
              uploaded_at: row.activeTrack?.uploaded_at,
            }),
          }
        ),
      { key: "ruling" }
    );
    if (!res) {
      // It may be refused because another track is on file now: show that one.
      onMutated(["tracks"]);
      return;
    }
    setJustWithheld(!scoreIt);
    onMutated(["tracks"]);
  }

  // Counting or not: a track that no longer counts is still on file, and it
  // keeps a track from being moved here until it is removed.
  const trackOnFile = row.trackOnFile;
  const confirm = useConfirm();

  async function removeTrack() {
    if (!trackOnFile) return;
    const confirmed = await confirm({
      title: FILING_STRINGS.removeTitle(row.name),
      message: removeTrackMessage(
        {
          points: trackOnFile.penalty_points,
          percent: trackOnFile.penalty_percent,
          earlier: row.earlierTracks.length,
        },
        isOpenDistance
      ),
      confirmLabel: FILING_STRINGS.removeConfirm,
      destructive: true,
    });
    if (!confirmed) return;
    const res = await action.run(
      () =>
        api.api.comp[":comp_id"].task[":task_id"].igc[":comp_pilot_id"].$delete({
          param: { comp_id: compId, task_id: taskId, comp_pilot_id: row.compPilotId },
        }),
      { key: "remove", fallback: "Could not remove the track." }
    );
    if (!res) return;
    // A ruling seen on this track says nothing about the next one.
    setJustWithheld(false);
    reasonsSeen.current = [];
    toast.success(FILING_STRINGS.removed(row.name));
    onMutated();
  }

  const canRemove = !isClosed && trackOnFile !== null;
  // The row goes with the track, and must not take the focus with it.
  useFocusRescue(canRemove);

  const penalty = row.activeTrack
    ? penaltyRowWords(
        { points: row.activeTrack.penalty_points, percent: row.activeTrack.penalty_percent },
        row.activeTrack.penalty_reason,
        isOpenDistance
      )
    : null;

  const canRestore = row.supersededTrack && row.evidence !== "track" && !isClosed;

  return (
    <>
      <section aria-labelledby="pilot-status-heading">
        <h2 id="pilot-status-heading" className="mb-2 text-sm font-medium text-muted-foreground">
          Status
        </h2>
        <SimpleSelect
          value={statusValue}
          onChange={(v) => void setStatus(v)}
          options={[
            { value: "", label: "Present" },
            { value: "absent", label: "Absent" },
            { value: "dnf", label: "Did Not Fly" },
          ]}
          isDisabled={busy || isClosed}
          // Names the pilot: the heading above says only "Status".
          aria-label={`Status for ${row.name}`}
          className="w-full"
          triggerClassName="h-11 text-base"
        />
        {/* Did Not Fly is the one status that moves another pilot's points
            (numPresentIn() in the worker's task-score.ts). Open distance has
            no launch validity. */}
        {isScored && !isOpenDistance ? (
          <p className="mt-2 text-sm text-muted-foreground">
            Mark a pilot Did Not Fly if they were at launch and chose not to fly. It counts
            towards the task&rsquo;s launch validity, so it can lower everyone&rsquo;s points.
            Absent does not count, and nor does Present with no flight.
          </p>
        ) : null}
      </section>

      {/* Under the status and above the lists: where a refusal of any of them
          is read. */}
      <ActionErrorBanner action={action} />

      {isClosed ? null : (
        <NavList label="Track" labelAs="h2">
          <NavFileRow
            acceptedFileTypes={[".igc"]}
            onSelect={(files) => void uploadTrackFile(files)}
            label={row.evidence === "track" ? "Replace track" : "Upload track"}
            description="The pilot's GPS track, an IGC file"
            // Busy while its own upload is in flight; another action in
            // flight leaves it unavailable meanwhile.
            isPending={action.pendingKey === "upload"}
            pendingLabel={`Uploading ${row.name}'s track`}
            isDisabled={busy && action.pendingKey !== "upload"}
          />
          {isScored ? (
            // A link: recording a manual flight is a page of its own (#637).
            <NavRow
              to={manualFlightPath(compId, compName, taskId, taskName, row.compPilotId, row.name)}
              label={row.evidence === "manual" ? "Edit manual flight" : "Add manual flight"}
              description="For a pilot with no tracklog"
            />
          ) : null}
          {isScored && penalty && row.evidence === "track" ? (
            // A page: the points and the reason are a form (#799).
            <NavRow
              to={taskPilotPenaltyPath(compId, compName, taskId, taskName, row.compPilotId, row.name)}
              label={penalty.label}
              description={penalty.description}
            />
          ) : null}
          {ruling ? (
            <NavActionRow
              onPress={() => void rule(ruling.kind === "withheld")}
              label={ruling.label}
              description={ruling.description}
              isPending={action.pendingKey === "ruling"}
              pendingLabel={
                ruling.kind === "withheld"
                  ? RULING_STRINGS.scoringPending(row.name)
                  : RULING_STRINGS.withholdingPending(row.name)
              }
              isDisabled={busy && action.pendingKey !== "ruling"}
            />
          ) : null}
          {canRestore ? (
            <NavActionRow
              onPress={() => void restoreTrack()}
              label="Restore track"
              description="Restore this pilot's superseded track"
              isPending={action.pendingKey === "restore"}
              pendingLabel={`Restoring ${row.name}'s track`}
              isDisabled={busy && action.pendingKey !== "restore"}
            />
          ) : null}
          {trackOnFile && canMove ? (
            // A page: which day is a choice, and a refusal belongs under it.
            <NavRow
              to={taskPilotMovePath(compId, compName, taskId, taskName, row.compPilotId, row.name)}
              label={FILING_STRINGS.move}
              description={FILING_STRINGS.moveLine}
            />
          ) : null}
        </NavList>
      )}

      {/* Restoring one puts the track on file in its place in this list, so it
          is undone the same way, and nothing asks first. */}
      {isClosed || row.earlierTracks.length === 0 ? null : (
        <NavList label="Earlier tracks" labelAs="h2">
          {row.earlierTracks.map((t) => {
            const when = (iso: string) => formatInstant(new Date(iso), timezone ?? undefined);
            return (
              <NavActionRow
                key={t.version_id}
                onPress={() => void restoreTrack(t)}
                label={`Restore the track submitted ${when(t.uploaded_at)}`}
                description={`${submittedBy(t.uploaded_by_name)}. Replaced ${when(t.replaced_at)}. Kept until ${formatDate(t.kept_until, timezone ?? undefined)}.`}
                isPending={action.pendingKey === t.version_id}
                pendingLabel={`Restoring ${row.name}'s earlier track`}
                isDisabled={busy && action.pendingKey !== t.version_id}
              />
            );
          })}
        </NavList>
      )}

      {/* Last, and apart from the rest: it takes the earlier tracks above with
          it, and nothing puts them back. */}
      {canRemove ? (
        <NavList label="Danger zone" labelAs="h2">
          <NavActionRow
            destructive
            onPress={() => void removeTrack()}
            label={FILING_STRINGS.remove}
            description={FILING_STRINGS.removeLine}
            isPending={action.pendingKey === "remove"}
            pendingLabel={FILING_STRINGS.removing(row.name)}
            isDisabled={busy && action.pendingKey !== "remove"}
          />
        </NavList>
      ) : null}
    </>
  );
}
