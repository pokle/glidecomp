/**
 * "Tracks (ZIP)" in the task page's ⋯, for the organisers: the IGC files the
 * task's scores were worked out from, in one file (tracks-zip.ts).
 *
 * Asks for the tracks and the scores afresh at the press, so the file agrees
 * with the scores as they stand and not with a page that has been open since
 * breakfast. While a re-score is on its way the two do not agree yet, so it
 * says to try again rather than save a file that may be short of a track.
 */
import { useState } from "react";
import { useAction, type ActionState, type SubmitResponse } from "@/react/rac/form";
import { downloadBlob } from "../lib/format";
import { toast } from "../lib/toast";
import { buildTracksZip, scoredTracks, tracksZipName } from "./tracks-zip";
import { fetchWithRetry, type TaskScoreData, type TrackInfo } from "./types";

/** A refusal of our own, in the shape the kit reads the server's from. */
const refuse = (error: string): Response => Response.json({ error }, { status: 409 });

/** Thrown for a track the server would not give, with its pilot's name. */
class TrackMissing extends Error {}

export interface TracksZip {
  action: ActionState;
  /** How many of the tracks are in, while it is being made. */
  progress: { done: number; total: number } | null;
  save: (task: { compName: string; taskName: string; taskDate: string }) => Promise<void>;
}

export function useTracksZip(compUrlId: string, taskId: string): TracksZip {
  const action = useAction();
  const [progress, setProgress] = useState<TracksZip["progress"]>(null);
  const base = `/api/comp/${encodeURIComponent(compUrlId)}/task/${encodeURIComponent(taskId)}`;

  async function make(name: string): Promise<SubmitResponse> {
    const [scoreRes, tracksRes] = await Promise.all([
      fetchWithRetry(() => fetch(`${base}/score`)),
      fetchWithRetry(() => fetch(`${base}/igc`)),
    ]);
    if (!scoreRes.ok) return scoreRes;
    if (!tracksRes.ok) return tracksRes;
    const score = (await scoreRes.json()) as TaskScoreData;
    if (score.stale) {
      return refuse("The scores are being worked out again. Try again in a minute.");
    }
    const { tracks } = (await tracksRes.json()) as { tracks: TrackInfo[] };
    const wanted = scoredTracks(tracks, score);
    if (wanted.length === 0) return refuse("No track has been scored on this task.");

    setProgress({ done: 0, total: wanted.length });
    try {
      const parts = await buildTracksZip(
        wanted,
        name,
        async (t) => {
          const res = await fetchWithRetry(() =>
            fetch(`${base}/igc/${encodeURIComponent(t.comp_pilot_id)}/download`)
          );
          if (!res.ok) throw new TrackMissing(t.pilot_name);
          return new Uint8Array(await res.arrayBuffer());
        },
        (done) => setProgress({ done, total: wanted.length })
      );
      downloadBlob(`${name}.zip`, new Blob(parts, { type: "application/zip" }));
      toast.success(`Saved ${wanted.length} ${wanted.length === 1 ? "track" : "tracks"}`);
      return Response.json({});
    } catch (err) {
      if (err instanceof TrackMissing) {
        return refuse(`${err.message}'s track could not be downloaded, so no file was saved. Try again.`);
      }
      throw err;
    } finally {
      setProgress(null);
    }
  }

  return {
    action,
    progress,
    save: async ({ compName, taskName, taskDate }) => {
      await action.run(() => make(tracksZipName(compName, taskName, taskDate)), {
        fallback: "Could not make the ZIP of tracks.",
      });
    },
  };
}
