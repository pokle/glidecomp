/** The thermals section's words that are worked out (ThermalsPanel.tsx). */

/** A climb value with its sign always shown: sink already carries "-".
 * A negative that rounds to zero shows "+0.0", never "-0.0". */
export function signedClimb(ms: number, climbText: (ms: number) => string): string {
  const text = climbText(ms);
  if (text.startsWith("-")) {
    return parseFloat(text) === 0 ? `+${text.slice(1)}` : text;
  }
  return `+${text}`;
}

/** Census rows shown before "Show all …": the most-shared thermals — enough
 * to read the day's pattern, few enough that the rose leads the section. */
export const TOP_THERMALS = 10;

/**
 * The census intro's first sentence: how many thermals it shows, of the
 * day's total that two or more pilots used.
 */
export function censusIntro(count: number, total: number): string {
  return count < total
    ? `The ${count} most-shared of the ${total} thermals that two or more pilots used, each rebuilt from the tracks of every pilot who climbed in it.`
    : count === 1
      ? "1 thermal that two or more pilots used, rebuilt from the tracks of every pilot who climbed in it."
      : `${count} thermals that two or more pilots used, each rebuilt from the tracks of every pilot who climbed in it.`;
}
