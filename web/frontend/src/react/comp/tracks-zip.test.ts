import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync } from "fflate";
import { buildTracksZip, scoredTracks, trackFileNames, tracksZipName } from "./tracks-zip";
import type { TaskScoreData, TrackInfo } from "./types";

const track = (id: string, name: string, active = true) =>
  ({
    comp_pilot_id: id,
    pilot_name: name,
    active,
    uploaded_at: "2026-01-05T06:00:00Z",
  }) as TrackInfo;

const score = (pilots: Array<{ id: string; excluded?: boolean }>) =>
  ({
    class_scores: [
      {
        pilots: pilots.map((p) => ({
          comp_pilot_id: p.id,
          track_excluded: p.excluded ? { reasons: ["Flown on another day"] } : null,
        })),
      },
    ],
  }) as unknown as TaskScoreData;

describe("scoredTracks", () => {
  it("keeps the tracks the scores were worked out from, in name order", () => {
    const tracks = [track("b", "Bo"), track("a", "Ada")];
    expect(scoredTracks(tracks, score([{ id: "a" }, { id: "b" }])).map((t) => t.comp_pilot_id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("leaves out a track that was set aside, withheld, or not on the task", () => {
    const tracks = [
      track("dnf", "Set aside", false),
      track("held", "Withheld"),
      track("other", "Another class"),
      track("ok", "Scored"),
    ];
    const s = score([{ id: "dnf" }, { id: "held", excluded: true }, { id: "ok" }]);
    expect(scoredTracks(tracks, s).map((t) => t.comp_pilot_id)).toEqual(["ok"]);
  });
});

describe("trackFileNames", () => {
  it("names each file for its pilot, and tells two of one name apart", () => {
    expect(trackFileNames(["Sam Lee", "sam lee", "Zoë Ångström", "Sam Lee"])).toEqual([
      "Sam Lee.igc",
      "sam lee (2).igc",
      "Zoë Ångström.igc",
      "Sam Lee (3).igc",
    ]);
  });

  it("drops what a file name cannot hold, so no name can leave the folder", () => {
    expect(trackFileNames(["../../A/B: C?", "Jr.", " ", "***"])).toEqual([
      ".. .. A B C.igc",
      "Jr.igc",
      "Pilot.igc",
      "Pilot (2).igc",
    ]);
  });
});

it("names the ZIP for the competition, the task and its day", () => {
  expect(tracksZipName("Corryong Cup 2026", "Task 1", "2026-01-05")).toBe(
    "corryong-cup-2026-task-1-2026-01-05-tracks"
  );
});

describe("buildTracksZip", () => {
  it("puts every track in one folder, byte for byte, and counts them", async () => {
    // More than are downloaded at a time, and answered out of order.
    const tracks = Array.from({ length: 15 }, (_, i) => track(`p${i}`, `Pilot ${i}`));
    const seen: number[] = [];
    const parts = await buildTracksZip(
      tracks,
      "f",
      async (t) => {
        await new Promise((r) => setTimeout(r, t.comp_pilot_id.length % 2));
        return strToU8(`AXXX${t.comp_pilot_id}\r\n`);
      },
      (n) => seen.push(n)
    );
    const files = unzipSync(new Uint8Array(Buffer.concat(parts)));
    expect(Object.keys(files).sort()).toEqual(tracks.map((t) => `f/${t.pilot_name}.igc`).sort());
    expect(strFromU8(files["f/Pilot 7.igc"])).toBe("AXXXp7\r\n");
    expect(seen).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
  });

  it("makes no file when one track cannot be had", async () => {
    const tracks = [track("a", "Ada"), track("b", "Bo")];
    await expect(
      buildTracksZip(tracks, "f", async (t) => {
        if (t.comp_pilot_id === "b") throw new Error("no Bo");
        return strToU8("A");
      })
    ).rejects.toThrow("no Bo");
  });
});
