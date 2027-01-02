/**
 * My Flights dashboard — React port of dashboard.ts / dashboard.html.
 * The account's IGC/XCTSK library, through the same storage module the
 * (vanilla, imperative-map) analysis page uses.
 */
import { CloudUploadIcon, ListIcon, PlusIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Tabs, TabList, Tab, TabPanel, TabsContent } from "@/react/rac/tabs";
import { ProportionMeter } from "@/react/rac/meter";
import { Button, buttonVariants } from "@/react/rac/button";
import { Card } from "@/react/rac/card";
import { Page, PageBar } from "@/react/rac/page-bar";
import { Loading } from "@/react/rac/progress";
import { Alert, AlertDescription } from "@/react/rac/alert";
import { UNREACHABLE } from "@/react/rac/form";
import { Tooltip, TooltipTrigger } from "@/react/rac/tooltip";
import { parseIGC, parseXCTask } from "@glidecomp/engine";
import {
  storage,
  QuotaExceededError,
  type StoredTask,
  type StoredTrack,
} from "../../analysis/storage";
import { toast } from "../lib/toast";
import { useConfirm } from "../lib/confirm";
import { useGoToSignIn, useUser } from "../lib/user";
import { downloadFile, formatTaskDate, ordinal, relativeTime } from "../lib/format";
import { compPath, taskPath, pilotPath } from "../lib/slug";
import { api } from "../../comp/api";
import { fetchWithRetry } from "../lib/retry";
import { needsOnboarding } from "../../auth/client";
import { Tree, TreeItem, TreeItemContent, TreeChevron } from "../rac/tree";
import { storageUsage } from "../../auth/account";
import { useDocumentTitle } from "../lib/use-document-title";

/**
 * How to add a file, under each list, or in its place while it is empty.
 * The + in the bar is the way in on every device. A phone has no drag and
 * drop, and while the page named only that, a pilot on a phone could not
 * tell how to add a track. Dragging is an extra a computer has.
 */
const ADD_HINT = {
  tracks:
    "Press + at the top of the page to add .igc files. On a computer, you can also drag them onto this page.",
  tasks:
    "Press + at the top of the page to add .xctsk files. On a computer, you can also drag them onto this page.",
};

export function Dashboard() {
  const { username } = useParams<{ username: string }>();
  const { user, loading, previewingSignedOut } = useUser();
  const goToSignIn = useGoToSignIn();
  const navigate = useNavigate();
  const confirm = useConfirm();

  const [tracks, setTracks] = useState<StoredTrack[]>([]);
  const [tasks, setTasks] = useState<StoredTask[]>([]);
  const [ready, setReady] = useState(false);
  // The library did not load. Said, rather than "Loading…" for good.
  const [loadFailed, setLoadFailed] = useState(false);
  // Bumped to load again once the browser is back online.
  const [loadRound, setLoadRound] = useState(0);
  const [tab, setTab] = useState<"tracks" | "tasks">("tracks");
  const [dragOver, setDragOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const refreshLists = useCallback(async () => {
    const [nextTracks, nextTasks] = await Promise.all([storage.listTracks(), storage.listTasks()]);
    setTracks(nextTracks);
    setTasks(nextTasks);
  }, []);

  // Auth guards mirror the vanilla dashboard: anonymous → sign-in redirect,
  // not yet onboarded → onboarding, /u/me → the user's own page. A superadmin
  // previewing the signed-out view gets the sign-in card instead of OAuth.
  useDocumentTitle("My Flights");
  useEffect(() => {
    if (loading) return;
    if (!user) {
      if (!previewingSignedOut) goToSignIn(window.location.pathname);
      return;
    }
    if (needsOnboarding(user)) {
      navigate("/onboarding", { replace: true });
      return;
    }
    if (username === "me") {
      navigate(`/u/${user.username}`, { replace: true });
      return;
    }
    (async () => {
      try {
        await storage.init();
        await refreshLists();
        setLoadFailed(false);
        setReady(true);
      } catch {
        setLoadFailed(true);
      }
    })();
  }, [user, loading, previewingSignedOut, username, navigate, refreshLists, goToSignIn, loadRound]);

  useEffect(() => {
    if (!loadFailed) return;
    const again = () => setLoadRound((n) => n + 1);
    window.addEventListener("online", again);
    return () => window.removeEventListener("online", again);
  }, [loadFailed]);

  const handleFiles = useCallback(
    async (files: FileList | File[]) => {
      let addedTracks = false;
      let addedTasks = false;

      for (const file of files) {
        const name = file.name.toLowerCase();
        try {
          if (name.endsWith(".igc")) {
            const content = await file.text();
            const igcFile = parseIGC(content);
            await storage.storeTrack(file.name, content, igcFile);
            addedTracks = true;
          } else if (name.endsWith(".xctsk")) {
            const content = await file.text();
            const task = parseXCTask(content);
            const code = file.name.replace(/\.xctsk$/i, "").toLowerCase().replace(/\s+/g, "-");
            await storage.storeTask(code, task, content);
            addedTasks = true;
          }
        } catch (err) {
          // Quota errors aren't parse errors — a modal stops the user dead,
          // which matches the severity ("delete something to upload more").
          if (err instanceof QuotaExceededError) {
            await confirm({ title: "Storage quota exceeded", message: err.message, alert: true });
            break;
          }
          console.error(`Failed to parse ${file.name}:`, err);
          toast.error(
            `Could not read ${file.name} — is it a valid ${name.endsWith(".xctsk") ? "XCTask" : "IGC"} file?`
          );
        }
      }

      if (addedTracks || addedTasks) {
        await refreshLists();
        if (addedTasks && !addedTracks) setTab("tasks");
      }
    },
    [confirm, refreshLists]
  );

  // Full-page drag and drop.
  useEffect(() => {
    if (!ready) return;
    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      setDragOver(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const files = e.dataTransfer?.files;
      if (files?.length) void handleFiles(files);
    };
    document.addEventListener("dragover", onDragOver);
    document.addEventListener("dragleave", onDragLeave);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("dragover", onDragOver);
      document.removeEventListener("dragleave", onDragLeave);
      document.removeEventListener("drop", onDrop);
    };
  }, [ready, handleFiles]);

  if (!user && previewingSignedOut) {
    // Signed out, a top-level page's bar has Sign in where its main action
    // is, so the page only says why.
    return (
      <Page bar={<PageBar title="My Flights" />}>
        <Card>
          <h2 className="font-medium">Sign in to see your flights</h2>
          <p className="text-muted-foreground">
            Your IGC track logs and tasks live in your account.
          </p>
        </Card>
      </Page>
    );
  }

  // The bar before the library, so the page does not jump when it loads.
  if (!ready) {
    return (
      <Page bar={<PageBar title="My Flights" />}>
        {loadFailed ? (
          <Alert variant="destructive">
            <AlertDescription>{UNREACHABLE}</AlertDescription>
          </Alert>
        ) : (
          <Loading>Loading…</Loading>
        )}
      </Page>
    );
  }

  // What + adds follows the tab: a track log, or a task.
  const adding =
    tab === "tracks"
      ? { accept: ".igc", label: "Add .igc track log" }
      : { accept: ".xctsk", label: "Add .xctsk task" };

  return (
    // The tabs are the bar's second layer, so they stay in reach while the
    // lists scroll; their panels are in the Personal flights card below.
    <Tabs
      selectedKey={tab}
      onSelectionChange={(key) => setTab(key as "tracks" | "tasks")}
      className="gap-0"
    >
      <Page
        bar={
          <PageBar
            title="My Flights"
            add={{ label: adding.label, onAction: () => fileInput.current?.click() }}
            below={
              <TabList aria-label="Personal flights" className="h-[3.1875rem]">
                <Tab id="tracks" className="px-5 text-base">
                  Tracks {tracks.length > 0 ? `(${tracks.length})` : ""}
                </Tab>
                <Tab id="tasks" className="px-5 text-base">
                  Tasks {tasks.length > 0 ? `(${tasks.length})` : ""}
                </Tab>
              </TabList>
            }
          />
        }
        foot={[
          { label: "Submit your track", icon: CloudUploadIcon, to: "/submit" },
          // The + again, in the same words.
          { label: adding.label, icon: PlusIcon, onAction: () => fileInput.current?.click() },
          { label: "Browse competitions", icon: ListIcon, to: "/comp" },
        ]}
        // A stack of panels, like every other page.
        className="flex flex-col gap-6"
      >
        <TabsContent>
        {/* The file picker + opens. Cleared after each pick, so choosing the
            same file twice still fires. */}
        <input
          ref={fileInput}
          type="file"
          hidden
          multiple
          accept={adding.accept}
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])];
            e.target.value = "";
            if (picked.length) void handleFiles(picked);
          }}
        />

        <NearQuotaWarning tracks={tracks} tasks={tasks} />

        <CompetitionFlightsSection />

        <Card>
          {/* The local library gets its own heading so it reads as a sibling of
              the Competition flights section above. */}
          <h2 className="text-lg font-bold">Personal flights</h2>

          <TabPanel id="tracks">
            {tracks.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground">
                <p className="font-medium">No flight tracks yet</p>
                <p className="text-sm">{ADD_HINT.tracks}</p>
              </div>
            ) : (
              <ul className="mt-3 divide-y rounded-lg border">
                {tracks.map((track) => (
                  <li key={track.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <a
                      href={`/analysis.html?storedTrack=${encodeURIComponent(track.id)}`}
                      className="font-medium underline underline-offset-4"
                    >
                      {track.name}
                    </a>
                    <span className="text-sm text-muted-foreground">
                      {[track.summary.glider, track.filename].filter(Boolean).join(" · ")}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {relativeTime(track.lastAccessedAt)}
                    </span>
                    <span className="ml-auto flex gap-2">
                      {/* A plain anchor, not rac LinkButton: the analysis page is a
                          separate Vite entry, and RacRouterProvider would try to
                          route it client-side. */}
                      <a
                        href={`/analysis.html?storedTrack=${encodeURIComponent(track.id)}`}
                        title="View on the analysis map"
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                      >
                        View
                      </a>
                      <TooltipTrigger>
                        <Button
                          variant="outline"
                          size="sm"
                          onPress={async () => {
                            const stored = await storage.getTrack(track.id);
                            if (stored)
                              downloadFile(
                                stored.filename,
                                stored.content,
                                "application/octet-stream"
                              );
                          }}
                        >
                          Download
                        </Button>
                        <Tooltip>Download IGC</Tooltip>
                      </TooltipTrigger>
                      <TooltipTrigger>
                        <Button
                          variant="outline"
                          size="sm"
                          onPress={async () => {
                            const ok = await confirm({
                              title: "Remove this flight?",
                              message: `${track.name} will be deleted from your storage. Tracks already submitted to a competition stay with the competition.`,
                              confirmLabel: "Remove",
                              destructive: true,
                            });
                            if (!ok) return;
                            await storage.deleteTrack(track.id);
                            await refreshLists();
                          }}
                        >
                          Remove
                        </Button>
                        <Tooltip>Remove track</Tooltip>
                      </TooltipTrigger>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {tracks.length > 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">{ADD_HINT.tracks}</p>
            ) : null}
          </TabPanel>

          <TabPanel id="tasks">
            {tasks.length === 0 ? (
              <div className="py-8 text-center text-muted-foreground">
                <p className="font-medium">No competition tasks yet</p>
                <p className="text-sm">{ADD_HINT.tasks}</p>
              </div>
            ) : (
              <ul className="mt-3 divide-y rounded-lg border">
                {tasks.map((task) => (
                  <li key={task.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                    <a
                      href={`/analysis.html?storedTask=${encodeURIComponent(task.id)}`}
                      className="font-medium underline underline-offset-4"
                    >
                      {task.name}
                    </a>
                    <span className="text-sm text-muted-foreground">
                      {task.turnpointCount === null
                        ? task.id
                        : `${task.turnpointCount} turnpoint${task.turnpointCount !== 1 ? "s" : ""} · ${task.id}`}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {relativeTime(task.lastAccessedAt)}
                    </span>
                    <span className="ml-auto flex gap-2">
                      {/* A plain anchor, not rac LinkButton: the analysis page is a
                          separate Vite entry, and RacRouterProvider would try to
                          route it client-side. */}
                      <a
                        href={`/analysis.html?storedTask=${encodeURIComponent(task.id)}`}
                        title="View on the analysis map"
                        className={buttonVariants({ variant: "outline", size: "sm" })}
                      >
                        View
                      </a>
                      <TooltipTrigger>
                        <Button
                          variant="outline"
                          size="sm"
                          onPress={async () => {
                            const stored = await storage.getTask(task.id);
                            if (stored)
                              downloadFile(
                                `${stored.id}.xctsk`,
                                stored.rawJson,
                                "application/xctsk+json"
                              );
                          }}
                        >
                          Download
                        </Button>
                        <Tooltip>Download XCTSK</Tooltip>
                      </TooltipTrigger>
                      <TooltipTrigger>
                        <Button
                          variant="outline"
                          size="sm"
                          onPress={async () => {
                            const ok = await confirm({
                              title: "Remove this task?",
                              message: `${task.name} will be deleted from your storage.`,
                              confirmLabel: "Remove",
                              destructive: true,
                            });
                            if (!ok) return;
                            await storage.deleteTask(task.id);
                            await refreshLists();
                          }}
                        >
                          Remove
                        </Button>
                        <Tooltip>Remove task</Tooltip>
                      </TooltipTrigger>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {tasks.length > 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">{ADD_HINT.tasks}</p>
            ) : null}
          </TabPanel>
        </Card>

        <StorageSection tracks={tracks} tasks={tasks} />

      {dragOver ? (
        <div
          role="status"
          className="pointer-events-none fixed inset-0 z-20 flex flex-col items-center justify-center gap-1 border-2 border-dashed border-primary bg-background/90 font-bold"
        >
          <p>Drop files to upload</p>
          <p className="text-sm font-normal text-muted-foreground">.igc and .xctsk files</p>
        </div>
      ) : null}
        </TabsContent>
      </Page>
    </Tabs>
  );
}

type CompFlight = Awaited<
  ReturnType<Awaited<ReturnType<typeof api.api.comp.pilot.flights.$get>>["json"]>
>["flights"][number];

/**
 * Flights linked to the signed-in pilot's competition registrations, fetched
 * from the competition API (unlike the local library below). These belong to
 * the competition — no remove button; rows link out to the comp, the task,
 * and (once scored) the pilot's score detail page. Renders nothing until the
 * pilot has at least one competition flight.
 *
 * Grouped as a RAC Tree: one expandable row per competition (pilots fly the
 * same comps year after year, so a flat list repeats the comp name per task),
 * with the comp's flights as child rows. All groups start expanded — the
 * tree is for scanning, not hiding.
 */
function CompetitionFlightsSection() {
  const [flights, setFlights] = useState<CompFlight[]>([]);
  // The flights did not load. Hiding the section then looked the same as
  // having none.
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetchWithRetry(() => api.api.comp.pilot.flights.$get());
        if (cancelled) return;
        // A 4xx is an answer: nothing to list here.
        if (res.status >= 500) {
          setFailed(true);
          return;
        }
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setFlights(data.flights);
      } catch {
        // Every retry dropped. The library below is unaffected.
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Group by comp, preserving the API's newest-task-first order both across
  // groups (first appearance) and within them.
  const groups = useMemo(() => {
    const byComp = new Map<
      string,
      { comp_id: string; comp_name: string; flights: CompFlight[] }
    >();
    for (const f of flights) {
      let group = byComp.get(f.comp_id);
      if (!group) {
        group = { comp_id: f.comp_id, comp_name: f.comp_name, flights: [] };
        byComp.set(f.comp_id, group);
      }
      group.flights.push(f);
    }
    return [...byComp.values()];
  }, [flights]);

  if (failed) {
    return (
      <Card>
        <h2 className="text-lg font-bold">Competition flights</h2>
        <Alert variant="destructive">
          <AlertDescription>{UNREACHABLE}</AlertDescription>
        </Alert>
      </Card>
    );
  }
  if (flights.length === 0) return null;

  return (
    <Card>
      <h2 className="text-lg font-bold">Competition flights</h2>
      <Tree
        aria-label="Competition flights"
        selectionMode="none"
        defaultExpandedKeys={groups.map((g) => g.comp_id)}
        className="divide-y rounded-lg border"
      >
        {groups.map((g) => (
          <TreeItem key={g.comp_id} id={g.comp_id} textValue={g.comp_name}>
            <TreeItemContent>
              <TreeChevron />
              <Link
                to={compPath(g.comp_id, g.comp_name)}
                className="font-medium underline underline-offset-4"
              >
                {g.comp_name}
              </Link>
              <span className="text-sm text-muted-foreground">
                {g.flights.length} {g.flights.length === 1 ? "flight" : "flights"}
              </span>
            </TreeItemContent>
            {g.flights.map((f) => (
              <TreeItem
                key={`${f.task_id}:${f.comp_pilot_id}`}
                id={`${f.task_id}:${f.comp_pilot_id}`}
                textValue={f.task_name}
              >
                <TreeItemContent>
                  <Link
                    to={taskPath(f.comp_id, f.comp_name, f.task_id, f.task_name)}
                    className="underline underline-offset-4"
                  >
                    {f.task_name}
                  </Link>
                  <span className="text-sm text-muted-foreground">
                    {formatTaskDate(f.task_date, {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
                    {f.cancelled ? " · cancelled" : ""}
                    {f.practice ? " · practice day" : ""}
                    {f.kind === "manual" ? " · manual flight report" : ""}
                  </span>
                  <span className="ml-auto text-sm">
                    {f.rank != null ? (
                      <Link
                        to={pilotPath(f.comp_id, f.comp_name, f.task_id, f.task_name, f.comp_pilot_id)}
                        className="font-medium underline underline-offset-4"
                        title={`View this flight's score (${f.pilot_class} class)`}
                      >
                        {ordinal(f.rank)} of {f.class_size}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">
                        {/* A practice day may never have a route to score, and
                            a cancelled task is not scored. */}
                        {f.practice || f.cancelled ? "Not scored" : "Not scored yet"}
                      </span>
                    )}
                  </span>
                </TreeItemContent>
              </TreeItem>
            ))}
          </TreeItem>
        ))}
      </Tree>
      <p className="text-sm text-muted-foreground">
        To remove one of these, ask the competition&rsquo;s organiser.
      </p>
    </Card>
  );
}


function storageFraction(tracks: StoredTrack[], tasks: StoredTask[]) {
  const usedBytes = tracks.reduce((sum, t) => sum + (t.fileSize ?? t.content?.length ?? 0), 0);
  return storageUsage(usedBytes, tracks.length, tasks.length);
}

/**
 * The Storage section lives at the bottom of the page; this banner surfaces
 * at the top once usage passes 80% so uploads don't fail by surprise.
 */
function NearQuotaWarning({ tracks, tasks }: { tracks: StoredTrack[]; tasks: StoredTask[] }) {
  const { fraction } = storageFraction(tracks, tasks);
  if (fraction < 0.8) return null;
  return (
    <p
      role="status"
      className="mb-4 rounded-lg border border-warning/50 bg-warning/10 px-3 py-2 text-sm"
    >
      <strong>Storage almost full</strong> — {Math.round(fraction * 100)}% used. Remove old
      flights below or new uploads will fail.
    </p>
  );
}

function StorageSection({ tracks, tasks }: { tracks: StoredTrack[]; tasks: StoredTask[] }) {
  // The byte allowance is the one people meet in practice; the summary
  // mentions the counts only near their (high) limits.
  const { fraction, summary } = storageFraction(tracks, tasks);

  return (
    <Card>
      <h2 className="text-lg font-bold">Storage</h2>
      {tracks.length > 0 || tasks.length > 0 ? (
        // A Meter, not a ProgressBar: quota used is a *measurement* within a
        // known range, not a task running to completion (see rac/meter.tsx and
        // rac/progress.tsx, which document the split from both sides). The
        // floor of 1% keeps a nearly-empty bar visible.
        <div className="mt-2 max-w-60">
          <p className="text-right text-sm text-muted-foreground tabular-nums">
            {summary}
          </p>
          <ProportionMeter
            className="mt-1"
            value={Math.min(100, Math.max(1, fraction * 100))}
            total={100}
            label="Storage used"
            valueLabel={summary}
          />
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Nothing stored yet.</p>
      )}
      <p className="text-sm text-muted-foreground">
        Anyone with the link can see a file you upload.
      </p>
    </Card>
  );
}
