/**
 * The rows of a task's pilot list (comp/task-pilots.tsx), built from the
 * score and the lists beside it. DOM-free, so the order and the outcomes are
 * tested directly (task-pilot-rows.test.ts).
 */
import type {
  EarlierTrack,
  ManualFlightEntry,
  PilotListEntry,
  PilotScoreEntry,
  PilotStatusEntry,
  TaskScoreData,
  TrackInfo,
} from "./types";

export type Outcome = "present" | "absent" | "dnf" | "landed";

/** Tail ordering: present-not-flown first, then DNF, then absent. */
const TAIL_ORDER: Record<Exclude<Outcome, "landed">, number> = {
  present: 0,
  dnf: 1,
  absent: 2,
};

export interface RowPilot {
  compPilotId: string;
  name: string;
  pilotClass: string;
  outcome: Outcome;
  evidence: "track" | "manual" | null;
  score: PilotScoreEntry | null;
  supersededTrack: boolean;
  supersededManual: boolean;
  /** The pilot's active manual flight, for prefilling an edit. */
  activeManual: ManualFlightEntry | null;
  /** The pilot's active track: its penalty and the organiser's ruling on it. */
  activeTrack: TrackInfo | null;
  /** The pilot's track, whether or not it counts: what is moved or removed. */
  trackOnFile: TrackInfo | null;
  /** The tracks that were replaced and can still be put back. */
  earlierTracks: readonly EarlierTrack[];
}

/** One class of the task: its pilots in the order the list shows them. */
export interface ClassRows {
  pilotClass: string;
  rows: RowPilot[];
}

/**
 * Each class's pilots, in the order the list shows them: the ranked first,
 * as scored, then the tail — present-not-flown, Did Not Fly, absent — by
 * name.
 *
 * `tracks` and `manualFlights` are null until they are fetched, and the score
 * then says who landed. Once both are here they say it: a pilot whose track
 * was just removed or moved (#1047) is Present at once, while the score that
 * still ranks them waits to be recomputed.
 *
 * Ranked are the scored pilots whose FRESH outcome is still Landed: a
 * just-DNF'd pilot's fresh status overrides the stale score and drops them to
 * the tail. The tail also gathers the `roster`'s pilots of the class who never
 * scored; the list passes none before hydration (the roster is fetched in the
 * browser), so the server's markup has no rows the browser would not.
 */
export function buildClassRows(
  score: { class_scores: readonly Pick<TaskScoreData["class_scores"][number], "pilot_class" | "pilots">[] },
  {
    roster,
    statuses,
    tracks: fetchedTracks,
    manualFlights: fetchedManuals,
  }: {
    roster: readonly PilotListEntry[];
    statuses: ReadonlyMap<string, PilotStatusEntry>;
    tracks: readonly TrackInfo[] | null;
    manualFlights: readonly ManualFlightEntry[] | null;
  }
): ClassRows[] {
  const evidenceKnown = fetchedTracks !== null && fetchedManuals !== null;
  const tracks = fetchedTracks ?? [];
  const manualFlights = fetchedManuals ?? [];
  // Fresh evidence sets, from the client-fetched aux data.
  const activeTracks = new Map(tracks.filter((t) => t.active).map((t) => [t.comp_pilot_id, t]));
  const activeManuals = new Map(
    manualFlights.filter((m) => m.active).map((m) => [m.comp_pilot_id, m])
  );
  const onFile = new Map(tracks.map((t) => [t.comp_pilot_id, t]));
  const earlierTracks = new Map(tracks.map((t) => [t.comp_pilot_id, t.earlier_tracks ?? []]));
  const supersededTrackIds = new Set(tracks.filter((t) => !t.active).map((t) => t.comp_pilot_id));
  const supersededManualIds = new Set(
    manualFlights.filter((m) => !m.active).map((m) => m.comp_pilot_id)
  );

  const outcomeFor = (compPilotId: string, scored: boolean): Outcome => {
    const key = statuses.get(compPilotId)?.status_key;
    if (key === "absent") return "absent";
    if (key === "dnf") return "dnf";
    if (activeTracks.has(compPilotId) || activeManuals.has(compPilotId)) return "landed";
    return scored && !evidenceKnown ? "landed" : "present";
  };
  const evidenceFor = (compPilotId: string): RowPilot["evidence"] =>
    activeManuals.has(compPilotId) ? "manual" : activeTracks.has(compPilotId) ? "track" : null;
  const row = (
    compPilotId: string,
    name: string,
    pilotClass: string,
    score: PilotScoreEntry | null
  ): RowPilot => ({
    compPilotId,
    name,
    pilotClass,
    outcome: outcomeFor(compPilotId, score !== null),
    evidence: evidenceFor(compPilotId),
    score,
    supersededTrack: supersededTrackIds.has(compPilotId),
    supersededManual: supersededManualIds.has(compPilotId),
    activeManual: activeManuals.get(compPilotId) ?? null,
    activeTrack: activeTracks.get(compPilotId) ?? null,
    trackOnFile: onFile.get(compPilotId) ?? null,
    earlierTracks: earlierTracks.get(compPilotId) ?? [],
  });

  return score.class_scores.map((cls) => {
    const scoredIds = new Set(cls.pilots.map((p) => p.comp_pilot_id));
    const ranked: RowPilot[] = [];
    const tail: RowPilot[] = [];

    for (const p of cls.pilots) {
      const r = row(p.comp_pilot_id, p.pilot_name, cls.pilot_class, p);
      if (r.outcome === "landed") ranked.push(r);
      else tail.push(r);
    }
    for (const rp of roster) {
      if (rp.pilot_class !== cls.pilot_class) continue;
      if (scoredIds.has(rp.comp_pilot_id)) continue; // already ranked or tailed above
      tail.push(row(rp.comp_pilot_id, rp.name, cls.pilot_class, null));
    }

    tail.sort((a, b) => {
      const ao = TAIL_ORDER[a.outcome as Exclude<Outcome, "landed">] ?? 0;
      const bo = TAIL_ORDER[b.outcome as Exclude<Outcome, "landed">] ?? 0;
      if (ao !== bo) return ao - bo;
      // A fixed locale: the server renders this list, and its runtime's
      // default collation is not the reader's browser's.
      return a.name.localeCompare(b.name, "en");
    });

    return { pilotClass: cls.pilot_class, rows: [...ranked, ...tail] };
  });
}
