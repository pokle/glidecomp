/**
 * The moment a mouse is pointing at, on the map or on the cross-section, for
 * the other of the two to show as well. It changes with every pixel the mouse
 * moves, so it is kept outside React's state: only what draws the marker
 * renders again, not the page.
 *
 * It is only ever a preview. The moment CHOSEN is the page's `scrubIndex`.
 */
import { useSyncExternalStore } from "react";

export interface PointedMoment {
  /** A fix number; null when nothing is pointed at. */
  get: () => number | null;
  set: (index: number | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createPointedMoment(): PointedMoment {
  let index: number | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => index,
    set: (next) => {
      if (next === index) return;
      index = next;
      for (const tell of listeners) tell();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const NOTHING = () => null;

export function usePointedMoment(pointed: PointedMoment): number | null {
  return useSyncExternalStore(pointed.subscribe, pointed.get, NOTHING);
}
