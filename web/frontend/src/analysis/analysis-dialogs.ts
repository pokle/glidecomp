// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Analysis page dialogs, file input / drag-and-drop, global keyboard
 * shortcuts, status banner and URL parameter helpers.
 */

import type { MapAnnotationLayer } from './map-annotations';
import { byId } from './page-bar';

const ANALYSIS_HINT_STORAGE_KEY = 'glidecomp-seen-analysis-hint';

export type StatusVariant = 'info' | 'success' | 'warning' | 'error';

/**
 * Show a status message in the page alert banner.
 */
export function showStatus(message: string, variant: StatusVariant): void {
  const statusEl = byId('status');
  const statusMessageEl = byId('status-message');

  if (!statusEl || !statusMessageEl) return;

  statusMessageEl.textContent = message;

  // Update alert styling based on variant
  statusEl.classList.remove('hidden', 'alert-info', 'alert-success', 'alert-warning', 'alert-destructive');

  const variantClasses: Record<string, string> = {
    info: '',
    success: 'alert-success',
    warning: 'alert-warning',
    error: 'alert-destructive',
  };

  if (variantClasses[variant]) {
    statusEl.classList.add(variantClasses[variant]);
  }

  // Auto-hide for success messages
  if (variant === 'success') {
    setTimeout(() => {
      statusEl.classList.add('hidden');
    }, 3000);
  }
}

/**
 * Take the status message down.
 */
export function hideStatus(): void {
  byId('status')?.classList.add('hidden');
}

/**
 * Update a URL query parameter without reloading the page.
 */
export function updateUrlParam(key: string, value: string | null): void {
  const params = new URLSearchParams(window.location.search);
  if (value) {
    params.set(key, value);
  } else {
    params.delete(key);
  }
  const newUrl = `${window.location.pathname}?${params.toString()}`;
  window.history.replaceState({}, '', newUrl);
}

/**
 * The markup's close controls, declared with data attributes rather than
 * inline `onclick=` handlers, which the CSP's `script-src 'self'`
 * (public/_headers) refuses:
 * - `data-dismiss-alert` hides its enclosing `.alert`;
 * - `data-close-dialog` closes its enclosing `<dialog>`;
 * - `data-backdrop-close` on a `<dialog>` closes it on a click on the
 *   backdrop (the dialog element itself, not its content).
 */
export function wireCloseControls(): void {
  document.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target instanceof HTMLDialogElement && target.hasAttribute('data-backdrop-close')) {
      target.close();
      return;
    }
    const alertButton = target.closest('[data-dismiss-alert]');
    if (alertButton) {
      alertButton.closest('.alert')?.classList.add('hidden');
      return;
    }
    if (target.closest('[data-close-dialog]')) {
      target.closest('dialog')?.close();
    }
  });
}

/**
 * Wire the hidden file input, its menu trigger and document-level drag and
 * drop for `.igc` and `.xctsk` files.
 */
export function setupFileDropAndInput(deps: {
  onLoadTaskFile: (file: File) => Promise<void>;
  onLoadIGCFiles: (files: File[]) => Promise<void>;
}): void {
  const igcFileInput = byId<HTMLInputElement>('igc-file');
  const dropZone = byId('drop-zone');
  const menuOpenIgc = byId('menu-open-igc');

  // Open IGC menu item triggers hidden file input
  menuOpenIgc?.addEventListener('click', () => {
    igcFileInput?.click();
  });

  // File input handler (supports multiple file selection)
  igcFileInput?.addEventListener('change', async (e) => {
    const files = (e.target as HTMLInputElement).files;
    if (!files || files.length === 0) return;

    const igcFiles: File[] = [];
    for (const file of files) {
      const name = file.name.toLowerCase();
      if (name.endsWith('.xctsk')) {
        await deps.onLoadTaskFile(file);
      } else if (name.endsWith('.igc')) {
        igcFiles.push(file);
      }
    }

    if (igcFiles.length > 0) {
      await deps.onLoadIGCFiles(igcFiles);
    }
  });

  // Drag and drop handlers - listen on document to work regardless of map library
  document.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone?.classList.add('drag-over');
  });

  document.addEventListener('dragleave', (e) => {
    // Only hide if leaving the document entirely (relatedTarget is null)
    if (e.relatedTarget === null) {
      dropZone?.classList.remove('drag-over');
    }
  });

  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    dropZone?.classList.remove('drag-over');

    const files = e.dataTransfer?.files;
    if (!files?.length) return;

    let recognized = false;
    const igcFiles: File[] = [];

    for (const file of files) {
      const name = file.name.toLowerCase();
      if (name.endsWith('.igc')) {
        recognized = true;
        igcFiles.push(file);
      } else if (name.endsWith('.xctsk')) {
        recognized = true;
        await deps.onLoadTaskFile(file);
      }
    }

    if (igcFiles.length > 0) {
      await deps.onLoadIGCFiles(igcFiles);
    }

    if (!recognized) {
      showStatus('Please drop IGC or XCTask files', 'warning');
    }
  });
}

/**
 * Wire the Import Task (XContest code) and Import AirScore (URL) modal
 * dialogs and their menu triggers.
 */
export function setupImportDialogs(deps: {
  onLoadTask: (code: string) => Promise<void>;
  onLoadAirScore: (url: string) => Promise<void>;
}): void {
  const importTaskDialog = byId<HTMLDialogElement>('import-task-dialog');
  const importTaskInput = byId<HTMLInputElement>('import-task-input');
  const menuImportTask = byId('menu-import-task');
  const importAirscoreDialog = byId<HTMLDialogElement>('import-airscore-dialog');
  const importAirscoreInput = byId<HTMLInputElement>('import-airscore-input');
  const menuImportAirscore = byId('menu-import-airscore');

  // Import task menu item -> opens import dialog
  menuImportTask?.addEventListener('click', () => {
    if (importTaskInput) {
      importTaskInput.value = '';
    }
    importTaskDialog?.showModal();
    importTaskInput?.focus();
  });

  // Import task dialog input handler
  importTaskInput?.addEventListener('keydown', async (e: Event) => {
    const keyEvent = e as KeyboardEvent;
    if (keyEvent.key === 'Enter') {
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      const code = importTaskInput.value.trim();
      if (code) {
        importTaskDialog?.close();
        await deps.onLoadTask(code);
      }
    } else if (keyEvent.key === 'Escape') {
      importTaskDialog?.close();
    }
  });

  // Import AirScore menu item -> opens AirScore dialog
  menuImportAirscore?.addEventListener('click', () => {
    if (importAirscoreInput) {
      importAirscoreInput.value = '';
    }
    importAirscoreDialog?.showModal();
    importAirscoreInput?.focus();
  });

  // Import AirScore dialog input handler
  importAirscoreInput?.addEventListener('keydown', async (e: Event) => {
    const keyEvent = e as KeyboardEvent;
    if (keyEvent.key === 'Enter') {
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      const url = importAirscoreInput.value.trim();
      if (url) {
        importAirscoreDialog?.close();
        await deps.onLoadAirScore(url);
      }
    } else if (keyEvent.key === 'Escape') {
      importAirscoreDialog?.close();
    }
  });
}

/**
 * Wire global keyboard shortcuts for the command menu, settings dialog and
 * map annotation tools.
 */
export function setupKeyboardShortcuts(deps: {
  toggleMore: () => void;
  openSettings: () => void;
  getAnnotationLayer: () => MapAnnotationLayer | null | undefined;
  toggleAnnotation: () => void;
  onAnnotationExit: () => void;
}): void {
  document.addEventListener('keydown', (e) => {
    // Skip shortcuts when typing in inputs, textareas, or contenteditable
    const tag = (e.target as HTMLElement).tagName;
    const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement).isContentEditable;

    if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
      e.preventDefault();
      deps.toggleMore();
      return;
    }
    // Cmd+, (or Ctrl+,) opens settings
    if ((e.metaKey || e.ctrlKey) && e.key === ',') {
      e.preventDefault();
      deps.openSettings();
      return;
    }

    // --- Annotation keyboard shortcuts ---
    const layer = deps.getAnnotationLayer();

    // Undo/redo only when annotation mode is active (avoid hijacking browser undo)
    if (layer?.isEnabled()) {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'z') {
        e.preventDefault();
        layer.redo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        layer.redo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'z') {
        e.preventDefault();
        layer.undo();
        return;
      }
      // Ctrl+Shift+Delete = clear all annotations
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'Delete') {
        e.preventDefault();
        layer.clearAll();
        return;
      }
    }

    // Don't fire single-key shortcuts when typing in inputs
    if (isInput) return;

    // 'D' toggles annotation mode (draw shortcut)
    if (e.key === 'd' || e.key === 'D') {
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        deps.toggleAnnotation();
        return;
      }
    }

    if (layer?.isEnabled()) {
      // 'E' switches to eraser
      if ((e.key === 'e' || e.key === 'E') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        layer.setMode('erase');
        return;
      }
      // Escape or 'V' exits annotation mode
      if (e.key === 'Escape' || e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        layer.setEnabled(false);
        deps.onAnnotationExit();
        return;
      }
    }
  });
}

/**
 * Show the one-time tooltip under the bar's Analysis button until dismissed
 * or after four seconds.
 */
export function showFirstVisitAnalysisHint(): void {
  if (localStorage.getItem(ANALYSIS_HINT_STORAGE_KEY)) return;

  // Under the bar's Analysis button
  const panelToggleContainer = byId('analysis-toggle');
  if (!panelToggleContainer) return;

  (panelToggleContainer as HTMLElement).style.position = 'relative';
  const tooltip = document.createElement('div');
  tooltip.className = 'analysis-tooltip';
  // A hint for the eye, not part of the button's name.
  tooltip.setAttribute('aria-hidden', 'true');
  tooltip.textContent = 'View flight analysis here';
  panelToggleContainer.appendChild(tooltip);

  const dismissTooltip = () => {
    tooltip.remove();
    localStorage.setItem(ANALYSIS_HINT_STORAGE_KEY, '1');
    document.removeEventListener('click', dismissTooltip);
  };

  // Auto-dismiss after 4s or on any click
  setTimeout(dismissTooltip, 4000);
  document.addEventListener('click', dismissTooltip);
}
