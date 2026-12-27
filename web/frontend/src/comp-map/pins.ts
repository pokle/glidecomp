/**
 * Where each pilot landed, as numbered pins that do not lie on top of one
 * another (docs/comp-map.md).
 *
 * Everybody in goal is one pin. Pilots who landed too near each other for
 * two pins are one pin as well, named by the best placed: "3 +2". The pin
 * being looked at always stands alone, on top. Pure, so it can be tested
 * without a screen.
 */

export interface Landing {
  id: string;
  rank: number;
  name: string;
  /** Frame units. */
  x: number;
  y: number;
}

export interface Pin {
  key: string;
  kind: "goal" | "pilots";
  /** Best placed first. */
  pilots: Landing[];
  x: number;
  y: number;
  label: string;
  /** How far below its place the pin is drawn, in pixels. Goal's is a flag,
   * over the place or under it, clear of whoever landed just short. */
  drop: number;
}

/** How far goal's flag may stand from its place: clear of a pin on the place
 * itself, or of one beside it as well. The first that hides nothing. */
const FLAG_PX = [-28, 28, -44, 44];

/** A pin's height, and the width of one with a single number, in pixels. It
 * is also the least distance between two targets (WCAG 2.5.8). */
export const PIN_PX = 26;

/** Digits at 12px in bold, and a pin's own sides. */
export const pinWidth = (label: string) => Math.max(PIN_PX, label.length * 7 + 12);

function pinOf(pilots: Landing[]): Pin {
  const sorted = [...pilots].sort((a, b) => a.rank - b.rank);
  const mean = (of: (p: Landing) => number) => sorted.reduce((sum, p) => sum + of(p), 0) / sorted.length;
  return {
    key: sorted[0].id,
    kind: "pilots",
    pilots: sorted,
    drop: 0,
    x: mean((p) => p.x),
    y: mean((p) => p.y),
    label: sorted.length > 1 ? `${sorted[0].rank} +${sorted.length - 1}` : String(sorted[0].rank),
  };
}

export function placePins({
  landings,
  goal,
  selectedId = null,
  pxPerUnit,
}: {
  landings: readonly Landing[];
  /** Who made goal, and where it is. */
  goal: { x: number; y: number; ids: ReadonlySet<string> } | null;
  selectedId?: string | null;
  /** How far apart things are on this screen. */
  pxPerUnit: number;
}): Pin[] {
  const inGoal: Landing[] = [];
  let pins: Pin[] = [];
  let selected: Pin | null = null;
  for (const l of landings) {
    const home = goal?.ids.has(l.id) ? goal : null;
    if (home) inGoal.push(l);
    if (l.id === selectedId) selected = pinOf([home ? { ...l, x: home.x, y: home.y } : l]);
    else if (!home) pins.push(pinOf([l]));
  }
  // Two at a time, until none touch: a pin of several is wider than its
  // parts, and may reach a neighbour they did not.
  const touch = (a: Pin, b: Pin) =>
    Math.abs(a.x - b.x) * pxPerUnit < (pinWidth(a.label) + pinWidth(b.label)) / 2 &&
    Math.abs((a.y - b.y) * pxPerUnit + a.drop - b.drop) < PIN_PX;
  for (let again = true; again; ) {
    again = false;
    for (let i = 0; i < pins.length && !again; i++) {
      const j = pins.findIndex((p, k) => k > i && touch(pins[i], p));
      if (j < 0) continue;
      const joined = pinOf([...pins[i].pilots, ...pins[j].pilots]);
      pins = pins.filter((_, k) => k !== i && k !== j);
      pins.push(joined);
      again = true;
    }
  }
  pins.sort((a, b) => a.pilots[0].rank - b.pilots[0].rank);
  if (goal && inGoal.length > 0) {
    inGoal.sort((a, b) => a.rank - b.rank);
    const flag = (drop: number): Pin => ({
      key: "goal",
      kind: "goal",
      pilots: inGoal,
      x: goal.x,
      y: goal.y,
      label: `${inGoal.length} in goal`,
      drop,
    });
    const hidden = (f: Pin) => pins.filter((p) => touch(f, p)).length;
    pins.unshift(FLAG_PX.map(flag).reduce((best, f) => (hidden(f) < hidden(best) ? f : best)));
  }
  if (selected) pins.push(selected);
  return pins;
}

/** The pin nearest a point, both in pixels, or null past `reach`. */
export function nearestPin(
  pins: ReadonlyArray<{ x: number; y: number }>,
  at: { x: number; y: number },
  reach: number
): number | null {
  let best: number | null = null;
  let least = reach;
  pins.forEach((p, i) => {
    const d = Math.hypot(p.x - at.x, p.y - at.y);
    if (d <= least) {
      least = d;
      best = i;
    }
  });
  return best;
}
