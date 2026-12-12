// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

import "../replay.css";

/**
 * Entry point for the standalone /replay flight-replay page.
 * Wires the Three.js ReplayViewer to the DOM chrome (timeline scrubber,
 * play/pause, colour modes, vertical exaggeration, pilot legend, scale bar,
 * compass, rank badges, metrics callout). No authentication, no framework —
 * just the viewer.
 */

import {
  METRIC_AVG_SECONDS,
  ReplayViewer,
  type ColorMode,
  type PilotScreenSample,
} from './replay-viewer';
import { config } from '../analysis/config';
import {
  formatAltitude,
  formatClimbRate,
  formatDistance,
  formatSpeed,
  onUnitsChanged,
  type UnitPreferences,
} from '../analysis/units-browser';
import { MAP_STYLES, DEFAULT_MAP_STYLE } from './map-styles';
import { GLIDE_HI, GLIDE_LO, SPEED_MAX, SPEED_MIN, VARIO_MAX } from './flight-scene';
import { GaggleUI } from './gaggle-ui';
import { signedFigure } from './readout';
import { parseThermalParam } from './thermal-link';
import {
  applyPublishedScores,
  fetchPublishedScores,
  legendOrder,
  resultLabel,
  type PublishedScores,
  type ScoringFormat,
} from './published-scores';
import type { GaggleResult } from './gaggles';
import { requiredGlideToTarget, type TrackManifest, type ThermalShapeSummary } from '@glidecomp/engine';
import { installStaleDeployReload } from '../react/lib/stale-deploy';
import { html, renderElement, renderInto } from '../render-html';
import { installDefaultTrustedTypesPolicy } from '../trusted-types';
import { compPath, taskPath } from '../react/lib/slug';

// Before anything can create a map: Mapbox GL's own HTML and worker URL go
// through the default Trusted Types policy (src/trusted-types.ts).
installDefaultTrustedTypesPolicy();

// A tab that outlived a deploy asks for chunks that no longer exist (the map
// and terrain code load on demand): reload it onto the new deploy, once.
installStaleDeployReload();

/**
 * The replay data now comes from the competition-api Worker as a single packed
 * bundle. By default we show the seeded public sample competition (resolved by
 * name server-side, so no environment-specific id is needed); `?comp=&task=`
 * points the same viewer at any competition task the user may view.
 */
function bundleUrl(): string {
  const ref = taskRefFromUrl();
  return ref
    ? `/api/comp/${encodeURIComponent(ref.comp)}/task/${encodeURIComponent(ref.task)}/3dvis`
    : '/api/comp/sample-3dvis';
}

/** The task the URL names (`?comp=&task=`), or null for the sample. */
function taskRefFromUrl(): { comp: string; task: string } | null {
  const q = new URLSearchParams(location.search);
  const comp = q.get('comp');
  const task = q.get('task');
  return comp && task ? { comp, task } : null;
}

/**
 * The reconstructed thermal shapes for this task, from the stored
 * task-analysis report — the same single source of truth the analysis page
 * renders, so the replay can never disagree with it about where a thermal
 * was. Multi-class tasks answer with one report per class; the largest class
 * carries the field the bundle mostly shows.
 *
 * The shapes have their own route, `…/analysis/thermals`, so the replay no
 * longer downloads the rest of the report (about three quarters of it was
 * the shapes anyway). Where that route answers 404, the Worker predates it,
 * and the shapes are read from the report itself as before.
 *
 * The store is stale-first and never computes on the request path: a cold
 * task answers `pending` while a background compute runs, so retry a few
 * times before giving up. Null = nothing to draw (sample mode, no report,
 * or a pre-v20 report still revalidating) — the Thermals section stays
 * hidden and the replay is exactly what it was before this feature.
 */
async function fetchThermalShapes(): Promise<ThermalShapeSummary[] | null> {
  const ref = taskRefFromUrl();
  if (!ref) return null;
  const base = `/api/comp/${encodeURIComponent(ref.comp)}/task/${encodeURIComponent(ref.task)}/analysis`;
  let url = `${base}/thermals`;
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const res = await fetch(url, { credentials: 'include' });
      if (res.status === 404 && url !== base) {
        url = base; // a Worker from before the thermals route
        continue;
      }
      if (!res.ok) return null;
      const data = (await res.json()) as {
        pending: boolean;
        classes: Array<
          // `…/analysis/thermals`
          | { pilot_count: number; thermals: { shapes: ThermalShapeSummary[] } | null }
          // `…/analysis`, from a Worker before the split
          | { report: { pilots: unknown[]; thermals?: { shapes: ThermalShapeSummary[] } } }
        >;
      };
      if (!data.pending) {
        const classes = data.classes.map((c) =>
          'report' in c
            ? { pilots: c.report.pilots.length, shapes: c.report.thermals?.shapes }
            : { pilots: c.pilot_count, shapes: c.thermals?.shapes },
        );
        const biggest = classes.sort((a, b) => b.pilots - a.pilots)[0];
        return biggest?.shapes ?? null;
      }
    } catch {
      return null; // network trouble: the overlay is optional, never retry-storm
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  return null;
}

/** A page above this one: its name in the bar and the menu, and its link. */
type BarCrumb = { label: string; href: string };

/** The title-menu indent: 12 px, and 14 px more for each level down (the app's bar). */
const barIndent = (depth: number): string => `padding-left:${12 + depth * 14}px`;

/**
 * Draw the page bar's links (#869) for the pages above this one. The markup
 * holds the sample's trail (Home), so this only runs for a real task.
 */
function renderPageBar(trail: BarCrumb[]): void {
  const parent = trail[trail.length - 1];
  const back = $<HTMLAnchorElement>('barBack');
  back.href = parent.href;
  back.setAttribute('aria-label', `Back to ${parent.label}`);

  // A phone has room for the parent; a wider screen for the whole trail.
  const more = trail.length > 1 ? ` +${trail.length - 1} more` : '';
  renderInto(
    $('barTrail'),
    html`<span class="sm:hidden">${parent.label}${more}</span><span class="max-sm:hidden">${trail
      .map((c) => c.label)
      .join(' › ')}</span>`,
  );

  // "You are here": the trail, then this page, one level further in.
  const here = $('barHere');
  const current = $('barCurrent');
  for (const li of Array.from(here.children)) if (li !== current) li.remove();
  for (const [i, c] of trail.entries()) {
    here.insertBefore(
      renderElement(html`<li><a href=${c.href} class="bar-row" style=${barIndent(i)}>${c.label}</a></li>`),
      current,
    );
  }
  current.querySelector<HTMLElement>('.bar-row')?.setAttribute('style', barIndent(trail.length));
  // "Elsewhere" holds what the trail does not.
  $('barElsewhereComps').hidden = trail.some((c) => c.href === '/comp');

  // The same trail as real links with the menu closed.
  renderInto(
    $('crumbs'),
    html`${trail.map((c) => html`<li><a href=${c.href} tabindex="-1">${c.label}</a></li>`)}
      <li><span aria-current="page">3D replay</span></li>`,
  );
}

/**
 * The page bar's title menu is a native <details>, so it opens with no
 * script. This adds what a disclosure does not do by itself (the content
 * pages' bar does the same in public/site-header.js): Escape closes it and
 * gives focus back to the title; a click elsewhere or focus going elsewhere
 * closes it. A click, not a pointerdown, so a tap on the scene that closes
 * the menu is still seen as "menu open" by the scene's play/pause toggle.
 */
function setupBarMenu(): void {
  const menu = $<HTMLDetailsElement>('barMenu');
  menu.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !menu.open) return;
    e.preventDefault();
    e.stopPropagation(); // the drawer and the shortcuts popover keep their state
    menu.open = false;
    $('barTitle').focus();
  });
  menu.addEventListener('focusout', () => {
    // focusout fires before the new element takes focus: look on the next tick.
    setTimeout(() => {
      const active = document.activeElement;
      if (active && active !== document.body && !menu.contains(active)) menu.open = false;
    }, 0);
  });
  document.addEventListener('click', (e) => {
    if (menu.open && !menu.contains(e.target as Node)) menu.open = false;
  });
}

/**
 * Fill the page bar for a real task (?comp=&task=). The links work at once,
 * under generic names; one public comp-detail fetch then names them. A
 * failed fetch keeps the generic names — it never blocks the viewer. The
 * sample (no ?comp/?task) keeps the markup's trail: Home.
 */
async function setupPageBar(): Promise<void> {
  setupBarMenu();
  const q = new URLSearchParams(location.search);
  const comp = q.get('comp');
  const task = q.get('task');
  if (!comp || !task) return;
  const trail = (compName: string | null, taskName: string | null): BarCrumb[] => [
    { label: 'Competitions', href: '/comp' },
    { label: compName || 'Competition', href: compPath(comp, compName) },
    { label: taskName || 'Task', href: taskPath(comp, compName, task, taskName) },
  ];
  renderPageBar(trail(null, null));
  try {
    const res = await fetch(`/api/comp/${encodeURIComponent(comp)}`);
    if (!res.ok) return;
    const detail = (await res.json()) as {
      name: string;
      tasks?: Array<{ task_id: string; name: string }>;
    };
    const taskName = detail.tasks?.find((t) => t.task_id === task)?.name ?? null;
    renderPageBar(trail(detail.name, taskName));
  } catch {
    // Offline / API hiccup — the generic names still link to the right pages.
  }
}

const $ = <T = HTMLElement>(id: string): T =>
  document.getElementById(id) as unknown as T;

/**
 * Format absolute UTC seconds as HH:MM:SS in `timeZone` (the comp's IANA zone
 * from the manifest); falls back to the browser's zone when undefined. Intl
 * applies the correct DST offset for each fix's date.
 */
function clockLocal(utcSeconds: number, timeZone?: string): string {
  return new Date(utcSeconds * 1000).toLocaleTimeString(undefined, {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone,
  });
}

/**
 * Short timezone label (e.g. "AEDT", "GMT+11") for `timeZone` (or the browser's
 * zone), computed at `refDate` so the DST offset matches the comp date.
 */
function zoneLabel(refDate: Date, timeZone?: string): string {
  try {
    const parts = new Intl.DateTimeFormat(undefined, {
      timeZoneName: 'short',
      timeZone,
    }).formatToParts(refDate);
    return parts.find((p) => p.type === 'timeZoneName')?.value ?? 'local';
  } catch {
    return 'local';
  }
}

/**
 * Wire the single control drawer.
 *
 * Every control — View, Pilots, Gaggles — lives in one scrolling panel
 * (#menuPanel) opened from ⋯ in the page bar (#menuToggle), the same way
 * on desktop and mobile. The panel slides in from the right; ⋯
 * toggles it, the ✕ header button and Escape close it, and a click on the map
 * outside the panel dismisses it too. Inputs inside the panel never close it.
 */
function setupPanels(): void {
  const toggle = document.getElementById('menuToggle');
  const panel = document.getElementById('menuPanel');
  const close = document.getElementById('menuClose');
  if (!toggle || !panel) return;

  /**
   * `focus`: move focus with the drawer — into it on open, back to ⋯ on close
   * (⋯ is under the open drawer, so focus left there would be out of sight).
   */
  const setOpen = (open: boolean, focus = false): void => {
    panel.classList.toggle('open', open);
    // Closed, the drawer is off screen: its controls must not take focus.
    panel.inert = !open;
    toggle.setAttribute('aria-expanded', String(open));
    // The drawer opens over the page bar (z-[60] against its z-50), so ⋯
    // stays in its slot underneath and the title does not shift sideways.
    if (focus) (open ? close : toggle)?.focus();
  };

  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    setOpen(!panel.classList.contains('open'), true);
  });
  close?.addEventListener('click', () => setOpen(false, true));

  // Click outside the drawer (and not on the toggle) closes it.
  document.addEventListener('click', (e) => {
    const t = e.target as Node;
    if (panel.classList.contains('open') && !panel.contains(t) && !toggle.contains(t)) {
      setOpen(false);
    }
  });
  // Esc closes the drawer, and gives focus back to ⋯ if it was in the drawer.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.classList.contains('open')) {
      setOpen(false, panel.contains(document.activeElement));
    }
  });
}

// colour-scale gradients for the trail colour legend (module scope — used by
// updateLegend, which runs during early wiring)
const ALT_GRADIENT =
  'linear-gradient(to right, rgb(33,102,217), rgb(26,191,204), rgb(77,204,77), rgb(242,204,51), rgb(235,64,51))';
// vario "zero" is pale on dark, slate on light — mirrors uVarioZero in the trail shader
const VARIO_GRADIENT = 'linear-gradient(to right, rgb(51,115,242), rgb(217,217,224), rgb(242,64,51))';
const VARIO_GRADIENT_LIGHT = 'linear-gradient(to right, rgb(51,115,242), rgb(107,115,128), rgb(242,64,51))';
// mirrors glideRamp in the trail shader (red = poor glide → green = good)
const GLIDE_GRADIENT = 'linear-gradient(to right, rgb(219,61,51), rgb(242,204,51), rgb(41,173,97))';

/** Round n down to a "nice" 1/2/5×10^k value for the scale bar. */
function niceNumber(n: number): number {
  const exp = Math.floor(Math.log10(n));
  const base = Math.pow(10, exp);
  const f = n / base;
  const nice = f >= 5 ? 5 : f >= 2 ? 2 : 1;
  return nice * base;
}

async function main(): Promise<void> {
  const overlay = $('overlay');
  const overlayText = $('overlayText');
  const container = $('viewer');

  void setupPageBar();

  // Declared before the viewer so its callbacks (which fire from the rAF loop)
  // can never hit the temporal dead zone.
  let followIdx = -1;
  let hoverIdx = -1;

  // Apply the saved theme to the chrome immediately so a light-mode user never
  // sees a dark flash while the tracks load; the full switch is wired below.
  // Default is auto ('system') — follow the OS unless the user chose a mode.
  const savedTheme = config.getPreferences().theme ?? 'system';
  document.documentElement.classList.toggle(
    'light',
    savedTheme === 'system'
      ? window.matchMedia('(prefers-color-scheme: light)').matches
      : savedTheme === 'light',
  );

  let manifest: TrackManifest;
  const viewer = new ReplayViewer(
    container,
    {
      onTime: (t) => onTime(t),
      onPlayState: (p) => {
        $('playPause').textContent = p ? '❚❚' : '▶';
      },
      onHover: (info) => {
        // No tooltip window next to the pilot — hovering a cone routes that
        // pilot's metrics into the fixed callout bubble instead (see
        // onFrameTick); here we just track who's hovered and hint clickability.
        hoverIdx = info ? info.pilotIdx : -1;
        container.style.cursor = info ? 'pointer' : '';
      },
      onFrame: (samples) => onFrameTick(samples),
      onPick: (i) => onPickPilot(i),
      onScale: (mpp) => updateScaleBar(mpp),
      onCompass: (deg) => {
        $('compassRot').setAttribute('transform', `rotate(${-deg} 20 20)`);
      },
      // A task's replay belongs to its competition; the sample to none.
      addWaypoint: () => ({ compId: taskRefFromUrl()?.comp ?? null }),
    },
    import.meta.env.VITE_MAPBOX_TOKEN,
  );

  // the first scene build honours the saved theme (no-op rebuild before load)
  void viewer.setLightTheme(document.documentElement.classList.contains('light'));

  // The scene bakes its map text (turnpoint names/altitudes, gaggle counts)
  // into canvas textures during loadBundle, and canvas ignores lazy
  // @font-face rules — resolve the label font's weights first or the first
  // bake silently uses the fallback. Self-hosted woff2, so this is fast; a
  // failure just keeps the fallback stack.
  await Promise.all([
    document.fonts.load('700 64px "Atkinson Hyperlegible Next"'),
    document.fonts.load('400 44px "Atkinson Hyperlegible Next"'),
  ]).catch(() => undefined);

  // Ranks and results are the published scores', never the bundle's (see
  // published-scores.ts). A real task asks while the bundle downloads; the
  // sample learns which task it is from the bundle's response.
  const urlTask = taskRefFromUrl();
  let scoresPromise: Promise<PublishedScores | null> | null = urlTask
    ? fetchPublishedScores(urlTask.comp, urlTask.task)
    : null;
  let scoringFormat: ScoringFormat = 'gap';
  try {
    // The scores are awaited INSIDE loadBundle, before the viewer starts its
    // frame loop. Nothing below this block may await: once loadBundle
    // resolves, onFrame fires every frame, and it reads `const`s declared
    // further down this function. Awaiting the scores here instead let a
    // frame run first whenever the scores were slower than the bundle.
    const tracks = await viewer.loadBundle(bundleUrl(), async (loaded) => {
      if (!scoresPromise && loaded.taskRef) {
        scoresPromise = fetchPublishedScores(loaded.taskRef.comp, loaded.taskRef.task);
      }
      const published = scoresPromise ? await scoresPromise : null;
      applyPublishedScores(loaded.manifest.pilots, published);
      if (published) scoringFormat = published.format;
    });
    manifest = tracks.manifest;
  } catch (err) {
    overlayText.textContent = `Could not load tracks: ${(err as Error).message}`;
    console.error(err);
    return;
  }
  /** A pilot's published result as text; a distance follows the unit setting. */
  const pilotResult = (i: number, withUnit: boolean): string =>
    resultLabel(
      manifest.pilots[i].score,
      scoringFormat,
      (m) => formatDistance(m).withUnit,
      withUnit,
    );

  overlay.classList.add('hidden');

  // Dev-only debug handle so the gaggle overlay can be inspected/driven from the
  // console or automation (which gaggles are active at the current frame, etc.).
  if (import.meta.env.DEV) (window as unknown as { __viewer: unknown }).__viewer = viewer;

  // --- scrubber + clock ---
  const duration = manifest.t1 - manifest.t0;
  const scrubber = $<HTMLInputElement>('scrubber');
  let scrubbing = false;
  const tz = manifest.timezone; // comp IANA zone, or undefined → browser zone
  $('clockZone').textContent = zoneLabel(new Date(manifest.t0 * 1000), tz);

  let gaggleUI: GaggleUI | undefined;
  function onTime(t: number): void {
    $('clock').textContent = clockLocal(manifest.t0 + t, tz);
    if (!scrubbing) scrubber.value = String(Math.round((t / duration) * 1000));
    gaggleUI?.setTime(t);
  }
  scrubber.addEventListener('pointerdown', () => {
    scrubbing = true;
    viewer.setPlaying(false);
  });
  const stopScrub = () => (scrubbing = false);
  scrubber.addEventListener('pointerup', stopScrub);
  scrubber.addEventListener('pointercancel', stopScrub);
  scrubber.addEventListener('input', () => {
    viewer.setTime((Number(scrubber.value) / 1000) * duration);
  });
  onTime(0);

  // --- panel chrome (desktop collapse / mobile bottom sheets) ---
  setupPanels();

  // --- playback controls ---
  $('playPause').addEventListener('click', () => viewer.togglePlay());
  const speedSel = $<HTMLSelectElement>('speed');
  speedSel.addEventListener('change', () => viewer.setSpeed(Number(speedSel.value)));

  // --- keyboard shortcuts (documented in the ⌨ popover) ---
  const ARROW_STEP_S = 30; // track seconds per ←/→ press; ⇧ makes it ×10 (5 min)

  /** Move the playback-speed <select> one step and apply it (↓ slower, ↑ faster). */
  function stepSpeed(dir: 1 | -1): void {
    const next = speedSel.selectedIndex + dir;
    if (next < 0 || next >= speedSel.options.length) return;
    speedSel.selectedIndex = next;
    viewer.setSpeed(Number(speedSel.value));
  }

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return; // browser/system chords stay theirs
    const t = e.target as HTMLElement;
    // Inputs/selects own their keys (arrows move sliders and selects); on a
    // focused button only Space is theirs (it re-clicks the button). Range
    // inputs are the exception for Space: a range ignores Space natively, and
    // clicking the scrubber focuses it — swallowing Space there would leave
    // play/pause dead until the user clicked elsewhere.
    const spaceOnRange = e.key === ' ' && t instanceof HTMLInputElement && t.type === 'range';
    if (
      !spaceOnRange &&
      (t instanceof HTMLInputElement ||
        t instanceof HTMLSelectElement ||
        t instanceof HTMLTextAreaElement ||
        // …as it is on the page bar's title (a <summary>): it opens the menu
        (e.key === ' ' && (t instanceof HTMLButtonElement || t.tagName === 'SUMMARY')))
    )
      return;
    switch (e.key) {
      case ' ':
        e.preventDefault(); // don't scroll the page
        viewer.togglePlay();
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        e.preventDefault();
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        // setTime clamps to [0, duration]
        viewer.setTime(viewer.currentTime + dir * ARROW_STEP_S * (e.shiftKey ? 10 : 1));
        break;
      }
      case 'ArrowUp':
      case 'ArrowDown':
        e.preventDefault();
        stepSpeed(e.key === 'ArrowUp' ? 1 : -1);
        break;
      case 'Home':
        e.preventDefault();
        viewer.setTime(0);
        break;
      case 'End':
        e.preventDefault();
        viewer.setTime(duration);
        break;
    }
  });

  // ⌨ button toggles the shortcuts popover; Esc and click-outside close it.
  const kbdToggle = $('kbdToggle');
  const kbdPanel = $('kbdPanel');
  const setKbdOpen = (open: boolean): void => {
    kbdPanel.classList.toggle('hidden', !open);
    kbdToggle.setAttribute('aria-expanded', String(open));
  };
  kbdToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    setKbdOpen(kbdPanel.classList.contains('hidden'));
  });
  document.addEventListener('click', (e) => {
    if (!kbdPanel.classList.contains('hidden') && !kbdPanel.contains(e.target as Node)) {
      setKbdOpen(false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setKbdOpen(false);
  });

  // --- timeline collapse: down to the bare scrubber bar, no panel ---
  // The chevron stays visible as the way back; playback still works via Space
  // and clicking the canvas. Persisted locally, like the callout position.
  const timeline = $('timeline');
  const tlCollapse = $('timelineCollapse');
  const TIMELINE_COLLAPSED_KEY = 'replay.timelineCollapsed';
  function setTimelineCollapsed(collapsed: boolean): void {
    timeline.classList.toggle('collapsed', collapsed);
    tlCollapse.textContent = collapsed ? '▴' : '▾';
    const label = collapsed ? 'Show playback controls' : 'Hide playback controls';
    tlCollapse.title = label;
    tlCollapse.setAttribute('aria-label', label);
    tlCollapse.setAttribute('aria-expanded', String(!collapsed));
    if (collapsed) setKbdOpen(false); // its ⌨ toggle just went away with the panel
  }
  tlCollapse.addEventListener('click', () => {
    const collapsed = !timeline.classList.contains('collapsed');
    setTimelineCollapsed(collapsed);
    try {
      localStorage.setItem(TIMELINE_COLLAPSED_KEY, collapsed ? '1' : '0');
    } catch {
      /* storage unavailable (private mode) — the choice just won't persist */
    }
  });
  try {
    if (localStorage.getItem(TIMELINE_COLLAPSED_KEY) === '1') setTimelineCollapsed(true);
  } catch {
    /* storage unavailable — keep the panel expanded */
  }

  // --- view controls ---
  $<HTMLSelectElement>('colorMode').addEventListener('change', (e) => {
    const mode = (e.target as HTMLSelectElement).value as ColorMode;
    viewer.setColorMode(mode);
    updateLegend(mode);
  });
  // default: colour trails by vertical speed (matches the viewer's initial mode)
  updateLegend('vario');

  const vscale = $<HTMLInputElement>('vscale');
  vscale.addEventListener('input', () => {
    const v = Number(vscale.value);
    viewer.setVScale(v);
    $('vscaleVal').textContent = `${v.toFixed(1)}×`;
  });

  // Trail = how many of the most-recent minutes are drawn (1–30 min, or Full).
  const tail = $<HTMLInputElement>('tail');
  tail.addEventListener('input', () => {
    const v = Number(tail.value);
    if (v >= 31) {
      viewer.setTailSeconds(1e9);
      $('tailVal').textContent = 'Full';
    } else {
      viewer.setTailSeconds(v * 60);
      $('tailVal').textContent = `${v} min`;
    }
  });

  const width = $<HTMLInputElement>('width');
  width.addEventListener('input', () => {
    const v = Number(width.value);
    viewer.setTrailWidth(v);
    $('widthVal').textContent = `${v} px`;
  });

  $('resetView').addEventListener('click', () => {
    viewer.resetCamera();
    clearFollow();
  });
  // Orientation presets keep any active follow — just change the view angle.
  $('topView').addEventListener('click', () => viewer.topView());
  $('sideView').addEventListener('click', () => viewer.sideView());
  // Clicking the compass spins the view back to north-up.
  $('compassBtn').addEventListener('click', () => viewer.faceNorth());

  $('fullscreen').addEventListener('click', () => {
    const app = $('app');
    if (document.fullscreenElement) document.exitFullscreen();
    else app.requestFullscreen?.();
  });

  // --- backdrop (abstract / terrain) ---
  const bdAbstract = $<HTMLButtonElement>('bdAbstract');
  const bdTerrain = $<HTMLButtonElement>('bdTerrain');
  const setActive = (btn: HTMLButtonElement, on: boolean): void => {
    btn.classList.toggle('bg-lime-500', on);
    btn.classList.toggle('text-slate-900', on);
    btn.classList.toggle('bg-slate-800', !on);
    btn.classList.toggle('text-slate-300', !on);
    btn.classList.toggle('hover:bg-slate-700', !on);
  };
  function paintBackdrop(active: 'abstract' | 'terrain'): void {
    setActive(bdAbstract, active === 'abstract');
    setActive(bdTerrain, active === 'terrain');
  }
  if (!import.meta.env.VITE_MAPBOX_TOKEN) {
    bdTerrain.disabled = true;
    bdTerrain.classList.add('opacity-40', 'cursor-not-allowed');
    bdTerrain.title = 'Set VITE_MAPBOX_TOKEN to enable the map backdrop';
  }
  // map style picker (terrain only)
  const mapStyleRow = $('mapStyleRow');
  const mapStyleSel = $<HTMLSelectElement>('mapStyle');
  renderInto(
    mapStyleSel,
    MAP_STYLES.map((s) => html`<option value=${s.url}>${s.name}</option>`),
  );
  mapStyleSel.value = DEFAULT_MAP_STYLE.url;
  mapStyleSel.addEventListener('change', () => viewer.setMapStyle(mapStyleSel.value));

  const mapDesaturate = $<HTMLInputElement>('mapDesaturate');
  mapDesaturate.addEventListener('input', () => {
    const v = Number(mapDesaturate.value);
    viewer.setMapDesaturate(v);
    $('mapDesaturateVal').textContent = `${Math.round(v * 100)}%`;
  });

  const mapFadeWhite = $<HTMLInputElement>('mapFadeWhite');
  mapFadeWhite.addEventListener('input', () => {
    const v = Number(mapFadeWhite.value);
    viewer.setMapFadeWhite(v);
    $('mapFadeWhiteVal').textContent = `${Math.round(v * 100)}%`;
  });

  async function switchBackdrop(mode: 'abstract' | 'terrain'): Promise<void> {
    if (mode === viewer.currentBackdrop) return;
    bdAbstract.disabled = bdTerrain.disabled = true;
    try {
      await viewer.setBackdrop(mode);
      paintBackdrop(mode);
      mapStyleRow.classList.toggle('hidden', mode !== 'terrain');
    } catch (err) {
      console.error(err);
      paintBackdrop(viewer.currentBackdrop);
    } finally {
      bdAbstract.disabled = false;
      bdTerrain.disabled = !import.meta.env.VITE_MAPBOX_TOKEN;
    }
  }
  bdAbstract.addEventListener('click', () => switchBackdrop('abstract'));
  bdTerrain.addEventListener('click', () => switchBackdrop('terrain'));

  // --- pilot legend (ordered by published result) ---
  function pilotRgb(i: number): string {
    const c = manifest.colors[i] ?? [0.8, 0.8, 0.8];
    return `rgb(${(c[0] * 255) | 0}, ${(c[1] * 255) | 0}, ${(c[2] * 255) | 0})`;
  }
  const rows: HTMLLIElement[] = new Array(manifest.pilots.length);
  const legend = $('legend');
  const order = legendOrder(manifest.pilots);
  /** Each row's result text, kept so a unit change can rewrite a distance. */
  const resultCells: HTMLElement[] = new Array(manifest.pilots.length);

  for (const i of order) {
    const p = manifest.pilots[i];
    const rgb = pilotRgb(i);
    // Ranked pilots get the same rank chip as their cone in the 3D scene (it
    // doubles as the visibility toggle); unranked pilots keep a plain swatch.
    const swatch =
      p.rank != null
        ? html`<span class="grid place-items-center h-5 min-w-5 px-1 rounded-full text-xs font-bold text-slate-900 leading-none" style="background:${rgb}; box-shadow: 0 0 0 1px rgba(8,12,22,0.6)">${p.rank}</span>`
        : html`<span class="block w-3 h-3 rounded-sm" style="background:${rgb}"></span>`;
    const li = renderElement<HTMLLIElement>(html`
      <li class="flex items-center gap-2 px-3 py-1 pointer-coarse:min-h-11 pointer-coarse:py-0 hover:bg-slate-700/40 cursor-pointer select-none" title="Click to follow">
        <button class="swatch shrink-0 grid place-items-center min-h-6 min-w-6 pointer-coarse:min-h-11 pointer-coarse:min-w-11" title="Toggle visibility">${swatch}</button>
        <span class="name flex-1 truncate">${p.name}</span>
        <span class="result shrink-0 text-xs text-slate-500 tabular-nums">${pilotResult(i, false)}</span>
      </li>`);
    resultCells[i] = li.querySelector<HTMLElement>('.result')!;
    li.dataset.search = `${p.rank != null ? `${p.rank}. ` : ''}${p.name}`.toLowerCase();
    legend.appendChild(li);
    rows[i] = li;

    let visible = true;
    const swatchBtn = li.querySelector<HTMLButtonElement>('.swatch')!;

    li.addEventListener('pointerenter', () => {
      if (followIdx < 0) viewer.setHighlight(i);
    });
    li.addEventListener('pointerleave', () => {
      if (followIdx < 0) viewer.setHighlight(-1);
    });
    swatchBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      visible = !visible;
      viewer.setPilotVisible(i, visible);
      li.classList.toggle('opacity-40', !visible);
    });
    // The whole row follows (the swatch stops its own click), so the target
    // is the row's full 44 px on a touch screen, not the name's line of text.
    li.addEventListener('click', () => setFollow(i));
  }

  // --- pilot search filter ---
  const pilotSearch = $<HTMLInputElement>('pilotSearch');
  pilotSearch.addEventListener('input', () => {
    const q = pilotSearch.value.trim().toLowerCase();
    for (const li of rows) {
      const match = !q || (li.dataset.search ?? '').includes(q);
      li.classList.toggle('hidden', !match);
    }
  });

  function setFollow(i: number): void {
    followIdx = i;
    viewer.setFollow(i);
    viewer.setHighlight(i);
    rows.forEach((r, k) => r.classList.toggle('bg-slate-700/60', k === i));
    $('followName').textContent = manifest.pilots[i].name;
    $('followBar').classList.remove('hidden');
    showCallout(i);
  }
  function clearFollow(): void {
    followIdx = -1;
    viewer.setFollow(-1);
    viewer.setHighlight(-1);
    rows.forEach((r) => r.classList.remove('bg-slate-700/60'));
    $('followBar').classList.add('hidden');
    hideCallout();
  }
  $('unfollow').addEventListener('click', clearFollow);

  /**
   * Canvas click: on a cone, follow that pilot (click the followed one again
   * to stop); away from every cone, toggle play/pause — unless the click is
   * dismissing the open control drawer or shortcuts popover, which shouldn't
   * also start playback.
   */
  function onPickPilot(i: number): void {
    if (i < 0) {
      const panelOpen =
        $('menuPanel').classList.contains('open') ||
        !$('kbdPanel').classList.contains('hidden') ||
        $<HTMLDetailsElement>('barMenu').open;
      if (!panelOpen) viewer.togglePlay();
      return;
    }
    if (i === followIdx) clearFollow();
    else setFollow(i);
  }

  let allHidden = false;
  $('toggleAll').addEventListener('click', (e) => {
    e.stopPropagation(); // don't collapse the panel
    allHidden = !allHidden;
    manifest.pilots.forEach((_, i) => viewer.setPilotVisible(i, !allHidden));
    rows.forEach((r) => r.classList.toggle('opacity-40', allHidden));
    $('toggleAll').textContent = allHidden ? 'show all' : 'hide all';
  });

  // --- gaggle ribbon + panel ---
  function showGaggleFollow(id: number): void {
    const ep = viewer.gaggleResult?.episodes.find((e) => e.id === id);
    followIdx = -1;
    hideCallout();
    rows.forEach((r) => r.classList.remove('bg-slate-700/60'));
    $('followName').textContent = ep ? `${ep.peakSize}-pilot gaggle` : 'gaggle';
    $('followBar').classList.remove('hidden');
  }
  function buildGaggleUI(result: GaggleResult): GaggleUI {
    return new GaggleUI({
      ribbon: $('gaggleRibbon'),
      list: $('gaggleList'),
      tooltip: $('tooltip'),
      result,
      manifest,
      duration,
      fmtTime: (tRel) => clockLocal(manifest.t0 + tRel, tz),
      onSeek: (t) => {
        viewer.setPlaying(false);
        viewer.setTime(t);
      },
      onFollow: (id) => {
        viewer.setFollowGaggle(id);
        showGaggleFollow(id);
      },
      onHighlight: (id) => viewer.setGaggleHighlight(id),
    });
  }
  if (viewer.gaggleResult) gaggleUI = buildGaggleUI(viewer.gaggleResult);
  gaggleUI?.setTime(0);

  // show/hide the in-scene overlay
  let gaggleShown = true;
  $('gaggleToggle').addEventListener('click', (e) => {
    e.stopPropagation();
    gaggleShown = !gaggleShown;
    viewer.setGaggleVisible(gaggleShown);
    $('gaggleToggle').textContent = gaggleShown ? 'hide' : 'show';
  });

  // --- reconstructed thermal columns (fetched after load, never blocking) ---
  void (async () => {
    const shapes = await fetchThermalShapes();
    if (!shapes || shapes.length === 0) return;
    viewer.setThermalShapes(shapes);

    const wrap = $('thermalPanelWrap');
    wrap.classList.remove('hidden');
    const select = $<HTMLSelectElement>('thermalSelect');
    for (const s of shapes) {
      const opt = document.createElement('option');
      const altLo = Math.round(s.bands[0].altMin);
      const altHi = Math.round(s.bands[s.bands.length - 1].altMax);
      opt.value = String(s.id);
      opt.textContent = `${clockLocal(s.startMs / 1000, tz).slice(0, 5)} · ${s.pilotCount} pilots · ${altLo}–${altHi} m`;
      select.appendChild(opt);
    }

    /** Highlight + frame one column and jump the clock into its window. */
    const selectThermal = (id: number, jumpClock: boolean): void => {
      viewer.setThermalHighlight(id);
      const shape = shapes.find((s) => s.id === id);
      if (id >= 0 && shape) {
        viewer.frameThermal(id);
        if (jumpClock) {
          viewer.setPlaying(false);
          viewer.setTime(Math.max(0, shape.startMs / 1000 - manifest.t0 + 60));
        }
      }
      // Keep the link shareable: the selection IS the deep link.
      const q = new URLSearchParams(location.search);
      if (id >= 0) q.set('thermal', String(id));
      else q.delete('thermal');
      history.replaceState(null, '', `${location.pathname}?${q.toString()}`);
    };

    select.addEventListener('change', () => selectThermal(Number(select.value), true));

    let thermalsShown = true;
    $('thermalToggle').addEventListener('click', (e) => {
      e.stopPropagation();
      thermalsShown = !thermalsShown;
      viewer.setThermalsVisible(thermalsShown);
      $('thermalToggle').textContent = thermalsShown ? 'hide' : 'show';
    });

    // ?thermal= deep link (from the analysis page's "watch this thermal").
    // No param means no deep link — see parseThermalParam for why that needs
    // saying out loud.
    const linked = parseThermalParam(location.search);
    if (linked !== null && shapes.some((s) => s.id === linked)) {
      select.value = String(linked);
      selectThermal(linked, true);
    }
  })();

  // "active now" filter for the panel list
  let activeOnly = false;
  $('gaggleActiveOnly').addEventListener('click', (e) => {
    e.stopPropagation();
    activeOnly = !activeOnly;
    gaggleUI?.setActiveOnly(activeOnly);
    const btn = $('gaggleActiveOnly');
    btn.classList.toggle('text-lime-400', activeOnly);
    btn.classList.toggle('text-slate-400', !activeOnly);
    gaggleUI?.setTime(viewer.currentTime);
  });

  // dev-only threshold sliders — re-run detection live
  if (import.meta.env.DEV) {
    $('gaggleDev').classList.remove('hidden');
    const ggR = $<HTMLInputElement>('ggRadius');
    const ggB = $<HTMLInputElement>('ggBand');
    const ggM = $<HTMLInputElement>('ggMin');
    const recompute = (): void => {
      const result = viewer.recomputeGaggles({
        horizontalRadius: Number(ggR.value),
        verticalBand: Number(ggB.value),
        minPilots: Number(ggM.value),
      });
      $('ggRadiusVal').textContent = `${ggR.value} m`;
      $('ggBandVal').textContent = `${ggB.value} m`;
      $('ggMinVal').textContent = ggM.value;
      gaggleUI?.destroy();
      gaggleUI = buildGaggleUI(result);
      gaggleUI.setActiveOnly(activeOnly);
      gaggleUI.setTime(viewer.currentTime);
    };
    for (const el of [ggR, ggB, ggM]) el.addEventListener('change', recompute);
  }

  // --- rank badges on the pilot cones ---
  // Small DOM chips repositioned every frame from the viewer's projected marker
  // positions — crisp text in both backends (in-scene sprites don't billboard
  // correctly under the Mapbox custom-layer projection).
  const badgesLayer = $('badges');
  let badgesOn = true;
  const badges: (HTMLDivElement | null)[] = manifest.pilots.map((p, i) => {
    if (p.rank == null) return null;
    const el = document.createElement('div');
    el.className =
      'absolute left-0 top-0 grid place-items-center h-[18px] min-w-[18px] px-1 rounded-full text-[11px] font-bold text-slate-900 leading-none';
    el.style.background = pilotRgb(i);
    el.style.boxShadow = '0 0 0 1px rgba(8,12,22,0.6)';
    el.style.display = 'none';
    el.textContent = String(p.rank);
    badgesLayer.appendChild(el);
    return el;
  });
  $<HTMLInputElement>('rankBadges').addEventListener('change', (e) => {
    badgesOn = (e.target as HTMLInputElement).checked;
  });

  // --- metrics callout (draggable, leader line to the followed pilot) ---

  /** Paint one reading as figure + unit, or a dash with no unit when absent. */
  function showReading(
    figure: HTMLElement,
    unit: HTMLElement,
    v: { formatted: string; unit: string } | null,
  ): void {
    const text = v ? signedFigure(v.formatted) : '—';
    const u = v ? v.unit : '';
    if (figure.textContent !== text) figure.textContent = text;
    if (unit.textContent !== u) unit.textContent = u;
  }

  const callout = $('callout');
  const calloutStatus = $('calloutStatus');
  const leader = $('leader');
  const leaderLine = $('leaderLine');
  const leaderDot = $('leaderDot');
  const coAlt = $('coAlt');
  const coAltUnit = $('coAltUnit');
  const coAgl = $('coAgl');
  const coAglVal = $('coAglVal');
  const coAglUnit = $('coAglUnit');
  const coClimb = $('coClimb');
  const coClimbUnit = $('coClimbUnit');
  const coSpeed = $('coSpeed');
  const coSpeedUnit = $('coSpeedUnit');
  const coGlide = $('coGlide');
  const coReqRow = $('coReqRow');
  const coReq = $('coReq');
  const calloutClose = $('calloutClose');
  const CALLOUT_POS_KEY = 'replay.calloutPos';
  /** Pilot whose identity the callout header is currently painted for. */
  let calloutPilot = -1;

  /**
   * Vario gauge in the callout: a static half-dial (−VARIO_MAX…+VARIO_MAX m/s)
   * plus a live needle showing near-instantaneous climb. The needle is allowed
   * to flicker — it's drawn over a phosphor trail of its last ~3 s of
   * positions, fading like traces on a radium dial, so the spread of the
   * flicker reads as a glowing variance band while the digits stay averaged.
   * The trail is a ring buffer redrawn from scratch each frame (no
   * destination-out decay, which leaves stuck ghost pixels at low alpha).
   */
  const gauge = (() => {
    const W = 168;
    const H = 80;
    const CX = W / 2;
    const CY = H - 16; // needle pivot (climb readout sits below)
    const R = 46;
    const LABEL_PX = 11; // the guide's floor for painted labels (3.13)
    const HISTORY = 180; // ~3 s of needle positions at 60 fps
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const sctx = $<HTMLCanvasElement>('gaugeScale').getContext('2d')!;
    const tctx = $<HTMLCanvasElement>('gaugeTrail').getContext('2d')!;
    for (const ctx of [sctx, tctx]) {
      ctx.canvas.width = W * dpr;
      ctx.canvas.height = H * dpr;
      ctx.scale(dpr, dpr);
    }
    const angleOf = (v: number): number => {
      const c = Math.max(-VARIO_MAX, Math.min(VARIO_MAX, v));
      return Math.PI + ((c + VARIO_MAX) / (2 * VARIO_MAX)) * Math.PI;
    };
    const ray = (ctx: CanvasRenderingContext2D, a: number, r0: number, r1: number): void => {
      ctx.beginPath();
      ctx.moveTo(CX + Math.cos(a) * r0, CY + Math.sin(a) * r0);
      ctx.lineTo(CX + Math.cos(a) * r1, CY + Math.sin(a) * r1);
      ctx.stroke();
    };

    // canvas colours come from the --rp-* theme tokens (re-read on theme change)
    const palette = { arc: '', tick: '', strong: '', label: '', pos: '', neg: '' };
    const readPalette = (): void => {
      const cs = getComputedStyle(document.documentElement);
      const v = (name: string, fallback: string): string => cs.getPropertyValue(name).trim() || fallback;
      palette.arc = v('--rp-dial-arc', 'rgba(148,163,184,0.35)');
      palette.tick = v('--rp-dial-tick', 'rgba(148,163,184,0.55)');
      palette.strong = v('--rp-dial-strong', 'rgba(226,232,240,0.9)');
      palette.label = v('--rp-dial-label', 'rgba(148,163,184,0.8)');
      palette.pos = v('--rp-climb-pos', '#a3e635');
      palette.neg = v('--rp-climb-neg', '#38bdf8');
    };
    readPalette();

    // static dial: arc, ticks each 1 m/s (major each 2), labels at −max/0/+max
    // in the user's climb-rate unit (the dial's physical range stays ±VARIO_MAX
    // m/s to match the vario colour ramp; only the labels convert).
    const dialLabel = (v: number): string => {
      const u = config.getUnits().climbRate;
      return signedFigure(formatClimbRate(v, { decimals: u === 'm/s' ? 0 : undefined }).formatted);
    };
    const drawScale = (): void => {
      sctx.clearRect(0, 0, W, H);
      sctx.strokeStyle = palette.arc;
      sctx.lineWidth = 1;
      sctx.beginPath();
      sctx.arc(CX, CY, R, Math.PI, 2 * Math.PI);
      sctx.stroke();
      sctx.textBaseline = 'middle';
      sctx.font = `${LABEL_PX}px system-ui, sans-serif`;
      for (let v = -VARIO_MAX; v <= VARIO_MAX; v++) {
        const a = angleOf(v);
        sctx.strokeStyle = v === 0 ? palette.strong : palette.tick;
        sctx.lineWidth = v === 0 ? 1.5 : 1;
        ray(sctx, a, R - (v % 2 === 0 ? 6 : 3.5), R);
      }
      // Labels sit OUTSIDE the arc — the ends beside it, zero above it — so
      // at 11px they clear the ticks and the needle's sweep.
      sctx.fillStyle = palette.label;
      sctx.textAlign = 'right';
      sctx.fillText(dialLabel(-VARIO_MAX), CX - R - 4, CY);
      sctx.textAlign = 'left';
      sctx.fillText(dialLabel(VARIO_MAX), CX + R + 4, CY);
      sctx.textAlign = 'center';
      sctx.fillText(dialLabel(0), CX, CY - R - 4 - LABEL_PX / 2);
      sctx.fillStyle = palette.strong;
      sctx.beginPath();
      sctx.arc(CX, CY, 2, 0, 2 * Math.PI);
      sctx.fill();
    };
    drawScale();

    // needle history ring buffer (NaN = no reading that frame)
    const hist = new Float32Array(HISTORY).fill(NaN);
    let head = 0;
    return {
      /** Repaint the static dial (climb-rate unit changed). */
      redrawScale: drawScale,
      /** Re-read the --rp-* tokens and repaint the dial (theme changed). */
      refreshTheme(): void {
        readPalette();
        drawScale();
      },
      /** Wipe the trail (switching pilots). */
      reset(): void {
        hist.fill(NaN);
        tctx.clearRect(0, 0, W, H);
      },
      /** Per-frame: record `v` (null = no reading) and repaint trail + needle. */
      tick(v: number | null): void {
        hist[head] = v == null ? NaN : v;
        head = (head + 1) % HISTORY;
        tctx.clearRect(0, 0, W, H);
        tctx.lineCap = 'round';
        // phosphor trail, oldest (faintest) first
        tctx.lineWidth = 1.4;
        for (let k = 1; k < HISTORY; k++) {
          const hv = hist[(head + k) % HISTORY];
          if (Number.isNaN(hv)) continue;
          tctx.globalAlpha = 0.16 * (k / HISTORY) ** 2;
          tctx.strokeStyle = hv >= 0 ? palette.pos : palette.neg;
          ray(tctx, angleOf(hv), 10, R - 8);
        }
        // the live needle, with a soft glow
        if (v != null) {
          const color = v >= 0 ? palette.pos : palette.neg;
          tctx.globalAlpha = 0.95;
          tctx.strokeStyle = color;
          tctx.shadowColor = color;
          tctx.shadowBlur = 7;
          tctx.lineWidth = 2;
          ray(tctx, angleOf(v), 6, R - 8);
          tctx.shadowBlur = 0;
        }
        tctx.globalAlpha = 1;
      },
    };
  })();

  /** Clamp the callout inside the viewport (viewport coords == #app coords). */
  function placeCallout(x: number, y: number): void {
    const app = $('app').getBoundingClientRect();
    const r = callout.getBoundingClientRect();
    callout.style.left = `${Math.max(4, Math.min(app.width - r.width - 4, x))}px`;
    callout.style.top = `${Math.max(4, Math.min(app.height - r.height - 4, y))}px`;
  }
  function showCallout(i: number): void {
    calloutPilot = i;
    const p = manifest.pilots[i];
    $('calloutName').textContent = p.name;
    const rank = $('calloutRank');
    rank.style.display = p.rank != null ? '' : 'none';
    rank.textContent = p.rank != null ? String(p.rank) : '';
    rank.style.background = pilotRgb(i);
    leaderLine.setAttribute('stroke', pilotRgb(i));
    leaderDot.setAttribute('fill', pilotRgb(i));
    gauge.reset(); // don't smear one pilot's needle history into the next
    callout.classList.remove('hidden');
    placeCallout(parseFloat(callout.style.left), parseFloat(callout.style.top));
  }
  function hideCallout(): void {
    calloutPilot = -1;
    callout.classList.add('hidden');
    leader.classList.add('hidden');
  }
  calloutClose.addEventListener('click', clearFollow);

  // drag anywhere on the bubble (except the ✕); position persists locally
  {
    let drag: { dx: number; dy: number } | null = null;
    callout.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('#calloutClose')) return;
      const r = callout.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      callout.setPointerCapture(e.pointerId);
      callout.classList.replace('cursor-grab', 'cursor-grabbing');
    });
    callout.addEventListener('pointermove', (e) => {
      if (drag) placeCallout(e.clientX - drag.dx, e.clientY - drag.dy);
    });
    const endDrag = (): void => {
      if (!drag) return;
      drag = null;
      callout.classList.replace('cursor-grabbing', 'cursor-grab');
      try {
        localStorage.setItem(
          CALLOUT_POS_KEY,
          JSON.stringify({ left: callout.style.left, top: callout.style.top }),
        );
      } catch {
        /* storage unavailable (private mode) — position just won't persist */
      }
    };
    callout.addEventListener('pointerup', endDrag);
    callout.addEventListener('pointercancel', endDrag);
    try {
      const saved = JSON.parse(localStorage.getItem(CALLOUT_POS_KEY) ?? 'null') as {
        left?: string;
        top?: string;
      } | null;
      if (saved?.left) callout.style.left = saved.left;
      if (saved?.top) callout.style.top = saved.top;
    } catch {
      /* corrupt saved state — keep the default position */
    }
  }

  /** Glide ratio for display: '—' when not gliding, '∞' when level/climbing. */
  function fmtGlide(speed: number, climb: number): string {
    if (speed < 1) return '—';
    if (climb > -0.05) return '∞';
    const r = speed / -climb;
    return r > 40 ? '∞' : r.toFixed(1);
  }

  // --- required glide to the next turnpoint (same reading as the 2D analysis
  // map's HUD) — only when the bundle carries task geometry with altitudes ---
  const reqGlideAvailable = !!manifest.task?.turnpoints.some((tp) => tp.alt != null);
  if (reqGlideAvailable) coReqRow.classList.remove('hidden');

  /** ENU metres → WGS84 degrees (inverse of the packer's tangent-plane projection). */
  const latOfZ = (z: number): number => manifest.origin.lat0 - z / manifest.mPerDegLat;
  const lonOfX = (x: number): number => manifest.origin.lon0 + x / manifest.mPerDegLon;

  /**
   * The pilot's next turnpoint at replay time `tRel`, resolved from the packed
   * per-pilot reach times (before anything is reached, the start is next).
   * Aims at the optimised-line tagging point when available, like the 2D map.
   */
  function nextTurnpointTarget(
    i: number,
    tRel: number,
  ): { name: string; lat: number; lon: number; altitude: number } | null {
    const task = manifest.task;
    if (!task) return null;
    let next = task.sssIndex ?? -1;
    for (const r of manifest.pilots[i].reached ?? []) {
      if (r.t > tRel) break;
      next = r.tp + 1;
    }
    if (next < 0 || next >= task.turnpoints.length) return null;
    const tp = task.turnpoints[next];
    if (tp.alt == null) return null;
    const opt = task.optimizedPath?.[next];
    return {
      name: tp.name || `TP${next + 1}`,
      lat: opt ? latOfZ(opt.z) : tp.lat,
      lon: opt ? lonOfX(opt.x) : tp.lon,
      altitude: tp.alt,
    };
  }

  /** "8.4:1 → Goal", "— → Goal" when below the target, '—' when task done/no data. */
  function fmtReqGlide(i: number, s: PilotScreenSample): string {
    const target = nextTurnpointTarget(i, viewer.currentTime);
    if (!target) return '—';
    const ratio = requiredGlideToTarget(latOfZ(s.worldZ), lonOfX(s.worldX), s.altMsl, target);
    if (ratio === undefined) return `— → ${target.name}`;
    const num = ratio > 99 ? '>99' : ratio.toFixed(ratio < 10 ? 1 : 0);
    return `${num}:1 → ${target.name}`;
  }
  // digit-repaint throttle state (see onFrameTick)
  let digitsPilot = -1;
  let digitsAt = 0;

  // the climb digit is a fixed-window average (the needle stays instantaneous)
  $('coClimbAvg').textContent = `(${METRIC_AVG_SECONDS}s avg)`;

  /** Per-frame overlay refresh: badge positions + callout values + leader line. */
  function onFrameTick(samples: readonly PilotScreenSample[]): void {
    const eff = hoverIdx >= 0 ? hoverIdx : followIdx;
    for (const s of samples) {
      const el = badges[s.pilot];
      if (!el) continue;
      const show = badgesOn && s.active && s.onScreen;
      el.style.display = show ? '' : 'none';
      if (!show) continue;
      // pinned just above the cone tip
      el.style.transform = `translate(${s.screenX.toFixed(1)}px, ${s.screenY.toFixed(1)}px) translate(-50%, -175%)`;
      el.style.opacity = eff >= 0 && s.pilot !== eff ? '0.15' : s.landed ? '0.45' : '1';
    }

    // The callout shows the hovered pilot (live preview), else the followed
    // one — there is no per-pilot tooltip window; this bubble is the single
    // metrics surface.
    const display = hoverIdx >= 0 ? hoverIdx : followIdx;
    if (display !== calloutPilot) {
      if (display >= 0) showCallout(display);
      else hideCallout();
    }
    if (display < 0) return;
    // ✕ (stop following) only makes sense when a pilot is pinned
    calloutClose.style.visibility = followIdx >= 0 ? '' : 'hidden';
    const s = samples[display];
    const flying = s.active && !s.landed;

    // Every frame: altitude (steady by nature), the gauge needle (flicker is
    // the point — the phosphor trail turns it into a variance band), leader.
    showReading(coAlt, coAltUnit, s.active ? formatAltitude(s.altMsl) : null);
    gauge.tick(flying ? s.climbInst : null);
    updateLeader(s);

    // Digits: already averaged over the playback-scaled window, and repainted
    // at most ~1×/s during playback so they're readable; live when paused or
    // when the displayed pilot changes.
    const now = performance.now();
    if (display === digitsPilot && viewer.isPlaying && now - digitsAt < 1000) return;
    digitsPilot = display;
    digitsAt = now;
    // Height above ground, when the active backend has DEM data (terrain
    // backdrop only). Clamped at 0 — GPS altitude vs DEM can disagree by a
    // few metres right at the surface.
    const ground = flying
      ? viewer.groundElevationAt(latOfZ(s.worldZ), lonOfX(s.worldX))
      : null;
    if (ground != null) {
      showReading(coAglVal, coAglUnit, formatAltitude(Math.max(0, s.altMsl - ground)));
      coAgl.classList.remove('hidden');
    } else {
      coAgl.classList.add('hidden');
    }
    const climb = flying ? formatClimbRate(s.climb) : null;
    showReading(coClimb, coClimbUnit, climb);
    // the colour repeats the sign, which the figure always carries
    const climbFigure = coClimb.textContent ?? '';
    coClimb.classList.toggle('rp-up', climbFigure.startsWith('+'));
    coClimb.classList.toggle('rp-down', climbFigure.startsWith('\u2212'));
    showReading(coSpeed, coSpeedUnit, flying ? formatSpeed(s.speed) : null);
    coGlide.textContent = flying ? fmtGlide(s.speed, s.climb) : '—';
    if (reqGlideAvailable) coReq.textContent = flying ? fmtReqGlide(display, s) : '—';
    const status = [
      pilotResult(display, true),
      !s.active ? 'not launched yet' : s.landed ? 'landed' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    if (calloutStatus.textContent !== status) calloutStatus.textContent = status;
  }

  /**
   * Leader line from the callout's nearest edge to the pilot's cone. Hidden when
   * the cone is off-screen or sits under the bubble itself.
   */
  function updateLeader(s: PilotScreenSample): void {
    if (!s.active || !s.onScreen || callout.classList.contains('hidden')) {
      leader.classList.add('hidden');
      return;
    }
    const r = callout.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const dx = s.screenX - cx;
    const dy = s.screenY - cy;
    // scale factor from the bubble centre to where the ray exits the (padded) rect
    const kx = dx !== 0 ? (r.width / 2 + 6) / Math.abs(dx) : Infinity;
    const ky = dy !== 0 ? (r.height / 2 + 6) / Math.abs(dy) : Infinity;
    const k = Math.min(kx, ky);
    if (!isFinite(k) || k >= 1) {
      leader.classList.add('hidden');
      return;
    }
    leaderLine.setAttribute('x1', (cx + dx * k).toFixed(1));
    leaderLine.setAttribute('y1', (cy + dy * k).toFixed(1));
    leaderLine.setAttribute('x2', s.screenX.toFixed(1));
    leaderLine.setAttribute('y2', s.screenY.toFixed(1));
    leaderDot.setAttribute('cx', s.screenX.toFixed(1));
    leaderDot.setAttribute('cy', s.screenY.toFixed(1));
    leader.classList.remove('hidden');
  }

  // --- units (same glidecomp:preferences store the analysis page uses) ---
  const unitSelects: Record<keyof UnitPreferences, HTMLSelectElement> = {
    speed: $('unitSpeed'),
    altitude: $('unitAltitude'),
    climbRate: $('unitClimb'),
    distance: $('unitDistance'),
  };
  function syncUnitSelects(): void {
    const u = config.getUnits();
    for (const k of Object.keys(unitSelects) as (keyof UnitPreferences)[]) {
      unitSelects[k].value = u[k];
    }
  }
  syncUnitSelects();
  for (const k of Object.keys(unitSelects) as (keyof UnitPreferences)[]) {
    unitSelects[k].addEventListener('change', () => {
      config.setUnit(k, unitSelects[k].value as UnitPreferences[typeof k]);
    });
  }
  // Fires for our own edits and for changes made elsewhere (analysis page /
  // another tab): refresh every unit-bearing surface.
  onUnitsChanged(() => {
    syncUnitSelects();
    gauge.redrawScale();
    updateLegend($<HTMLSelectElement>('colorMode').value as ColorMode);
    // an open-distance result is a distance, so it follows the distance unit
    resultCells.forEach((cell, i) => {
      cell.textContent = pilotResult(i, false);
    });
    viewer.refreshMapLabels(); // turnpoint altitude text is baked in the current unit
    digitsPilot = -1; // repaint the callout digits immediately, skip the 1 s throttle
  });

  // --- theme: dark / light / auto (same shared preferences store) ---
  type ThemeMode = 'light' | 'dark' | 'system';
  const themeButtons: Record<ThemeMode, HTMLButtonElement> = {
    dark: $('thDark'),
    light: $('thLight'),
    system: $('thAuto'),
  };
  const prefersLight = window.matchMedia('(prefers-color-scheme: light)');
  let themeMode: ThemeMode = config.getPreferences().theme ?? 'system';
  function applyThemeMode(): void {
    const light = themeMode === 'system' ? prefersLight.matches : themeMode === 'light';
    document.documentElement.classList.toggle('light', light);
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', light ? '#f2f0e9' : '#0a0f1a');
    (Object.keys(themeButtons) as ThemeMode[]).forEach((m) =>
      setActive(themeButtons[m], m === themeMode),
    );
    gauge.refreshTheme();
    updateLegend($<HTMLSelectElement>('colorMode').value as ColorMode);
    void viewer.setLightTheme(light); // rebuilds the abstract scene when needed
  }
  for (const m of Object.keys(themeButtons) as ThemeMode[]) {
    themeButtons[m].addEventListener('click', () => {
      themeMode = m;
      config.setPreferences({ theme: m });
      applyThemeMode();
    });
  }
  // in Auto, follow live OS scheme changes
  prefersLight.addEventListener('change', () => {
    if (themeMode === 'system') applyThemeMode();
  });
  applyThemeMode();

  // --- colour scale legend (altitude / vertical speed) ---
  function updateLegend(mode: ColorMode): void {
    const box = $('colorLegend');
    if (mode === 'pilot') {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    if (mode === 'altitude') {
      const alt0 = manifest.origin.alt0;
      $('legendBar').style.background = ALT_GRADIENT;
      $('legendLo').textContent = formatAltitude(alt0 + manifest.altMin).withUnit;
      $('legendMid').textContent = '';
      $('legendHi').textContent = formatAltitude(alt0 + manifest.altMax).withUnit;
    } else if (mode === 'speed') {
      $('legendBar').style.background = ALT_GRADIENT; // same sequential ramp as the shader
      $('legendLo').textContent = `≤${formatSpeed(SPEED_MIN).withUnit}`;
      $('legendMid').textContent = '';
      $('legendHi').textContent = `≥${formatSpeed(SPEED_MAX).withUnit}`;
    } else if (mode === 'glide') {
      $('legendBar').style.background = GLIDE_GRADIENT;
      $('legendLo').textContent = `≤${GLIDE_LO}`;
      // log-scaled ramp: the midpoint is the geometric mean, not the average
      $('legendMid').textContent = String(Math.round(Math.sqrt(GLIDE_LO * GLIDE_HI)));
      $('legendHi').textContent = `≥${GLIDE_HI} · climb = grey`;
    } else {
      $('legendBar').style.background = document.documentElement.classList.contains('light')
        ? VARIO_GRADIENT_LIGHT
        : VARIO_GRADIENT;
      $('legendLo').textContent = formatClimbRate(-VARIO_MAX).withUnit;
      $('legendMid').textContent = '0';
      $('legendHi').textContent = formatClimbRate(VARIO_MAX).withUnit;
    }
  }

  // --- scale bar (in the user's distance unit, sub-unit for short bars) ---
  function updateScaleBar(mpp: number): void {
    if (!isFinite(mpp) || mpp <= 0) return;
    const targetM = mpp * 90;
    const unit = config.getUnits().distance;
    let meters: number;
    let label: string;
    if (unit === 'mi') {
      const ft = targetM * 3.28084;
      if (ft < 2640) {
        const nice = niceNumber(ft);
        meters = nice / 3.28084;
        label = `${nice} ft`;
      } else {
        const nice = niceNumber(targetM / 1609.344);
        meters = nice * 1609.344;
        label = `${nice} mi`;
      }
    } else if (unit === 'nmi') {
      const nice = niceNumber(targetM / 1852);
      meters = nice * 1852;
      label = `${nice} NM`;
    } else {
      const nice = niceNumber(targetM);
      meters = nice;
      label = nice >= 1000 ? `${(nice / 1000).toFixed(nice % 1000 === 0 ? 0 : 1)} km` : `${nice} m`;
    }
    $('scaleBar').style.width = `${meters / mpp}px`;
    $('scaleLabel').textContent = label;
  }

  // start paused at t=0; user presses play
  viewer.setTime(0);

  // Free the GPU resources only when the page is really going. A page kept in
  // the back/forward cache (`persisted`) comes back as it was, and a
  // beforeunload listener both disposed the scene it comes back to and kept
  // some browsers from caching the page at all.
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) viewer.dispose();
  });
}

main();
