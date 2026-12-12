/**
 * A point's coordinates as people type and paste them: Google Maps' "lat,
 * lon" in decimal degrees, one stored string that two fields (comp/fields.tsx,
 * CoordsField) edit as halves. Pure, so it is tested directly
 * (coords.test.ts).
 */

/** "-36.550979, 147.890395": six decimals, about a tenth of a metre. */
export function formatCoords(lat: number, lon: number): string {
  return `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
}

/**
 * A pasted pair without the one pair of parentheses around it, if it has
 * them: Google Maps copies a point as "(-38.232923,144.399782)". Only
 * parentheses that wrap the whole text are removed.
 */
export function unwrapCoords(text: string): string {
  const t = text.trim();
  const m = /^\(([^()]*)\)$/.exec(t);
  return m ? m[1].trim() : t;
}

/**
 * Parse a Google Maps style coordinate pair: two decimal degrees separated
 * by a comma and/or whitespace, e.g. "-38.232923, 144.399782", optionally
 * wrapped in parentheses, "(-38.232923,144.399782)". Returns null when the
 * text isn't exactly two in-range numbers.
 */
export function parseCoords(text: string): { lat: number; lon: number } | null {
  const parts = unwrapCoords(text).split(/[,\s]+/).filter((p) => p.length > 0);
  if (parts.length !== 2) return null;
  const numRe = /^[+-]?\d+(\.\d+)?$/;
  if (!numRe.test(parts[0]) || !numRe.test(parts[1])) return null;
  const lat = Number(parts[0]);
  const lon = Number(parts[1]);
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

/** What is wrong with a latitude: missing, not a number, or out of range. */
export const LAT_HINT = "Enter a latitude between -90 and 90.";
/** What is wrong with a longitude: missing, not a number, or out of range. */
export const LON_HINT = "Enter a longitude between -180 and 180.";
/** The `name` of a `CoordsField`'s longitude, beside `name` for its latitude. */
export function lonFieldName(name: string): string {
  return `${name}_lon`;
}

/** A plain decimal number, as `parseCoords` reads each half of a pair. */
const DECIMAL = /^[+-]?\d+(\.\d+)?$/;

/** `hint` when one half of a pair is not a decimal number within ±`limit`, else null. */
export function partProblem(text: string, limit: number, hint: string): string | null {
  const t = text.trim();
  if (!DECIMAL.test(t)) return hint;
  return Math.abs(Number(t)) <= limit ? null : hint;
}

/**
 * The two halves of a stored "lat, lon": split at the first comma, which is
 * how {@link joinCoords} writes them, so a half typed so far ("-36.5, ")
 * comes back where it was. A pair separated only by a space ("-36.5 147.9")
 * is read too. Anything else is all latitude.
 */
export function splitCoords(text: string): { lat: string; lon: string } {
  const t = String(text ?? "").trim();
  const comma = t.indexOf(",");
  if (comma >= 0) return { lat: t.slice(0, comma).trim(), lon: t.slice(comma + 1).trim() };
  const words = t.split(/\s+/);
  if (words.length === 2) return { lat: words[0], lon: words[1] };
  return { lat: t, lon: "" };
}

/** The stored "lat, lon" for two halves; blank when both are. */
export function joinCoords(lat: string, lon: string): string {
  const a = lat.trim();
  const b = lon.trim();
  return a === "" && b === "" ? "" : `${a}, ${b}`;
}

/**
 * The two numbers in a pasted or typed pair ("-36.55, 147.89", with only a
 * space between them, or in parentheses as Google Maps copies it:
 * "(-36.55,147.89)"), as written — not reformatted, so a pasted coordinate
 * keeps every digit it came with. Null when it is not a pair.
 */
export function pairIn(text: string): { lat: string; lon: string } | null {
  if (!parseCoords(text)) return null;
  const [lat, lon] = unwrapCoords(text).split(/[,\s]+/);
  return { lat, lon };
}

/**
 * The problems with `text` as coordinates, keyed by the field each belongs
 * under — a `CoordsField` (comp/fields.tsx) named `name` — for a kit form's `validate`,
 * which is what refuses a submit. Blank is fine unless the form needs them;
 * half a pair never is. `CoordsField` shows a malformed half live as
 * well.
 */
export function coordsProblems(
  name: string,
  text: string,
  required = false
): Record<string, string | null> {
  const { lat, lon } = splitCoords(text);
  if (lat === "" && lon === "") {
    return required ? { [name]: LAT_HINT, [lonFieldName(name)]: LON_HINT } : {};
  }
  return {
    [name]: partProblem(lat, 90, LAT_HINT),
    [lonFieldName(name)]: partProblem(lon, 180, LON_HINT),
  };
}
