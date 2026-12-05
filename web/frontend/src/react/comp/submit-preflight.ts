/**
 * Read a chosen tracklog in the browser, before anything is sent.
 *
 * The file a pilot has just picked already answers most of what the submit
 * form asks. Its fixes say which day it was flown, so the form can choose the
 * task and catch yesterday's file while changing it is still free. Its A
 * record says which logger wrote it, so the form can propose the pilot that
 * logger has flown for (docs/track-submission.md, "The file answers first").
 *
 * This is the same parser and the same summary the server runs on upload
 * (`flightSummaryOf()` in competition-api's track-upload.ts), through the same
 * wire conversion, so the preview and the receipt cannot describe one flight
 * two ways. Nothing here decides anything: the server reads the file again and
 * its answer is the one that counts.
 *
 * Loaded with `import()` from the form (submit-files.ts names the shape), not
 * imported: the parser is most of this chunk, and a pilot who only opens the
 * page should not wait for it. The form asks for it on mount, so it is on the
 * device before a file is chosen — and with no signal, that is the point.
 */
import { igcLoggerId, parseIGC, summariseFlight, toFlightSummaryWire } from "@glidecomp/engine";
import type { FilePreflight } from "./submit-files";
import { igcPilotNameFromText, looksLikeIgc } from "./submit-track";

/**
 * What the file says of itself. Never throws: a file the parser cannot read
 * is still a file the pilot may submit, and the server keeps and flags it.
 */
export function preflightIgc(name: string | null, text: string): FilePreflight {
  if (!looksLikeIgc(name, text)) {
    return { isIgc: false, loggerId: null, pilotName: null, summary: null };
  }
  let summary: FilePreflight["summary"] = null;
  try {
    const wire = toFlightSummaryWire(summariseFlight(parseIGC(text)));
    // A header with no fixes is not a flight to show anybody.
    summary = wire.fix_count > 0 ? wire : null;
  } catch {
    summary = null;
  }
  return {
    isIgc: true,
    loggerId: igcLoggerId(text),
    pilotName: summary?.header_pilot_name ?? igcPilotNameFromText(text),
    summary,
  };
}
