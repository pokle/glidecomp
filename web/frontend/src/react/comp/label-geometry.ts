/**
 * Boxes and lines for lettering a diagram: what a label covers, and whether
 * a line runs through it or across another. Diagram units, y down. Shared by
 * the open-distance diagram (its layout and its ring figures) and the results
 * record's pilot names (results-record/flight-labels.ts).
 */
import type { DiagramPoint } from "./task-diagram-layout";

/** An axis-aligned box, diagram units, y down. */
export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Where a label's `x` is: its start, its middle or its end. */
export type LabelAnchor = "start" | "middle" | "end";

/** How far a label's box reaches past its baseline and its ends, in font sizes. */
export interface LabelExtent {
  above: number;
  below: number;
  /** Beyond each end of the text. */
  pad: number;
}

/** A label with its halo: the ring figures and the results record's names. */
export const HALO_EXTENT: LabelExtent = { above: 0.8, below: 0.28, pad: 0.15 };

/** The text alone: the open-distance diagram's own labels. */
export const TEXT_EXTENT: LabelExtent = { above: 0.82, below: 0.26, pad: 0 };

/** The box a label covers: by default, its halo included. `y` is the baseline. */
export function labelBox(
  x: number,
  y: number,
  width: number,
  fontSize: number,
  anchor: LabelAnchor,
  extent: LabelExtent = HALO_EXTENT
): Box {
  const x0 = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
  const pad = fontSize * extent.pad;
  return {
    x0: x0 - pad,
    x1: x0 + width + pad,
    y0: y - fontSize * extent.above,
    y1: y + fontSize * extent.below,
  };
}

export function overlaps(a: Box, b: Box, margin = 0): boolean {
  return a.x0 < b.x1 + margin && a.x1 > b.x0 - margin && a.y0 < b.y1 + margin && a.y1 > b.y0 - margin;
}

export function covers(box: Box, p: DiagramPoint, margin: number): boolean {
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

export function distanceToSegment(p: DiagramPoint, a: DiagramPoint, b: DiagramPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
