/**
 * What the report card's map shows, worked out from the report card and the
 * tracklog. Pure: no fetch, no DOM. The map itself is FlightMap.tsx.
 */
import { boundsOf, unionBounds, type Bounds } from "@glidecomp/base-map/frame";
import { groundOf, type Reach } from "@glidecomp/base-map/ground";
import { turnpointLabel, type IGCFix } from "@glidecomp/engine";
import { nearestFixIndexByTime } from "../../analysis/map-geometry";
import type { FlightLeg } from "./flight-comparison";
import type { ReportCard } from "./report-card";

/** A line of the explanation that happened at a place. */
export interface MapStep {
  /** The explanation item's id. */
  id: string;
  /** What it is called on the map, in a word or two. */
  name: string;
  lat: number;
  lon: number;
  /** Null for a manual flight, and for a place worked out from the route. */
  timeMs: number | null;
  /** A supporting fact, such as a crossing that did not count. It is on the
   * map only while it is the one chosen: a pilot can cross the start twenty
   * times. */
  minor: boolean;
}

const NAMES: Record<string, string> = {
  "best-progress": "Best distance",
  landing: "Landing",
  origin: "Distance starts",
  furthest: "Furthest point",
};

type Card = Pick<ReportCard, "explanation" | "eventsByItem" | "mapTask" | "hasTrack">;

export function mapSteps(card: Card): MapStep[] {
  const { explanation, eventsByItem, mapTask, hasTrack } = card;
  const nameOf = (id: string, type: string): string => {
    const reached = /^reaching-(\d+)$/.exec(id);
    if (reached) {
      if (type === "goal_reaching") return "Goal";
      const i = Number(reached[1]);
      return mapTask.turnpoints[i]?.waypoint.name.trim() || turnpointLabel(mapTask, i);
    }
    if (type === "start_crossing") return "Not the start";
    if (id === "start" || id.startsWith("start-crossing-")) return "Start";
    // A manual flight's best distance and its furthest point are both where
    // the pilot was reported to have landed.
    if (!hasTrack && (id === "best-progress" || id === "furthest")) return "Landing";
    // What is left was crossed too high, too low or too late.
    return NAMES[id] ?? "Not counted";
  };
  return explanation.sections.flatMap(({ items }) =>
    items.flatMap((item): MapStep[] => {
      const event = eventsByItem.get(item.id);
      if (!event) return [];
      const ms = event.time.getTime();
      return [
        {
          id: item.id,
          name: nameOf(item.id, event.type),
          lat: event.latitude,
          lon: event.longitude,
          timeMs: ms > 0 ? ms : null,
          minor: item.emphasis === "muted",
        },
      ];
    }),
  );
}

/** A flight that makes the map more than this many times as wide or as tall
 * as the task's ground is not beside the task: another day's, or another
 * country's. */
const FAR_OFF = 3;

const span = (b: Bounds) => ({ lat: b.north - b.south, lon: b.east - b.west });

/**
 * The ground to show, and whether the flight is on it.
 *
 * It is the task's own ground, however far anybody flew, so it is the same
 * for every pilot of the task and does not move when this one's track
 * arrives. A flight that leaves it widens it. One nowhere near the task (a
 * withheld track often is) does not, or the task would be a dot.
 */
export function flightGround(
  card: Pick<ReportCard, "mapTask" | "openDistanceLine" | "bestProgressRoute"> & { steps: readonly MapStep[] },
  reach: Reach | null,
  flown: Bounds | null,
): { bounds: Bounds | null; flightIsFarOff: boolean } {
  const line = card.openDistanceLine;
  const task = unionBounds(
    groundOf([{ turnpoints: card.mapTask.turnpoints, reach }]),
    boundsOf([
      ...card.steps,
      ...(card.bestProgressRoute?.coords ?? []),
      ...(line ? [line.origin, line.end] : []),
    ]),
  );
  if (!task || !flown) return { bounds: task ?? flown, flightIsFarOff: false };
  const both = unionBounds(task, flown)!;
  const was = span(task);
  const is = span(both);
  // Half a degree is a near miss, whatever the size of the task.
  const farOff =
    is.lat > Math.max(was.lat * FAR_OFF, was.lat + 0.5) || is.lon > Math.max(was.lon * FAR_OFF, was.lon + 0.5);
  return { bounds: farOff ? task : both, flightIsFarOff: farOff };
}

/** What the map brings out of the flight. Null: all of it, evenly. */
export type Emphasis = { from: number; to: number; leg: FlightLeg | null } | null;

/**
 * The leg picked, or the flight up to the moment chosen: a pilot who crosses
 * one cylinder five times is only readable cut at the crossing in question.
 * `tracing` says the reader last asked for a moment rather than for the leg.
 */
export function emphasisOf(
  fixes: IGCFix[] | null,
  { leg, moment, tracing }: { leg: FlightLeg | null; moment: number | null; tracing: boolean },
): Emphasis {
  if (!fixes || fixes.length < 2) return null;
  if (leg && !tracing) {
    return {
      from: nearestFixIndexByTime(fixes, leg.fromMs),
      to: nearestFixIndexByTime(fixes, leg.toMs),
      leg,
    };
  }
  return moment === null ? null : { from: 0, to: moment, leg: null };
}
