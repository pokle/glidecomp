/**
 * What a pilot earned for each part of the score and what they lost, for the
 * bar at the top of the report card. Read off the published points; nothing
 * is worked out again.
 */
import type { ClassScore, PilotScoreEntry } from "../comp/types";

export type PointsPartId = "distance" | "time" | "leading" | "arrival";

export interface PointsPart {
  id: PointsPartId;
  label: string;
  /** Points, to the tenth the scores publish. */
  earned: number;
  available: number;
  lost: number;
}

export interface PointsSplit {
  parts: PointsPart[];
  /** Points taken off the sum of the parts; negative was added. */
  penalty: number;
  total: number;
}

const tenth = (v: number) => Math.round(v * 10) / 10;

/** "485.6", "1000". */
export function fmtPoints(v: number): string {
  return String(tenth(v));
}

const PARTS: Array<{ id: PointsPartId; label: string }> = [
  { id: "distance", label: "Distance" },
  { id: "time", label: "Time" },
  { id: "leading", label: "Leading" },
  { id: "arrival", label: "Arrival" },
];

/** Null when there was nothing to win, or a stored score lacks the points on
 * offer. */
export function pointsSplit(
  entry: PilotScoreEntry,
  available: ClassScore["available_points"] | undefined,
): PointsSplit | null {
  if (!available || !PARTS.some(({ id }) => available[id] > 0)) return null;
  const earnedOf: Record<PointsPartId, number> = {
    distance: entry.distance_points,
    time: entry.time_points,
    leading: entry.leading_points,
    arrival: entry.arrival_points,
  };
  const parts = PARTS.flatMap(({ id, label }): PointsPart[] => {
    const earned = tenth(earnedOf[id] ?? 0);
    const offer = Math.max(earned, tenth(available[id] ?? 0));
    if (offer <= 0) return [];
    return [{ id, label, earned, available: offer, lost: tenth(offer - earned) }];
  });
  // The amounts the scorer published, the ones the Penalties section prints.
  const percent = ((entry.penalty_percent ?? 0) / 100) * (entry.penalty_percent_of ?? 0);
  const penalty = tenth(percent + entry.penalty_points + (entry.jump_the_gun_penalty ?? 0));
  return { parts, penalty, total: tenth(entry.total_score) };
}
