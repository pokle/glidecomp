/**
 * The scoring-rules edition line every GAP scores surface shows
 * (docs/2026-08-09-s7f-2026-migration-plan.md): a small "FAI S7F 2026"
 * badge linking to /scoring/gap, and — for a competition flown before that
 * edition took effect — a warning that the scores are indicative, because
 * GlideComp scores every task under the current rules rather than the
 * rules in force on the day.
 *
 * Degrades honestly: a stale cached payload written before `rules_edition`
 * was published gets plain "FAI S7F" with no edition claim.
 */
import { Alert, AlertDescription } from "@/react/rac/alert";
import { predatesS7f2026, rulesEditionLabel } from "./rules-edition";

// The date check and the label live in rules-edition.ts.
export { S7F_2026_EFFECTIVE, predatesS7f2026 } from "./rules-edition";

/**
 * The badge itself: "FAI S7F 2026" (or plain "FAI S7F" when the payload
 * predates the edition field), linking to the scoring documentation.
 */
export function RulesEditionBadge({
  edition,
}: {
  /** The payload's `rules_edition`, or undefined for pre-field payloads. */
  edition: "s7f-2026" | undefined;
}) {
  return (
    <a
      href="/scoring/gap"
      className="touch-target text-xs text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground"
    >
      {rulesEditionLabel(edition)}
    </a>
  );
}

/**
 * The indicative-scores notice for a historical competition: shown when the
 * task was flown before the 2026 edition took effect AND the payload was
 * scored under it. Nothing renders for current comps or pre-field payloads.
 */
export function HistoricalRulesNotice({
  edition,
  taskDate,
  officialUrl = null,
  plain = false,
}: {
  edition: "s7f-2026" | undefined;
  /** The task's (or competition's earliest task's) ISO date. */
  taskDate: string | null | undefined;
  /** The source's own scores page for this task (issue #603), when the
   * import recorded one — links the notice's "officially published results"
   * phrase straight to the record it names. */
  officialUrl?: string | null;
  /** A paragraph with no box of its own, for a place already in a card. */
  plain?: boolean;
}) {
  if (edition !== "s7f-2026" || !predatesS7f2026(taskDate)) return null;
  const words = (
    <>
      This competition was flown before the FAI S7F 2026 scoring rules took
      effect (1 May 2026). GlideComp scores every task under the 2026
      rules, so the scores shown here are indicative and can differ from{" "}
      {officialUrl ? (
        <a
          href={officialUrl}
          target="_blank"
          rel="noopener"
          className="underline underline-offset-4 hover:text-foreground"
        >
          the officially published results
        </a>
      ) : (
        "the officially published results"
      )}
      .
    </>
  );
  if (plain) return <p>{words}</p>;
  return (
    <Alert>
      <AlertDescription>{words}</AlertDescription>
    </Alert>
  );
}
