/**
 * Where each ring's distance is lettered on the open-distance diagram once
 * the task has flights: beside the field.
 *
 * A reader finds how far a flight got by following a ring from the flight's
 * end to its figure. A figure on a bearing clear of the flights can be a
 * quarter of the way round the diagram, and that is a long way to follow a
 * dashed line. So each ring's figure sits where the ring leaves the field:
 * just outside the outermost flight that crosses it, on the same side of the
 * field for every ring, so they read down that side like a ruler laid along
 * the field. A ring that no flight reaches has its figure on the field's own
 * line.
 *
 * The side is the one that letters the most rings, then the one that keeps
 * them nearest the field. A ring whose figure would have to go a long way
 * round on that side, past the names already lettered, goes on the other
 * side if it is much nearer there; one with room on neither is left without
 * a figure.
 *
 * Two callers. The task page's layout (open-distance-diagram-layout.ts),
 * where the field is each flight's straight scored line; and the results
 * record's map (results-record/open-distance-diagram-pdf.ts), where it is
 * every pilot's tracklog and the pilots' names are lettered first. Before a
 * task has flights, the layout letters its rings along one bearing instead.
 *
 * Pure geometry in diagram units (y down): the caller passes each figure's
 * width, and the tests run without a font.
 */
import { crosses, labelBox, overlaps, type Box } from "./label-geometry";
import type { DiagramPoint } from "./task-diagram-layout";

export interface RingLabelRequest {
  /** The ring's value in the reader's unit. */
  value: number;
  /** The ring's radius, diagram units. */
  radius: number;
  text: string;
  /** The text's measured width at `fontSize`, diagram units. */
  width: number;
}

export interface PlacedRingLabel {
  value: number;
  text: string;
  /** The text's middle, and its baseline. */
  x: number;
  y: number;
  /** What the figure covers, halo included. */
  box: Box;
}

export interface RingLabelOptions {
  width: number;
  height: number;
  fontSize: number;
  /** The launch: the rings' centre. */
  centre: DiagramPoint;
  /** Every flight as drawn: a tracklog, or a straight scored line. */
  field: DiagramPoint[][];
  /**
   * Other lines a figure must not sit across, which are not the field: the
   * record's leaders from a pilot's name to its dot. A leader to a name at the
   * frame's edge runs a long way out of the field, and a ring's figure is not
   * wanted out there with it.
   */
  lines?: DiagramPoint[][];
  /** Every flight's end. */
  ends: DiagramPoint[];
  /** Other marks a figure must not cover: the landmarks, the launch. */
  marks: DiagramPoint[];
  /** Boxes already lettered: the launch's name, the flights' names. */
  avoid: Box[];
  /** Kept clear inside the frame's edge. */
  inset?: number;
}

/** How far round a ring a figure may move from the field, in font sizes. */
const MAX_ARC_EM = 30;
/** The step it moves in, in font sizes of arc. */
const STEP_EM = 1 / 3;
/** How much nearer the field the other side must be to take a figure, in font sizes. */
const SIDE_COST_EM = 5;

interface Segment {
  a: DiagramPoint;
  b: DiagramPoint;
  /** The nearest and furthest the segment's ends are from the centre. */
  near: number;
  far: number;
}

/**
 * Each ring's figure, beside the field (null for a ring with no room), in
 * the order asked. All null when there is no field to be beside: the caller
 * then keeps the page's ruler.
 */
export function placeRingLabels(rings: RingLabelRequest[], options: RingLabelOptions): Array<PlacedRingLabel | null> {
  const { width, height, fontSize: fs, centre } = options;
  const inset = options.inset ?? 3;
  if (options.ends.length === 0) return rings.map(() => null);

  // The field's direction: where its ends point, all together.
  let sx = 0;
  let sy = 0;
  for (const e of options.ends) {
    const length = Math.hypot(e.x - centre.x, e.y - centre.y) || 1;
    sx += (e.x - centre.x) / length;
    sy += (e.y - centre.y) / length;
  }
  const axis = Math.atan2(sy, sx);
  /** An angle from the field's direction, in (−π, π]. */
  const relative = (p: DiagramPoint) => {
    let a = Math.atan2(p.y - centre.y, p.x - centre.x) - axis;
    while (a <= -Math.PI) a += 2 * Math.PI;
    while (a > Math.PI) a -= 2 * Math.PI;
    return a;
  };
  const distance = (p: DiagramPoint) => Math.hypot(p.x - centre.x, p.y - centre.y);

  const segmentsOf = (lines: DiagramPoint[][]) => {
    const out: Segment[] = [];
    for (const line of lines) {
      for (let i = 1; i < line.length; i++) {
        const da = distance(line[i - 1]);
        const db = distance(line[i]);
        out.push({ a: line[i - 1], b: line[i], near: Math.min(da, db), far: Math.max(da, db) });
      }
    }
    return out;
  };
  const segments = segmentsOf(options.field);
  /** Everything a figure must not sit across. */
  const barriers = [...segments, ...segmentsOf(options.lines ?? [])];
  const covered = [...options.ends, ...options.marks];

  /** The angles at which the field meets a ring: its tracks, and its ends on it. */
  const meetings = (r: number) => {
    const out: number[] = [];
    for (const s of segments) {
      if (s.near > r || s.far < r) continue;
      const da = distance(s.a);
      const db = distance(s.b);
      const t = db === da ? 0 : (r - da) / (db - da);
      out.push(relative({ x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t }));
    }
    for (const e of options.ends) if (Math.abs(distance(e) - r) < fs) out.push(relative(e));
    return out;
  };

  /**
   * One ring's figure on one side of the field (+1 or −1, the way the angle
   * turns), as near the field as it is clear, with how far round it moved.
   */
  const placeOn = (ring: RingLabelRequest, side: 1 | -1, taken: Box[]) => {
    const r = ring.radius;
    const angles = meetings(r);
    // Start where the field's outermost track on this side meets the ring.
    const edge = angles.length > 0 ? Math.max(...angles.map((a) => side * a)) : 0;
    const slack = ring.width / 2 + fs * 1.5;
    const nearby = barriers.filter((s) => s.near <= r + slack && s.far >= r - slack);
    for (let arc = 0; arc <= MAX_ARC_EM * fs; arc += STEP_EM * fs) {
      const turn = side * (edge + arc / r);
      if (Math.abs(turn) > Math.PI) break;
      const angle = axis + turn;
      const x = centre.x + Math.cos(angle) * r;
      // The baseline under the ring, so the figure sits across it.
      const y = centre.y + Math.sin(angle) * r + fs * 0.34;
      const box = labelBox(x, y, ring.width, fs, "middle");
      if (box.x0 < inset || box.x1 > width - inset || box.y0 < inset || box.y1 > height - inset) continue;
      if (taken.some((t) => overlaps(box, t, 1.5))) continue;
      if (covered.some((p) => p.x > box.x0 - 2 && p.x < box.x1 + 2 && p.y > box.y0 - 2 && p.y < box.y1 + 2)) continue;
      if (nearby.some((s) => crosses(box, s.a, s.b))) continue;
      return { label: { value: ring.value, text: ring.text, x, y, box }, arc };
    }
    return null;
  };

  const sideOf = (side: 1 | -1) => {
    const taken = [...options.avoid];
    let arc = 0;
    let shown = 0;
    for (const ring of rings) {
      const found = placeOn(ring, side, taken);
      if (!found) continue;
      taken.push(found.label.box);
      arc += found.arc;
      shown++;
    }
    return { shown, arc };
  };
  const a = sideOf(1);
  const b = sideOf(-1);
  const preferred: 1 | -1 = a.shown > b.shown || (a.shown === b.shown && a.arc <= b.arc) ? 1 : -1;

  // Each figure on the preferred side, unless the other side has it much
  // nearer the field: a figure far round its ring is the thing to avoid.
  const taken = [...options.avoid];
  return rings.map((ring) => {
    const here = placeOn(ring, preferred, taken);
    const there = placeOn(ring, preferred === 1 ? -1 : 1, taken);
    const found = !here ? there : !there ? here : there.arc + SIDE_COST_EM * fs < here.arc ? there : here;
    if (!found) return null;
    taken.push(found.label.box);
    return found.label;
  });
}
