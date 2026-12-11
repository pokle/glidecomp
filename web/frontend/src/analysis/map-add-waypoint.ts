// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Adding a point on any map to a competition's waypoints.
 *
 * Every map has the point popup (a long press or a right-click,
 * `point-coordinates.ts`), and the 3D replay has one of its own
 * (`replay/point-popup.ts`). For an organiser, that popup also offers to add
 * the point as a waypoint, and this module decides what it offers:
 *
 * - On a map that belongs to a competition the reader manages: "Add waypoint
 *   to <that competition>", and "Add to another competition" when they manage
 *   more than one.
 * - On any other map (a personal track, the sample flights, a competition
 *   they do not manage): "Add waypoint to <it>" when they manage exactly one,
 *   or "Add waypoint to a competition", which opens a page listing the ones
 *   they manage (`pages/AddWaypointChooser.tsx`).
 * - Nothing at all for a reader who manages none, or is signed out.
 *
 * Every link ends on the comp's own Add waypoint page
 * (`/comp/:id/waypoints/new`), carrying the point and what the map said about
 * it, so the fields are filled exactly as Add from map fills them. That page
 * puts the waypoint in the waypoints draft and, when it was opened from a map
 * outside the waypoints editor (`from=map`), goes on to the waypoints list,
 * where Save is. Nothing is saved from the popup itself.
 *
 * One request answers both "who is this" and "what do they manage":
 * `GET /api/comp?admin=1` lists the comps the caller administers, and nothing
 * for a visitor who is signed out. It is asked the first time a popup opens,
 * not when the page loads, because most readers never open one.
 */

import type { MapPickDetails } from './map-provider';
import { formatCoords } from '../react/comp/route-editor';
import { bareCompId, compUrlId, compWaypointsNewPath } from '../react/lib/slug';

/** The page that lists the comps a reader manages, to add a point to one. */
export const ADD_WAYPOINT_CHOOSER_PATH = '/add-waypoint';

/** Where a map is, as the point popup needs to know it. */
export interface AddWaypointContext {
  /** The competition this map belongs to, as its URL carries it. */
  compId?: string | null;
  /**
   * The map is in the comp's own waypoints editor. Add then returns there
   * the way it came, rather than going on to the list.
   */
  inEditor?: boolean;
  /**
   * Follow a link inside the app without loading the page again (the SPA's
   * router). Absent on the analysis page and the replay, which are pages of
   * their own: there a link is a link.
   */
  navigate?: (href: string) => void;
}

/** One comp the reader manages, as `GET /api/comp?admin=1` lists it. */
export interface ManagedComp {
  comp_id: string;
  name: string;
  test: boolean;
  share_key?: string | null;
  close_date?: string | null;
  first_task_date?: string | null;
  last_task_date?: string | null;
}

/** A link the popup offers. */
export interface AddWaypointLink {
  label: string;
  href: string;
}

/**
 * The point and what the map said about it, as the query string of an Add
 * waypoint page (`comp/AddWaypointForm.tsx` reads it back). `from=map` asks
 * that page to go on to the waypoints list after Add.
 */
export function addWaypointSearch(
  lat: number,
  lon: number,
  details?: MapPickDetails,
  fromMap = false,
): string {
  const q = new URLSearchParams({ at: formatCoords(lat, lon) });
  if (details && Object.keys(details).length > 0) q.set('pick', JSON.stringify(details));
  if (fromMap) q.set('from', 'map');
  return `?${q.toString()}`;
}

/** The comp's own Add waypoint page for this point. */
export function compAddWaypointHref(
  comp: ManagedComp,
  lat: number,
  lon: number,
  details?: MapPickDetails,
  fromMap = true,
): string {
  return compWaypointsNewPath(
    compUrlId(comp, comp.comp_id),
    comp.name,
    addWaypointSearch(lat, lon, details, fromMap),
  );
}

/** The page listing the comps the reader manages, for this point. */
export function chooserHref(lat: number, lon: number, details?: MapPickDetails): string {
  return `${ADD_WAYPOINT_CHOOSER_PATH}${addWaypointSearch(lat, lon, details)}`;
}

/**
 * What the popup offers for a point, given where the map is and the comps
 * the reader manages. Empty when they manage none.
 */
export function addWaypointLinks(
  lat: number,
  lon: number,
  details: MapPickDetails | undefined,
  ctx: AddWaypointContext,
  comps: ManagedComp[],
): AddWaypointLink[] {
  if (comps.length === 0) return [];
  const here = ctx.compId
    ? comps.find((c) => bareCompId(c.comp_id) === bareCompId(ctx.compId!))
    : undefined;
  if (here) {
    const links: AddWaypointLink[] = [
      {
        label: `Add waypoint to ${here.name}`,
        href: compAddWaypointHref(here, lat, lon, details, !ctx.inEditor),
      },
    ];
    if (comps.length > 1) {
      links.push({ label: 'Add to another competition', href: chooserHref(lat, lon, details) });
    }
    return links;
  }
  if (comps.length === 1) {
    const [only] = comps;
    return [{ label: `Add waypoint to ${only.name}`, href: compAddWaypointHref(only, lat, lon, details) }];
  }
  return [{ label: 'Add waypoint to a competition', href: chooserHref(lat, lon, details) }];
}

/** How long one answer is used before asking again. */
const MANAGED_TTL_MS = 2 * 60 * 1000;

let managed: { at: number; comps: Promise<ManagedComp[] | null> } | null = null;

async function askManagedComps(): Promise<ManagedComp[] | null> {
  // Retried like every other read: a dropped request or a 5xx is not "you
  // manage nothing" (CLAUDE.md, "A failure to ask is not an answer").
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch('/api/comp?admin=1', { credentials: 'include' });
      if (res.status >= 500) throw new Error(`/api/comp responded ${res.status}`);
      if (!res.ok) return [];
      const body = (await res.json()) as { comps?: Array<ManagedComp & { is_admin?: boolean }> };
      return Array.isArray(body.comps) ? body.comps.filter((c) => c.is_admin) : [];
    } catch {
      if (attempt < 2) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  return null;
}

/**
 * The comps the reader manages, most recent first; an empty list when they
 * manage none or are signed out; null when the question went unanswered.
 * One request serves every popup on the page for a couple of minutes, and an
 * unanswered one is not kept, so the next popup asks again.
 */
export function managedComps(): Promise<ManagedComp[] | null> {
  const now = Date.now();
  if (managed && now - managed.at < MANAGED_TTL_MS) return managed.comps;
  const entry = { at: now, comps: askManagedComps() };
  managed = entry;
  void entry.comps.then((comps) => {
    if (comps === null && managed === entry) managed = null;
  });
  return entry.comps;
}

/** Forget the answer (tests, and a page that knows the list changed). */
export function forgetManagedComps(): void {
  managed = null;
}

/**
 * The popup's Add waypoint links as DOM, filled in once the reader's comps
 * are known. An empty element until then, and for good when there is nothing
 * to offer. A tap on a link never reaches the map, and inside the app it is
 * followed by the router so the page underneath keeps its place.
 */
export function createAddWaypointLinks(
  lat: number,
  lon: number,
  details: MapPickDetails | undefined,
  ctx: AddWaypointContext,
  comps: Promise<ManagedComp[] | null> = managedComps(),
  /** Called once the links are in, so a popup can place itself again. */
  onFilled?: () => void,
): HTMLElement {
  const box = document.createElement('div');
  box.className = 'point-add-waypoint';
  box.hidden = true;
  void comps.then((list) => {
    const links = list ? addWaypointLinks(lat, lon, details, ctx, list) : [];
    if (links.length === 0) return;
    for (const link of links) {
      const a = document.createElement('a');
      a.href = link.href;
      a.textContent = link.label;
      a.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!ctx.navigate) return;
        // A new tab or window is the browser's to open.
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        ctx.navigate(link.href);
      });
      box.appendChild(a);
    }
    box.hidden = false;
    onFilled?.();
  });
  return box;
}
