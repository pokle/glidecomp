/**
 * The map on the home page: one task of one competition on the pre-rendered
 * map (docs/comp-map.md), with its route, every track flown on it and the
 * winner's picked out, and a link to the task.
 *
 * It is the ground the headline's card stands on. It is put into the
 * prerendered page as the page is sent, as the list of competitions under it is
 * (home-comps.ts): it goes between two comments in
 * static/src/pages/index.astro, after the headline, where the built page has
 * nothing. So it is in the HTML with JavaScript off, it uses no map library,
 * and with no painted picture the headline stands on the page by itself.
 *
 * The tracks are an image of their own (`homeTracksSvg()`, served at
 * HOME_TRACKS_PATH). In the HTML everything under the map would wait for them.
 *
 * The page's own stylesheet styles it, and places the picture clear of the
 * card (`.home-map` in index.astro).
 */
import { calculateOptimizedTaskLine, diagramTrackLatLon, type XCTask } from "@glidecomp/engine";
import { groundOf } from "@glidecomp/base-map/ground";
import { HOME_TRACKS_PATH } from "./home-comps";
import { MAP_COLOURS, type MapColours } from "./comp-map/colours";
import {
  fitMap,
  isCloseView,
  linePath,
  mapStyle,
  pictureUrls,
  placeNames,
  placeStyle,
  project,
  type MapFit,
  type MapName,
} from "./comp-map/layout";
import type { CompDetailData, TaskScoreData, TaskSummary } from "./react/comp/types";
import { formatDuration, formatTaskDate } from "./react/lib/format";
import { fetchWithRetry } from "./react/lib/retry";
import { taskPath } from "./react/lib/slug";
import { escapeAttr, escapeHtml } from "./ssr-inject";

/** Corryong Cup 2026, in production. Its name is not what finds it: anybody
 * can give a competition that name. */
export const HOME_MAP_COMP_ID = "voqc";

export const SCHEMES = ["light", "dark"] as const;
export type Scheme = (typeof SCHEMES)[number];

const trackColours = ({ track, ink, halo }: MapColours) => ({ winner: track, others: ink, halo });
export const TRACK_COLOURS: Record<Scheme, { winner: string; others: string; halo: string }> = {
  light: trackColours(MAP_COLOURS.light),
  dark: trackColours(MAP_COLOURS.dark),
};

const TOWNS_SHOWN = 4;

type Fetch = (path: string) => Promise<Response>;

interface Drawable {
  comp: CompDetailData;
  task: TaskSummary & { route: XCTask };
  fit: MapFit;
  /** The picture's name. */
  picture: string;
}

/**
 * The competition's first task with tracks, if its map can be drawn; null when
 * it cannot: the competition is gone or hidden, nobody has flown, or its
 * picture is not painted. Only a task of one class, which has one winner. `f`
 * must send no cookie, so that a hidden competition is not found for anybody.
 */
async function drawable(f: Fetch, compId: string): Promise<Drawable | null> {
  const res = await fetchWithRetry(() => f(`/api/comp/${encodeURIComponent(compId)}`));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`/api/comp/${compId} -> ${res.status}`);
  const comp = (await res.json()) as CompDetailData;
  if (comp.test) return null;
  const task = comp.tasks.find(
    (t): t is Drawable["task"] =>
      !!t.route && t.route.turnpoints.length > 0 && !t.cancelled && t.has_tracks !== false && t.pilot_classes.length === 1
  );
  const bounds = task && groundOf([{ turnpoints: task.route.turnpoints, reach: task.reach ?? null }]);
  if (!bounds) return null;
  const fit = fitMap(comp.map, bounds);
  return fit.picture ? { comp, task, fit, picture: fit.picture.picture } : null;
}

const taskApi = (comp: CompDetailData, task: TaskSummary) =>
  `/api/comp/${encodeURIComponent(comp.comp_id)}/task/${encodeURIComponent(task.task_id)}`;

// ── The map and its caption ─────────────────────────────────────────────────

/** The route as the app draws it (react/comp/RouteLines.tsx), but dashed: the
 * tracks are what this map is about, and they are along it. */
function routeSvg({ frame }: MapFit, route: XCTask): string {
  const n = (v: number) => Math.round(v * 10) / 10;
  const at = route.turnpoints.map((tp) => ({ ...project(frame, tp.waypoint.lat, tp.waypoint.lon), r: tp.radius / frame.metresPerUnit }));
  const line =
    at.length > 1 ? linePath(frame, calculateOptimizedTaskLine(route).map((p) => [p.lat, p.lon] as const)) : "";
  return (
    `<svg class="map-lines" aria-hidden="true" viewBox="0 0 ${frame.width} ${frame.height}" preserveAspectRatio="none" stroke="var(--map-ink)">` +
    at.map((p) => `<circle cx="${n(p.x)}" cy="${n(p.y)}" r="${n(p.r)}" stroke-width="1.25" stroke-opacity=".7" fill="var(--map-ink)" fill-opacity=".05"/>`).join("") +
    (line ? `<path d="${line}" stroke-width="1.5" stroke-dasharray="5 4"/>` : "") +
    at.map((p) => `<path d="M${n(p.x)} ${n(p.y)}h0" stroke-width="5"/>`).join("") +
    `</svg>`
  );
}

/** The map and its caption as HTML, or "" when there is no map to show. Every
 * name in it is somebody's own text, or OpenStreetMap's, so it is escaped. No
 * pilot is named: the home page names none in its screenshots either. */
export async function loadHomeMap(f: Fetch, compId = HOME_MAP_COMP_ID): Promise<string> {
  const found = await drawable(f, compId);
  if (!found) return "";
  const { comp, task, fit, picture } = found;
  const res = await fetchWithRetry(() => f(`${taskApi(comp, task)}/score`));
  if (!res.ok) throw new Error(`score ${task.task_id} -> ${res.status}`);
  const { class_scores } = (await res.json()) as TaskScoreData;
  const pilots = class_scores[0]?.pilots ?? [];
  const winner = pilots.find((p) => p.rank === 1);
  if (!winner) return "";

  const { frame } = fit;
  const style = (of: Record<string, string>) =>
    escapeAttr(Object.entries(of).map(([k, v]) => `${k}:${v}`).join(";"));
  const urls = pictureUrls(comp.comp_id, picture);
  const size = `width="${Math.round(frame.width)}" height="${Math.round(frame.height)}" alt="" decoding="async"`;
  // Lazy though they are on screen at once: it is what keeps a browser from
  // fetching the tracks of the theme that is not shown.
  const tracks = SCHEMES.map((scheme) => {
    const src = `${HOME_TRACKS_PATH}?map=${picture}&winner=${encodeURIComponent(winner.comp_pilot_id)}&scheme=${scheme}`;
    return `<img class="home-map-tracks home-map-${scheme}" src="${escapeAttr(src)}" ${size} loading="lazy">`;
  }).join("");

  // Where it began and ended, not the turnpoints' codes: a visitor here has
  // not flown this task.
  const { turnpoints } = task.route;
  const spot = (name: string, { waypoint: w }: XCTask["turnpoints"][number]) => ({ name, ...project(frame, w.lat, w.lon) });
  const ends = [
    spot("Start", turnpoints.find((tp) => tp.type === "SSS") ?? turnpoints[0]),
    spot("Goal", turnpoints[turnpoints.length - 1]),
  ];
  const taken: Parameters<typeof placeNames>[2] = { avoid: ends, taken: [] };
  const letters = (names: MapName[], as: string) =>
    names
      .map(
        (n) =>
          `<span class="map-name ${as}" aria-hidden="true" style="${style({ ...placeStyle(frame, n), transform: n.transform })}">${escapeHtml(n.text)}</span>`
      )
      .join("");
  const points = letters(placeNames(fit, ends, taken), "home-map-point");
  const towns = letters(placeNames(fit, fit.picture!.towns, { ...taken, max: TOWNS_SHOWN }), "home-map-town");

  const name = escapeHtml(task.name);
  const others = pilots.length - 1;
  const time = winner.made_goal && winner.speed_section_time !== null ? ` The winner took ${formatDuration(winner.speed_section_time)}.` : "";
  const day = formatTaskDate(task.task_date, { day: "numeric", month: "long" }).replace(" ", "\u00a0");
  const key = (line: string, text: string) => `<li><i class="home-map-${line}" aria-hidden="true"></i>${text}</li>`;
  return (
    `<section class="home-map" id="map" aria-labelledby="home-map-title"><div class="home-map-caption">` +
    `<h2 id="home-map-title">How the winner flew it</h2>` +
    `<p class="home-map-words">${name} of ${escapeHtml(comp.name)}, on ${escapeHtml(day)}.${time}</p>` +
    `<ul class="home-map-key" role="list">` +
    key("winner", "Winner") +
    (others > 0 ? key("others", others === 1 ? "The other pilot" : `The other ${others} pilots`) : "") +
    key("route", "The route") +
    `</ul>` +
    `<a class="stage-link" href="${escapeAttr(taskPath(comp.comp_id, comp.name, task.task_id, task.name))}">See ${name} <span aria-hidden="true">→</span></a>` +
    `</div><div class="map-box">` +
    `<div class="map-plane" role="img" aria-label="${escapeAttr(`Map of ${task.name}: its route and every track, with the winner’s picked out.`)}" style="${style(mapStyle(fit, 14))}">` +
    `<picture>${isCloseView(fit) ? "" : `<source media="(max-width: 640px)" srcset="${escapeAttr(urls.small)}">`}` +
    `<img class="map-picture" src="${escapeAttr(urls.large)}" ${size}></picture>` +
    `${routeSvg(fit, task.route)}${tracks}${towns}${points}</div></div>` +
    `<a class="home-map-credit" href="/about#map-data">© OpenStreetMap and others</a></section>`
  );
}

// ── The tracks ──────────────────────────────────────────────────────────────

/** Steps to a frame unit: a quarter of one is less than a pixel on every
 * screen this map is shown on. */
const FINE = 4;

/** A path through these places in whole steps, each from the one before: the
 * shortest way to write one. */
function shortPath({ frame }: MapFit, places: Array<readonly [lat: number, lon: number]>): string {
  let d = "";
  let last: { x: number; y: number } | null = null;
  for (const [lat, lon] of places) {
    const p = project(frame, lat, lon);
    const at = { x: Math.round(p.x * FINE), y: Math.round(p.y * FINE) };
    if (!last) d = `M${at.x} ${at.y}l`;
    else if (at.x !== last.x || at.y !== last.y) {
      const dx = at.x - last.x;
      const dy = at.y - last.y;
      d += `${d.endsWith("l") || dx < 0 ? "" : " "}${dx}${dy < 0 ? "" : " "}${dy}`;
    }
    last = at;
  }
  // Nowhere to go from the first place: a dot, by its round cap.
  return d.endsWith("l") ? `${d.slice(0, -1)}h0` : d;
}

/**
 * Every track as an SVG image that lies on the picture `map` exactly, the
 * winner's on top. Null when that is not the picture the competition has now,
 * or the winner has no track: never a map with nobody picked out.
 */
export async function homeTracksSvg(
  f: Fetch,
  { map, winner, scheme, compId = HOME_MAP_COMP_ID }: { map: string; winner: string; scheme: Scheme; compId?: string }
): Promise<string | null> {
  const found = await drawable(f, compId);
  if (!found || found.picture !== map) return null;
  const { comp, task, fit } = found;
  const res = await fetchWithRetry(() => f(`${taskApi(comp, task)}/diagram-tracks?detail=overview`));
  // The answer that a task has nothing to draw.
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`diagram-tracks ${task.task_id} -> ${res.status}`);
  const { grid_m, tracks } = (await res.json()) as { grid_m: number; tracks: Array<{ id: string; steps: number[] }> };
  const takeoff = task.route.turnpoints[0].waypoint;
  const draw = (t: { steps: number[] }) => shortPath(fit, diagramTrackLatLon(t.steps, grid_m, takeoff));
  const won = tracks.find((t) => t.id === winner);
  if (!won) return null;
  const first = draw(won);
  const line = (d: string, stroke: string, width: number, opacity = "") =>
    `<path vector-effect="non-scaling-stroke" stroke="${stroke}" stroke-width="${width}"${opacity} d="${d}"/>`;
  const colour = TRACK_COLOURS[scheme];
  const { width, height } = fit.frame;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width * FINE} ${height * FINE}" preserveAspectRatio="none" ` +
    `fill="none" stroke-linejoin="round" stroke-linecap="round">` +
    tracks.filter((t) => t !== won).map((t) => line(draw(t), colour.others, 1, ` stroke-opacity=".4"`)).join("") +
    line(first, colour.halo, 5) +
    line(first, colour.winner, 2.5) +
    `</svg>`
  );
}

/** The image as a response, from the query string of its address. */
export async function homeTracksResponse(f: Fetch, query: URLSearchParams, compId?: string): Promise<Response> {
  const map = query.get("map") ?? "";
  const winner = query.get("winner") ?? "";
  const scheme = SCHEMES.find((s) => s === query.get("scheme"));
  const no = (status: number) =>
    new Response("No such map\n", { status, headers: { "Cache-Control": "no-store" } });
  if (!scheme || !winner || !/^[0-9a-f]+$/.test(map)) return no(404);
  try {
    const svg = await homeTracksSvg(f, { map, winner, scheme, compId });
    if (svg === null) return no(404);
    return new Response(svg, {
      headers: { "Content-Type": "image/svg+xml", "Cache-Control": `public, max-age=${TRACKS_SECONDS}` },
    });
  } catch (err) {
    console.error("home page tracks:", err);
    return no(502);
  }
}

/** A track can be replaced, and a competition can be hidden. */
const TRACKS_SECONDS = 600;
