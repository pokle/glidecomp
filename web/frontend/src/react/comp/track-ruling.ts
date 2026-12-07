/**
 * The words and the state of the two rows issue #799 adds to the organiser's
 * page for one pilot on one task (pages/TaskPilotPage.tsx): their penalty,
 * and the ruling on a track a data-quality check withheld.
 *
 * DOM-free, so the rules are unit-tested (track-ruling.test.ts). The words
 * themselves are in ruling-strings.ts.
 */
import { RULING_STRINGS as S, penaltyKind, type PenaltyAmounts } from "./ruling-strings";

/** The penalty row: Add penalty or bonus, or Change penalty (or bonus) with
 * what it is now. */
export function penaltyRowWords(
  v: PenaltyAmounts,
  reason: string | null,
  isOpenDistance: boolean
): { label: string; description: string } {
  const kind = penaltyKind(v);
  if (!kind) {
    return { label: S.addPenalty, description: S.addPenaltyLine(isOpenDistance) };
  }
  return {
    label: kind === "bonus" ? S.changeBonus : S.changePenalty,
    description: S.penaltyLine(v, reason, isOpenDistance),
  };
}

export type TrackRuling =
  | { kind: "withheld"; label: string; description: string }
  | { kind: "overruled"; label: string; description: string };

/**
 * Which ruling the page offers, if any.
 *
 * - `overruled` is the track's own flag, read fresh: the organiser scored it
 *   despite a failed check, so the row puts the check's verdict back.
 * - Otherwise a check withholds it when the score says so, or when this page
 *   has just withheld it again and the rescore has not landed yet.
 * - A file that holds no flight is withheld whatever the ruling, so it is
 *   offered none (`overrulable: false`).
 */
export function trackRuling({
  hasTrack,
  overruled,
  excluded,
  justWithheld,
  reasons,
}: {
  hasTrack: boolean;
  overruled: boolean;
  excluded: { reasons: string[]; overrulable?: boolean } | null;
  justWithheld: boolean;
  /** The check's reasons, as last seen on the score. */
  reasons: string[];
}): TrackRuling | null {
  if (!hasTrack) return null;
  if (excluded?.overrulable === false) return null;
  if (overruled) {
    return { kind: "overruled", label: S.withholdAgain, description: S.overruledLine };
  }
  if (!excluded && !justWithheld) return null;
  return {
    kind: "withheld",
    label: S.scoreAnyway,
    description: S.withheldLine(excluded?.reasons.length ? excluded.reasons : reasons),
  };
}
