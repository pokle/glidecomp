/**
 * One pilot's race against another's, leg by leg: the arithmetic behind the
 * report card's flight charts. Pure: no fetch, no DOM.
 *
 * Every time here is the scorer's. A pilot's clock starts at the gate they
 * took, or at their own start crossing where the task has no gates (S7F
 * §9.4), and each turnpoint is reached when the scorer says it was. §9.4
 * makes one second the smallest unit of time, so every instant is rounded to
 * the nearest second BEFORE anything is subtracted. That is what lets the
 * legs, the running gap and the parts of the gap add up exactly as printed,
 * and end on the difference between the two published times.
 */
import {
  getEffectiveESSIndex,
  getEffectiveSSSIndex,
  getGoalIndex,
  turnpointLabel,
  type PilotClimb,
  type TurnpointSequenceResult,
  type XCTask,
} from "@glidecomp/engine";
import type { PilotScoreEntry } from "../comp/types";

const toWholeSecondMs = (ms: number) => Math.round(ms / 1000) * 1000;

/** One leg of the race as one pilot flew it. The report card's map can draw
 * it: the two turnpoints, and the instants the pilot was at each. */
export interface FlightLeg {
  /** 1 for the leg out of the start. What the charts and the address say. */
  number: number;
  /** Turnpoints it runs between, as indexes into `ReportCard.mapTask`. */
  fromTaskIndex: number;
  toTaskIndex: number;
  /** Names of the two turnpoints, as the task spells them. */
  from: string;
  to: string;
  /** Epoch ms, whole seconds. The first leg starts with the pilot's clock. */
  fromMs: number;
  toMs: number;
  seconds: number;
}

export interface PilotRace {
  /** True when a start gate started the clock, false for the pilot's own
   * crossing. */
  gated: boolean;
  /** When the pilot's clock started. */
  clockMs: number;
  /** When they crossed the start. Before the clock for an early start. */
  crossingMs: number;
  /** Completed legs in order, up to the end of the speed section. */
  legs: FlightLeg[];
  /** They reached goal the moment the speed section ended: the last
   * turnpoint is both, or the two share a cylinder. */
  essIsGoal: boolean;
}

/** Names of a race's turnpoints. One the race visits twice also carries its
 * place in the task, or a leg would read "KOSCI to KOSCI". */
function placeNamer(task: XCTask, first: number, last: number): (taskIndex: number) => string {
  const names = task.turnpoints.map((tp) => tp.waypoint.name.trim());
  const inRace = names.slice(first, last + 1);
  return (i) => {
    const label = turnpointLabel(task, i);
    if (!names[i]) return label;
    return inRace.filter((n) => n === names[i]).length > 1 ? `${names[i]} (${label})` : names[i];
  };
}

/** The race a pilot flew, or null for a pilot who never started. `task` is the
 * task the result was resolved against (`ReportCard.mapTask`). */
export function pilotRace(task: XCTask, result: TurnpointSequenceResult): PilotRace | null {
  if (!result.sssReaching) return null;
  const sssIdx = Math.max(0, getEffectiveSSSIndex(task));
  const essIdx = getEffectiveESSIndex(task);
  const nameOf = placeNamer(task, sssIdx, essIdx);
  const reachedMs = (taskIndex: number) => {
    const r = result.sequence.find((s) => s.taskIndex === taskIndex);
    return r ? toWholeSecondMs(r.time.getTime()) : null;
  };
  const crossingMs = toWholeSecondMs(result.sssReaching.time.getTime());
  const clockMs = result.startGate
    ? toWholeSecondMs(result.startGate.time.getTime())
    : crossingMs;

  const legs: FlightLeg[] = [];
  let fromMs = clockMs;
  for (let i = sssIdx; i < essIdx; i++) {
    const toMs = reachedMs(i + 1);
    if (toMs === null) break;
    legs.push({
      number: legs.length + 1,
      fromTaskIndex: i,
      toTaskIndex: i + 1,
      from: nameOf(i),
      to: nameOf(i + 1),
      fromMs,
      toMs,
      seconds: (toMs - fromMs) / 1000,
    });
    fromMs = toMs;
  }
  const essMs = reachedMs(essIdx);
  return {
    gated: result.startGate !== undefined,
    clockMs,
    crossingMs,
    legs,
    essIsGoal: essMs !== null && essMs === reachedMs(getGoalIndex(task)),
  };
}

/**
 * Who a pilot is compared with: the best-placed other pilot of the class. That
 * is the winner for everyone else, and second place for the winner.
 */
export function pickRival(
  pilots: PilotScoreEntry[],
  pilotId: string,
): PilotScoreEntry | null {
  return pilots
    .filter((p) => p.comp_pilot_id !== pilotId && !p.track_excluded)
    .reduce<PilotScoreEntry | null>((best, p) => (!best || p.rank < best.rank ? p : best), null);
}

/**
 * Why a tracked pilot's race cannot be compared, when the scores alone say
 * so; null when it can be, and null with nothing worth saying.
 */
export function noComparisonReason(
  card: { flight: TurnpointSequenceResult | null; entry: PilotScoreEntry },
  race: PilotRace | null,
  rival: PilotScoreEntry | null,
): string | null {
  // An open-distance task has no legs, and a manual flight no times.
  if (!card.flight) return null;
  const name = card.entry.pilot_name;
  if (!race) return `${name} has no valid start, so there are no legs to compare.`;
  // S7F §13.3: scored for a distance, not for the race they flew.
  const early = (e: PilotScoreEntry) =>
    e.early_start_outcome === "hg_min_distance" || e.early_start_outcome === "pg_launch_to_sss";
  if (early(card.entry)) {
    return `${name} started too early for the race to be scored, so the legs are not compared.`;
  }
  if (!rival) return "No other pilot was scored in this class, so there is nobody to compare with.";
  if (early(rival)) {
    return `${rival.pilot_name} started too early for the race to be scored, so the legs are not compared.`;
  }
  if (race.legs.length === 0) {
    return `${name} reached no turnpoint after the start, so there are no legs to compare.`;
  }
  return null;
}

export interface ComparedLeg {
  number: number;
  from: string;
  to: string;
  mine: FlightLeg;
  theirs: FlightLeg;
  /** Seconds lost on this leg; negative is gained. */
  lost: number;
  /** Seconds behind at the end of it; negative is ahead. */
  behind: number;
}

export interface RaceComparison {
  mine: PilotRace;
  theirs: PilotRace;
  /** The legs both pilots completed. At least one. */
  legs: ComparedLeg[];
  /** Seconds behind at the end of the last of them; negative is ahead. */
  behind: number;
  /** Both reached the end of the speed section, so `behind` is the
   * difference between their published times. */
  finished: boolean;
  /** Where the comparison ends, for a sentence: "goal", or a turnpoint. */
  endsAt: string;
}

/** Null when there is no leg both pilots completed. */
export function compareRaces(
  task: XCTask,
  mine: PilotRace,
  theirs: PilotRace,
): RaceComparison | null {
  const count = Math.min(mine.legs.length, theirs.legs.length);
  if (count === 0) return null;
  let behind = 0;
  const legs = mine.legs.slice(0, count).map((leg, i): ComparedLeg => {
    const other = theirs.legs[i];
    const lost = leg.seconds - other.seconds;
    behind += lost;
    return {
      number: leg.number,
      from: leg.from,
      to: leg.to,
      mine: leg,
      theirs: other,
      lost,
      behind,
    };
  });
  const lastIndex = legs[count - 1].mine.toTaskIndex;
  const finished = lastIndex === getEffectiveESSIndex(task);
  return {
    mine,
    theirs,
    legs,
    behind,
    finished,
    endsAt: !finished
      ? legs[count - 1].to
      : mine.essIsGoal && theirs.essIsGoal
        ? "goal"
        : "the end of the speed section",
  };
}

/**
 * Whether a comparison that ran to the end of the speed section gives the
 * two published times. It always should: both come from the same engine. A
 * score and an analysis read either side of a re-score can disagree for a
 * moment, and a chart that contradicts the score above it is worse than none.
 */
export function agreesWithScores(
  cmp: RaceComparison,
  mine: Pick<PilotScoreEntry, "speed_section_time">,
  theirs: Pick<PilotScoreEntry, "speed_section_time">,
): boolean {
  if (!cmp.finished) return true;
  if (mine.speed_section_time == null || theirs.speed_section_time == null) return true;
  return cmp.behind === mine.speed_section_time - theirs.speed_section_time;
}

/** The leg the charts open on: the one that cost the most time, or for a
 * pilot who lost none, the one that gained the most. */
export function tellingLeg(cmp: RaceComparison): ComparedLeg {
  const most = (pick: (l: ComparedLeg) => number) =>
    cmp.legs.reduce((best, l) => (pick(l) > pick(best) ? l : best));
  const worst = most((l) => l.lost);
  return worst.lost > 0 ? worst : most((l) => -l.lost);
}

/** A climb as far as it falls inside the compared part of a race. */
export interface RaceClimb {
  /** Epoch ms, whole seconds, cut to the race. */
  fromMs: number;
  toMs: number;
  seconds: number;
  climbRate: number;
}

/** From the start crossing to the last turnpoint both pilots reached. */
function comparedSpan(cmp: RaceComparison, who: "mine" | "theirs"): [number, number] {
  return [cmp[who].crossingMs, cmp.legs[cmp.legs.length - 1][who].toMs];
}

/** The climbs in the compared part of one pilot's race. A climb they were in
 * as they crossed the start is cut there. */
export function climbsInRace(
  cmp: RaceComparison,
  who: "mine" | "theirs",
  climbs: PilotClimb[],
): RaceClimb[] {
  const [start, end] = comparedSpan(cmp, who);
  return climbs.flatMap((c) => {
    const fromMs = Math.max(start, toWholeSecondMs(c.fromMs));
    const toMs = Math.min(end, toWholeSecondMs(c.toMs));
    if (toMs <= fromMs) return [];
    return [{ fromMs, toMs, seconds: (toMs - fromMs) / 1000, climbRate: c.climbRate }];
  });
}

export interface ClimbSummary {
  count: number;
  seconds: number;
  /** Average over the time spent climbing, m/s; null with no climb. */
  climbRate: number | null;
}

export function summariseClimbs(climbs: RaceClimb[]): ClimbSummary {
  const seconds = climbs.reduce((sum, c) => sum + c.seconds, 0);
  return {
    count: climbs.length,
    seconds,
    climbRate:
      seconds > 0 ? climbs.reduce((sum, c) => sum + c.climbRate * c.seconds, 0) / seconds : null,
  };
}

export interface GapPart {
  id: "start" | "climbs" | "between";
  mine: number;
  theirs: number;
  /** Seconds this part put the pilot behind; negative is ahead. */
  lost: number;
  /** Seconds behind once this part is counted. */
  behind: number;
}

/**
 * The gap in three parts that add up to it exactly: getting across the start
 * after the clock started, time in climbs, and the rest of the time. All of
 * a pilot's race time is in one of the three, so nothing is left over.
 */
export function gapParts(
  cmp: RaceComparison,
  mineClimbs: RaceClimb[],
  theirClimbs: RaceClimb[],
): GapPart[] {
  const split = (who: "mine" | "theirs", climbs: RaceClimb[]) => {
    const [crossing, end] = comparedSpan(cmp, who);
    const start = (crossing - cmp[who].clockMs) / 1000;
    const climbing = summariseClimbs(climbs).seconds;
    return { start, climbs: climbing, between: (end - crossing) / 1000 - climbing };
  };
  const mine = split("mine", mineClimbs);
  const theirs = split("theirs", theirClimbs);
  let behind = 0;
  return (["start", "climbs", "between"] as const)
    // With no gates the clock starts at the crossing, and there is no wait.
    .filter((id) => id !== "start" || cmp.mine.gated || cmp.theirs.gated)
    .map((id) => {
      const lost = mine[id] - theirs[id];
      behind += lost;
      return { id, mine: mine[id], theirs: theirs[id], lost, behind };
    });
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** "9:39", "1:47:56". A negative time never reaches a reader without a word. */
export function clock(seconds: number): string {
  const s = Math.abs(Math.round(seconds));
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(mm).padStart(2, "0")}:${ss}` : `${mm}:${ss}`;
}

/** "+2:47", "−0:30", "0:00". */
export function signedClock(seconds: number): string {
  if (Math.round(seconds) === 0) return "0:00";
  return `${seconds < 0 ? "−" : "+"}${clock(seconds)}`;
}

/** "2:47 lost", "0:30 gained", "level". */
export function lostWords(seconds: number): string {
  if (seconds === 0) return "level";
  return `${clock(seconds)} ${seconds > 0 ? "lost" : "gained"}`;
}

/** "10:01 behind", "0:12 ahead", "level". */
export function behindWords(seconds: number): string {
  if (seconds === 0) return "level";
  return `${clock(seconds)} ${seconds > 0 ? "behind" : "ahead"}`;
}
