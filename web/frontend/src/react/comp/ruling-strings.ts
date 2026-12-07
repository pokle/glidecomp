/**
 * Every sentence issue #799 added: the penalty and track-ruling rows on the
 * organiser's page for a pilot (pages/TaskPilotPage.tsx), the penalty page
 * (pages/TaskPilotPenaltyPage.tsx) and the report card's note on an
 * overruled track (score-detail/TrackNotes.tsx).
 *
 * Wording follows docs/language-guide.md: the reader is an organiser making
 * sure a score is right, so each line says what is true now and what the
 * control changes. Changing one is an edit here and nowhere else: the
 * components, the unit tests and e2e/task-pilot-rulings.spec.ts import it.
 */

/** "2,000" / "2.5" / "−10". Thousands grouped by hand, so no runtime locale
 * decides the separator. */
export function groupDigits(n: number): string {
  const [whole, frac] = String(Math.abs(n)).split(".");
  return `${n < 0 ? "−" : ""}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${frac ? `.${frac}` : ""}`;
}

/** "10 points" / "1 point" / "2,000 m". */
export function penaltyAmount(points: number, isOpenDistance: boolean): string {
  const grouped = groupDigits(points);
  if (isOpenDistance) return `${grouped} m`;
  return `${grouped} ${Math.abs(points) === 1 ? "point" : "points"}`;
}

export const RULING_STRINGS = {
  // ── The pilot's page: the penalty row ─────────────────────────────────────
  addPenalty: "Add penalty",
  addPenaltyLine: (isOpenDistance: boolean) =>
    isOpenDistance
      ? "Metres taken off this pilot's score, with the reason"
      : "Points taken off this pilot's score, with the reason",
  changePenalty: "Change penalty",
  /** "10 points off: Entered restricted airspace". */
  penaltyLine: (points: number, reason: string | null, isOpenDistance: boolean) =>
    `${penaltyAmount(points, isOpenDistance)} off${reason ? `: ${reason}` : ""}`,

  // ── The pilot's page: the ruling on a withheld track ──────────────────────
  scoreAnyway: "Score this track anyway",
  /** What is true now, then what the press does. */
  withheldLine: (reasons: string[]) =>
    `Withheld from scoring${reasons.length ? `: ${reasons.join("; ")}` : ""}. ` +
    "Overruling the check scores it normally (FAI S7A §4.4.6).",
  withholdAgain: "Withhold this track again",
  overruledLine: "Scored because an organiser overruled a failed check. Withholding it again scores it 0.",
  scoringPending: (name: string) => `Scoring ${name}'s track`,
  withholdingPending: (name: string) => `Withholding ${name}'s track`,

  // ── The penalty page ──────────────────────────────────────────────────────
  pageTitle: "Penalty",
  pointsLabel: (isOpenDistance: boolean) => (isOpenDistance ? "Metres" : "Points"),
  pointsHint: "Taken off the pilot's total for this task. A score never goes below zero.",
  reasonLabel: "Reason",
  reasonHint:
    "Shown on the pilot's report card and in the competition's activity log. " +
    "Both are public unless the competition is hidden.",
  /** The refusals, under their fields. */
  pointsRefusal: (max: string) => `Give a number above 0, up to ${max}.`,
  reasonRefusal: "Say why the penalty was given.",
  removePenalty: "Remove penalty",
  unsaved: (name: string) => `Your changes to ${name}'s penalty are not saved.`,

  // ── The report card, for a track an organiser overruled ───────────────────
  overruledHeading: "Tracklog accepted by the scorekeeper",
  overruledBadge: "Overruled",
  overruledNote:
    "Scored normally. The scorekeeper overruled these checks, which would have withheld it (FAI S7A §4.4.6).",
} as const;
