/**
 * The penalty form's own checks (pages/TaskPilotPenaltyPage.tsx, #799): a
 * number above zero, within the server's limit, and a reason. DOM-free, so it
 * is unit-tested (penalty-draft.test.ts).
 */
import { RULING_STRINGS as S, groupDigits } from "./ruling-strings";

/** The server's cap (validators.ts, updatePenaltySchema). */
export const MAX_PENALTY = 10000;

export function parsePenaltyDraft(
  points: string,
  reason: string
): {
  problems: Record<string, string | undefined>;
  value: { points: number; reason: string } | null;
} {
  const n = Number(points.trim().replace(/,/g, ""));
  const pointsOk = points.trim() !== "" && Number.isFinite(n) && n > 0 && n <= MAX_PENALTY;
  const why = reason.trim();
  const problems: Record<string, string | undefined> = {
    // The cap as a bare number: the field's label already names the unit.
    points: pointsOk ? undefined : S.pointsRefusal(groupDigits(MAX_PENALTY)),
    reason: why ? undefined : S.reasonRefusal,
  };
  return {
    problems,
    value: pointsOk && why ? { points: n, reason: why } : null,
  };
}
