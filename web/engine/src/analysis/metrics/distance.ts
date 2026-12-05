// Copyright (c) 2026, Tushar Pokle.  All rights reserved.

/**
 * Distance-craft metric family — OPEN-DISTANCE tasks only (stage 2 of the
 * open-distance analysis; docs/2026-07-18-field-analysis-plan.md).
 *
 * An open-distance task is one take-off cylinder and a score in metres, so
 * the race-craft family (start timing, legs, ESS, the final glide) has
 * nothing to measure there. These metrics take its place and ask what the
 * format asks: how the distance was made.
 *
 *   dist.speed_made_good   scored distance ÷ time on task        (outcome)
 *   dist.time_on_task      the task window's length              (outcome)
 *   dist.launch_time       minutes after the field's first take-off
 *   dist.day_left          furthest point → the end of the day's lift
 *   dist.direction         scored line against straight downwind
 *   dist.track_efficiency  straight line ÷ path flown
 *   dist.ring_time_behind  the horserace, on rings of distance
 *   dist.band_time_lost    the waterfall, ring to ring
 *
 * Every one of them is marked `openDistance: 'only'`, so a race report does
 * not run or list them and is byte for byte what it was.
 *
 * "Time on task" throughout is the pilot's TASK WINDOW (task-window.ts): the
 * last exit from the take-off cylinder, or the take-off itself when that was
 * outside the cylinder, to the furthest fix. Metrics read only the
 * FieldContext; all geodesy goes through geo.ts; and every window is
 * measured in seconds, never in fixes, so the logger's rate does not decide
 * a value.
 */

import type {
  CategoricalReportSeries,
  FieldContext,
  MetricComputer,
  MetricOutput,
  PilotAnalysisContext,
  PilotMetricValue,
  ReportCell,
  ReportTable,
} from '../types';
import { bearingFromComponents, calculateBearing, ellipsoidDistance } from '../../geo';
import { mean } from '../stats';
import { HOUR_MS } from '../util';
import { BEST_HOUR_MIN_SHARE, hourlyClimbBuckets, wholeTaskWind } from './day-profile';
import { fmtSignedMinSec, trunc } from './racecraft';
import {
  allNullPerPilot,
  coarseLoggerGate,
  fixMsAt,
  na,
  taskWindowFixRange,
  taskWindowLineMeters,
} from './util';

// --- Tunables (named constants so the explanations stay honest) -------------

/** A scored line shorter than this has no direction worth reading, and a
 * straight line shorter than this no efficiency: where a pilot who flew
 * 2 km landed says where the nearest paddock was. */
const MIN_LINE_METERS = 5_000;
/** The path a pilot flew is read from one position every this many seconds,
 * for every pilot, whatever their logger records. */
const PATH_STEP_SECONDS = 10;
/** Under this the day's wind has no direction to fly along. */
const MIN_WIND_KMH = 5;
/** …and a wind from fewer circles than this is not a measurement. */
const MIN_WIND_ESTIMATES = 10;
/** A speed made good over less time on task than this is one glide's speed,
 * not a flight's: 557 m in half a minute reads 67 km/h. */
const MIN_SPEED_WINDOW_SECONDS = 10 * 60;
/** A band's reference time is the mean of this many fastest pilots through it. */
const FASTEST_FEW = 3;
/** Most rings the field's furthest flight is cut into. */
const MAX_RINGS = 12;
/**
 * Ring steps, in kilometres. MIRRORS the ladder the open-distance diagram
 * draws its rings on (`RING_STEPS` in
 * web/frontend/src/react/comp/open-distance-diagram-layout.ts) — copied, not
 * imported, because the engine holds no frontend code. The diagram picks a
 * step by how many pixels it has; this picks the smallest step that cuts the
 * furthest flight into no more than {@link MAX_RINGS}, which gives about 5
 * to 12 rings.
 */
const RING_STEPS_KM = [0.5, 1, 2, 5, 10, 25, 50, 100, 250, 500, 1000];

// --- Shared readings ---------------------------------------------------------

/** A pilot's time on task as fix indices and instants. */
interface OnTask {
  start: number;
  end: number;
  startMs: number;
  endMs: number;
  seconds: number;
}

/** The pilot's task window as fixes, or null when they have none to measure. */
function onTask(p: PilotAnalysisContext): OnTask | null {
  const range = taskWindowFixRange(p);
  if (range === null || range.end <= range.start) return null;
  const startMs = fixMsAt(p, range.start);
  const endMs = fixMsAt(p, range.end);
  if (endMs <= startMs) return null;
  return { start: range.start, end: range.end, startMs, endMs, seconds: (endMs - startMs) / 1000 };
}

/**
 * The window's fixes thinned to one every {@link PATH_STEP_SECONDS}: the
 * first, then each fix that many seconds or more after the last one kept,
 * and always the last. A 1 s logger and a 10 s logger give the same points,
 * which is the reason for it.
 */
function thinnedIndices(p: PilotAnalysisContext, w: OnTask): number[] {
  const out = [w.start];
  let lastMs = w.startMs;
  for (let i = w.start + 1; i < w.end; i++) {
    const ms = fixMsAt(p, i);
    if (ms - lastMs >= PATH_STEP_SECONDS * 1000) {
      out.push(i);
      lastMs = ms;
    }
  }
  out.push(w.end);
  return out;
}

/** "25" / "2.5" — kilometres with no trailing ".0". */
function kmText(meters: number): string {
  const km = meters / 1000;
  return Number.isInteger(km) ? String(km) : km.toFixed(1);
}

function instantCell(ms: number): ReportCell {
  return { t: new Date(ms).toISOString() };
}

// ---------------------------------------------------------------------------
// dist.speed_made_good and dist.time_on_task — the score taken apart
// ---------------------------------------------------------------------------

/** Each pilot's two factors of the score: null with no window or no distance. */
function scoreFactors(p: PilotAnalysisContext): { kmh: number; minutes: number; km: number } | null {
  const w = onTask(p);
  if (!w || p.score.flownDistance <= 0) return null;
  const km = p.score.flownDistance / 1000;
  return { kmh: km / (w.seconds / 3600), minutes: w.seconds / 60, km };
}

/**
 * "Did the pilots who went further fly faster or fly longer?"
 *
 * Distance is speed × time exactly, so log distance is log speed + log time,
 * and the variance of log distance splits into the covariance of each part
 * with it. The two shares sum to 100%. A share can pass 100% (and the other
 * go negative) when the parts pull against each other: pilots who flew
 * longer were slower. Null with fewer than three pilots or no spread.
 */
function fasterOrLonger(factors: { kmh: number; minutes: number; km: number }[]): string[] | null {
  const n = factors.length;
  if (n < 3) return null;
  const lnV = factors.map((f) => Math.log(f.kmh));
  const lnT = factors.map((f) => Math.log(f.minutes));
  const lnD = factors.map((f) => Math.log(f.km));
  const mD = mean(lnD);
  const cov = (xs: number[]): number => {
    const mX = mean(xs);
    let s = 0;
    for (let i = 0; i < n; i++) s += (xs[i] - mX) * (lnD[i] - mD);
    return s;
  };
  const varD = cov(lnD);
  if (!(varD > 0)) return null;
  const timeShare = Math.round((100 * cov(lnT)) / varD);
  const speedShare = 100 - timeShare;

  const speeds = factors.map((f) => f.kmh);
  const times = factors.map((f) => f.minutes);
  const range =
    `Speeds made good ran from ${Math.min(...speeds).toFixed(1)} to ${Math.max(...speeds).toFixed(1)} km/h, ` +
    `and times on task from ${Math.round(Math.min(...times))} to ${Math.round(Math.max(...times))} min.`;

  let answer: string;
  if (speedShare < 0) {
    answer =
      `The pilots who went further flew longer, and not faster: over ${n} pilots, time on task ` +
      'accounts for all of the spread in distance, and the pilots who flew longer were slower.';
  } else if (timeShare < 0) {
    answer =
      `The pilots who went further flew faster, and not longer: over ${n} pilots, speed made good ` +
      'accounts for all of the spread in distance, and the pilots who flew faster stopped sooner.';
  } else {
    const lead =
      timeShare >= 60
        ? 'The pilots who went further mostly flew longer'
        : speedShare >= 60
          ? 'The pilots who went further mostly flew faster'
          : 'The pilots who went further flew both faster and longer';
    answer =
      `${lead}: over ${n} pilots, time on task accounts for ${timeShare}% of the spread in ` +
      `distance and speed made good for ${speedShare}%.`;
  }
  return [answer, range];
}

const speedMadeGood: MetricComputer = {
  id: 'dist.speed_made_good',
  label: 'Speed made good over the scored distance',
  shortLabel: 'SpeedMG',
  unit: 'km/h',
  family: 'distance',
  openDistance: 'only',
  direction: 'higher',
  // One of the two factors of the score (distance = speed × time), not a
  // flying behaviour: kept out of the behaviour ranking, the style groups
  // and the similarity sheet like the race's outcome checks. Unlike those it
  // need not follow the ranks — WHICH factor does is the finding.
  outcome: true,
  explanation:
    'How fast the pilot covered their scored distance. The value is the scored open distance ' +
    'divided by the time on task. That time runs from the last time the pilot left the take-off ' +
    'cylinder, or from take-off for a pilot who took off outside it, to their furthest point. ' +
    'Distance is this speed multiplied by the time on task, so this is one of the two parts of ' +
    'the score, and not a behaviour. The pilot must have 10 minutes or more on task, because ' +
    'the speed of a shorter flight is the speed of one glide. The summary lines say which of the ' +
    'two parts accounts for more of the spread in distance across the field: flying faster, or ' +
    'flying longer. (They compare the logarithms of the three quantities, because the logarithm ' +
    'of the distance is the sum of the other two.)',
  compute(field): MetricOutput {
    const factors: { kmh: number; minutes: number; km: number }[] = [];
    const perPilot = field.pilots.map((p): PilotMetricValue => {
      const f = scoreFactors(p);
      if (!f || f.minutes * 60 < MIN_SPEED_WINDOW_SECONDS) return na(p);
      factors.push(f);
      return {
        trackFile: p.trackFile,
        value: f.kmh,
        note: `${f.km.toFixed(1)} km in ${Math.round(f.minutes)} min`,
      };
    });
    const summary = fasterOrLonger(factors);
    return { perPilot, ...(summary ? { fieldSummary: summary } : {}) };
  },
};

const timeOnTask: MetricComputer = {
  id: 'dist.time_on_task',
  label: 'Time on task',
  shortLabel: 'TaskTime',
  unit: 'min',
  family: 'distance',
  openDistance: 'only',
  direction: 'higher',
  // The other factor of the score — see dist.speed_made_good.
  outcome: true,
  explanation:
    'How long the pilot kept flying away from the take-off. The value is the minutes from the ' +
    'last time the pilot left the take-off cylinder, or from take-off for a pilot who took off ' +
    'outside it, to their furthest point. It is the other part of the score: the scored ' +
    'distance is the speed made good multiplied by this time.',
  compute(field): MetricOutput {
    return {
      perPilot: field.pilots.map((p): PilotMetricValue => {
        const f = scoreFactors(p);
        return f ? { trackFile: p.trackFile, value: f.minutes } : na(p);
      }),
    };
  },
};

// ---------------------------------------------------------------------------
// dist.launch_time
// ---------------------------------------------------------------------------

/** Half the span of take-off times that counts as one flying day. */
const LAUNCH_DAY_HALF_SPAN_MS = 12 * 3_600_000;

const launchTime: MetricComputer = {
  id: 'dist.launch_time',
  label: 'Take-off time after the first pilot',
  shortLabel: 'Launch',
  unit: 'min',
  family: 'distance',
  openDistance: 'only',
  direction: 'neutral',
  /** Directional names for a surface that claims a winner — see
   * MetricWinningPhrasings. */
  winning: {
    more: 'Taking off later than the field',
    less: 'Taking off early',
  },
  explanation:
    'When the pilot took off. The value is the minutes between the first take-off among the ' +
    'analysed pilots and the take-off of this pilot, so the first pilot in the air reads 0. ' +
    'A pilot who took off more than 12 hours from the rest of the field has no value. ' +
    'It can pay either way. An early take-off gives a longer day, and a late one can ' +
    'meet better lift. The ranking shows which paid on the day.',
  compute(field): MetricOutput {
    const takeoffMs = new Map<string, number>();
    for (const p of field.pilots) {
      const fix = p.fixes[p.takeoffIndex];
      if (fix) takeoffMs.set(p.trackFile, fix.time.getTime());
    }
    if (takeoffMs.size === 0) return { perPilot: allNullPerPilot(field) };
    // A track from another day (a pilot who sent in the wrong file) would
    // make itself "the first pilot" and put the whole field days behind it.
    // So the field's day is the take-offs within 12 hours of the median
    // one, and a take-off outside it has no value.
    const sorted = [...takeoffMs.values()].sort((a, b) => a - b);
    const median = sorted[Math.floor((sorted.length - 1) / 2)];
    const sameDay = (ms: number) => Math.abs(ms - median) <= LAUNCH_DAY_HALF_SPAN_MS;
    const first = Math.min(...sorted.filter(sameDay));
    const otherDay = sorted.filter((ms) => !sameDay(ms)).length;
    return {
      perPilot: field.pilots.map((p): PilotMetricValue => {
        const ms = takeoffMs.get(p.trackFile);
        return ms === undefined || !sameDay(ms)
          ? na(p)
          : { trackFile: p.trackFile, value: (ms - first) / 60_000 };
      }),
      ...(otherDay > 0
        ? {
            fieldSummary: [
              `${otherDay === 1 ? 'One pilot' : `${otherDay} pilots`} took off more than 12 hours ` +
                `from the rest of the field and ${otherDay === 1 ? 'has' : 'have'} no value. ` +
                `Such a track is probably from another day.`,
            ],
          }
        : {}),
    };
  },
};

// ---------------------------------------------------------------------------
// dist.day_left
// ---------------------------------------------------------------------------

/**
 * The end of the day's lift: the end of the last clock hour in which the
 * field started enough climbs to count — the same sparse-hour rule the "best
 * conditions" hour uses (day-profile.ts: at least 20% of the busiest hour's
 * climbs), so one late climb by one pilot does not stretch the day.
 *
 * Two weaknesses, both stated to the reader. It is only as fine as an hour.
 * And it is read from the field's own climbs, so in a small field the pilots
 * who fly latest largely set it: with five pilots the busiest hour may hold
 * ten climbs, and two late ones are then enough to keep an hour. A reference
 * that left each pilot's own climbs out would give every pilot a different
 * day, which reads worse than it measures.
 *
 * Null when the field made no climbs at all.
 */
function endOfLift(field: FieldContext): { lastHourMs: number; endMs: number } | null {
  const buckets = hourlyClimbBuckets(field);
  const busiest = Math.max(0, ...[...buckets.values()].map((v) => v.length));
  if (busiest === 0) return null;
  let lastHourMs: number | null = null;
  for (const [hourMs, rates] of buckets) {
    if (rates.length < BEST_HOUR_MIN_SHARE * busiest) continue;
    if (lastHourMs === null || hourMs > lastHourMs) lastHourMs = hourMs;
  }
  return lastHourMs === null ? null : { lastHourMs, endMs: lastHourMs + HOUR_MS };
}

const dayLeft: MetricComputer = {
  id: 'dist.day_left',
  label: 'Day left when the pilot reached their furthest point',
  shortLabel: 'DayLeft',
  unit: 'min',
  family: 'distance',
  openDistance: 'only',
  direction: 'lower',
  /** Directional names for a surface that claims a winner — see
   * MetricWinningPhrasings. */
  winning: {
    more: 'Reaching the furthest point early in the day',
    less: 'Flying until the day ended',
  },
  explanation:
    'How much of the flying day the pilot left unused. The value is the minutes from the ' +
    'pilot’s furthest point to the end of the day’s lift. We take the lift to end with the last ' +
    'hour in which the field started 20% or more of the climbs of its busiest hour. A negative ' +
    'value means the pilot was still going after that hour. This end is only as exact as one ' +
    'hour. In a small field, the pilots who fly latest set it themselves, so read small ' +
    'differences with care. The time before take-off, the time on task and the day left add up ' +
    'to the length of the day. When the field takes off together, this value is therefore ' +
    'close to the time on task turned over, and it follows the ranks for the same reason.',
  compute(field): MetricOutput {
    const lift = endOfLift(field);
    if (!lift) return { perPilot: allNullPerPilot(field) };
    const perPilot = field.pilots.map((p): PilotMetricValue => {
      const w = onTask(p);
      return w ? { trackFile: p.trackFile, value: (lift.endMs - w.endMs) / 60_000 } : na(p);
    });
    const table: ReportTable = {
      title: 'End of the day’s lift',
      columns: [
        { header: '', align: 'left' },
        { header: 'Time', align: 'left' },
      ],
      rows: [
        [
          'Last hour with enough climbs',
          {
            from: new Date(lift.lastHourMs).toISOString(),
            to: new Date(lift.endMs).toISOString(),
          },
        ],
        ['End of the day’s lift', instantCell(lift.endMs)],
      ],
      footnotes: [
        'An hour has enough climbs when the field started 20% or more of the climbs of its ' +
          'busiest hour in it. The times are in the time zone of the competition.',
      ],
    };
    return { perPilot, extraTables: [table] };
  },
};

// ---------------------------------------------------------------------------
// dist.direction
// ---------------------------------------------------------------------------

/** Smallest angle between two bearings, 0–180°. */
function angleBetween(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

/** Vector-mean bearing and the smallest arc that holds every bearing. */
function bearingSpread(bearings: number[]): { mean: number; arc: number } {
  let east = 0;
  let north = 0;
  for (const b of bearings) {
    const rad = (b * Math.PI) / 180;
    east += Math.sin(rad);
    north += Math.cos(rad);
  }
  const sorted = [...bearings].sort((a, b) => a - b);
  let widestGap = 360 - (sorted[sorted.length - 1] - sorted[0]);
  for (let i = 1; i < sorted.length; i++) widestGap = Math.max(widestGap, sorted[i] - sorted[i - 1]);
  return { mean: bearingFromComponents(east, north), arc: sorted.length > 1 ? 360 - widestGap : 0 };
}

/** "048°" — a bearing as pilots write one. */
function bearingText(deg: number): string {
  return `${String(Math.round(deg) % 360).padStart(3, '0')}°`;
}

const direction: MetricComputer = {
  id: 'dist.direction',
  label: 'Angle between the scored line and straight downwind',
  shortLabel: 'OffWind',
  unit: 'deg',
  family: 'distance',
  openDistance: 'only',
  direction: 'lower',
  /** Directional names for a surface that claims a winner — see
   * MetricWinningPhrasings. */
  winning: {
    more: 'Flying across the wind',
    less: 'Flying straight downwind',
  },
  explanation:
    'Whether the pilot went where the wind was going. The value is the angle, in degrees, ' +
    'between the scored line of the pilot, from the take-off cylinder to their furthest point, ' +
    'and straight downwind. 0° is straight downwind, 90° is across the wind, and 180° is into ' +
    'it. The wind is the whole-task wind of the day’s wind table, measured from the circling of ' +
    'every pilot. There is no value when that wind is less than 5 km/h or comes from fewer than ' +
    '10 circles, because its direction is then not reliable. There is also no value for a pilot ' +
    'who scored less than 5 km. The summary lines give the spread of the field’s bearings.',
  compute(field): MetricOutput {
    const takeoff = field.task.turnpoints[0];
    if (!takeoff) return { perPilot: allNullPerPilot(field) };
    const { lat, lon } = takeoff.waypoint;

    // The scored line runs from the cylinder's edge on the bearing from its
    // centre to the furthest fix, so that bearing IS the line's.
    const bearingByTrack = new Map<string, number>();
    for (const p of field.pilots) {
      const w = onTask(p);
      if (!w || p.score.flownDistance < MIN_LINE_METERS) continue;
      const furthest = p.fixes[w.end];
      const b = calculateBearing(lat, lon, furthest.latitude, furthest.longitude);
      bearingByTrack.set(p.trackFile, (b + 360) % 360);
    }

    const wind = wholeTaskWind(field);
    const usable =
      wind !== null && wind.speed * 3.6 >= MIN_WIND_KMH && wind.n >= MIN_WIND_ESTIMATES;
    const downwind = usable ? (wind.direction + 180) % 360 : null;

    const perPilot = field.pilots.map((p): PilotMetricValue => {
      const b = bearingByTrack.get(p.trackFile);
      if (b === undefined || downwind === null) return na(p);
      return {
        trackFile: p.trackFile,
        value: angleBetween(b, downwind),
        note: `scored line on ${bearingText(b)}`,
      };
    });

    const fieldSummary: string[] = [];
    const bearings = [...bearingByTrack.values()];
    if (bearings.length > 0) {
      const spread = bearingSpread(bearings);
      fieldSummary.push(
        bearings.length === 1
          ? `The one scored line of 5 km or more ran on ${bearingText(spread.mean)}.`
          : `The ${bearings.length} scored lines of 5 km or more ran on a mean bearing of ` +
              `${bearingText(spread.mean)}, all inside an arc of ` +
              `${Math.round(spread.arc) < 1 ? 'less than 1' : Math.round(spread.arc)}°.`,
      );
    }
    if (downwind !== null && wind !== null) {
      fieldSummary.push(
        `Straight downwind was ${bearingText(downwind)}: the whole-task wind was ` +
          `${(wind.speed * 3.6).toFixed(1)} km/h from ${bearingText(wind.direction)}.`,
      );
    } else if (wind === null) {
      fieldSummary.push('No angle to the wind: the field’s circling gave no wind estimate.');
    } else if (wind.n < MIN_WIND_ESTIMATES) {
      fieldSummary.push(
        `No angle to the wind: the wind estimate comes from only ${wind.n} circle${wind.n === 1 ? '' : 's'}.`,
      );
    } else {
      fieldSummary.push(
        `No angle to the wind: the whole-task wind was ${(wind.speed * 3.6).toFixed(1)} km/h, ` +
          'too light to have a direction worth flying along.',
      );
    }
    return { perPilot, fieldSummary };
  },
};

// ---------------------------------------------------------------------------
// dist.track_efficiency
// ---------------------------------------------------------------------------

/**
 * The path flown inside the window, in metres: the thinned fixes joined up,
 * with every climb replaced by the straight line from its entry to its exit.
 *
 * Without that replacement the path would mostly count circles — a pilot who
 * took thirty climbs would read as wandering, when the metric is about the
 * line between them. Drift inside a climb is kept (entry and exit are real
 * positions), since a climb that drifts downwind is distance made.
 */
function pathMeters(p: PilotAnalysisContext, w: OnTask): number {
  const climbs = p.thermals
    .filter((t) => t.endIndex > w.start && t.startIndex < w.end)
    .map((t) => ({ from: Math.max(t.startIndex, w.start), to: Math.min(t.endIndex, w.end) }));
  const keep = new Set<number>();
  for (const i of thinnedIndices(p, w)) {
    if (!climbs.some((c) => i > c.from && i < c.to)) keep.add(i);
  }
  for (const c of climbs) {
    keep.add(c.from);
    keep.add(c.to);
  }
  const indices = [...keep].sort((a, b) => a - b);
  let total = 0;
  for (let k = 1; k < indices.length; k++) {
    const a = p.fixes[indices[k - 1]];
    const b = p.fixes[indices[k]];
    total += ellipsoidDistance(a.latitude, a.longitude, b.latitude, b.longitude);
  }
  return total;
}

const trackEfficiency: MetricComputer = {
  id: 'dist.track_efficiency',
  label: 'Straight-line distance as a share of the path flown',
  shortLabel: 'Straight%',
  unit: 'pct',
  family: 'distance',
  openDistance: 'only',
  direction: 'higher',
  /** Directional names for a surface that claims a winner — see
   * MetricWinningPhrasings. */
  winning: {
    more: 'Flying a straight track',
    less: 'Wandering off the straight line',
  },
  explanation:
    'How much of the flying went toward the furthest point. The value is the straight line from ' +
    'the start of the pilot’s time on task to their furthest point, as a percentage of the path ' +
    'they flew between those two points. We read the path from one position every 10 seconds. ' +
    'We count each climb as the straight line from the point where the pilot entered it to the ' +
    'point where they left it. Circling therefore does not make the path longer, but drift in a ' +
    'climb does. 100% is a flight with no turn in it. The straight line must be 5 km or more. ' +
    'We leave out a pilot whose instrument records a position less often than every 10 seconds.',
  compute(field): MetricOutput {
    const gate = coarseLoggerGate(field, PATH_STEP_SECONDS);
    const perPilot = field.pilots.map((p): PilotMetricValue => {
      const coarse = gate.excluded.get(p.trackFile);
      if (coarse) return coarse;
      const w = onTask(p);
      const line = taskWindowLineMeters(p);
      if (!w || line === null || line < MIN_LINE_METERS) return na(p);
      const path = pathMeters(p, w);
      if (!(path > 0)) return na(p);
      return {
        trackFile: p.trackFile,
        // A chord cannot be longer than its path; the cap only absorbs
        // rounding on a dead-straight glide.
        value: Math.min(100, (100 * line) / path),
        note: `${(line / 1000).toFixed(1)} km straight, ${(path / 1000).toFixed(1)} km flown`,
      };
    });
    return { perPilot, ...(gate.summaryLine ? { fieldSummary: [gate.summaryLine] } : {}) };
  },
};

// ---------------------------------------------------------------------------
// Rings — the horserace and the waterfall of a task with no turnpoints
// ---------------------------------------------------------------------------

/** Ring distances from the cylinder's edge, in metres, for a field whose
 * furthest flight scored `furthestMeters`. Empty when even the first step
 * is past the furthest flight. */
export function ringDistances(furthestMeters: number): number[] {
  if (!(furthestMeters > 0)) return [];
  const step =
    RING_STEPS_KM.map((km) => km * 1000).find((m) => Math.floor(furthestMeters / m) <= MAX_RINGS) ??
    RING_STEPS_KM[RING_STEPS_KM.length - 1] * 1000;
  const rings: number[] = [];
  for (let r = step; r <= furthestMeters; r += step) rings.push(r);
  return rings;
}

interface RingRace {
  ringsMeters: number[];
  /**
   * Per pilot with a window: when it opened, and the instant of the FIRST
   * time they were at each ring's distance (epoch ms, interpolated between
   * the two positions either side). Null = never reached, or the window
   * opened already beyond it (a take-off outside the cylinder), which is not
   * a time anyone can compare.
   */
  byTrack: Map<string, { startMs: number; atMs: (number | null)[] }>;
}

/** Computed once per field: the horserace and the waterfall read the same crossings. */
const ringRaceCache = new WeakMap<FieldContext, RingRace | null>();

function ringRace(field: FieldContext): RingRace | null {
  const cached = ringRaceCache.get(field);
  if (cached !== undefined) return cached;

  const takeoff = field.task.turnpoints[0];
  const furthest = Math.max(0, ...field.pilots.map((p) => p.score.flownDistance));
  const ringsMeters = takeoff ? ringDistances(furthest) : [];
  if (!takeoff || ringsMeters.length === 0) {
    ringRaceCache.set(field, null);
    return null;
  }
  const { lat, lon } = takeoff.waypoint;

  const byTrack: RingRace['byTrack'] = new Map();
  for (const p of field.pilots) {
    const w = onTask(p);
    if (!w) continue;
    // Distance beyond the cylinder's edge — what a ring is drawn at, and
    // what the scorer measures.
    const beyondEdge = (i: number): number =>
      ellipsoidDistance(lat, lon, p.fixes[i].latitude, p.fixes[i].longitude) - takeoff.radius;

    const indices = thinnedIndices(p, w);
    const atMs: (number | null)[] = ringsMeters.map(() => null);
    let prevD = beyondEdge(indices[0]);
    let prevMs = w.startMs;
    let k = 0;
    while (k < ringsMeters.length && ringsMeters[k] <= prevD) k++; // began beyond these
    for (let j = 1; j < indices.length && k < ringsMeters.length; j++) {
      const d = beyondEdge(indices[j]);
      const ms = fixMsAt(p, indices[j]);
      while (k < ringsMeters.length && d >= ringsMeters[k]) {
        atMs[k] = prevMs + ((ringsMeters[k] - prevD) / (d - prevD)) * (ms - prevMs);
        k++;
      }
      prevD = d;
      prevMs = ms;
    }
    byTrack.set(p.trackFile, { startMs: w.startMs, atMs });
  }

  const race: RingRace = { ringsMeters, byTrack };
  ringRaceCache.set(field, race);
  return race;
}

const ringTimeBehind: MetricComputer = {
  id: 'dist.ring_time_behind',
  label: 'Time behind the fastest pilot at a set distance',
  shortLabel: 'RingBehind',
  unit: 'min',
  family: 'distance',
  openDistance: 'only',
  direction: 'lower',
  /** Directional names for a surface that claims a winner — see
   * MetricWinningPhrasings. */
  winning: {
    more: 'Taking more time over the early distance',
    less: 'Covering the early distance fastest',
  },
  explanation:
    'Who was quick over the same ground. We draw rings at round distances from the edge of the ' +
    'take-off cylinder. We time each pilot from the start of their time on task to the first ' +
    'time they reach each ring. The table and the chart show the minutes behind the fastest ' +
    'pilot at every ring. The value is the minutes behind at one ring: the furthest ring that ' +
    'half or more of the pilots reached. A pilot who did not reach that ring has no value. A ' +
    'pilot who took off outside the cylinder starts their time at take-off, so their first ring ' +
    'is closer than it is for the others.',
  compute(field): MetricOutput {
    const race = ringRace(field);
    if (!race) return { perPilot: allNullPerPilot(field) };
    const { ringsMeters, byTrack } = race;

    // Seconds from the pilot's own window start to each ring.
    const elapsedByTrack = new Map<string, (number | null)[]>();
    const fastest: (number | null)[] = ringsMeters.map(() => null);
    const reached = ringsMeters.map(() => 0);
    for (const [trackFile, { startMs, atMs }] of byTrack) {
      const elapsed = atMs.map((t, k) => {
        if (t === null) return null;
        const e = (t - startMs) / 1000;
        reached[k]++;
        const cur = fastest[k];
        if (cur === null || e < cur) fastest[k] = e;
        return e;
      });
      elapsedByTrack.set(trackFile, elapsed);
    }

    // The value's ring: the furthest one half or more of the field reached.
    let valueRing = -1;
    for (let k = 0; k < ringsMeters.length; k++) {
      if (reached[k] * 2 >= field.pilots.length) valueRing = k;
    }

    const perPilot: PilotMetricValue[] = [];
    const rows: string[][] = [];
    const seriesPilots: CategoricalReportSeries['perPilot'] = [];
    for (const p of field.pilots) {
      const elapsed = elapsedByTrack.get(p.trackFile);
      if (!elapsed) {
        perPilot.push(na(p));
        continue;
      }
      const behindMin = elapsed.map((e, k) => {
        const min = fastest[k];
        return e === null || min === null ? null : (e - min) / 60;
      });
      perPilot.push({
        trackFile: p.trackFile,
        value: valueRing >= 0 ? behindMin[valueRing] : null,
      });
      rows.push([
        trunc(p.pilotName, 20),
        ...behindMin.map((b) => (b === null ? '—' : b.toFixed(1))),
      ]);
      seriesPilots.push({ trackFile: p.trackFile, points: behindMin });
    }

    const xLabels = ringsMeters.map((m) => `${kmText(m)} km`);
    const table: ReportTable = {
      title: 'Ring race — minutes behind the fastest pilot at each distance',
      columns: [
        { header: 'Pilot', align: 'left' },
        ...xLabels.map((header) => ({ header, align: 'right' as const })),
      ],
      rows,
      footnotes: [
        'The time from the start of the pilot’s time on task to the first time they were that ' +
          'far from the edge of the take-off cylinder, minus the fastest such time. A — means ' +
          'that the pilot did not reach the ring, or took off beyond it.',
      ],
    };

    // The table's data twin, for the horserace chart. The distances ride
    // along in metres so the chart can letter them in the reader's unit.
    const series: CategoricalReportSeries = {
      id: 'dist.ring_time_behind.horserace',
      title: table.title,
      kind: 'horserace',
      xLabels,
      yUnit: 'min',
      perPilot: seriesPilots,
      xDistancesMeters: ringsMeters,
    };

    const fieldSummary =
      valueRing >= 0
        ? [
            `The value is read at the ${xLabels[valueRing]} ring, which ` +
              (field.pilots.length === 1
                ? 'the one pilot reached.'
                : `${reached[valueRing]} of ${field.pilots.length} pilots reached.`),
          ]
        : ['No ring was reached by half of the pilots, so there is no value for each pilot.'];

    return {
      perPilot,
      fieldSummary,
      extraTables: rows.length > 0 ? [table] : undefined,
      extraSeries: seriesPilots.length > 0 ? [series] : undefined,
    };
  },
};

const bandTimeLost: MetricComputer = {
  id: 'dist.band_time_lost',
  label: 'Time lost against the fastest pilots, ring to ring',
  shortLabel: 'BandLost',
  unit: 'min',
  family: 'distance',
  openDistance: 'only',
  direction: 'lower',
  /** Directional names for a surface that claims a winner — see
   * MetricWinningPhrasings. Losing time is not a behaviour worth naming, so
   * that side is left out. */
  winning: {
    less: 'Losing little time between rings',
  },
  explanation:
    'Where the time went, one stretch of distance at a time. A band is the stretch between two ' +
    'rings that are next to each other, and the first band starts at the edge of the take-off ' +
    'cylinder. For each band the pilot crossed from one side to the other, we compare their ' +
    'time through it with the mean of the three fastest pilots through that band. Only the ' +
    'losses count. The value is the mean loss for each band the pilot crossed, in minutes. It ' +
    'is not the sum, so a longer flight does not read as more time lost. The waterfall table ' +
    'shows every band against the task winner.',
  compute(field): MetricOutput {
    const race = ringRace(field);
    if (!race) return { perPilot: allNullPerPilot(field) };
    const { ringsMeters, byTrack } = race;
    const edges = [0, ...ringsMeters];

    // Seconds through each band, where the pilot has an instant at both ends
    // (the first band's near end is the window's own start).
    const timesByTrack = new Map<string, (number | null)[]>();
    for (const [trackFile, { startMs, atMs }] of byTrack) {
      timesByTrack.set(
        trackFile,
        atMs.map((t, k) => {
          const from = k === 0 ? startMs : atMs[k - 1];
          return t === null || from === null ? null : (t - from) / 1000;
        }),
      );
    }

    // The scalar's reference: the mean of the fastest few through each band.
    const reference = ringsMeters.map((_, k) => {
      const times = [...timesByTrack.values()]
        .flatMap((t) => (t[k] === null ? [] : [t[k]!]))
        .sort((a, b) => a - b);
      return times.length > 0 ? mean(times.slice(0, FASTEST_FEW)) : null;
    });

    // The table's reference: the winner (rank 1), who flew furthest and so
    // crossed every band anyone did.
    const winnerTimes =
      field.pilots.length > 0 ? timesByTrack.get(field.pilots[0].trackFile) ?? null : null;

    const perPilot: PilotMetricValue[] = [];
    const rows: string[][] = [];
    const seriesPilots: CategoricalReportSeries['perPilot'] = [];
    for (const p of field.pilots) {
      const own = timesByTrack.get(p.trackFile);
      if (!own) {
        perPilot.push(na(p));
        continue;
      }
      const losses: number[] = [];
      own.forEach((t, k) => {
        const ref = reference[k];
        if (t !== null && ref !== null) losses.push(Math.max(0, t - ref));
      });
      perPilot.push(
        losses.length > 0
          ? {
              trackFile: p.trackFile,
              value: mean(losses) / 60,
              note: `over ${losses.length} band${losses.length === 1 ? '' : 's'}`,
            }
          : na(p),
      );

      const cells: string[] = [];
      const points: (number | null)[] = [];
      let total = 0;
      let compared = 0;
      own.forEach((t, k) => {
        const w = winnerTimes?.[k] ?? null;
        if (t === null || w === null) {
          cells.push('—');
          points.push(null);
        } else {
          cells.push(fmtSignedMinSec(t - w));
          points.push(t - w);
          total += t - w;
          compared++;
        }
      });
      rows.push([trunc(p.pilotName, 20), ...cells, compared > 0 ? fmtSignedMinSec(total) : '—']);
      seriesPilots.push({ trackFile: p.trackFile, points });
    }

    // "0 km→25 km": two ends joined by an arrow, so a chart that names the
    // EDGES of its bars (as the leg waterfall does) reads them off the labels.
    const xLabels = ringsMeters.map((m, k) => `${kmText(edges[k])} km→${kmText(m)} km`);
    const few = Math.min(FASTEST_FEW, byTrack.size);
    const table: ReportTable = {
      title: 'Band waterfall — band time vs the task winner',
      columns: [
        { header: 'Pilot', align: 'left' },
        ...xLabels.map((header) => ({ header, align: 'right' as const })),
        { header: 'Total', align: 'right' },
      ],
      rows,
      footnotes: [
        'Each cell is the time of this pilot through the band minus the time of the winner. A + ' +
          'value is slower than the winner, and a − value is faster. A — means that the pilot ' +
          'or the winner did not cross the whole band.',
        'The single figure for each pilot is worked out differently: it takes the losses against ' +
          `the mean of the ${few} fastest pilot${few === 1 ? '' : 's'} through each band, and ` +
          'gives their mean for each band. A band flown faster than that reference contributes 0.',
      ],
    };

    // The table's data twin: signed seconds vs the winner, per band.
    const series: CategoricalReportSeries = {
      id: 'dist.band_time_lost.waterfall',
      title: table.title,
      kind: 'waterfall',
      xLabels,
      yUnit: 's',
      perPilot: seriesPilots,
      xDistancesMeters: edges,
    };

    return {
      perPilot,
      extraTables: rows.length > 0 ? [table] : undefined,
      extraSeries: seriesPilots.length > 0 ? [series] : undefined,
    };
  },
};

export const DISTANCE_METRICS: MetricComputer[] = [
  speedMadeGood,
  timeOnTask,
  launchTime,
  dayLeft,
  direction,
  trackEfficiency,
  ringTimeBehind,
  bandTimeLost,
];
