/**
 * The analysis page's bar (#869), and the 3D replay's: the app's three slots
 * (react/rac/page-bar.tsx) in plain markup, analysis.html `#page-bar`.
 *
 *   leading   Back to the page above: a pilot's report card, a task, or
 *             My Flights
 *   centre    the page's name over a menu of where this page is: "Climbs
 *             and glides" for one track, "All tracks" for several (setPageMode)
 *   trailing  Analysis (the side panel), then ⋯ for the page's actions
 *
 * Both menus are native `<details>`, so they open with no script and every
 * link in them is in the markup. This adds what a disclosure does not do by
 * itself, as the content pages' bar does in public/site-header.js: Escape
 * closes it and gives focus back to its control; a click elsewhere or focus
 * going elsewhere closes it; one is open at a time. A row of ⋯ closes ⋯ when
 * it is used.
 */
import { compPath, pilotPath, taskPath } from '../react/lib/slug';
import {
  renderBarTrail,
  setupDisclosureMenus,
  type BarCrumb,
} from '../vanilla-page-bar';

export type { BarCrumb };

export const MY_FLIGHTS: BarCrumb = { label: 'My Flights', href: '/u/me' };

/**
 * The trail of a competition task's map: Competitions › comp › task, and the
 * pilot when the page shows one pilot's track (the report card's link).
 * Names arrive late, so each takes a generic fallback; the links work either
 * way, and a fallback names nothing a hidden competition would want kept.
 */
export function compTrail(
  compId: string,
  compName: string | null,
  taskId: string,
  taskName: string | null,
  pilot?: { id: string; name: string | null },
): BarCrumb[] {
  const trail: BarCrumb[] = [
    { label: 'Competitions', href: '/comp' },
    { label: compName || 'Competition', href: compPath(compId, compName) },
    { label: taskName || 'Task', href: taskPath(compId, compName, taskId, taskName) },
  ];
  if (pilot) {
    trail.push({
      label: pilot.name || 'Pilot',
      href: pilotPath(compId, compName, taskId, taskName, pilot.id, pilot.name),
    });
  }
  return trail;
}

/** An element of the page by id, or null when the page has none. */
// Unconstrained: the Workers types loaded beside the DOM's give
// HTMLSelectElement a remove() that no longer matches HTMLElement's.
export const byId = <T = HTMLElement>(id: string): T | null =>
  document.getElementById(id) as T | null;

/**
 * What the page is called, by what it shows (owner decision, #869). One
 * track: its climbs, glides and sinks, and the panel button opens those lists.
 * Several (a task's whole field): the tracks on one map, and the panel button
 * opens the score table. The ⋯ rows that open the page use the same names
 * (TaskDetail.tsx, PilotScoreDetail.tsx), so the row tapped and the title
 * landed on agree.
 */
export type PageMode = 'one' | 'field';
const PAGE_NAMES: Record<PageMode, { title: string; panel: string }> = {
  one: { title: 'Climbs and glides', panel: 'Lists' },
  field: { title: 'All tracks', panel: 'Scores' },
};
let pageName = PAGE_NAMES.one.title;
/** The trail last drawn, so a change of name can redraw it. */
let lastTrail: BarCrumb[] = [];

/**
 * Name a page that is not the analysis page, for the hidden breadcrumb the
 * trail draws (the 3D replay). Its markup names it everywhere else.
 */
export function setPageName(name: string): void {
  pageName = name;
}

/** Name the page for what it shows: the title, its <h1>, the tab, the panel button. */
export function setPageMode(mode: PageMode): void {
  const { title, panel } = PAGE_NAMES[mode];
  pageName = title;
  for (const el of document.querySelectorAll<HTMLElement>('[data-page-name]')) el.textContent = title;
  // The hidden breadcrumb and the title menu are drawn with the trail.
  if (lastTrail.length > 0) setTrail(lastTrail);
  byId('bar-title')?.setAttribute('aria-label', `${title}: go to another page`);
  const panelLabel = byId('analysis-toggle-label');
  if (panelLabel) panelLabel.textContent = panel;
  for (const icon of document.querySelectorAll<SVGElement>('[data-panel-icon]')) {
    icon.toggleAttribute('hidden', icon.dataset.panelIcon !== mode);
  }
  document.title = `GlideComp - ${title}`;
}

/** Draw the bar's links for the pages above this one. */
export function setTrail(trail: BarCrumb[]): void {
  if (trail.length === 0) return;
  lastTrail = trail;
  renderBarTrail(trail, pageName);
}

/** A toggle row of ⋯: its tick shows while the thing it names is on. */
export function setPressed(el: HTMLElement | null, on: boolean): void {
  el?.setAttribute('aria-pressed', String(on));
}

/** Throb a control once, to say something arrived behind it. */
export function pulse(el: HTMLElement | null): void {
  if (!el) return;
  el.classList.remove('pulse-attention');
  void el.offsetWidth; // restart the animation
  el.classList.add('pulse-attention');
  el.addEventListener('animationend', () => el.classList.remove('pulse-attention'), { once: true });
}

/**
 * Keep the bar clear of the side panel. On a wide screen the panel sits
 * beside the map, so the bar's right edge follows the panel's left edge and
 * ⋯ is never under it. On a phone the open panel covers the map, the bar
 * with it, and has its own close button.
 */
export function followPanel(panelWidth: string, open: boolean): void {
  const bar = byId('page-bar');
  if (bar) bar.style.right = open && window.innerWidth >= 768 ? panelWidth : '0px';
  byId('analysis-toggle')?.setAttribute('aria-expanded', String(open));
}

export interface BarMenus {
  /** Open ⋯ and put focus on its first row. */
  openMore(): void;
  /** ⌘K: open ⋯, or close it if it is open. */
  toggleMore(): void;
  closeAll(): void;
}

export function setupBarMenus(): BarMenus {
  const menus = Array.from(document.querySelectorAll<HTMLDetailsElement>('[data-bar-menu]'));
  const more = byId<HTMLDetailsElement>('bar-more');
  const { close, closeAll } = setupDisclosureMenus(menus);

  // A row of ⋯ that does something closes ⋯; "Samples…" only opens in place.
  more?.addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest('button, a');
    if (row && more.contains(row)) close(more);
  });

  const openMore = (): void => {
    if (!more) return;
    more.open = true;
    // Focusable at once because the bar's menus do not animate open
    // (analysis.css, `details:not([data-bar-menu])`).
    more.querySelector<HTMLElement>('#bar-more-panel button:not([hidden]), #bar-more-panel a')?.focus();
  };

  return {
    openMore,
    toggleMore() {
      if (more?.open) close(more, true);
      else openMore();
    },
    closeAll,
  };
}
