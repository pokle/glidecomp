/**
 * A track cut into its climbs and glides, end to end, for a map that shows
 * each as a line of its own (./track-export).
 *
 * The climbs and glides are `detectFlight()`'s, unchanged, so their numbers
 * are the analysis page's. But the detector calls everything between two
 * climbs a glide, circles and all, and a climb may be flown straight. On a
 * map, where the shape is plain to see, those names read as mistakes. So each
 * piece also says how it was flown, where the logger shows it.
 *
 * Outside the scoring import closure (web/scripts/scoring-fingerprint.ts).
 */
import { CIRCLE_DETAIL_MAX_INTERVAL_S } from './analysis/metrics/util';
import { detectCircles } from './circle-detector';
import { detectFlight } from './event-detector';
import { medianInterval } from './flight-summary';
import type { IGCFix } from './igc-parser';
import type { ClimbData, GlideData } from './segment-extractors';
import { resolveThresholds, type PartialThresholds } from './thresholds';

/** A climb shorter than this is a bump on the way more often than a thermal. */
const SHORT_CLIMB_SECONDS = 60;

/** A climb circled for less than this share of its fixes was flown straight. */
const CIRCLING_CLIMB_SHARE = 0.5;

/**
 * A glide circled for this share of its fixes is not a glide. The bar is
 * higher than a climb's because a glide starts as the pilot leaves a climb,
 * and the circle detector takes some seconds to see that the turning stopped.
 */
const CIRCLING_GLIDE_SHARE = 0.75;

/** One stretch of the track, both ends included. */
interface Stretch {
  from: number;
  to: number;
}

export type FlightPiece = Stretch &
  (
    | { kind: 'climb' | 'straight-climb' | 'short-climb'; climb: ClimbData }
    | { kind: 'glide' | 'circling'; glide: GlideData }
    /** Neither: the ground at each end, and what the detector left between. */
    | { kind: 'rest' }
  );

export interface FlightPieces {
  /**
   * In time order, each starting on the fix where the one before it ends, so
   * that together they draw every leg of the track once.
   */
  pieces: FlightPiece[];
  /**
   * False where the logger records too seldom to show a circle. Every climb
   * that is not short is then a `climb`, and every glide a `glide`.
   */
  circlesShown: boolean;
}

export function cutFlight(fixes: IGCFix[], thresholds?: PartialThresholds): FlightPieces {
  const { climbs, glides } = detectFlight(fixes, undefined, thresholds).segments;
  const interval = medianInterval(fixes, 0, fixes.length - 1);
  const circlesShown = interval !== null && interval <= CIRCLE_DETAIL_MAX_INTERVAL_S;

  const circling = new Uint8Array(fixes.length);
  if (circlesShown) {
    const { circlingSegments } = detectCircles(fixes, resolveThresholds(thresholds).circle);
    for (const s of circlingSegments) circling.fill(1, s.startIndex, s.endIndex + 1);
  }
  const circlingShare = ({ from, to }: Stretch) => {
    let count = 0;
    for (let i = from; i <= to; i++) count += circling[i];
    return count / (to - from + 1);
  };

  const found: FlightPiece[] = [];
  for (const climb of climbs) {
    const at = { from: climb.segment.startIndex, to: climb.segment.endIndex };
    const short = climb.duration < SHORT_CLIMB_SECONDS;
    const straight = circlesShown && circlingShare(at) < CIRCLING_CLIMB_SHARE;
    found.push({ ...at, kind: short ? 'short-climb' : straight ? 'straight-climb' : 'climb', climb });
  }
  for (const glide of glides) {
    const at = { from: glide.segment.startIndex, to: glide.segment.endIndex };
    found.push({ ...at, kind: circlingShare(at) >= CIRCLING_GLIDE_SHARE ? 'circling' : 'glide', glide });
  }
  found.sort((a, b) => a.from - b.from);

  const pieces: FlightPiece[] = [];
  let reached = 0;
  for (const piece of found) {
    const before = pieces.at(-1);
    // A glide ends one fix before the climb that follows it: one leg, which
    // is the glide's to draw.
    if (before && piece.from === reached + 1) before.to = piece.from;
    else if (piece.from > reached) pieces.push({ kind: 'rest', from: reached, to: piece.from });
    pieces.push(piece);
    reached = piece.to;
  }
  if (reached < fixes.length - 1) pieces.push({ kind: 'rest', from: reached, to: fixes.length - 1 });
  return { pieces, circlesShown };
}
