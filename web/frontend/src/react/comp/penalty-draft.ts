/**
 * The penalty form's own checks (pages/TaskPilotPenaltyPage.tsx, #799): a
 * number above zero, within the server's limit, and a reason. DOM-free, so it
 * is unit-tested (penalty-draft.test.ts).
 */

/** The server's cap (validators.ts, updatePenaltySchema). */
export const MAX_PENALTY = 10000;

export function parsePenaltyDraft(
  points: string,
  reason: string,
  isOpenDistance: boolean
): {
  problems: Record<string, string | undefined>;
  value: { points: number; reason: string } | null;
} {
  const n = Number(points.trim().replace(/,/g, ""));
  const pointsOk = points.trim() !== "" && Number.isFinite(n) && n > 0 && n <= MAX_PENALTY;
  const why = reason.trim();
  const problems: Record<string, string | undefined> = {
    points: pointsOk ? undefined : isOpenDistance ? "Give the number of metres." : "Give the number of points.",
    reason: why ? undefined : "Say why the penalty was given.",
  };
  return {
    problems,
    value: pointsOk && why ? { points: n, reason: why } : null,
  };
}
