/**
 * The analysis page's sidebar, which holds the analysis panel: open and
 * close (with a backdrop on a phone), a handle that drags its width or, on a
 * click, steps it through the width presets, and the width remembered.
 */
import { byId, followPanel } from './page-bar';

const SIDEBAR_STORAGE_KEY = 'glidecomp-sidebar-width';
/** Width presets as fractions of the window: 1/2, 1/3, collapsed (0). */
const WIDTH_PRESETS = [1/2, 1/3, 0];
const DEFAULT_SIDEBAR_WIDTH = 320; // px, default open width

/**
 * The preset a click on the handle steps to: the next one smaller than the
 * sidebar's width (as a fraction of the window), wrapping back to the
 * largest. Within 0.03 of a preset counts as on it.
 */
export function nextWidthPreset(currentFraction: number): number {
  for (const preset of WIDTH_PRESETS) {
    if (currentFraction > preset + 0.03) return preset;
  }
  return WIDTH_PRESETS[0];
}

/**
 * Wire the sidebar, its backdrop and its handle. `onResize` runs whenever the
 * map beside it changes size. Once per page.
 */
export function setupSidebar(onResize: () => void): { open(width?: number): void; close(): void } {
  const sidebar = byId('waypoint-sidebar');
  const sidebarBackdrop = byId('sidebar-backdrop');


  /** Open the sidebar to a given pixel width (0 = collapsed) */
  function openSidebar(width?: number): void {
    if (!sidebar) return;
    const w = width ?? (parseInt(localStorage.getItem(SIDEBAR_STORAGE_KEY) || '', 10) || DEFAULT_SIDEBAR_WIDTH);
    sidebar.style.width = w + 'px';
    sidebar.setAttribute('aria-hidden', 'false');
    if (window.innerWidth < 768) sidebarBackdrop?.classList.remove('hidden');
    syncHandlePosition();
    onResize();
  }

  /** Collapse the sidebar to 0 width */
  function closeSidebar(): void {
    if (!sidebar) return;
    sidebar.style.width = '0px';
    sidebar.setAttribute('aria-hidden', 'true');
    sidebarBackdrop?.classList.add('hidden');
    syncHandlePosition();
    onResize();
  }

  const resizeHandle = byId('sidebar-resize-handle');

  /** Keep the drag handle pinned to the sidebar's left edge */
  function syncHandlePosition(): void {
    if (!sidebar) return;
    // The bar keeps clear of the panel, and its Analysis button says whether it is open.
    followPanel(sidebar.style.width, sidebar.getAttribute('aria-hidden') === 'false');
    if (resizeHandle) resizeHandle.style.right = sidebar.style.width;
  }

  // The bar follows the panel only on a wide screen: re-check when the width changes.
  window.addEventListener('resize', syncHandlePosition);

  // Set up sidebar toggle for mobile
  if (sidebar && sidebarBackdrop) {
    sidebarBackdrop.addEventListener('click', () => closeSidebar());
    document.addEventListener('glidecomp:sidebar', ((e: CustomEvent) => {
      const detail = e.detail || {};
      if (detail.id && detail.id !== 'waypoint-sidebar') return;
      const isOpen = sidebar.getAttribute('aria-hidden') === 'false';
      if (detail.action === 'close' || (detail.action === undefined && isOpen)) {
        closeSidebar();
      } else {
        openSidebar();
      }
    }) as EventListener);
  }

  // Sidebar resize handle (drag + click-to-cycle)
  if (sidebar && resizeHandle) {
    let isDragging = false;
    let dragStartX = 0;
    let dragStartWidth = 0;
    let wasClick = true;

    // Restore saved width on load (sidebar starts collapsed until opened)
    syncHandlePosition();

    resizeHandle.addEventListener('pointerdown', (e: PointerEvent) => {
      isDragging = true;
      wasClick = true;
      dragStartX = e.clientX;
      dragStartWidth = sidebar.offsetWidth;
      resizeHandle.setPointerCapture(e.pointerId);
      sidebar.style.transition = 'none';
      resizeHandle.style.transition = 'none';
      e.preventDefault();
    });

    resizeHandle.addEventListener('pointermove', (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = dragStartX - e.clientX;
      if (Math.abs(dx) > 3) wasClick = false;
      const newWidth = Math.max(0, Math.min(window.innerWidth * 0.9, dragStartWidth + dx));
      sidebar.style.width = newWidth + 'px';
      syncHandlePosition();
      onResize();
    });

    resizeHandle.addEventListener('pointerup', () => {
      if (!isDragging) return;
      isDragging = false;
      sidebar.style.transition = '';
      resizeHandle.style.transition = '';

      if (wasClick) {
        // Cycle to the next smaller preset, wrapping back to largest
        const nextPreset = nextWidthPreset(sidebar.offsetWidth / window.innerWidth);

        if (nextPreset === 0) {
          closeSidebar();
        } else {
          const newWidth = Math.round(window.innerWidth * nextPreset);
          sidebar.setAttribute('aria-hidden', 'false');
          sidebar.style.width = newWidth + 'px';
          localStorage.setItem(SIDEBAR_STORAGE_KEY, String(newWidth));
          syncHandlePosition();
        }
      } else {
        // Save dragged width
        const w = sidebar.offsetWidth;
        if (w < 50) {
          closeSidebar();
        } else {
          sidebar.setAttribute('aria-hidden', w > 0 ? 'false' : 'true');
          localStorage.setItem(SIDEBAR_STORAGE_KEY, String(w));
        }
        syncHandlePosition();
      }
      onResize();
    });
  }

  return { open: openSidebar, close: closeSidebar };
}
