/**
 * The penalty form's own checks (pages/TaskPilotPenaltyPage.tsx, #799, #265):
 * a percentage, a number, or both, each above zero and within the server's
 * limit, and a reason. The kind (penalty or bonus) gives both numbers their
 * sign: a bonus is a negative penalty (FAI S7F §13.5). DOM-free, so it is
 * unit-tested (penalty-draft.test.ts).
 */
import { RULING_STRINGS as S, groupDigits } from "./ruling-strings";

/** The server's caps (validators.ts, updatePenaltySchema). */
export const MAX_PENALTY = 10000;
export const MAX_PERCENT = 100;

export type PenaltyKind = "penalty" | "bonus";

export interface PenaltyDraft {
  kind: PenaltyKind;
  percent: string;
  points: string;
  reason: string;
}

/** A blank field is none; anything else must be a number in (0, max]. */
function amount(text: string, max: number): { ok: boolean; n: number } {
  const t = text.trim().replace(/,/g, "");
  if (t === "") return { ok: true, n: 0 };
  const n = Number(t.replace(/%$/, ""));
  return { ok: Number.isFinite(n) && n > 0 && n <= max, n };
}

export function parsePenaltyDraft(
  draft: PenaltyDraft,
  isOpenDistance = false
): {
  problems: Record<string, string | undefined>;
  value: { points: number; percent: number; reason: string } | null;
} {
  const bonus = draft.kind === "bonus";
  const pct = amount(draft.percent, MAX_PERCENT);
  const pts = amount(draft.points, MAX_PENALTY);
  const neither = pct.ok && pts.ok && pct.n === 0 && pts.n === 0;
  const why = draft.reason.trim();
  const problems: Record<string, string | undefined> = {
    percent: !pct.ok ? S.percentRefusal : neither ? S.amountRefusal(isOpenDistance) : undefined,
    // The cap as a bare number: the field's label already names the unit.
    points: pts.ok ? undefined : S.pointsRefusal(groupDigits(MAX_PENALTY)),
    reason: why ? undefined : S.reasonRefusal(bonus),
  };
  const sign = bonus ? -1 : 1;
  return {
    problems,
    value:
      pct.ok && pts.ok && !neither && why
        ? { points: sign * pts.n, percent: sign * pct.n, reason: why }
        : null,
  };
}
