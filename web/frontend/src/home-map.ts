/**
 * The map on the home page: every track of every task of one competition, on
 * the pre-rendered map (docs/comp-map.md), with a link to the competition.
 *
 * It is put into the prerendered page as the page is sent, as the list of
 * competitions above it is (home-comps.ts): the band is between two comments
 * in static/src/pages/index.astro, where the built page has nothing. So it is
 * in the HTML with JavaScript off, it uses no map library, and a competition
 * with no painted picture leaves no gap.
 *
 * The tracks are an image of their own (`homeTracksSvg()`, served at
 * HOME_TRACKS_PATH). In the HTML they would be most of the page's weight, and
 * everything under the map would wait for them. As an image they are fetched
 * when the reader comes near.
 *
 * The page's own stylesheet styles the band (`.home-map` in index.astro).
 */
import { diagramTrackLatLon } from "@glidecomp/engine";
import { groundOf } from "@glidecomp/base-map/ground";
import { HOME_TRACKS_PATH } from "./home-comps";
import { flownTasks, TONES, type FlownTask } from "./comp-map/flown-tasks";
import { fitMap, mapStyle, pictureUrls, placeNames, placeStyle, project, type MapFit } from "./comp-map/layout";
import type { CompDetailData } from "./react/comp/types";
import { fetchWithRetry } from "./react/lib/retry";
import { compPath } from "./react/lib/slug";
import { escapeAttr, escapeHtml } from "./ssr-inject";

/** Corryong Cup 2026, in production. Its name is not what finds it: anybody
 * can give a competition that name. */
export const HOME_MAP_COMP_ID = "voqc";

export const SCHEMES = ["light", "dark"] as const;
export type Scheme = (typeof SCHEMES)[number];

/** `--map-1` to `--map-10` in comp-map.css, which an image cannot read.
 * home-map.test.ts holds them to it. */
export const TASK_COLOURS: Record<Scheme, readonly string[]> = {
  light: ["#005bbf", "#d33e25", "#6b1344", "#0f8d81", "#401298", "#8d44f9", "#704c86", "#753c05", "#a90959", "#6676b6"],
  dark: ["#5aa9ff", "#baff3f", "#f5642b", "#8ef9ff", "#40c59b", "#e8b616", "#b484bf", "#20f6a5", "#38d2f3", "#0ea053"],
};

const TOWNS_SHOWN = 7;

type Fetch = (path: string) => Promise<Response>;

interface Drawable {
  comp: CompDetailData;
  tasks: FlownTask[];
  fit: MapFit;
  /** The picture's name. */
  picture: string;
}

/**
 * The competition, if its map can be drawn; null when it cannot: it is gone or
 * hidden, nobody has flown, or its picture is not painted. `f` must send no
 * cookie, so that a hidden competition is not found for anybody.
 */
async function drawable(f: Fetch, compId: string): Promise<Drawable | null> {
  const res = await fetchWithRetry(() => f(`/api/comp/${encodeURIComponent(compId)}`));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`/api/comp/${compId} -> ${res.status}`);
  const comp = (await res.json()) as CompDetailData;
  if (comp.test) return null;
  const tasks = flownTasks(comp.tasks);
  const bounds = groundOf(tasks.map((t) => ({ turnpoints: t.route.turnpoints, reach: t.reach ?? null })));
  if (tasks.length === 0 || !bounds) return null;
  const fit = fitMap(comp.map, bounds);
  return fit.picture ? { comp, tasks, fit, picture: fit.picture.picture } : null;
}

// ── The band ────────────────────────────────────────────────────────────────

/** "both tasks", "all six tasks": small numbers in words, as prose has them. */
const WORDS = ["", "", "both", "all three", "all four", "all five", "all six", "all seven", "all eight", "all nine"];
const allOf = (n: number) => (n === 1 ? "the task" : `${WORDS[n] ?? `all ${n}`} tasks`);

/** The band as HTML, or "" when there is no map to show. Every name in it is
 * an organiser's own text, or OpenStreetMap's, so it is escaped. */
export async function loadHomeMap(f: Fetch, compId = HOME_MAP_COMP_ID): Promise<string> {
  const found = await drawable(f, compId);
  if (!found) return "";
  const { comp, tasks, fit, picture } = found;
  const { frame } = fit;
  const style = (of: Record<string, string>) =>
    escapeAttr(Object.entries(of).map(([k, v]) => `${k}:${v}`).join(";"));
  const { small, large } = pictureUrls(comp.comp_id, picture);
  const size = `width="${Math.round(frame.width)}" height="${Math.round(frame.height)}" alt="" loading="lazy" decoding="async"`;
  const tracks = SCHEMES.map(
    (scheme) =>
      `<img class="home-map-tracks home-map-${scheme}" src="${escapeAttr(`${HOME_TRACKS_PATH}?map=${picture}&scheme=${scheme}`)}" ${size}>`
  ).join("");
  const towns = placeNames(fit, fit.picture!.towns, { max: TOWNS_SHOWN })
    .map(
      (n) =>
        `<span class="map-name" aria-hidden="true" style="${style({ ...placeStyle(frame, n), transform: n.transform })}">${escapeHtml(n.text)}</span>`
    )
    .join("");
  const legend =
    tasks.length === 1
      ? ""
      : `<ul class="home-map-tasks" role="list">${tasks
          .map((t) => `<li><i style="background:${t.tone}" aria-hidden="true"></i>${escapeHtml(t.name)}</li>`)
          .join("")}</ul>`;
  const name = escapeHtml(comp.name);
  return (
    `<section class="home-map" id="map" aria-labelledby="home-map-title"><div class="container"><div class="comps-column">` +
    `<h2 id="home-map-title">Where everybody flew</h2>` +
    `<p class="home-map-words">Every track from ${allOf(tasks.length)} of ${name}` +
    `${tasks.length > 1 ? ", in the colour of its task" : ""}. Open the competition to look at one task.</p>` +
    `<div class="home-map-figure"><div class="map-box">` +
    `<div class="map-plane" role="img" aria-label="${escapeAttr(`Map of the tracks flown at ${comp.name}.`)}" style="${style(mapStyle(fit, 14))}">` +
    `<picture><source media="(max-width: 640px)" srcset="${escapeAttr(small)}">` +
    `<img class="map-picture" src="${escapeAttr(large)}" ${size}></picture>` +
    `${tracks}${towns}</div>` +
    `<a class="home-map-credit" href="/about#map-data">© OpenStreetMap and others</a>` +
    `</div>${legend}` +
    `<a class="stage-link" href="${escapeAttr(compPath(comp.comp_id, comp.name))}">See ${name} <span aria-hidden="true">→</span></a>` +
    `</div></div></div></section>`
  );
}

// ── The tracks ──────────────────────────────────────────────────────────────

/** A path through these places in whole steps, each from the one before: the
 * shortest way to write one. A frame unit is less than a pixel on every
 * screen this map is shown on. */
function shortPath({ frame }: MapFit, places: Array<readonly [lat: number, lon: number]>): string {
  let d = "";
  let last: { x: number; y: number } | null = null;
  for (const [lat, lon] of places) {
    const p = project(frame, lat, lon);
    const at = { x: Math.round(p.x), y: Math.round(p.y) };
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
 * Every track as an SVG image that lies on the picture `map` exactly. Null
 * when that is not the picture the competition has now. A task that will not
 * load is an error, never a map without it.
 */
export async function homeTracksSvg(
  f: Fetch,
  { map, scheme, compId = HOME_MAP_COMP_ID }: { map: string; scheme: Scheme; compId?: string }
): Promise<string | null> {
  const found = await drawable(f, compId);
  if (!found || found.picture !== map) return null;
  const { comp, tasks, fit } = found;
  const drawn = await Promise.all(
    tasks.map(async (task) => {
      const res = await fetchWithRetry(() =>
        f(`/api/comp/${comp.comp_id}/task/${encodeURIComponent(task.task_id)}/diagram-tracks?detail=overview`)
      );
      // The answer that a task has nothing to draw.
      if (res.status === 404) return "";
      if (!res.ok) throw new Error(`diagram-tracks ${task.task_id} -> ${res.status}`);
      const { grid_m, tracks } = (await res.json()) as { grid_m: number; tracks: Array<{ steps: number[] }> };
      const takeoff = task.route.turnpoints[0].waypoint;
      const d = tracks.map((t) => shortPath(fit, diagramTrackLatLon(t.steps, grid_m, takeoff))).join("");
      return `<path vector-effect="non-scaling-stroke" stroke="${TASK_COLOURS[scheme][task.toneIndex % TONES]}" d="${d}"/>`;
    })
  );
  const { width, height } = fit.frame;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" ` +
    `fill="none" stroke-width="1.25" stroke-opacity=".75" stroke-linejoin="round" stroke-linecap="round">` +
    `${drawn.join("")}</svg>`
  );
}

/** The image as a response, from the query string of its address. */
export async function homeTracksResponse(f: Fetch, query: URLSearchParams, compId?: string): Promise<Response> {
  const map = query.get("map") ?? "";
  const scheme = SCHEMES.find((s) => s === query.get("scheme"));
  const no = (status: number) =>
    new Response("No such map\n", { status, headers: { "Cache-Control": "no-store" } });
  if (!scheme || !/^[0-9a-f]+$/.test(map)) return no(404);
  try {
    const svg = await homeTracksSvg(f, { map, scheme, compId });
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
