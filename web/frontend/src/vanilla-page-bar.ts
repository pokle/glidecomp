/**
 * Shared helpers for the vanilla pages' floating page bars (#869):
 * the analysis page (src/analysis/page-bar.ts) and the 3D replay
 * (src/replay/main.ts).
 *
 * Both bars use native `<details>` disclosure menus and the same DOM ids
 * (`bar-back`, `bar-trail`, `bar-here`, `bar-current`, `breadcrumbs`,
 * `[data-bar-elsewhere]`). Rendering goes through lit-html (src/render-html.ts)
 * so external competition/task/pilot names are never parsed as HTML.
 */
import { html, renderElement, renderInto } from './render-html';

/** A page above this one: its name in the bar and the menu, and its link. */
export type BarCrumb = { label: string; href: string };

/** The title menu's indent: 12 px, and 14 px more for each level down (the app's bar). */
export function barIndent(depth: number): string {
  return `padding-left:${12 + depth * 14}px`;
}

export interface BarTrailElements {
  back?: HTMLAnchorElement | null;
  trail?: HTMLElement | null;
  here?: HTMLElement | null;
  current?: HTMLElement | null;
  breadcrumbs?: HTMLElement | null;
  elsewhere?: Iterable<HTMLElement>;
}

/**
 * Draw the bar's links for the pages above this one: the back link, the
 * phone/desktop trail readout, the "You are here" menu list, hiding matching
 * "Elsewhere" entries, and the hidden breadcrumb `<nav>`.
 */
export function renderBarTrail(
  trail: readonly BarCrumb[],
  pageName: string,
  elements: BarTrailElements = {},
): void {
  if (trail.length === 0) return;

  const back =
    elements.back !== undefined
      ? elements.back
      : (document.getElementById('bar-back') as HTMLAnchorElement | null);
  const trailEl =
    elements.trail !== undefined ? elements.trail : document.getElementById('bar-trail');
  const here = elements.here !== undefined ? elements.here : document.getElementById('bar-here');
  const current =
    elements.current !== undefined ? elements.current : document.getElementById('bar-current');
  const crumbs =
    elements.breadcrumbs !== undefined
      ? elements.breadcrumbs
      : document.getElementById('breadcrumbs');
  const elsewhere =
    elements.elsewhere ?? document.querySelectorAll<HTMLElement>('[data-bar-elsewhere]');

  const parent = trail[trail.length - 1];
  if (back) {
    back.href = parent.href;
    back.setAttribute('aria-label', `Back to ${parent.label}`);
  }

  // A phone has room for the parent; a wider screen for the whole trail.
  const more = trail.length > 1 ? ` +${trail.length - 1} more` : '';
  if (trailEl) {
    renderInto(
      trailEl,
      html`<span class="sm:hidden">${parent.label}${more}</span><span class="max-sm:hidden">${trail
        .map((c) => c.label)
        .join(' › ')}</span>`,
    );
  }

  // "You are here": the trail, then this page, one level further in.
  if (here && current) {
    for (const li of Array.from(here.children)) if (li !== current) li.remove();
    for (const [i, c] of trail.entries()) {
      here.insertBefore(
        renderElement(
          html`<li><a href=${c.href} class="bar-row" style=${barIndent(i)}>${c.label}</a></li>`,
        ),
        current,
      );
    }
    current.querySelector<HTMLElement>('.bar-row')?.setAttribute('style', barIndent(trail.length));
  }

  // "Elsewhere" holds what the trail does not.
  for (const li of elsewhere) {
    li.hidden = trail.some((c) => c.href === li.dataset.barElsewhere);
  }

  // The same trail as real links with the menus closed.
  if (crumbs) {
    renderInto(
      crumbs,
      html`${trail.map((c) => html`<li><a href=${c.href} tabindex="-1">${c.label}</a></li>`)}
        <li><span aria-current="page" data-page-name>${pageName}</span></li>`,
    );
  }
}

export interface DisclosureMenuOptions {
  /** Close sibling menus when one opens. Defaults to `true`. */
  oneAtATime?: boolean;
}

export interface DisclosureMenuControls {
  close(menu: HTMLDetailsElement, refocus?: boolean): void;
  closeAll(): void;
}

/**
 * Add keyboard and pointer dismissal to native `<details>` disclosure menus:
 * Escape closes and refocuses the summary (stopping propagation so a map's own
 * Escape handler does not also fire), focus moving to another element closes
 * on the next tick, clicking outside closes, optionally one menu stays open at
 * a time, and bfcache `pageshow` restores them closed.
 */
export function setupDisclosureMenus(
  menus: readonly HTMLDetailsElement[],
  options: DisclosureMenuOptions = {},
): DisclosureMenuControls {
  const { oneAtATime = true } = options;

  const close = (menu: HTMLDetailsElement, refocus = false): void => {
    if (!menu.open) return;
    menu.open = false;
    if (refocus) menu.querySelector<HTMLElement>(':scope > summary')?.focus();
  };

  const closeAll = (): void => {
    for (const menu of menus) close(menu);
  };

  for (const menu of menus) {
    menu.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !menu.open) return;
      e.preventDefault();
      e.stopPropagation(); // the map's own Escape (leaving draw mode) is not for this key
      close(menu, true);
    });
    // focusout fires before the new element takes focus: look on the next tick.
    // A press on the panel's own padding moves focus to nothing, and must not
    // close the menu under the finger: only focus gone to another element counts.
    menu.addEventListener('focusout', () => {
      setTimeout(() => {
        const active = document.activeElement;
        if (active && active !== document.body && !menu.contains(active)) close(menu);
      }, 0);
    });
    if (oneAtATime) {
      menu.addEventListener('toggle', () => {
        if (menu.open) for (const other of menus) if (other !== menu) close(other);
      });
    }
  }

  // A click elsewhere closes a menu. A click, not a pointerdown, so a tap on
  // the map that closes the menu is not also read as the start of a drag.
  document.addEventListener('click', (e) => {
    for (const menu of menus) if (!menu.contains(e.target as Node)) close(menu);
  });

  // Back to a page the browser kept whole: its menus must not still be open.
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) closeAll();
  });

  return { close, closeAll };
}
