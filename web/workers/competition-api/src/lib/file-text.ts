import { hasControlChars, isControlChar } from "@glidecomp/worker-kit/name-text";

/** The longest name a file may give us, the same as a typed one (validators.ts). */
export const MAX_FILE_TEXT = 128;

/**
 * Text read out of an uploaded file, ready to store and to show: one line, at
 * most MAX_FILE_TEXT characters, or null when nothing is left of it.
 *
 * A typed name is refused when it is too long. A file's header is not: the
 * pilot did not write it and cannot easily change it, so it is cut instead and
 * the file still goes in. The file itself is stored untouched.
 */
export function fileText(value: string | null | undefined): string | null {
  if (!value) return null;
  // Cut before anything walks the text, so a very long header costs nothing.
  let text = value.slice(0, MAX_FILE_TEXT * 2);
  if (hasControlChars(text)) {
    text = Array.from(text, (ch) => (isControlChar(ch.charCodeAt(0)) ? " " : ch)).join("");
  }
  // By code point, so the cut never leaves half of a character.
  text = Array.from(text.trim()).slice(0, MAX_FILE_TEXT).join("").trim();
  return text || null;
}
