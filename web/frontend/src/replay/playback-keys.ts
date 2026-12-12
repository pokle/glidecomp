/**
 * The replay's playback keys (documented in the ⌨ popover): which key does
 * what, and when a key belongs to the control it was pressed on instead.
 * Pure, so the rules have a test; main.ts listens and acts.
 */

/** Track seconds per ←/→ press; ⇧ makes it ×10 (5 min). */
export const ARROW_STEP_S = 30;

export type PlaybackKey =
  | { kind: 'toggle' }
  | { kind: 'seek'; by: number }
  | { kind: 'speed'; dir: 1 | -1 }
  | { kind: 'start' }
  | { kind: 'end' };

type KeyPress = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey' | 'target'>;

/** What a key press does to playback, or null when it is not ours. */
export function playbackKeyFor(e: KeyPress): PlaybackKey | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null; // browser/system chords stay theirs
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
      (e.key === ' ' && (t instanceof HTMLButtonElement || t?.tagName === 'SUMMARY')))
  )
    return null;
  switch (e.key) {
    case ' ':
      return { kind: 'toggle' };
    case 'ArrowLeft':
    case 'ArrowRight':
      return { kind: 'seek', by: (e.key === 'ArrowRight' ? 1 : -1) * ARROW_STEP_S * (e.shiftKey ? 10 : 1) };
    case 'ArrowUp':
    case 'ArrowDown':
      return { kind: 'speed', dir: e.key === 'ArrowUp' ? 1 : -1 };
    case 'Home':
      return { kind: 'start' };
    case 'End':
      return { kind: 'end' };
  }
  return null;
}
