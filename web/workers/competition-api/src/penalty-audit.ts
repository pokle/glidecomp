/**
 * The public activity log's sentence for a change to a pilot's penalty on one
 * task (routes/igc.ts, PATCH …/igc/:comp_pilot_id).
 *
 * A penalty is a number and its reason, and the organiser's page sets,
 * changes and removes both (issue #799). The log said "Changed penalty … from
 * 10 to 0 pts" for a removal and "from 10 to 10" for a new reason, so each
 * case has its own sentence here.
 *
 * Returns null when nothing changed: the route then writes nothing, rescores
 * nothing and logs nothing.
 *
 * The unit is the scoring format's: GAP penalties are points, and an
 * open-distance penalty is taken off the distance in metres.
 */
export interface PenaltyValue {
  points: number;
  reason: string | null;
}

export function describePenaltyChange(
  pilotName: string,
  before: PenaltyValue,
  after: PenaltyValue,
  unit: "pts" | "m" = "pts"
): string | null {
  const reason = (r: string | null) => (r ?? "").trim();
  const was = { points: before.points || 0, reason: before.points ? reason(before.reason) : "" };
  const now = { points: after.points || 0, reason: after.points ? reason(after.reason) : "" };
  if (was.points === now.points && was.reason === now.reason) return null;

  const amount = (n: number) => `${n} ${unit}`;
  const suffix = now.reason ? `: ${now.reason}` : "";
  if (now.points === 0) return `Removed ${pilotName}'s penalty of ${amount(was.points)}`;
  if (was.points === 0) return `Gave ${pilotName} a penalty of ${amount(now.points)}${suffix}`;
  if (was.points === now.points) {
    // "10 pt penalty": a unit as an adjective is singular.
    const adjective = unit === "pts" ? `${now.points} pt` : amount(now.points);
    return now.reason
      ? `Changed the reason for ${pilotName}'s ${adjective} penalty to: ${now.reason}`
      : `Removed the reason for ${pilotName}'s ${adjective} penalty`;
  }
  return `Changed ${pilotName}'s penalty from ${was.points} to ${amount(now.points)}${suffix}`;
}
