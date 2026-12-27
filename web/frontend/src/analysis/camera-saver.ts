// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Debounced saving of a map's camera as the place maps open next. Each move
 * restarts the wait; `flush()` saves a pending camera now (on destroy, while
 * the map can still be read), so a pan just before leaving is kept. Off, it
 * never saves: a map that shows one thing in passing must not move where the
 * analysis map opens.
 */
export function createCameraSaver(
  save: () => void,
  { enabled, delayMs }: { enabled: boolean; delayMs: number }
): { moved(): void; flush(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = () => {
    timer = null;
    save();
  };
  return {
    moved() {
      if (!enabled) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, delayMs);
    },
    flush() {
      if (!timer) return;
      clearTimeout(timer);
      run();
    },
  };
}
