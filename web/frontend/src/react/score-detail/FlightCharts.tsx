/**
 * The report card's flight charts: the race against the leader leg by leg,
 * the flight in cross-section, the climbs, and where the gap came from.
 *
 * Its own chunk, loaded as the reader comes near it (FlightChartsSlot), so
 * the points and their explanation never wait for it. Which charts a pilot
 * gets is in docs/rules.md, "The report card": a chart that cannot be drawn
 * honestly is left out, and a sentence says why.
 */
import { useEffect, useMemo, useState } from "react";
import {
  fixAltitude,
  type IGCFix,
  type TurnpointSequenceResult,
  type XCTask,
} from "@glidecomp/engine";
import { Card } from "@/react/rac/card";
import { Disclosure } from "@/react/rac/disclosure";
import { Loading } from "@/react/rac/progress";
import { ClimbBars, climbOnLeg } from "../charts/ClimbBars";
import { FlightProfile, type ProfileMark } from "../charts/FlightProfile";
import type { PilotScoreEntry } from "../comp/types";
import { formatTimeInZone } from "../lib/time";
import { formatAltitude, formatClimbRate, useUnits } from "../lib/units";
import {
  agreesWithScores,
  climbsInRace,
  clock,
  compareRaces,
  gapParts,
  summariseClimbs,
  tellingLeg,
  type FlightLeg,
  type PilotRace,
  type RaceClimb,
  type RaceComparison,
  pilotRace,
} from "./flight-comparison";
import type { FlightProfile as Profile } from "./flight-profile";
import { GapBreakdown } from "./GapBreakdown";
import { LegComparison } from "./LegComparison";
import type { PointedMoment } from "./pointed-moment";
import { nearestFixIndexByTime } from "./TrackScrubber";
import { useRivalFlight, useTaskClimbs, type PilotClimbsRow } from "./use-rival-flight";

export interface FlightChartsProps {
  compId: string;
  taskId: string;
  pilotClass: string;
  /** The task the race was resolved against (`ReportCard.mapTask`). */
  task: XCTask;
  timezone: string | null;
  entry: PilotScoreEntry;
  flight: TurnpointSequenceResult | null;
  race: PilotRace | null;
  /** Who to compare with, and null with nobody to compare with. */
  rival: PilotScoreEntry | null;
  /** Why there is no comparison, when that is known from the scores. */
  noComparison: string | null;
  fixes: IGCFix[] | null;
  /** What the cross-section draws; null with no track, or one too short. */
  profile: Profile | null;
  /** The tracklog is still on its way. */
  trackPending: boolean;
  scrubIndex: number | null;
  onScrub: (index: number | null) => void;
  /** What a mouse is over, on the map or on a chart. */
  pointed: PointedMoment;
  /** The leg the reader picked; null for none yet. */
  leg: FlightLeg | null;
  onSelectLeg: (number: number) => void;
}

/**
 * A card whose content is on its way. `data-pending` keeps the space the slot
 * holds for the charts, and the card fills what is left of it, so nothing
 * below moves until the last one is in (FlightChartsSlot).
 */
function PendingCard({
  title,
  words,
  ...props
}: {
  title: string;
  words: string;
  "data-chart": string;
}) {
  return (
    <Card data-pending className="min-h-96 grow" {...props}>
      <h2 className="font-semibold">{title}</h2>
      <Loading>{words}</Loading>
    </Card>
  );
}

/** Two pilots of one name cannot both be called by it. */
function names(mine: PilotScoreEntry, theirs: PilotScoreEntry): [string, string] {
  return mine.pilot_name === theirs.pilot_name
    ? [`${mine.pilot_name} (this flight)`, `${theirs.pilot_name} (ranked ${theirs.rank})`]
    : [mine.pilot_name, theirs.pilot_name];
}

export function FlightCharts(props: FlightChartsProps) {
  const { race, rival, noComparison } = props;
  if (rival && race && !noComparison) {
    return <ComparedCharts {...props} rival={rival} race={race} />;
  }
  return (
    <>
      {noComparison ? <NoComparison>{noComparison}</NoComparison> : null}
      <ProfileCard {...props} shade={props.leg} />
    </>
  );
}

function NoComparison({ children }: { children: string }) {
  return (
    <Card data-chart="legs">
      <h2 className="font-semibold">Leg by leg</h2>
      <p className="text-sm text-muted-foreground">{children}</p>
    </Card>
  );
}

function ComparedCharts(props: FlightChartsProps & { rival: PilotScoreEntry; race: PilotRace }) {
  const { compId, taskId, task, timezone, entry, rival, race } = props;
  const [mineName, theirName] = names(entry, rival);
  const theirFlight = useRivalFlight(compId, taskId, rival.comp_pilot_id);

  const comparison = useMemo((): RaceComparison | string | null => {
    if (theirFlight.status === "loading") return null;
    if (theirFlight.status === "error") {
      return `${theirName}'s flight could not be loaded. Reload the page to try again.`;
    }
    if (!theirFlight.value) {
      return `${theirName}'s flight was recorded by hand, so there is no track to compare with.`;
    }
    const theirs = pilotRace(task, theirFlight.value);
    if (!theirs) return `${theirName} has no valid start, so there are no legs to compare.`;
    const cmp = compareRaces(task, race, theirs);
    if (!cmp) return `No leg was completed by both ${mineName} and ${theirName}.`;
    if (!agreesWithScores(cmp, entry, rival)) {
      return "The scores are being updated. Reload the page to compare the flights.";
    }
    return cmp;
  }, [theirFlight, task, race, entry, rival, mineName, theirName]);

  if (comparison === null) {
    return (
      <>
        <PendingCard
          data-chart="legs"
          title={`Leg by leg against ${theirName}`}
          words={`Loading ${theirName}'s flight…`}
        />
        <ProfileCard {...props} shade={props.leg} />
      </>
    );
  }
  if (typeof comparison === "string") {
    return (
      <>
        <NoComparison>{comparison}</NoComparison>
        <ProfileCard {...props} shade={props.leg} />
      </>
    );
  }
  const selected =
    comparison.legs.find((l) => l.number === props.leg?.number) ?? tellingLeg(comparison);
  return (
    <>
      <LegComparison
        comparison={comparison}
        mineName={mineName}
        theirName={theirName}
        timezone={timezone}
        selected={selected}
        onSelect={props.onSelectLeg}
      />
      {/* A leg the reader named in the address may be past the last one both
          flew: the cross-section can still show it. */}
      <ProfileCard {...props} shade={props.leg ?? selected.mine} />
      <ClimbCards
        {...props}
        comparison={comparison}
        mineName={mineName}
        theirName={theirName}
        selected={selected}
      />
    </>
  );
}

// ---------------------------------------------------------------------------
// The flight in cross-section
// ---------------------------------------------------------------------------

/** Heights of the ground under the flight: null until known, or if they
 * could not be had. */
function useGround(points: Array<{ lat: number; lon: number }> | null) {
  const [ground, setGround] = useState<(number | null)[] | null>(null);
  useEffect(() => {
    setGround(null);
    if (!points) return;
    let cancelled = false;
    (async () => {
      try {
        const { fetchElevations, FLIGHT_GRID } = await import("../../analysis/elevation");
        const metres = await fetchElevations(points, undefined, FLIGHT_GRID);
        if (!cancelled) setGround(metres);
      } catch {
        // No token, or nothing answered. The flight is drawn without ground.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [points]);
  return ground;
}

function ProfileCard({
  fixes,
  profile,
  trackPending,
  flight,
  race,
  shade,
  scrubIndex,
  onScrub,
  pointed,
  timezone,
}: FlightChartsProps & { shade: FlightLeg | null }) {
  const units = useUnits();
  const ground = useGround(profile?.ground ?? null);
  const marks = useMemo((): ProfileMark[] => {
    if (!race) return [];
    return [
      { ms: race.crossingMs, label: "Start" },
      ...race.legs.map((l) => ({ ms: l.toMs, label: l.to })),
    ];
  }, [race]);
  if (trackPending && !fixes) {
    return (
      <PendingCard
        data-chart="profile"
        title="The flight in cross-section"
        words="Loading the track…"
      />
    );
  }
  // There is no track to draw.
  if (!fixes || !profile) return null;

  const top = fixes[profile.topIndex];
  const altitude = (m: number) => formatAltitude(m, { prefs: units }).withUnit;
  const at = (d: number) => formatTimeInZone(d, timezone ?? undefined);
  const topWords = `Highest point ${altitude(fixAltitude(top))} at ${at(top.time)}.`;
  const groundKnown = ground?.some((m) => m !== null) ?? false;
  return (
    <Card data-chart="profile">
      <div>
        <h2 className="font-semibold">The flight in cross-section</h2>
        <p className="mt-1 text-sm">{topWords}</p>
        {shade ? (
          <p className="mt-1 text-sm text-muted-foreground">
            Shaded: leg {shade.number}, {shade.from} to {shade.to}.
          </p>
        ) : null}
        {profile.coarseSeconds !== null ? (
          <p className="mt-1 text-sm text-muted-foreground">
            This logger recorded every {Math.round(profile.coarseSeconds)} seconds, too seldom to
            tell climbs from glides.
          </p>
        ) : null}
      </div>
      <figure>
        <FlightProfile
          fixes={fixes}
          profile={profile}
          ground={ground}
          marks={flight ? marks : []}
          shade={shade}
          scrubIndex={scrubIndex}
          onScrub={onScrub}
          pointed={pointed}
          timezone={timezone}
          units={units}
          summary={`Height from take-off at ${at(fixes[profile.fromIndex].time)} to landing at ${at(
            fixes[profile.toIndex].time,
          )}. ${topWords}`}
        />
        <figcaption className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {profile.coarseSeconds === null ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="h-1 w-5 rounded-full bg-primary" />
                climbing
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span aria-hidden className="h-px w-5 bg-foreground" />
                between climbs
              </span>
            </>
          ) : null}
          {groundKnown ? (
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="h-3 w-5 border-t border-muted-foreground bg-muted-foreground/25"
              />
              ground
            </span>
          ) : null}
        </figcaption>
      </figure>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Climbs, and where the gap came from
// ---------------------------------------------------------------------------

/** The stored climbs belong to this race: both start at the same crossing. An
 * analysis and a score read either side of an update may not. */
function sameRace(row: PilotClimbsRow, race: PilotRace): boolean {
  return Math.abs(row.start_ms - race.crossingMs) <= 1000;
}

function ClimbCards({
  compId,
  taskId,
  pilotClass,
  entry,
  rival,
  comparison,
  mineName,
  theirName,
  selected,
  timezone,
  fixes,
  onScrub,
  pointed,
}: FlightChartsProps & {
  rival: PilotScoreEntry;
  comparison: RaceComparison;
  mineName: string;
  theirName: string;
  selected: RaceComparison["legs"][number];
}) {
  const stored = useTaskClimbs(compId, taskId, pilotClass);
  if (stored.status === "loading") {
    return (
      <PendingCard data-chart="climbs" title="Climbs" words="Loading both pilots' climbs…" />
    );
  }
  const without = (why: string) => (
    <Card data-chart="climbs">
      <h2 className="font-semibold">Climbs</h2>
      <p className="text-sm text-muted-foreground">{why}</p>
    </Card>
  );
  if (stored.status === "error") {
    return without("The climbs could not be loaded. Reload the page to try again.");
  }
  const rowOf = (id: string) => stored.value?.find((r) => r.comp_pilot_id === id);
  const mine = rowOf(entry.comp_pilot_id);
  const theirs = rowOf(rival.comp_pilot_id);
  if (
    !mine ||
    !theirs ||
    !sameRace(mine, comparison.mine) ||
    !sameRace(theirs, comparison.theirs)
  ) {
    return without("The climbs on this task are not available to compare.");
  }
  for (const [row, name] of [
    [mine, mineName],
    [theirs, theirName],
  ] as const) {
    if (!row.climbs) {
      const every =
        row.fix_interval_seconds !== null
          ? `every ${Math.round(row.fix_interval_seconds)} seconds`
          : "seldom";
      return without(`${name}'s logger recorded ${every}, too seldom to time the climbs.`);
    }
  }
  const mineClimbs = climbsInRace(comparison, "mine", mine.climbs ?? []);
  const theirClimbs = climbsInRace(comparison, "theirs", theirs.climbs ?? []);
  return (
    <>
      <ClimbComparison
        comparison={comparison}
        climbs={[mineClimbs, theirClimbs]}
        names={[mineName, theirName]}
        selected={selected}
        timezone={timezone}
        fixes={fixes}
        onScrub={onScrub}
        pointed={pointed}
      />
      <GapBreakdown
        comparison={comparison}
        parts={gapParts(comparison, mineClimbs, theirClimbs)}
        theirName={theirName}
      />
    </>
  );
}

function ClimbComparison({
  comparison,
  climbs,
  names: pilots,
  selected,
  timezone,
  fixes,
  onScrub,
  pointed,
}: Pick<FlightChartsProps, "fixes" | "onScrub" | "pointed"> & {
  comparison: RaceComparison;
  climbs: [RaceClimb[], RaceClimb[]];
  names: [string, string];
  selected: RaceComparison["legs"][number];
  timezone: string | null;
}) {
  const units = useUnits();
  const rate = (v: number) => formatClimbRate(v, { prefs: units, showSign: false }).withUnit;
  const at = (ms: number) => formatTimeInZone(ms, timezone ?? undefined);
  /** This pilot's climb as a moment of the flight, for the map: where it
   * began. The other pilot's track is not on the page. */
  const momentOf = ({ row, climb }: { row: number; climb: number }) =>
    row === 0 && fixes ? nearestFixIndexByTime(fixes, climbs[0][climb].fromMs) : null;
  const legNumber = (who: 0 | 1, c: RaceClimb) =>
    comparison.legs.find((l) => climbOnLeg(c, who === 0 ? l.mine : l.theirs))?.number;
  const lines = climbs.map((list, i) => {
    const { count, seconds, climbRate } = summariseClimbs(list);
    return climbRate === null
      ? `${pilots[i]}: no climbs.`
      : `${pilots[i]}: ${count} ${count === 1 ? "climb" : "climbs"}, ${clock(
          seconds,
        )} in all, average ${rate(climbRate)}.`;
  });
  return (
    <Card data-chart="climbs">
      <div>
        <h2 className="font-semibold">Climbs from the start to {comparison.endsAt}</h2>
        {lines.map((line) => (
          <p key={line} className="mt-1 text-sm">
            {line}
          </p>
        ))}
        <p className="mt-1 text-sm text-muted-foreground">
          A wider bar is a longer climb, a taller one is stronger. Solid: leg {selected.number},{" "}
          {selected.from} to {selected.to}.
        </p>
      </div>
      <ClimbBars
        rows={[
          { name: pilots[0], climbs: climbs[0], leg: selected.mine },
          { name: pilots[1], climbs: climbs[1], leg: selected.theirs },
        ]}
        units={units}
        onPoint={(at) => pointed.set(at && momentOf(at))}
        onPick={(at) => {
          pointed.set(null);
          const index = momentOf(at);
          if (index !== null) onScrub(index);
        }}
        summary={`Climbs side by side. ${lines.join(" ")}`}
        describe={(row, i) => {
          const c = climbs[row][i];
          const leg = legNumber(row as 0 | 1, c);
          return `${pilots[row]}, climb ${i + 1} at ${at(c.fromMs)}: ${clock(c.seconds)} at ${rate(
            c.climbRate,
          )}${leg ? `, leg ${leg}` : ""}`;
        }}
      />
      <Disclosure title="Every climb" flush>
        <div className="mt-2 grid gap-6 @2xl:grid-cols-2">
          {climbs.map((list, who) => (
            <table key={who} className="w-full self-start text-sm tabular-nums">
              <caption className="mb-1 text-left font-medium">{pilots[who]}</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-2 font-normal">Leg</th>
                  <th className="py-1 pr-2 font-normal">Began</th>
                  <th className="py-1 pr-2 text-right font-normal">Time</th>
                  <th className="py-1 text-right font-normal">Climb rate</th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.fromMs} className="border-t border-border">
                    <td className="py-1 pr-2">{legNumber(who as 0 | 1, c) ?? "–"}</td>
                    <td className="py-1 pr-2">{at(c.fromMs)}</td>
                    <td className="py-1 pr-2 text-right">{clock(c.seconds)}</td>
                    <td className="py-1 text-right">{rate(c.climbRate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </div>
      </Disclosure>
    </Card>
  );
}
