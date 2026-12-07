/**
 * The words and the state of the two rows issue #799 adds to the organiser's
 * page for one pilot on one task (pages/TaskPilotPage.tsx): their penalty,
 * and the ruling on a track a data-quality check withheld.
 *
 * DOM-free, so the rules are unit-tested (track-ruling.test.ts).
 */

/** The penalty row: Add penalty, or Change penalty with what it is now. */
export function penaltyRowWords(
  points: number,
  reason: string | null,
  isOpenDistance: boolean
): { label: string; description: string } {
  if (!points) {
    return {
      label: "Add penalty",
      description: isOpenDistance
        ? "Metres taken off this pilot's score, with the reason"
        : "Points taken off this pilot's score, with the reason",
    };
  }
  const amount = isOpenDistance
    ? `${formatWhole(points)} m`
    : `${formatWhole(points)} ${Math.abs(points) === 1 ? "point" : "points"}`;
  return {
    label: "Change penalty",
    description: reason ? `${amount} off: ${reason}` : `${amount} off`,
  };
}

/** Thousands grouped by hand, so no runtime locale decides the separator. */
function formatWhole(n: number): string {
  const [whole, frac] = String(Math.abs(n)).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${n < 0 ? "−" : ""}${grouped}${frac ? `.${frac}` : ""}`;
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
    return {
      kind: "overruled",
      label: "Withhold this track again",
      description: "You accepted it despite a failed check. This puts the check's verdict back.",
    };
  }
  if (!excluded && !justWithheld) return null;
  const why = (excluded?.reasons.length ? excluded.reasons : reasons).join("; ");
  return {
    kind: "withheld",
    label: "Score this track anyway",
    description: `${why ? `Withheld: ${why}. ` : ""}You can overrule the check (FAI S7A §4.4.6).`,
  };
}
