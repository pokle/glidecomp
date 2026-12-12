/**
 * What every page of the waypoints editor shares (#811): the competition, the
 * waypoint set the server holds, and the DRAFT of it being edited
 * (comp/waypoints-draft.ts) — read from this tab's storage when the page
 * mounts, and written straight back on every change, so the list, a
 * waypoint's page, Add waypoint, the full-size map and the altitude review
 * all edit the same file and none is handed it by another.
 *
 * The list (pages/CompWaypoints.tsx) is server-rendered and seeds this from
 * the SSR data; the other pages are admin-only noindex shells and fetch.
 * Either way the draft is read only once the page has mounted: the server has
 * no storage, and a first client render that differed from the server's
 * markup would not hydrate.
 *
 * ## Leaving
 *
 * Going between the editor's own pages is not leaving it: nothing asks, and
 * the draft is simply there on the other side. Leaving the editor by a link
 * with unsaved edits asks first — "Discard changes" then forgets the draft,
 * "Keep editing" stays. Back is left to the browser (the overlays rule in
 * docs/interaction-guide.md retired the machinery that intercepted it), and Back means "not
 * now": the draft stays, and coming back to the waypoints finds it. A reload
 * finds it too.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import type { WaypointFileRecord } from "@glidecomp/engine";
import type { MapCamera } from "../../analysis/map-provider";
import { api } from "../../comp/api";
import { useInitialData } from "../lib/initial-data";
import { bareCompId, compUrlId, idFromSegment } from "../lib/slug";
import { useDraftEditor } from "../lib/draft-editor";
import { useLeave } from "../lib/leave";
import { useMounted } from "../lib/use-mounted";
import { useAdminView, useUser } from "../lib/user";
import type { CompWaypointsLoaderData } from "../loaders";
import { toast } from "../lib/toast";
import { fetchWithRetry } from "./types";
import { parseCoords } from "./route-editor";
import {
  freshDraft,
  startReview,
  waypointsDraft,
  waypointsModel,
  type WaypointsDraft,
} from "./waypoints-draft";
import { readJson } from "../lib/read-json";

export type WaypointsComp = CompWaypointsLoaderData["comp"];

/** The question asked before the waypoints editor is left with unsaved edits. */
export const WAYPOINTS_DISCARD = {
  title: "Discard changes?",
  message: "This page has unsaved changes. Leaving will discard them.",
};

/**
 * The last view of each comp's waypoints map (by bare comp id), so the map
 * opens where it was left when it is mounted again: coming back from Add
 * waypoint, or from a waypoint's page, which the map does not survive. (The
 * list and its full-size page are one map: pages/CompWaypoints.tsx.) A
 * module variable rather than storage: it only has to survive going between
 * the editor's pages, and Mapbox keeps its own last view across a reload.
 */
export const waypointCameras = new Map<string, MapCamera>();

export interface WaypointsEditor {
  /** The comp's id as the URL carries it (share key and all). */
  compId: string;
  /** The comp's bare id: the draft's key. */
  bareId: string;
  comp: WaypointsComp | null;
  /** The id this viewer's URLs carry, once the comp is known. */
  urlId: string;
  compName: string;
  loading: boolean;
  notFound: boolean;
  /**
   * The comp loaded and its waypoints did not, after retries. Never shown as
   * "no waypoints": an empty editor's Save would replace the real set.
   */
  loadError: boolean;
  /**
   * An organiser's draft has been read from storage (or found absent). Until
   * then `draft` is the saved set, and a page addressing a row that exists
   * only in the draft must wait rather than call it missing.
   */
  draftReady: boolean;
  /** The session is still being resolved. */
  userLoading: boolean;
  isAdmin: boolean;
  /** The set the server holds, verbatim. */
  saved: WaypointFileRecord[];
  /** The editor's working copy: the stored draft, or the saved set. */
  draft: WaypointsDraft;
  /** The working copy differs from the saved set. */
  dirty: boolean;
  /** The saved set changed after this draft was started (see resolveStoredDraft). */
  serverChanged: boolean;
  /** The browser is not storing the draft: a reload will lose it. */
  notKept: boolean;
  /** Change the draft; the change is in storage before this returns. */
  update: (change: (d: WaypointsDraft) => WaypointsDraft) => void;
  /**
   * Change the draft in storage only, for a page on its way out: it stays as
   * it is on screen until it has gone, rather than flash the state the change
   * leaves it in. The next page reads the change when it mounts.
   */
  updateOnLeave: (change: (d: WaypointsDraft) => WaypointsDraft) => void;
  /** Forget the draft: back to the saved set. */
  discard: () => void;
  /** The server now holds `records`: a new baseline, and no draft. */
  markSaved: (records: WaypointFileRecord[]) => void;
  /** A save is in flight (the kit form's `onPendingChange`). */
  setSaving: (saving: boolean) => void;
  /**
   * Leave this page for `fallback`: a real Back when a page of the editor
   * opened it, else a replace (lib/leave.ts).
   */
  leave: (fallback: string) => void;
}

/** Whether `url` is a page of this comp's waypoints editor. */
function inEditor(url: URL, bareId: string): boolean {
  const m = url.pathname.match(/^\/comp\/([^/]+)\/waypoints(?:\/|$)/);
  return !!m && bareCompId(idFromSegment(m[1])) === bareId;
}

export function useWaypointsEditor(): WaypointsEditor {
  const { compId: compParam } = useParams<{ compId: string }>();
  const compId = idFromSegment(compParam ?? "");
  const bareId = bareCompId(compId);
  const { user, loading: userLoading } = useUser();
  const leave = useLeave();
  const mounted = useMounted();

  // SSR seed — the list page only (null on a client boot, on an SPA
  // navigation, and on every other page of the editor, which fetch instead).
  // Seeding the same state the fetch would set makes the first client render
  // match the server markup exactly.
  const initial = useInitialData<CompWaypointsLoaderData>();
  const [comp, setComp] = useState<WaypointsComp | null>(initial?.comp ?? null);
  const [saved, setSaved] = useState<WaypointFileRecord[]>(() => initial?.waypoints ?? []);
  const [loading, setLoading] = useState(!initial);
  const [notFound, setNotFound] = useState(false);
  const [loadError, setLoadError] = useState(false);
  // The competition (by bare id) whose comp and waypoints are in state.
  const heldFor = useRef<string | null>(initial ? bareId : null);

  // Ask again when the signed-in user changes (a sign-in changes what the comp
  // says about the viewer: is_admin) — but not when the session first becomes
  // known on a cold load. The first request carried the session cookie, so
  // its answer was already this user's; asking again on `/me` fetched the comp
  // and its waypoints twice.
  const [sessionChanged, setSessionChanged] = useState(0);
  const knownUser = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (userLoading) return;
    const id = user?.id ?? null;
    if (knownUser.current !== undefined && knownUser.current !== id) {
      setSessionChanged((n) => n + 1);
    }
    knownUser.current = id;
  }, [userLoading, user?.id]);

  useEffect(() => {
    // Clear any previous verdict first. react-router keeps a page mounted
    // when only the id in the path changes, so a "not found" left over from
    // the old id would mask whatever the new one loads — and the 404 page's
    // own "did you mean" links point back at this very route.
    setNotFound(false);
    setLoadError(false);
    if (!compId) {
      setNotFound(true);
      return;
    }
    // Seeded from SSR — skip the fetch. The seed is retired on any client-side
    // navigation (see lib/initial-data.tsx), so a return visit fetches fresh.
    if (initial) return;
    let cancelled = false;
    void (async () => {
      // What is on screen stays until the new answer lands, while it is still
      // this competition's. The id in the path changes without the
      // competition changing: an organiser who opens a hidden comp by its
      // bare id is moved onto the keyed URL (lib/use-canonical-path.ts), and
      // the page asks again under it. A sign-in asks again too. Going back to
      // "loading" for either took the whole list off the screen for a moment,
      // and a press that began on a row ended on whatever slid under it.
      if (heldFor.current !== bareId) setLoading(true);
      try {
        // Both go through fetchWithRetry: a dropped comp GET used to leave
        // the page with no name, no waypoints and no admin controls (#481).
        const [compRes, wpRes] = await Promise.all([
          fetchWithRetry(() => api.api.comp[":comp_id"].$get({ param: { comp_id: compId } })),
          fetchWithRetry(() =>
            api.api.comp[":comp_id"].waypoints.$get({ param: { comp_id: compId } })
          ),
        ]);
        if (cancelled) return;
        if (!compRes.ok) {
          setNotFound(true);
          return;
        }
        // encodeComp is loosely typed, so read the fields we need via unknown.
        // The server already computes is_admin (super-admins included).
        const c = await readJson<WaypointsComp>(compRes);
        // A failure to ask is not an answer (#481): waypoints that did not
        // load are not "no waypoints", which would also drop a draft started
        // against the real ones and offer to save an empty set over them.
        if (!wpRes.ok) {
          setComp(c);
          setLoadError(true);
          return;
        }
        const wp = (await readJson<{ waypoints: WaypointFileRecord[] }>(wpRes))
          .waypoints;
        if (cancelled) return;
        setComp(c);
        setSaved(wp);
        heldFor.current = bareId;
      } catch {
        // Every retry was dropped. Say so, rather than render an empty list
        // that looks like a comp with no waypoints.
        if (!cancelled) setNotFound(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // `sessionChanged`: a different user (see above). `bareId` is derived
    // from `compId`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compId, sessionChanged, initial]);

  const isAdmin = useAdminView(!!comp?.is_admin);

  const fresh = useMemo(() => freshDraft(saved), [saved]);
  const editor = useDraftEditor({
    store: waypointsDraft,
    draftKey: [bareId],
    owner: user?.id ?? null,
    // Only an organiser has a draft, only once mounted (see the note above),
    // and only against waypoints that really loaded.
    enabled: mounted && isAdmin && !!comp && !loading && !loadError,
    fresh,
    model: waypointsModel,
    guard: { ...WAYPOINTS_DISCARD, isWithin: (url) => inEditor(url, bareId) },
  });

  return {
    compId,
    bareId,
    comp,
    urlId: comp ? compUrlId(comp, compId) : compId,
    compName: comp?.name ?? "",
    loading,
    notFound,
    loadError,
    draftReady: editor.ready,
    userLoading,
    isAdmin,
    saved,
    draft: editor.draft,
    dirty: editor.dirty,
    serverChanged: editor.serverChanged,
    notKept: editor.notKept,
    update: editor.update,
    updateOnLeave: editor.updateOnLeave,
    discard: () => editor.discard(),
    markSaved(records) {
      setSaved(records);
      editor.discard(freshDraft(records));
    },
    setSaving: editor.setSaving,
    leave,
  };
}

/**
 * Compare every waypoint's altitude with the terrain under it and open the
 * review on what it found — changing no altitude. Resolves true once the
 * review is in the draft; false (having said why) when there was nothing to
 * check or the terrain could not be read.
 */
export function useAltitudeCheck(editor: WaypointsEditor): {
  checking: boolean;
  run: () => Promise<boolean>;
} {
  const [checking, setChecking] = useState(false);
  return {
    checking,
    async run() {
      const targets = editor.draft.rows.flatMap((r) => {
        const c = parseCoords(r.coords);
        return c ? [{ id: r.id, lat: c.lat, lon: c.lon }] : [];
      });
      if (targets.length === 0) {
        toast.error("No waypoints have valid coordinates to check");
        return false;
      }
      setChecking(true);
      try {
        // Dynamic import: browser-only module, loaded on press.
        const { fetchElevations } = await import("../../analysis/elevation");
        const elevations = await fetchElevations(targets);
        const byId = new Map<number, number>();
        targets.forEach((t, i) => {
          const e = elevations[i];
          if (e !== null) byId.set(t.id, Math.round(e));
        });
        if (byId.size === 0) {
          toast.error("Could not read terrain elevations from Mapbox");
          return false;
        }
        // Keyed by row id, against the draft as it is NOW rather than the
        // rows the check started with. The check writes NO altitude: it
        // records what the terrain said, and the review presents the two
        // side by side.
        editor.update((d) => startReview(d, byId));
        return true;
      } catch {
        toast.error("Could not read terrain elevations from Mapbox");
        return false;
      } finally {
        setChecking(false);
      }
    },
  };
}
