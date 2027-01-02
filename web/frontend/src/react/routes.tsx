/**
 * Shared route tree + provider stack, consumed by both entries:
 *   entry-client.tsx  — hydrateRoot / createRoot inside <BrowserRouter>
 *   entry-server.tsx  — renderToReadableStream inside <StaticRouter>
 *
 * Nothing here may touch `window`/`document` at module scope or during render
 * (it runs on the server too). The toaster (a body-level portal) is rendered
 * only by the client entry.
 */
import {
  Navigate,
  Route,
  Routes,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { Suspense } from "react";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { ConfirmProvider } from "./rac/confirm";
import { UserProvider } from "./lib/user";
import type { AuthUser } from "../auth/client";
import { Loading } from "./rac/progress";
import { Shell } from "./components/Shell";
/* Static, like the SSR'd pages: the public comp pages render it from their own
   not-found branches, so a lazy boundary here would suspend during hydration. */
import { NotFound } from "./components/NotFound";

/*
 * The server-rendered public routes are STATIC imports and must stay
 * that way: entry-server renders them, and a lazy boundary the server resolved
 * but the client hasn't fetched yet is exactly what makes hydration fall back
 * to a client render — discarding the SSR markup this architecture exists to
 * produce. Which routes those are is `COMP_SSR_ROUTES` in comp-routes.ts.
 *
 * Every `/comp` route below needs an answer there — server-rendered, a
 * noindex shell (`COMP_SHELL_ROUTES`) or a redirect — or the SSR Function
 * 404s it in production, though dev serves it. comp-routes.test.ts reads this
 * file and fails on one that has none, so keep each `path` a string literal.
 */
import { Competitions } from "./pages/Competitions";
// Eager, not lazy: this is the homepage's primary call to action, so a pilot
// arriving on it must not pay a second round trip for the chunk. It is
// SSR-safe (no module-scope browser globals) even though /submit is never
// server-rendered.
import { SubmitTrack } from "./pages/SubmitTrack";
import { CompDetail } from "./pages/CompDetail";
import { CompScoresPage } from "./pages/CompScoresPage";
import { CompPilotScoresPage } from "./pages/CompPilotScoresPage";
import { useOutboxSender } from "./lib/outbox-sender";
import { CompWaypoints } from "./pages/CompWaypoints";
import { TaskDetail } from "./pages/TaskDetail";
import { PilotScoreDetail } from "./pages/PilotScoreDetail";
import { CompAnalysis } from "./pages/CompAnalysis";
import { CompAnalysisBehaviour } from "./pages/CompAnalysisBehaviour";
import { TaskAnalysis } from "./pages/TaskAnalysis";
import { TaskAnalysisSection } from "./pages/TaskAnalysisSection";
import { TaskAnalysisMetricChart } from "./pages/TaskAnalysisMetricChart";
import { lazyNamed } from "./lib/lazy-named";

/*
 * Everything else is signed-in, admin-only or otherwise never server-rendered,
 * so it has no business in the bundle an anonymous visitor downloads to read a
 * scoreboard. Splitting these keeps the dashboard, settings, onboarding, the
 * admin screens and the pilots roster editor out of the entry chunk.
 */
const Dashboard = lazyNamed(() => import("./pages/Dashboard"), "Dashboard");
const Onboarding = lazyNamed(() => import("./pages/Onboarding"), "Onboarding");
// An MCP client asking to act as the organiser (docs/2026-10-24-mcp-oauth-plan.md §8).
const OAuthConsent = lazyNamed(() => import("./pages/OAuthConsent"), "OAuthConsent");
const SignIn = lazyNamed(() => import("./pages/SignIn"), "SignIn");
// The kit form's test bench, for e2e/forms.spec.ts. Development builds and the
// e2e suite's build (`vite build --mode e2e`, web/scripts/e2e-frontend.sh)
// only: in the production build both conditions are constant false, so neither
// the route nor the page is in it.
const KitFormFixture = import.meta.env.DEV || import.meta.env.MODE === "e2e"
  ? lazyNamed(() => import("./pages/KitFormFixture"), "KitFormFixture")
  : null;
// Bringing a competition in from another GlideComp instance
// (docs/comp-transfer.md). Development and e2e builds only, as above: the API
// it calls exists only in the dev-router, which is never deployed.
const DevImportCompPage = import.meta.env.DEV || import.meta.env.MODE === "e2e"
  ? lazyNamed(() => import("./pages/DevImportCompPage"), "DevImportCompPage")
  : null;
// Starting a competition — signed-in only, a noindex shell in the SSR Function.
// Choosing which competition a map point goes into (analysis/map-add-waypoint.ts).
const AddWaypointChooser = lazyNamed(() => import("./pages/AddWaypointChooser"), "AddWaypointChooser");
// Choosing which competition, and which task, a link of the organiser guide opens.
const OrganiserPlacePage = lazyNamed(() => import("./pages/OrganiserPlacePage"), "OrganiserPlacePage");
// The link in the email that says a pilot's track was replaced.
const RestoreTrackPage = lazyNamed(() => import("./pages/RestoreTrackPage"), "RestoreTrackPage");
const NewCompPage = lazyNamed(() => import("./pages/NewCompPage"), "NewCompPage");
const CompPilotsPage = lazyNamed(() => import("./pages/CompPilotsPage"), "CompPilotsPage");
const CompSettingsPage = lazyNamed(() => import("./pages/CompSettingsPage"), "CompSettingsPage");
const CompPilotPage = lazyNamed(() => import("./pages/CompPilotPage"), "CompPilotPage");
const CompPilotMergePage = lazyNamed(() => import("./pages/CompPilotMergePage"), "CompPilotMergePage");
// Starting the next competition from this one, copying another roster in,
// and choosing a route to copy: admin-only pages, noindex shells.
const CompCopyPage = lazyNamed(() => import("./pages/CompCopyPage"), "CompCopyPage");
const CompPilotsCopyPage = lazyNamed(() => import("./pages/CompPilotsCopyPage"), "CompPilotsCopyPage");
const TaskRouteCopyPage = lazyNamed(() => import("./pages/TaskRouteCopyPage"), "TaskRouteCopyPage");
const CompRosterImportPage = lazyNamed(() => import("./pages/CompRosterImportPage"), "CompRosterImportPage");
const CompCivlFillPage = lazyNamed(() => import("./pages/CompCivlFillPage"), "CompCivlFillPage");
// The waypoints editor's pages (#811): one waypoint, Add waypoint, the map at
// full size and the altitude review. The list itself is SSR'd (above).
const CompWaypointPage = lazyNamed(() => import("./pages/CompWaypointPage"), "CompWaypointPage");
const CompWaypointNewPage = lazyNamed(() => import("./pages/CompWaypointNewPage"), "CompWaypointNewPage");
const CompAltitudeReviewPage = lazyNamed(() => import("./pages/CompAltitudeReviewPage"), "CompAltitudeReviewPage");
// Bringing in the hazards and areas of interest (docs/area-features.md).
const CompHazardsImportPage = lazyNamed(() => import("./pages/CompHazardsImportPage"), "CompHazardsImportPage");
const CompHazardPage = lazyNamed(() => import("./pages/CompHazardPage"), "CompHazardPage");
const CompNewTaskPage = lazyNamed(() => import("./pages/CompNewTaskPage"), "CompNewTaskPage");
const TaskSettingsPage = lazyNamed(() => import("./pages/TaskSettingsPage"), "TaskSettingsPage");
const TaskRoutePage = lazyNamed(() => import("./pages/TaskRoutePage"), "TaskRoutePage");
// The route editor's other pages (#812): one turnpoint, Quick entry, Load
// from XContest and Add waypoint, where they were sheets and dialogs.
const TaskRouteTurnpointPage = lazyNamed(() => import("./pages/TaskRouteTurnpointPage"), "TaskRouteTurnpointPage");
const TaskRouteQuickPage = lazyNamed(() => import("./pages/TaskRouteQuickPage"), "TaskRouteQuickPage");
const TaskRouteXContestPage = lazyNamed(() => import("./pages/TaskRouteXContestPage"), "TaskRouteXContestPage");
const TaskRouteAddWaypointPage = lazyNamed(() => import("./pages/TaskRouteAddWaypointPage"), "TaskRouteAddWaypointPage");
const ManualFlightPage = lazyNamed(() => import("./pages/ManualFlightPage"), "ManualFlightPage");
const TaskWeatherPage = lazyNamed(() => import("./pages/TaskWeatherPage"), "TaskWeatherPage");
const TaskTestIgcPage = lazyNamed(() => import("./pages/TaskTestIgcPage"), "TaskTestIgcPage");
// Public, but a noindex shell rather than SSR'd: a QR code is a picture for a
// camera, with nothing in it for a crawler. Lazy, so `qrcode.react` stays out
// of the entry bundles.
const TaskQrPage = lazyNamed(() => import("./pages/TaskQrPage"), "TaskQrPage");
// Client-only (a noindex shell in the SSR Function), and lazy so it costs
// nothing on the pages that do not open it.
const TaskPilotsPage = lazyNamed(() => import("./pages/TaskPilotsPage"), "TaskPilotsPage");
const TaskPilotPenaltyPage = lazyNamed(() => import("./pages/TaskPilotPenaltyPage"), "TaskPilotPenaltyPage");
const TaskPilotMovePage = lazyNamed(() => import("./pages/TaskPilotMovePage"), "TaskPilotMovePage");
const TaskPilotPage = lazyNamed(() => import("./pages/TaskPilotPage"), "TaskPilotPage");
const TaskPilotSimilarityPair = lazyNamed(() => import("./pages/TaskPilotSimilarityPair"), "TaskPilotSimilarityPair");
// One pilot against the furthest flight of an open-distance task. Client-only,
// a noindex shell: a closer look at one row of an SSR'd section.
const TaskAnalysisFurthestPilot = lazyNamed(() => import("./pages/TaskAnalysisFurthestPilot"), "TaskAnalysisFurthestPilot");
const TaskPilotSimilarity = lazyNamed(() => import("./pages/TaskPilotSimilarity"), "TaskPilotSimilarity");
// One thermal's rose and map at the size of the screen (#816). Client-only
// for the same reason: a noindex shell, and the map in it is browser-only.
const TaskThermalMap = lazyNamed(() => import("./pages/TaskThermalMap"), "TaskThermalMap");
const Scores = lazyNamed(() => import("./pages/Scores"), "Scores");
const Settings = lazyNamed(() => import("./pages/Settings"), "Settings");
// Account settings are an index and a page per group (#863): one chunk.
const SettingsGroupPage = lazyNamed(() => import("./pages/Settings"), "SettingsGroupPage");
const NewApiKeyPage = lazyNamed(() => import("./pages/settings/ApiKeysPage"), "NewApiKeyPage");
const AdminUsers = lazyNamed(() => import("./pages/AdminUsers"), "AdminUsers");
const AdminCache = lazyNamed(() => import("./pages/AdminCache"), "AdminCache");

/** App-wide context providers. SSR-safe (no portals rendered here).
 *
 * `initialUser` carries the visitor the SSR Function already resolved from the
 * forwarded cookie. Both entries must pass the same value or the UserProvider's
 * first render differs between server and client. `undefined` = not known. */
export function AppProviders({
  children,
  initialUser,
}: {
  children: React.ReactNode;
  initialUser?: AuthUser | null;
}) {
  return (
    <UserProvider initialUser={initialUser}>
      <ConfirmProvider>{children}</ConfirmProvider>
    </UserProvider>
  );
}

/**
 * The per-task analysis lives under the task again:
 * /comp/:c/analysis/task/:t → /comp/:c/task/:t/analysis, and likewise for the
 * similarity page below it. Keeps old links (and anyone's open tab) working.
 * `?class=`, `?pilot=` and friends are carried across — they are the shareable
 * part of the URL.
 *
 * A hard load of the old URL never gets here: the Pages Function 301s it (see
 * functions/comp/[[path]].ts), because that URL was public and server-rendered
 * and a crawler must be told where the page went. This covers the in-app and
 * back/forward cases.
 */
function TaskAnalysisRedirect({ similar = false }: { similar?: boolean }) {
  const { compId, taskId } = useParams();
  const [searchParams] = useSearchParams();
  const query = searchParams.toString();
  return (
    <Navigate
      replace
      to={`/comp/${compId}/task/${taskId}/analysis${similar ? "/similar" : ""}${
        query ? `?${query}` : ""
      }`}
    />
  );
}

/**
 * The task's route at full size was a page under the task for two weeks of
 * November 2026 (#814), opened from the glyph beside each task on the
 * competition page. That glyph became the picture on the task's row, which
 * left the page with no way in, and it showed nothing the task page does
 * not. Its URL goes to the task. A hard load is redirected by the Pages
 * Function; this covers a link followed in the app.
 */
function TaskDiagramRedirect() {
  const { compId, taskId } = useParams();
  return <Navigate replace to={`/comp/${compId}/task/${taskId}`} />;
}

export function AppRoutes() {
  // Tracks kept on this device because Submit got no answer are sent from
  // whichever page is open (lib/outbox-sender.ts). Effects only: it draws
  // nothing, so the server's tree and the browser's stay the same.
  useOutboxSender();
  return (
    // An error thrown by any route lands here rather than blanking the page.
    // A chunk that no longer exists (a tab that outlived a deploy) reloads
    // once; anything else gets an apology with a way out.
    <AppErrorBoundary>
      {/* The lazy routes above need a boundary. It wraps everything so there is
          one, but it can only ever be hit by a split route: the server-rendered
          pages are static imports and never suspend, so hydration of an SSR'd
          page never sees this fallback. */}
      <Suspense fallback={<Loading>Loading…</Loading>}>
        <Routes>
          {/* Home, about, legal and the scoring guides are static pages built by
              ./static (Astro) — served outside the SPA. */}
          {/* /app is the SPA shell's own URL. Browsers that cached the old broken
              308 (SPA route -> /app) before the _redirects fix land here; bounce
              them to the dashboard. This is a client-side (pushState) nav, so it
              doesn't re-trigger the cached redirect. */}
          <Route path="/app" element={<Navigate to="/u/me" replace />} />
          <Route path="/onboarding" element={<Onboarding />} />
          <Route path="/signin" element={<SignIn />} />
          <Route path="/oauth/consent" element={<OAuthConsent />} />
          <Route element={<Shell />}>
            <Route path="/u/:username" element={<Dashboard />} />
            {/* Inside Shell: /submit is a destination with somewhere to go
                afterwards, not a dead end like /signin. */}
            <Route path="/submit" element={<SubmitTrack />} />
            {/* A map point's "Add waypoint to a competition". A static
                segment of its own, never under /comp: `/comp/add-waypoint`
                would read as a comp named "add" with the id "waypoint". */}
            <Route path="/add-waypoint" element={<AddWaypointChooser />} />
            {/* The organiser guide's links, with the ids left out. Not
                /organisers, which is the guide itself: a content page. */}
            <Route path="/organise/*" element={<OrganiserPlacePage />} />
            {/* Never under /comp either: its key is in the fragment, and the
                page is not about one competition until that is read. */}
            <Route path="/restore-track" element={<RestoreTrackPage />} />
            {KitFormFixture ? (
              <Route path="/__kit/form" element={<KitFormFixture />} />
            ) : null}
            {DevImportCompPage ? (
              <Route path="/dev/import-comp" element={<DevImportCompPage />} />
            ) : null}
            <Route path="/comp" element={<Competitions />} />
            {/* A page rather than a dialog over the list (the overlays rule in
                docs/interaction-guide.md). The static segment outranks
                /comp/:compId below. */}
            <Route path="/comp/new" element={<NewCompPage />} />
            <Route path="/comp/:compId" element={<CompDetail />} />
            <Route path="/comp/:compId/scores" element={<CompScoresPage />} />
            {/* One pilot's scores: what a row of the scores page opens. */}
            <Route path="/comp/:compId/scores/:pilotId" element={<CompPilotScoresPage />} />
            {/* Admin-only roster editor — noindex shell in the SSR Function. */}
            <Route path="/comp/:compId/pilots" element={<CompPilotsPage />} />
            {/* One pilot's editor, and a blank one — pages rather than sheets
                over the list (the overlays rule in docs/interaction-guide.md).
                Noindex shells. */}
            <Route path="/comp/:compId/pilots/new" element={<CompPilotPage />} />
            {/* The roster's CSV import and CIVL fill, pages where they were
                sheets over the list (#810). Static segments, so they outrank
                :pilotId below. Noindex shells, like the rest of /pilots. */}
            <Route path="/comp/:compId/pilots/import" element={<CompRosterImportPage />} />
            <Route path="/comp/:compId/pilots/civl-fill" element={<CompCivlFillPage />} />
            <Route path="/comp/:compId/pilots/copy" element={<CompPilotsCopyPage />} />
            <Route path="/comp/:compId/pilots/:pilotId" element={<CompPilotPage />} />
            {/* Two entries for one pilot, made into one (#1048). */}
            <Route path="/comp/:compId/pilots/:pilotId/merge" element={<CompPilotMergePage />} />
            {/* Admin-only settings pages (index + one sub-page per group) —
                noindex shell in the SSR Function, like /pilots. */}
            <Route path="/comp/:compId/settings" element={<CompSettingsPage />} />
            <Route
              path="/comp/:compId/settings/:group"
              element={<CompSettingsPage />}
            />
            <Route path="/comp/:compId/waypoints" element={<CompWaypoints />} />
            {/* The waypoints editor's other pages, where they were sheets and a
                dialog over the list (#811). Admin-only noindex shells in the
                SSR Function. The static segments outrank :rowId by themselves. */}
            <Route path="/comp/:compId/waypoints/new" element={<CompWaypointNewPage />} />
            {/* The map at full size: the list's own component, so the map on
                it is the same map (see pages/CompWaypoints.tsx). */}
            <Route path="/comp/:compId/waypoints/map" element={<CompWaypoints view="map" />} />
            <Route
              path="/comp/:compId/waypoints/altitudes"
              element={<CompAltitudeReviewPage />}
            />
            <Route
              path="/comp/:compId/waypoints/altitudes/:rowId"
              element={<CompAltitudeReviewPage />}
            />
            <Route
              path="/comp/:compId/waypoints/hazards"
              element={<CompHazardsImportPage />}
            />
            {/* One hazard: its words, and removing it or its layer. Admin-only. */}
            <Route
              path="/comp/:compId/waypoints/hazards/:featureId"
              element={<CompHazardPage />}
            />
            <Route path="/comp/:compId/waypoints/:rowId" element={<CompWaypointPage />} />
            {/* Copying this competition into a new one — admin-only, reached
                from the settings index. Noindex shell, like /settings. */}
            <Route path="/comp/:compId/copy" element={<CompCopyPage />} />
            {/* Analysis (behavioural metrics). One COMP analysis per competition
                at /analysis, and one chapter per task UNDER THAT TASK — see the
                task routes below. The comp report collects the chapters; it does
                not own their URLs, and the breadcrumbs agree (lib/crumbs.ts).
                PUBLIC and server-rendered since July 2026 — both have
                COMP_SSR_ROUTES entries in comp-routes.ts, and a cold report
                renders its pending notice server-side (noindex) while the
                client polls.
                A hidden `test` comp still 404s for non-admins. */}
            <Route path="/comp/:compId/analysis" element={<CompAnalysis />} />
            {/* One behaviour across the comp's tasks: the page a row of the
                comp analysis ranking opens. Public and SSR'd through the same
                loader; always noindex. */}
            <Route
              path="/comp/:compId/analysis/behaviour/:metric"
              element={<CompAnalysisBehaviour />}
            />
            {/* Creating a task: a page, not a dialog over the comp (#819).
                Admin-only, so a noindex shell in the SSR Function, listed
                ahead of the public task route, whose URL shape it shares. The
                router ranks the static `new` above `:taskId` by itself. */}
            <Route path="/comp/:compId/task/new" element={<CompNewTaskPage />} />
            <Route path="/comp/:compId/task/:taskId" element={<TaskDetail />} />
            {/* Where the task's route had a page of its own (November 2026).
                The task page draws the same route, so the URL goes there. */}
            <Route
              path="/comp/:compId/task/:taskId/diagram"
              element={<TaskDiagramRedirect />}
            />
            {/* The task's three admin-only editors, all SIBLINGS: each is
                reached from the part of the task page it edits, so none nests
                under another. Noindex shells in the SSR Function, like /pilots.

                Settings is flat where the comp's is an index — a task has five
                settings, which is a form and not a hierarchy. The route editor
                is the surface a phone needed most: a map, a turnpoint grid and
                two config panels used to share one 100dvh modal. */}
            <Route
              path="/comp/:compId/task/:taskId/settings"
              element={<TaskSettingsPage />}
            />
            <Route
              path="/comp/:compId/task/:taskId/route"
              element={<TaskRoutePage />}
            />
            {/* The route editor's other pages (#812), over the same stored
                draft of the route (comp/route-draft.ts). The static segments
                rank above the turnpoint's row id by themselves. */}
            <Route
              path="/comp/:compId/task/:taskId/route/quick"
              element={<TaskRouteQuickPage />}
            />
            <Route
              path="/comp/:compId/task/:taskId/route/xcontest"
              element={<TaskRouteXContestPage />}
            />
            <Route
              path="/comp/:compId/task/:taskId/route/add-waypoint"
              element={<TaskRouteAddWaypointPage />}
            />
            {/* The route's map at full size: the route editor's own page
                again, so the router keeps it across the two routes and it is
                the same map (see pages/TaskRoutePage.tsx). */}
            <Route
              path="/comp/:compId/task/:taskId/route/map"
              element={<TaskRoutePage view="map" />}
            />
            <Route
              path="/comp/:compId/task/:taskId/route/copy"
              element={<TaskRouteCopyPage />}
            />
            <Route
              path="/comp/:compId/task/:taskId/route/:rowId"
              element={<TaskRouteTurnpointPage />}
            />
            <Route
              path="/comp/:compId/task/:taskId/weather"
              element={<TaskWeatherPage />}
            />
            {/* Create a test IGC: an organiser's tool rather than an editor (it
                makes a file to download and changes nothing), and admin-only
                like them, so a noindex shell in the SSR Function too. */}
            <Route
              path="/comp/:compId/task/:taskId/test-igc"
              element={<TaskTestIgcPage />}
            />
            {/* The task's QR code, for a phone camera: a page of its own
                (#813), where it was a full-screen overlay over the task page. */}
            <Route
              path="/comp/:compId/task/:taskId/qr"
              element={<TaskQrPage />}
            />
            {/* This task's own TASK analysis, collected by the comp analysis: a summary, with
                a box per section linking to the section's own page. */}
            <Route
              path="/comp/:compId/task/:taskId/analysis"
              element={<TaskAnalysis />}
            />
            {/* Pilot-to-pilot behavioural similarity, a leaf of the chapter it
                derives from. Client-only, so it needs a COMP_SHELL_ROUTES
                entry in comp-routes.ts rather than a loader. It is a STATIC
                segment, so it out-ranks the :section route below whichever
                order they are declared in. */}
            <Route
              path="/comp/:compId/task/:taskId/analysis/similar"
              element={<TaskPilotSimilarity />}
            />
            {/* Two pilots compared, opened from a row of the page above. A
                page of its own, left with Back; client-only like its parent,
                so it has a COMP_SHELL_ROUTES entry too. */}
            <Route
              path="/comp/:compId/task/:taskId/analysis/similar/pair"
              element={<TaskPilotSimilarityPair />}
            />
            {/* One pilot against the furthest flight of an open-distance task,
                opened from a row of the "furthest" section. Two segments
                deep, like the thermal map below, and a noindex shell in
                comp-routes.ts. */}
            <Route
              path="/comp/:compId/task/:taskId/analysis/furthest/pilot"
              element={<TaskAnalysisFurthestPilot />}
            />
            {/* One thermal's rose over the terrain it worked, at the size of
                the screen — a leaf of the thermals section, where it was a
                full-screen sheet until #816. Two segments deep, so the
                :section route below can never match it; a noindex shell in
                comp-routes.ts. */}
            <Route
              path="/comp/:compId/task/:taskId/analysis/thermals/map"
              element={<TaskThermalMap />}
            />
            {/* One section of the chapter, each showing that one thing. Its
                slugs are listed in analysis/sections.ts and matched by the
                SSR Function's own pattern (comp-routes.ts); anything else
                renders NotFound. The leaf pages under a section (the metric
                chart, the thermal map) are routes of their own. */}
            <Route
              path="/comp/:compId/task/:taskId/analysis/:section"
              element={<TaskAnalysisSection />}
            />
            {/* One metric's chart at full size (#815), under the Metric
                details section that holds every metric. Public and SSR'd
                like the sections, but noindexed: it is a bigger copy of a
                chart the strategies page already shows. */}
            <Route
              path="/comp/:compId/task/:taskId/analysis/metrics/:metric"
              element={<TaskAnalysisMetricChart />}
            />
            {/* Where the per-task analysis lived while it was nested under the
                comp report (July–August 2026). */}
            <Route
              path="/comp/:compId/analysis/task/:taskId"
              element={<TaskAnalysisRedirect />}
            />
            <Route
              path="/comp/:compId/analysis/task/:taskId/similar"
              element={<TaskAnalysisRedirect similar />}
            />
            <Route
              path="/comp/:compId/task/:taskId/pilot/:pilotId"
              element={<PilotScoreDetail />}
            />
            {/* The report card's map at full size, and the page its title menu
                opens to choose another pilot (#870). Pages, where the first was
                a fixed layer and the second a menu of every pilot. */}
            <Route
              path="/comp/:compId/task/:taskId/pilot/:pilotId/map"
              element={<PilotScoreDetail view="map" />}
            />
            <Route path="/comp/:compId/task/:taskId/pilots" element={<TaskPilotsPage />} />
            {/* One pilot on one task, for the organiser: what a row of the
                task page's "Manage pilots & tracks" opens (#860). */}
            <Route
              path="/comp/:compId/task/:taskId/pilot/:pilotId/manage"
              element={<TaskPilotPage />}
            />
            {/* One pilot's penalty on one task, opened from the page above
                (#799). */}
            <Route
              path="/comp/:compId/task/:taskId/pilot/:pilotId/penalty"
              element={<TaskPilotPenaltyPage />}
            />
            {/* Moving that pilot's track to another day (#1047). */}
            <Route
              path="/comp/:compId/task/:taskId/pilot/:pilotId/move"
              element={<TaskPilotMovePage />}
            />
            {/* Recording a flight for a pilot with no tracklog (S7F §9.2.2) —
                admin-only, and a child of the report card because that is the
                page it is about. */}
            <Route
              path="/comp/:compId/task/:taskId/pilot/:pilotId/manual-flight"
              element={<ManualFlightPage />}
            />
            <Route path="/scores" element={<Scores />} />
            {/* "My Profile" merged into Settings; keep the old path working. */}
            <Route path="/profile" element={<Navigate to="/settings" replace />} />
            <Route path="/settings" element={<Settings />} />
            {/* One page per group, and the form that makes an API key. */}
            <Route path="/settings/:group" element={<SettingsGroupPage />} />
            <Route path="/settings/api-keys/new" element={<NewApiKeyPage />} />
            <Route path="/admin/users" element={<AdminUsers />} />
            <Route path="/admin/cache" element={<AdminCache />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </Suspense>
    </AppErrorBoundary>
  );
}
