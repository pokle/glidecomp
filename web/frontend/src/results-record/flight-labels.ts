/**
 * A name and a distance for EVERY flight on the results record's
 * open-distance map (open-distance-diagram-pdf.ts).
 *
 * The task page names only the furthest flight: on a screen the scores table
 * sits under the drawing. On paper the map is the record of where each pilot
 * got to, so nobody is left unnamed. A crowded field cannot all be lettered
 * beside its own dot, so each label goes, in order of preference:
 *
 * 1. **Beside its dot**, on the side facing away from the launch where that
 *    is clear: inside the frame, over no other label, and with no other dot
 *    near enough to be mistaken for its own.
 * 2. **Near its dot, with a leader**: the nearest clear place round the dot,
 *    across the line from the launch before along it (a field strings out
 *    along that line, so across it is the way out of the crowd), with a
 *    hairline from the label to the dot. A leader crosses no label and no
 *    other leader, so it can be followed, and passes over another dot only
 *    where every way round costs more.
 * 3. **In a column at the left or right edge**, the side nearer its dot, with
 *    a leader. Within a column the labels keep the order of their dots from
 *    top to bottom, so no two of its leaders cross, and each sits as near
 *    level with its dot as the free rows allow. Where no row leaves both its
 *    name and its leader clear, the last column takes a row whose leader
 *    crosses something, and failing that any row.
 * 4. As a last resort, beside its dot all the same. A label that overlaps is
 *    still a label; one that is left out is a pilot missing from the record.
 *
 * Labels that can go beside or near their dot are placed one at a time, the
 * one with the fewest places left first, so a dot deep in a crowd gets its
 * way out before the space round the crowd fills; ties go furthest flight
 * first. Pure geometry in diagram units (y down), no PDF: the caller passes
 * each label's measured width, and the tests run without a font.
 */
import type { DiagramPoint } from "../react/comp/task-diagram-layout";

/** An axis-aligned box, diagram units, y down. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface FlightLabelRequest {
  id: string;
  text: string;
  /** The text's measured width at `fontSize`, diagram units. */
  width: number;
  /** The flight's end dot. */
  point: DiagramPoint;
}

export interface PlacedFlightLabel {
  id: string;
  text: string;
  /** Where the text is drawn: `x` at its `anchor`, `y` on its baseline. */
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  /** What the label covers, halo included. */
  box: Box;
  /** From the label's edge to its dot, for a label away from its dot. */
  leader: { from: DiagramPoint; to: DiagramPoint } | null;
}

export interface FlightLabelOptions {
  width: number;
  height: number;
  fontSize: number;
  /** The launch: a label beside its dot faces away from it. */
  origin: DiagramPoint;
  /** Boxes already lettered (the launch name). */
  avoid: Box[];
  /** Marks a label must not cover: every flight's dot, every landmark. A
   * label beside its dot keeps a font size clear of all but its own. */
  marks: DiagramPoint[];
  /** From a dot's centre to its label. */
  gap: number;
  /** Kept clear inside the frame's edge. */
  inset?: number;
}

/** The box a label covers, its halo included. */
export function labelBox(x: number, y: number, width: number, fontSize: number, anchor: PlacedFlightLabel["anchor"]): Box {
  const x0 = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
  const pad = fontSize * 0.15;
  return { x0: x0 - pad, x1: x0 + width + pad, y0: y - fontSize * 0.8, y1: y + fontSize * 0.28 };
}

export function overlaps(a: Box, b: Box, margin = 0): boolean {
  return a.x0 < b.x1 + margin && a.x1 > b.x0 - margin && a.y0 < b.y1 + margin && a.y1 > b.y0 - margin;
}

function covers(box: Box, p: DiagramPoint, margin: number): boolean {
  return p.x > box.x0 - margin && p.x < box.x1 + margin && p.y > box.y0 - margin && p.y < box.y1 + margin;
}

/** Whether the segment a→b passes through `box` (Liang–Barsky). */
export function crosses(box: Box, a: DiagramPoint, b: DiagramPoint): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edges: Array<[number, number]> = [
    [-dx, a.x - box.x0],
    [dx, box.x1 - a.x],
    [-dy, a.y - box.y0],
    [dy, box.y1 - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
}

function orientation(a: DiagramPoint, b: DiagramPoint, c: DiagramPoint): number {
  return Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
}

/** Whether segments a–b and c–d cross (touching at an end does not count). */
export function segmentsCross(a: DiagramPoint, b: DiagramPoint, c: DiagramPoint, d: DiagramPoint): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

function distanceToSegment(p: DiagramPoint, a: DiagramPoint, b: DiagramPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

type Leader = { from: DiagramPoint; to: DiagramPoint };

interface Candidate {
  x: number;
  y: number;
  anchor: PlacedFlightLabel["anchor"];
  box: Box;
  leader: Leader | null;
  cost: number;
}

/** Directions round a dot a leadered label may sit in. */
const DIRECTIONS = 16;
/** How far out, in font sizes, a leadered label may sit. */
const REACH = [2.5, 4, 6, 9, 13, 18, 25, 34, 45];

/**
 * Whether two leaders cannot both be followed: they cross, or one runs so
 * close beside the other that the eye slips from one to the other. The last
 * few points before each dot do not count: there the dots are drawn over
 * them, and two pilots who landed together have leaders that meet.
 */
function tangled(a: Leader, b: Leader): boolean {
  const trim = (l: Leader): Leader => {
    const length = Math.hypot(l.from.x - l.to.x, l.from.y - l.to.y);
    const t = length === 0 ? 0 : Math.min(1, 3 / length);
    return { from: l.from, to: { x: l.to.x + (l.from.x - l.to.x) * t, y: l.to.y + (l.from.y - l.to.y) * t } };
  };
  const p = trim(a);
  const q = trim(b);
  if (segmentsCross(p.from, p.to, q.from, q.to)) return true;
  const near = (m: Leader, n: Leader) =>
    [0, 0.25, 0.5, 0.75, 1].some((t) => {
      const point = { x: m.from.x + (m.to.x - m.from.x) * t, y: m.from.y + (m.to.y - m.from.y) * t };
      return distanceToSegment(point, n.from, n.to) < 1.5;
    });
  return near(p, q) || near(q, p);
}

export function placeFlightLabels(
  requests: FlightLabelRequest[],
  options: FlightLabelOptions
): PlacedFlightLabel[] {
  const { width, height, fontSize: fs, origin, gap } = options;
  const inset = options.inset ?? 3;
  const taken: Box[] = [...options.avoid];
  const placed = new Map<string, PlacedFlightLabel>();

  const leaders: Leader[] = [];
  const same = (a: DiagramPoint, b: DiagramPoint | null) => b !== null && a.x === b.x && a.y === b.y;

  const inFrame = (b: Box) => b.x0 >= inset && b.x1 <= width - inset && b.y0 >= inset && b.y1 <= height - inset;
  /** No mark but `own` within `margin` of the box. */
  const uncovered = (b: Box, own: DiagramPoint | null, margin: number) =>
    !options.marks.some((m) => !same(m, own) && covers(b, m, margin));
  /** Room for a label: in the frame, over no other label or leader, and
   * clear of every mark but its own dot. */
  const clear = (b: Box, own: DiagramPoint | null) =>
    inFrame(b) &&
    !taken.some((t) => overlaps(b, t, 0.6)) &&
    !leaders.some((l) => crosses(b, l.from, l.to)) &&
    uncovered(b, own, 1.2);
  const place = (label: PlacedFlightLabel) => {
    taken.push(label.box);
    if (label.leader) leaders.push(label.leader);
    placed.set(label.id, label);
  };

  // ---- 1 and 2. beside the dot, or near it with a leader --------------------
  // Every place a label could go that nothing placed yet can spoil: in the
  // frame, clear of the launch's name, and clear of every other dot — by a
  // font size beside the dot, where a nearer dot would read as the label's
  // own, and by half that for a label with a leader to follow.
  const candidatesOf = (r: FlightLabelRequest): Candidate[] => {
    const p = r.point;
    const ox = p.x - origin.x;
    const oy = p.y - origin.y;
    const length = Math.hypot(ox, oy) || 1;
    const outward = (dx: number, dy: number) => (dx * ox + dy * oy) / length;
    const out: Candidate[] = [];
    const fixed = (box: Box, margin: number) =>
      inFrame(box) && !options.avoid.some((t) => overlaps(box, t, 0.6)) && uncovered(box, p, margin);

    const d = gap * 0.7;
    const beside: Array<[number, number, number, number, PlacedFlightLabel["anchor"]]> = [
      [1, 0, p.x + gap, p.y + fs * 0.3, "start"],
      [-1, 0, p.x - gap, p.y + fs * 0.3, "end"],
      [0.7, -0.7, p.x + d, p.y - d, "start"],
      [-0.7, -0.7, p.x - d, p.y - d, "end"],
      [0.7, 0.7, p.x + d, p.y + d + fs * 0.7, "start"],
      [-0.7, 0.7, p.x - d, p.y + d + fs * 0.7, "end"],
      [0, -1, p.x, p.y - gap, "middle"],
      [0, 1, p.x, p.y + gap + fs * 0.8, "middle"],
    ];
    for (const [dx, dy, x, y, anchor] of beside) {
      const box = labelBox(x, y, r.width, fs, anchor);
      // Away from the launch first: that is the side the field is not on.
      if (fixed(box, fs)) out.push({ x, y, anchor, box, leader: null, cost: (1 - outward(dx, dy)) * 0.1 });
    }

    for (let i = 0; i < DIRECTIONS; i++) {
      const a = (i / DIRECTIONS) * 2 * Math.PI;
      const dx = Math.cos(a);
      const dy = Math.sin(a);
      // Across the line from the launch before along it: a field strings
      // out along that line, so across it is the way out of the crowd.
      const along = Math.abs(outward(dx, dy));
      const anchor: PlacedFlightLabel["anchor"] = dx > 0.3 ? "start" : dx < -0.3 ? "end" : "middle";
      for (const reach of REACH) {
        const x = p.x + dx * reach * fs;
        // The label's middle row on the circle, its near edge facing the dot.
        const y = p.y + dy * reach * fs + fs * 0.3;
        const box = labelBox(x, y, r.width, fs, anchor);
        if (!fixed(box, fs * 0.5)) continue;
        const end = { x: Math.max(box.x0, Math.min(box.x1, p.x)), y: Math.max(box.y0, Math.min(box.y1, p.y)) };
        if (options.avoid.some((t) => crosses(t, end, p))) continue;
        // A leader over another dot could be taken to end there, so it costs
        // a step further out; a dot on top of this one does not count.
        let over = 0;
        for (const m of options.marks) {
          if (Math.hypot(m.x - p.x, m.y - p.y) > 2.5 && distanceToSegment(m, end, p) < 2) over++;
        }
        out.push({ x, y, anchor, box, leader: { from: end, to: p }, cost: 1 + reach + along * 4 + over * 3 });
      }
    }
    return out.sort((m, n) => m.cost - n.cost);
  };

  /** Whether `c` can no longer be used once `label` is placed. */
  const spoils = (label: PlacedFlightLabel, c: Candidate) =>
    overlaps(c.box, label.box, 0.6) ||
    (label.leader !== null && crosses(c.box, label.leader.from, label.leader.to)) ||
    (c.leader !== null && crosses(label.box, c.leader.from, c.leader.to)) ||
    (c.leader !== null && label.leader !== null && tangled(c.leader, label.leader));

  // The label with the fewest places left goes first, to its best place: a
  // dot deep in a crowd has few ways out, and one on its own has many. Ties
  // go in the order asked, furthest flight first.
  const live = requests.map(candidatesOf);
  const open = new Set(requests.map((_, i) => i));
  const unplaced: FlightLabelRequest[] = [];
  while (open.size > 0) {
    let pick = -1;
    for (const i of open) {
      if (live[i].length === 0) continue;
      if (pick === -1 || live[i].length < live[pick].length) pick = i;
    }
    if (pick === -1) break;
    open.delete(pick);
    const r = requests[pick];
    const c = live[pick][0];
    const label: PlacedFlightLabel = { id: r.id, text: r.text, x: c.x, y: c.y, anchor: c.anchor, box: c.box, leader: c.leader };
    place(label);
    for (const i of open) live[i] = live[i].filter((other) => !spoils(label, other));
  }
  for (const i of open) unplaced.push(requests[i]);

  // ---- 3. in a column at the edge, with a leader ---------------------------
  const pitch = fs * 1.25;
  const firstBaseline = inset + fs * 0.85;
  const rows = Math.max(0, Math.floor((height - inset - fs * 0.3 - firstBaseline) / pitch) + 1);
  const baselineOf = (row: number) => firstBaseline + row * pitch;
  const columnBox = (side: "left" | "right", row: number, w: number) =>
    side === "left"
      ? labelBox(inset + fs * 0.15, baselineOf(row), w, fs, "start")
      : labelBox(width - inset - fs * 0.15, baselineOf(row), w, fs, "end");

  const columnLeader = (side: "left" | "right", box: Box, y: number, to: DiagramPoint): Leader => ({
    from: { x: side === "left" ? box.x1 + 1 : box.x0 - 1, y: y - fs * 0.3 },
    to,
  });

  /**
   * How badly a label fits a row: 0 when its name and its leader are both
   * clear, 1 when only its name is (the leader crosses something), 2 when
   * neither is. `taken` only grows between columns, so one side's answers
   * hold while it is settled.
   */
  const fitCache = new Map<string, number>();
  const fitAt = (side: "left" | "right", r: FlightLabelRequest, row: number) => {
    const key = `${side}:${r.id}:${row}`;
    let fit = fitCache.get(key);
    if (fit === undefined) {
      const box = columnBox(side, row, r.width);
      const leader = columnLeader(side, box, baselineOf(row), r.point);
      fit = !clear(box, null)
        ? 2
        : taken.some((t) => crosses(t, leader.from, leader.to)) || leaders.some((l) => tangled(leader, l))
          ? 1
          : 0;
      fitCache.set(key, fit);
    }
    return fit;
  };

  /**
   * Order-keeping assignment of `labels` (sorted top to bottom by dot) to
   * rows of one column, nearest their dots in total, using only rows that
   * fit at `level` or better (see fitAt). Null when they do not fit.
   */
  const assign = (side: "left" | "right", labels: FlightLabelRequest[], level: 0 | 1 | 2): number[] | null => {
    const n = labels.length;
    if (n === 0) return [];
    if (n > rows) return null;
    const cost = (i: number, row: number) =>
      fitAt(side, labels[i], row) > level ? Infinity : Math.abs(baselineOf(row) - labels[i].point.y);
    // best[i][j]: the least cost of the first i labels in the first j rows.
    const best: Float64Array[] = Array.from({ length: n + 1 }, () => new Float64Array(rows + 1).fill(Infinity));
    best[0].fill(0);
    for (let i = 1; i <= n; i++) {
      for (let j = i; j <= rows; j++) {
        best[i][j] = Math.min(best[i][j - 1], best[i - 1][j - 1] + cost(i - 1, j - 1));
      }
    }
    if (!Number.isFinite(best[n][rows])) return null;
    const out = new Array<number>(n);
    let j = rows;
    for (let i = n; i > 0; i--) {
      while (best[i][j] === best[i][j - 1]) j--;
      out[i - 1] = j - 1;
      j--;
    }
    return out;
  };

  const byDot = (a: FlightLabelRequest, b: FlightLabelRequest) => a.point.y - b.point.y || (a.id < b.id ? -1 : 1);
  const sides: Record<"left" | "right", FlightLabelRequest[]> = { left: [], right: [] };
  for (const r of unplaced) sides[r.point.x < width / 2 ? "left" : "right"].push(r);

  const settle = (side: "left" | "right", labels: FlightLabelRequest[], rowsFor: number[]) => {
    labels.forEach((r, i) => {
      const y = baselineOf(rowsFor[i]);
      const box = columnBox(side, rowsFor[i], r.width);
      place({
        id: r.id,
        text: r.text,
        x: side === "left" ? inset + fs * 0.15 : width - inset - fs * 0.15,
        y,
        anchor: side === "left" ? "start" : "end",
        box,
        leader: columnLeader(side, box, y, r.point),
      });
    });
  };

  // The busier side first, so what does not fit there can move across.
  const order: Array<"left" | "right"> =
    sides.left.length >= sides.right.length ? ["left", "right"] : ["right", "left"];
  for (const [k, side] of order.entries()) {
    const labels = sides[side].sort(byDot);
    let rowsFor = assign(side, labels, 0);
    if (k === 0) {
      const other = order[1];
      // Hand the label nearest the middle across, one at a time.
      while (!rowsFor && labels.length > 0) {
        let pick = 0;
        for (let i = 1; i < labels.length; i++) {
          const nearer = side === "left" ? labels[i].point.x > labels[pick].point.x : labels[i].point.x < labels[pick].point.x;
          if (nearer) pick = i;
        }
        sides[other].push(labels.splice(pick, 1)[0]);
        rowsFor = assign(side, labels, 0);
      }
    } else {
      // The last side takes what is left: names clear if not leaders, and
      // failing that anywhere in the column.
      rowsFor ??= assign(side, labels, 1) ?? assign(side, labels, 2);
    }
    // Clearance is measured against what is settled so far.
    fitCache.clear();
    if (rowsFor) settle(side, labels, rowsFor);
  }

  // ---- 4. nowhere clear: beside the dot all the same -----------------------
  for (const r of requests) {
    if (placed.has(r.id)) continue;
    const x = r.point.x + gap;
    const y = r.point.y + fs * 0.3;
    placed.set(r.id, { id: r.id, text: r.text, x, y, anchor: "start", box: labelBox(x, y, r.width, fs, "start"), leader: null });
  }

  return requests.map((r) => placed.get(r.id)!);
}
