/**
 * The public activity log's sentence for a change to a pilot's penalty on one
 * task (routes/igc.ts, PATCH …/igc/:comp_pilot_id).
 *
 * A penalty is up to two numbers and a reason (FAI S7F 2026 §13.5): a
 * percentage of the task score and a number of points, either of which may be
 * negative, which makes it a bonus (#265). The organiser's page sets, changes
 * and removes them (issue #799). The log said "Changed penalty … from 10 to 0
 * pts" for a removal and "from 10 to 10" for a new reason, so each case has
 * its own sentence here.
 *
 * Returns null when nothing changed: the route then writes nothing, rescores
 * nothing and logs nothing.
 *
 * The unit of the points is the scoring format's: GAP penalties are points,
 * and an open-distance penalty is taken off the distance in metres. A
 * percentage is "%" in both.
 */
export interface PenaltyValue {
  points: number;
  /** Percent of the task score; 0 or absent for none. */
  percent?: number;
  reason: string | null;
}

type Unit = "pts" | "m";
/** "points" spells the unit out, for prose (the move route's sentence). */
type ProseUnit = Unit | "points";

/** One kind of amount, with its sign: "10%" or "20 pts", a penalty or a bonus. */
interface Part {
  text: string;
  /** The same amount as an adjective: "10%", "20 pt", "20 m". */
  adjective: string;
  bonus: boolean;
}

function parts(v: { points: number; percent: number }, unit: ProseUnit): Part[] {
  const out: Part[] = [];
  if (v.percent) {
    const n = Math.abs(v.percent);
    out.push({ text: `${n}%`, adjective: `${n}%`, bonus: v.percent < 0 });
  }
  if (v.points) {
    const n = Math.abs(v.points);
    // "10 pt penalty": a unit as an adjective is singular.
    out.push({
      text: `${n} ${unit}`,
      adjective: unit === "m" ? `${n} m` : `${n} pt`,
      bonus: v.points < 0,
    });
  }
  return out;
}

const kind = (bonus: boolean) => (bonus ? "bonus" : "penalty");

/** "penalty of 10%", "bonus of 20 pts", "penalty of 10% and 20 pts",
 * "penalty of 10% and a bonus of 20 pts". */
function nounPhrase(ps: Part[]): string {
  if (ps.length === 2 && ps[0].bonus === ps[1].bonus) {
    return `${kind(ps[0].bonus)} of ${ps[0].text} and ${ps[1].text}`;
  }
  return ps.map((p, i) => `${i ? "a " : ""}${kind(p.bonus)} of ${p.text}`).join(" and ");
}

/** "10 pt penalty", "10% bonus", "10% and 20 pt penalty". */
function adjectivePhrase(ps: Part[]): string {
  if (ps.length === 2 && ps[0].bonus === ps[1].bonus) {
    return `${ps[0].adjective} and ${ps[1].adjective} ${kind(ps[0].bonus)}`;
  }
  return ps.map((p) => `${p.adjective} ${kind(p.bonus)}`).join(" and ");
}

export function describePenaltyChange(
  pilotName: string,
  before: PenaltyValue,
  after: PenaltyValue,
  unit: Unit = "pts"
): string | null {
  const reason = (r: string | null) => (r ?? "").trim();
  const norm = (v: PenaltyValue) => {
    const points = v.points || 0;
    const percent = v.percent || 0;
    return { points, percent, reason: points || percent ? reason(v.reason) : "" };
  };
  const was = norm(before);
  const now = norm(after);
  if (was.points === now.points && was.percent === now.percent && was.reason === now.reason) {
    return null;
  }

  const wasParts = parts(was, unit);
  const nowParts = parts(now, unit);
  const suffix = now.reason ? `: ${now.reason}` : "";
  if (nowParts.length === 0) return `Removed ${pilotName}'s ${nounPhrase(wasParts)}`;
  if (wasParts.length === 0) return `Gave ${pilotName} a ${nounPhrase(nowParts)}${suffix}`;
  if (was.points === now.points && was.percent === now.percent) {
    const adjective = adjectivePhrase(nowParts);
    return now.reason
      ? `Changed the reason for ${pilotName}'s ${adjective} to: ${now.reason}`
      : `Removed the reason for ${pilotName}'s ${adjective}`;
  }
  // One amount of the same kind and unit on both sides: "from 10 to 15 pts".
  if (
    wasParts.length === 1 &&
    nowParts.length === 1 &&
    wasParts[0].bonus === nowParts[0].bonus &&
    !!was.percent === !!now.percent
  ) {
    const from = was.percent ? `${Math.abs(was.percent)}` : `${Math.abs(was.points)}`;
    return `Changed ${pilotName}'s ${kind(nowParts[0].bonus)} from ${from} to ${nowParts[0].text}${suffix}`;
  }
  return `Changed ${pilotName}'s ${nounPhrase(wasParts)} to a ${nounPhrase(nowParts)}${suffix}`;
}

/** "penalty of 10% and 20 points", for a sentence that mentions a track's
 * penalty in passing (the move route). Null when there is none. */
export function describePenalty(
  v: { points: number; percent?: number },
  unit: ProseUnit = "points"
): string | null {
  const ps = parts({ points: v.points || 0, percent: v.percent || 0 }, unit);
  return ps.length ? nounPhrase(ps) : null;
}
