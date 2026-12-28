/**
 * The competitions list on the home page.
 *
 * The home page is prerendered by Astro (static/src/pages/index.astro), but
 * which competitions are on changes by the day. So the built page carries a
 * sentence between two comments, and the server that sends the page puts the
 * list there instead: functions/index.ts in production, and the two local
 * servers through dev-routing.ts. The words are in the HTML that arrives, with
 * no script, and a page whose list could not be read is still a whole page:
 * it keeps the sentence and the link to every competition.
 *
 * Pure string work, like ssr-inject.ts, and with no engine import, because
 * vite.config.ts reaches this module through dev-routing.ts. The page's own
 * stylesheet styles the markup (`.comp-list` in index.astro).
 */
import type { CompListEntry } from "./react/comp/types";
import {
  formatTaskDateRange,
  scoringFormatLabel,
  sportLabel,
  todayInZone,
} from "./react/lib/format";
import { fetchWithRetry } from "./react/lib/retry";
import { compPath } from "./react/lib/slug";
import { escapeAttr, escapeHtml } from "./ssr-inject";

/** How many competitions the home page names. */
export const HOME_COMP_COUNT = 6;

/** The comments in index.astro that the list goes between. The map of one task
 * has a place of its own above it, in the hero (home-map.ts). */
export const HOME_COMPS_START = "<!--home-comps-->";
export const HOME_COMPS_END = "<!--/home-comps-->";
export const HOME_MAP_START = "<!--home-map-->";
export const HOME_MAP_END = "<!--/home-map-->";

/** The comment before the headline that a map, or the promise of one, turns
 * into HOME_MAP_COMING. */
export const HOME_MAP_GROUND = "<!--home-map-ground-->";
/** Lays the hero out for a map (the `.hero:has()` rules in index.astro), so the
 * headline does not move when the map arrives after it. */
export const HOME_MAP_COMING = `<div class="home-map-ground"></div>`;
/** Takes that back, where a map that was promised did not come. */
export const HOME_MAP_NONE = `<div class="home-map-none"></div>`;

/** The image of the tracks on that map, with `?map=`, `?winner=` and `?scheme=`:
 * functions/home-tracks.svg.ts. */
export const HOME_TRACKS_PATH = "/home-tracks.svg";

/** One row of the list, in the words it prints. */
export interface HomeComp {
  href: string;
  name: string;
  /** "Hang gliding · GAP" */
  facts: string;
  /** "5 Jan – 7 Jan 2026" */
  dates: string;
  /** Today is within its task dates. */
  current: boolean;
}

type ListedComp = Pick<
  CompListEntry,
  | "comp_id"
  | "name"
  | "category"
  | "scoring_format"
  | "test"
  | "first_task_date"
  | "last_task_date"
  | "timezone"
>;

/** Whether today, where the competition is flown, is within its task dates. */
function isCurrent(comp: ListedComp, now: Date): boolean {
  if (!comp.first_task_date || !comp.last_task_date) return false;
  let today: string;
  try {
    today = todayInZone(comp.timezone ?? "UTC", now);
  } catch {
    // A zone this runtime does not know.
    today = todayInZone("UTC", now);
  }
  return comp.first_task_date <= today && today <= comp.last_task_date;
}

/**
 * The competitions the home page shows: those being flown today, then the
 * rest in the order GET /api/comp gives, which is the order of the
 * competitions page (latest task first). A hidden competition is dropped here
 * even though the anonymous list never names one, because this page is public
 * and its list is cached.
 */
export function pickHomeComps(comps: readonly ListedComp[], now: Date): HomeComp[] {
  const rows = comps
    .filter((comp) => !comp.test)
    .map((comp) => ({
      href: compPath(comp.comp_id, comp.name),
      name: comp.name,
      facts: `${sportLabel(comp.category)} · ${scoringFormatLabel(comp.scoring_format)}`,
      dates:
        comp.first_task_date && comp.last_task_date
          ? formatTaskDateRange(comp.first_task_date, comp.last_task_date)
          : "No tasks yet",
      current: isCurrent(comp, now),
    }));
  return [...rows.filter((r) => r.current), ...rows.filter((r) => !r.current)].slice(
    0,
    HOME_COMP_COUNT
  );
}

/**
 * Ask for the list as a visitor who is signed out, whoever is reading: `f`
 * must send no cookie, or an organiser's hidden competitions come back.
 */
export async function loadHomeComps(
  f: (path: string) => Promise<Response>,
  now: Date = new Date()
): Promise<HomeComp[]> {
  const res = await fetchWithRetry(() => f("/api/comp"));
  if (!res.ok) throw new Error(`/api/comp -> ${res.status}`);
  const { comps } = (await res.json()) as { comps: ListedComp[] };
  return pickHomeComps(comps, now);
}

/** The list as HTML. Every name is an organiser's own text, so it is escaped. */
export function renderHomeComps(comps: readonly HomeComp[]): string {
  const rows = comps.map(
    (comp) =>
      `<li><a class="comp-row" href="${escapeAttr(comp.href)}">` +
      `<span class="comp-row-body">` +
      `<span class="comp-row-name">${escapeHtml(comp.name)}</span> ` +
      `<span class="comp-row-facts">${escapeHtml(comp.facts)}</span> ` +
      `<span class="comp-row-facts">${escapeHtml(comp.dates)}` +
      (comp.current ? ` <span class="comp-row-now">On now</span>` : "") +
      `</span></span>` +
      `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>` +
      `</a></li>`
  );
  // role="list": Safari drops a list's semantics when its bullets are off.
  return `<ul class="comp-list" role="list">${rows.join("")}</ul>`;
}

/**
 * The built page cut where the list goes: what comes before it, the sentence
 * the list replaces, and what follows. Null for a page without the comments.
 */
export function splitHomePage(
  html: string
): { before: string; placeholder: string; after: string } | null {
  const start = html.indexOf(HOME_COMPS_START);
  const end = html.indexOf(HOME_COMPS_END);
  if (start === -1 || end < start) return null;
  return {
    before: html.slice(0, start),
    placeholder: html.slice(start + HOME_COMPS_START.length, end),
    after: html.slice(end + HOME_COMPS_END.length),
  };
}

/** The list, or the page's own sentence when there is none to show. */
export function homeCompsOr(placeholder: string, comps: readonly HomeComp[] | null): string {
  return comps && comps.length > 0 ? renderHomeComps(comps) : placeholder;
}

/** What comes before the list, cut where the map goes: the headline, and the
 * rest of it. Null for a page with no place for a map. */
export function cutAtHomeMap(html: string): { headline: string; after: string } | null {
  const start = html.indexOf(HOME_MAP_START);
  const end = html.indexOf(HOME_MAP_END);
  if (start === -1 || end < start) return null;
  return { headline: html.slice(0, start), after: html.slice(end + HOME_MAP_END.length) };
}

/** The headline as a card over a map, which has to follow it. */
export function overHomeMap(headline: string): string {
  return headline.replace(HOME_MAP_GROUND, HOME_MAP_COMING);
}
