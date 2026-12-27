/**
 * Which glide, climb or sink a click on the track or the sparkline means
 * (analysis-panel.ts).
 */
import type { FlightEvent } from '@glidecomp/engine';

/**
 * Find the nearest segment-based event to a fix index from a list of candidates.
 * Checks containment first, then finds the closest segment start/end.
 */
export function findNearestSegmentEvent(fixIndex: number, candidates: { segment: { startIndex: number; endIndex: number }; sourceEvent: FlightEvent }[]): FlightEvent | null {
  if (candidates.length === 0) return null;

  // First check if fixIndex falls inside any segment
  for (const c of candidates) {
    if (fixIndex >= c.segment.startIndex && fixIndex <= c.segment.endIndex) {
      return c.sourceEvent;
    }
  }

  // Otherwise find the segment whose start or end is closest
  let best: FlightEvent | null = null;
  let bestDist = Infinity;
  for (const c of candidates) {
    const distToStart = Math.abs(fixIndex - c.segment.startIndex);
    const distToEnd = Math.abs(fixIndex - c.segment.endIndex);
    const dist = Math.min(distToStart, distToEnd);
    if (dist < bestDist) {
      bestDist = dist;
      best = c.sourceEvent;
    }
  }
  return best;
}
