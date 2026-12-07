/**
 * Every sentence issue #799 added, and #265's percentage and bonus: the penalty and track-ruling rows on the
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

/** A penalty as stored on a track: points, a percentage, or both. Either may
 * be negative, which makes it a bonus (FAI S7F §13.5, #265). */
export interface PenaltyAmounts {
  points: number;
  /** Percent of the task score. Absent from an older worker: none. */
  percent?: number;
}

/** "10% off", "10% and 15 points off", "20 points added",
 * "10% off and 20 points added". Null when there is neither. */
export function penaltyEffect(v: PenaltyAmounts, isOpenDistance: boolean): string | null {
  const parts: Array<{ text: string; bonus: boolean }> = [];
  if (v.percent) parts.push({ text: `${groupDigits(Math.abs(v.percent))}%`, bonus: v.percent < 0 });
  if (v.points) parts.push({ text: penaltyAmount(Math.abs(v.points), isOpenDistance), bonus: v.points < 0 });
  if (parts.length === 0) return null;
  const verb = (bonus: boolean) => (bonus ? "added" : "off");
  if (parts.length === 2 && parts[0].bonus === parts[1].bonus) {
    return `${parts[0].text} and ${parts[1].text} ${verb(parts[0].bonus)}`;
  }
  return parts.map((p) => `${p.text} ${verb(p.bonus)}`).join(" and ");
}

/** The amounts as signed figures, for a table cell or a one-line summary:
 * "−10%", "+20", "−10% −20". A deduction is "−", a bonus "+". Empty when
 * there is neither. */
export function penaltyFigures(v: PenaltyAmounts): string {
  const sign = (n: number) => (n < 0 ? "+" : "−");
  const out: string[] = [];
  if (v.percent) out.push(`${sign(v.percent)}${groupDigits(Math.abs(v.percent))}%`);
  if (v.points) out.push(`${sign(v.points)}${groupDigits(Math.abs(v.points))}`);
  return out.join(" ");
}

/** "penalty", "bonus", or "mixed" when a track carries one of each. */
export function penaltyKind(v: PenaltyAmounts): "penalty" | "bonus" | "mixed" | null {
  const signs = [v.percent ?? 0, v.points].filter((n) => n !== 0).map(Math.sign);
  if (signs.length === 0) return null;
  if (signs.every((x) => x < 0)) return "bonus";
  if (signs.every((x) => x > 0)) return "penalty";
  return "mixed";
}

export const RULING_STRINGS = {
  // ── The pilot's page: the penalty row ─────────────────────────────────────
  addPenalty: "Add penalty or bonus",
  addPenaltyLine: (isOpenDistance: boolean) =>
    isOpenDistance
      ? "Metres or a percentage taken off this pilot's score, or added as a bonus, with the reason"
      : "Points or a percentage taken off this pilot's score, or added as a bonus, with the reason",
  changePenalty: "Change penalty",
  changeBonus: "Change bonus",
  /** "10 points off: Entered restricted airspace", "10% off: …",
   * "20 points added: Helped a pilot in distress". */
  penaltyLine: (v: PenaltyAmounts, reason: string | null, isOpenDistance: boolean) =>
    `${penaltyEffect(v, isOpenDistance) ?? ""}${reason ? `: ${reason}` : ""}`,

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
  pageTitle: "Penalty or bonus",
  kindLabel: "Penalty or bonus",
  kindPenalty: "Penalty",
  kindBonus: "Bonus",
  kindHint: "A bonus adds to the score, for example for helping a pilot in distress (FAI S7F §13.5).",
  /** Shown when the track carries a penalty and a bonus at once, which only
   * the API can set: the form has one kind for both numbers. */
  mixedNote:
    "This pilot has a penalty and a bonus at once, set outside this page. " +
    "Saving here gives both numbers the kind chosen above.",
  percentLabel: "Percentage of score",
  percentHint: (bonus: boolean) =>
    bonus
      ? "Added to the pilot's score for this task, before any points. Leave it blank for none."
      : "Taken off the pilot's score for this task, before any points. Leave it blank for none.",
  pointsLabel: (isOpenDistance: boolean) => (isOpenDistance ? "Metres" : "Points"),
  pointsHint: (bonus: boolean) =>
    bonus
      ? "Added after any percentage. Leave it blank for none."
      : "Taken off after any percentage. A score never goes below zero. Leave it blank for none.",
  reasonLabel: "Reason",
  reasonHint:
    "Shown on the pilot's report card and in the competition's activity log. " +
    "Both are public unless the competition is hidden.",
  /** The refusals, under their fields. */
  percentRefusal: "Give a percentage above 0, up to 100.",
  pointsRefusal: (max: string) => `Give a number above 0, up to ${max}.`,
  amountRefusal: (isOpenDistance: boolean) =>
    isOpenDistance
      ? "Give a percentage, a number of metres, or both."
      : "Give a percentage, a number of points, or both.",
  reasonRefusal: (bonus: boolean) => (bonus ? "Say why the bonus was given." : "Say why the penalty was given."),
  removePenalty: "Remove penalty",
  removeBonus: "Remove bonus",
  unsaved: (name: string) => `Your changes to ${name}'s penalty or bonus are not saved.`,

  // ── The report card, for a track an organiser overruled ───────────────────
  overruledHeading: "Tracklog accepted by the scorekeeper",
  overruledBadge: "Overruled",
  overruledNote:
    "Scored normally. The scorekeeper overruled these checks, which would have withheld it (FAI S7A §4.4.6).",
} as const;
