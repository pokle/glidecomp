/**
 * A task's tracks as one ZIP, for the organiser: the IGC files its scores
 * were worked out from.
 *
 * CIVL asks for exactly these with each task's results (FAI Sporting Code
 * Common Section 7 §7.3.9: "each task's results must be accompanied by IGC
 * files (in ZIP archives) from which the scoring was derived"). So a track
 * that was not scored is left out: one set aside by a status or a manual
 * flight, one a data-quality check withheld, and one of a pilot whose class
 * did not fly the task.
 *
 * The browser makes the file. Every track is a download the page can already
 * make, and a full field at one fix a second is a couple of hundred
 * megabytes unzipped, more than a Worker may hold. Each track is compressed
 * as it arrives, so the page never holds them all unzipped either.
 *
 * It is all of the tracks or no file: a ZIP that is short of one says so
 * nowhere, and the organiser would send it.
 */
import { Zip, ZipDeflate } from "fflate";
import { slugify } from "../lib/slug";
import type { TaskScoreData, TrackInfo } from "./types";

/** How many tracks are downloaded at a time. */
const AT_ONCE = 6;

/** The tracks the task's scores were worked out from, in name order. */
export function scoredTracks(
  tracks: readonly TrackInfo[],
  score: Pick<TaskScoreData, "class_scores">
): TrackInfo[] {
  const scored = new Set(
    score.class_scores.flatMap((c) =>
      c.pilots.filter((p) => !p.track_excluded).map((p) => p.comp_pilot_id)
    )
  );
  return tracks
    .filter((t) => t.active && scored.has(t.comp_pilot_id))
    .sort((a, b) => a.pilot_name.localeCompare(b.pilot_name, "en"));
}

/**
 * A file name for each track, in order: the pilot's registered name, without
 * the characters Windows refuses in a file name. Two pilots of one name get
 * "(2)" on the second.
 */
export function trackFileNames(pilotNames: readonly string[]): string[] {
  const used = new Set<string>();
  return pilotNames.map((name) => {
    const base =
      name
        .replace(/[\u0000-\u001f<>:"/\\|?*]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/\.+$/, "") || "Pilot";
    let candidate = base;
    // Windows and macOS read "Sam Lee" and "sam lee" as one file.
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})`;
    used.add(candidate.toLowerCase());
    return `${candidate}.igc`;
  });
}

/** `corryong-cup-2026-task-1-2026-01-05-tracks`, the ZIP's name and its folder's. */
export function tracksZipName(compName: string, taskName: string, taskDate: string): string {
  return [slugify(compName), slugify(taskName), taskDate, "tracks"].filter(Boolean).join("-");
}

/**
 * Download each track and put it in the ZIP. `load` answers with the file's
 * bytes, or throws; the first that throws ends it, and no ZIP is made.
 * `onProgress` hears how many are in. The answer is the ZIP's bytes, in parts.
 */
export async function buildTracksZip(
  tracks: readonly TrackInfo[],
  folder: string,
  load: (track: TrackInfo) => Promise<Uint8Array>,
  onProgress?: (done: number) => void
): Promise<Uint8Array<ArrayBuffer>[]> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let failure: unknown = null;
  const zip = new Zip((err, chunk) => {
    if (err) failure = err;
    else parts.push(chunk as Uint8Array<ArrayBuffer>);
  });

  const names = trackFileNames(tracks.map((t) => t.pilot_name));
  let next = 0;
  let done = 0;
  async function worker(): Promise<void> {
    while (next < tracks.length && failure === null) {
      const i = next++;
      try {
        const bytes = await load(tracks[i]);
        if (failure !== null) return;
        const entry = new ZipDeflate(`${folder}/${names[i]}`, { level: 6 });
        entry.mtime = tracks[i].uploaded_at;
        zip.add(entry);
        entry.push(bytes, true);
        onProgress?.(++done);
      } catch (err) {
        failure ??= err;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, tracks.length) }, worker));
  if (failure !== null) throw failure;
  zip.end();
  return parts;
}
