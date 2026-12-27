/**
 * Which logger wrote this tracklog — read from the file's A record.
 *
 * An IGC file opens with one `A` record: a three-character manufacturer code
 * and then whatever the logger uses to name itself. Most of the loggers pilots
 * submit from put something unique to the DEVICE there, and it is the same on
 * every flight that device records. That makes it the one thing in a tracklog
 * that reliably ties two files to each other, which a pilot's name does not:
 * of 21 tracks pilots submitted to glidecomp.com by December 2026, the header
 * name equalled the roster's in 9, and no file carried a CIVL or national ID.
 *
 * What those files, and the bundled samples, held (the shapes are real, the
 * values here are made up):
 *
 *   AXCT1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed     XCTrack: a UUID per install
 *   AXNA0F1E2D3C4B5A69788796A5B4C3D2E1F0         SeeYou Navigator: 32 hex
 *   AXFMSFP Flymaster Live, V1.0, S/N 123456     Flymaster tracker: a serial
 *   AXXXFFL Free Flyers Logbook                  no device part at all
 *   AXFH000                                      Flyskyhy: a constant
 *   AXXXZZZairScore                              rewritten by AirScore
 *
 * So the answer is often "nothing", and that is a real answer: `null` means
 * the file does not say which device wrote it. A wrong ID would propose the
 * wrong pilot, and a missing one costs only a convenience, so anything that
 * is not plainly a device's own number is left out.
 *
 * The ID identifies a DEVICE, never a person. Trackers are lent, and a pilot
 * flies a tracker one day and a phone the next. Whoever uses this to say whose
 * track a file is must only ever propose (docs/track-submission.md, "Which
 * logger is this?").
 *
 * Deliberately outside the scoring closure (web/scripts/scoring-fingerprint.ts):
 * it reads the raw text and nothing here can move a score, so changing it must
 * not roll the engine generation. Do not import it from igc-parser.ts.
 */

/** Nothing a logger writes about itself is longer than this. */
const MAX_SERIAL_CHARS = 64;
/** A serial has digits in it. A word after "SN" ("snow") does not. */
const MIN_SERIAL_DIGITS = 3;
/** Hex this long is an ID somebody generated, not a version or a date. */
const MIN_HEX_ID_CHARS = 16;

/** How far into the file the A record may sit (a BOM, a blank line). */
const A_RECORD_SEARCH_LINES = 5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * "S/N 123456", "SN01234", "Serial no: 4411", "ID=77120": a number the logger
 * itself labels as its own. The label has to start a word, so the SN inside
 * "FlySNow" is not one.
 */
const LABELLED_SERIAL =
  /(?:^|[^A-Za-z])(?:S\/?N|SER(?:IAL)?(?:\s*(?:NO|NUMBER|NUM|NR))?|ID)[\s:.#=]*([A-Za-z0-9-]+)/gi;

/** "000000", "AAA", "zzzzz": a placeholder, not a number. */
function isPlaceholder(token: string): boolean {
  return /^(.)\1*$/.test(token);
}

/** The token without the dashes at its ends, read by index in one pass. */
function trimDashes(token: string): string {
  let start = 0;
  let end = token.length;
  while (start < end && token[start] === '-') start++;
  while (end > start && token[end - 1] === '-') end--;
  return token.slice(start, end);
}

function digitCount(token: string): number {
  return token.replace(/[^0-9]/g, '').length;
}

/**
 * The logger's ID, as `MFR:serial` — `XCT:1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed`
 * — or null when the file does not name its device.
 *
 * The serial is lower-cased, so two files from one device compare equal
 * whatever case each was written in.
 *
 * Only three shapes count, each one something a device says about ITSELF. A
 * bare run of digits does not: "build 20240312" is the same on every phone
 * running that build, and an ID two pilots share proposes one of them to the
 * other.
 */
export function igcLoggerId(igcText: string): string | null {
  const record = aRecord(igcText);
  if (!record) return null;

  const manufacturer = record.slice(1, 4).toUpperCase();
  if (!/^[A-Z0-9]{3}$/.test(manufacturer)) return null;
  const rest = record.slice(4);
  const id = (serial: string) => `${manufacturer}:${serial.toLowerCase()}`;

  // 1. A generated ID: a UUID, or a long run of hex. What the phone apps
  //    write, one per install.
  for (const raw of rest.split(/[^A-Za-z0-9-]+/)) {
    const token = trimDashes(raw);
    if (token.length > MAX_SERIAL_CHARS || isPlaceholder(token)) continue;
    if (UUID.test(token)) return id(token);
    if (
      token.length >= MIN_HEX_ID_CHARS &&
      /^[0-9a-f]+$/i.test(token) &&
      digitCount(token) >= MIN_SERIAL_DIGITS &&
      /[a-f]/i.test(token)
    ) {
      return id(token);
    }
  }

  // 2. A number the logger labels as its serial.
  for (const match of rest.matchAll(LABELLED_SERIAL)) {
    const token = trimDashes(match[1]);
    if (token.length > MAX_SERIAL_CHARS || isPlaceholder(token)) continue;
    if (digitCount(token) >= MIN_SERIAL_DIGITS) return id(token);
  }

  // 3. An IGC-approved recorder: the characters straight after the
  //    manufacturer code are its serial, unique within that manufacturer by
  //    the IGC's own rule. Three of them by the standard ("6NG"), and older
  //    instruments wrote a longer number ("05094"). Codes beginning with X
  //    are everything else ("XXX", "XCT", "XFH"), where those characters are
  //    a product name or a constant.
  if (!manufacturer.startsWith('X')) {
    const run = /^[A-Za-z0-9]+/.exec(rest)?.[0] ?? '';
    if (run.length >= 3) {
      // "2ABFLIGHT": a three-character serial with text run on behind it.
      const serial = /^[0-9]+$/.test(run.slice(3)) ? run : run.slice(0, 3);
      if (serial.length <= 12 && !isPlaceholder(serial)) return id(serial);
    }
  }
  return null;
}

/** The file's A record, if it opens with one. */
function aRecord(igcText: string): string | null {
  let start = 0;
  for (let line = 0; line < A_RECORD_SEARCH_LINES && start < igcText.length; line++) {
    let end = igcText.indexOf('\n', start);
    if (end === -1) end = igcText.length;
    // A BOM or stray whitespace ahead of the record is not part of it.
    const text = igcText.slice(start, end).replace(/^[﻿\s]+/, '').trimEnd();
    if (text.startsWith('A') && text.length >= 4) return text;
    // The A record is the first record. Past any other record, there is none.
    if (text !== '') return null;
    start = end + 1;
  }
  return null;
}
