/**
 * Removing a competition's track FILES when its rows go.
 *
 * Deleting a competition, a task or a pilot cascade-deletes their `task_track`
 * rows in D1, but the IGC files those rows point at live in R2, which knows
 * nothing about the cascade. They used to stay there forever — invisible,
 * unscored, and still somebody's GPS trace, which the privacy policy promises
 * goes when the organiser deletes it.
 *
 * So each such route deletes through `deleteWithTrackFiles()`, which asks for
 * the keys in the same transaction as the delete, ahead of it (the cascade
 * removes the rows that name them), and deletes the files once it commits. Keys
 * come from `igc_filename` rather than a `c/{comp}/` prefix listing, so a
 * track stored under any other layout goes too.
 *
 * A track that was replaced is still a file for 30 days (track-versions.ts),
 * and its row goes with the row it was replaced on, so its key is named here
 * as well.
 */
import { bindList, chunkForBinds } from "./lib/bind-chunks";

/** R2's delete() takes at most 1000 keys per call. */
const R2_DELETE_BATCH = 1000;

/** Asks for the R2 keys that are about to lose their rows. */
export type TrackFilesQuery = D1PreparedStatement;

/**
 * The files of every track matching `where` (a clause over `task_track`),
 * and of the earlier tracks each one replaced.
 */
export function trackFilesOf(
  db: D1Database,
  where: string,
  ...binds: unknown[]
): TrackFilesQuery {
  return db
    .prepare(
      `WITH going AS (SELECT task_track_id, igc_filename FROM task_track WHERE (${where}))
       SELECT igc_filename FROM going WHERE igc_filename IS NOT NULL
       UNION ALL
       SELECT igc_filename FROM task_track_version
        WHERE task_track_id IN (SELECT task_track_id FROM going)`
    )
    .bind(...binds);
}

/** The files of every track flown by any of these roster entries. */
export function trackFilesOfPilots(
  db: D1Database,
  compPilotIds: number[]
): TrackFilesQuery[] {
  return chunkForBinds(compPilotIds).map((chunk) =>
    trackFilesOf(db, `comp_pilot_id IN (${bindList(chunk.length)})`, ...chunk)
  );
}

/**
 * Run statements that delete tracks, then delete the files those tracks had.
 * One transaction, so no upload can land between the question and the delete
 * and leave its file behind.
 */
export async function deleteWithTrackFiles(
  db: D1Database,
  r2: R2Bucket,
  files: TrackFilesQuery[],
  statements: D1PreparedStatement[]
): Promise<D1Result[]> {
  if (files.length + statements.length === 0) return [];
  const keysIn = (results: D1Result<{ igc_filename: string }>[]) =>
    results
      .slice(0, files.length)
      .flatMap((r) => r.results.map((row) => row.igc_filename))
      .filter((key) => key.length > 0);
  const before = files.length ? keysIn(await db.batch(files)) : [];
  try {
    const results = await db.batch<{ igc_filename: string }>([...files, ...statements]);
    await deleteTrackFiles(r2, keysIn(results));
    return results.slice(files.length);
  } catch (err) {
    // The delete may have happened, and only its answer been lost.
    await deleteUnnamedFiles(db, r2, before);
    throw err;
  }
}

/**
 * Delete those of the files that no row names. For after a write that failed
 * or lost its answer, when nobody can tell whether it happened. If it cannot
 * ask, it leaves the files.
 */
export async function deleteUnnamedFiles(
  db: D1Database,
  r2: R2Bucket,
  keys: string[]
): Promise<void> {
  const named = new Set<string>();
  try {
    for (const chunk of chunkForBinds(keys, 2)) {
      const list = bindList(chunk.length);
      const { results } = await db
        .prepare(
          `SELECT igc_filename FROM task_track WHERE igc_filename IN (${list})
           UNION ALL
           SELECT igc_filename FROM task_track_version WHERE igc_filename IN (${list})`
        )
        .bind(...chunk, ...chunk)
        .all<{ igc_filename: string }>();
      for (const row of results) named.add(row.igc_filename);
    }
  } catch (err) {
    console.error("could not tell which track files are on file, so they stay", err);
    return;
  }
  await deleteTrackFiles(
    r2,
    keys.filter((key) => !named.has(key))
  );
}

/**
 * Delete the files. Never throws: the rows are already gone, and a storage
 * hiccup must not turn a completed delete into an error the organiser sees —
 * it is logged instead, and the file is merely orphaned, as every file was
 * before this existed.
 */
export async function deleteTrackFiles(r2: R2Bucket, keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += R2_DELETE_BATCH) {
    try {
      await r2.delete(keys.slice(i, i + R2_DELETE_BATCH));
    } catch (err) {
      console.error("track file delete failed", err);
    }
  }
}
