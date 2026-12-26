/**
 * Every door a tracklog can come through asks `trackPlacementRefusal()`
 * (track-day.ts) — and a NEW door fails this test rather than shipping.
 *
 * A track is on a task because a row of `task_track` says so. So the doors
 * are the places the source writes that: an INSERT, an UPDATE that sets
 * `task_id`, or an UPDATE that puts another file in the row. Each file that does must be on the list below, and must call the
 * rule. A route that forgets is the bug this feature exists to make
 * impossible; a reviewer adding a file here is deciding, on purpose, that the
 * new door asks.
 *
 * (Not doors: the seed and import scripts under web/scripts and dev-router,
 * which an operator runs against a database, and the engine's check on the
 * read path, which withholds whatever they or a changed task date leave.)
 */
import { describe, expect, test } from "vitest";

const sources = import.meta.glob("../src/**/*.ts", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** The files allowed to put a track on a task. */
const DOORS = ["../src/track-restore.ts", "../src/track-upload.ts", "../src/routes/igc.ts"];

const WRITES_A_TRACKS_TASK = [
  /INSERT\s+(OR\s+\w+\s+)?INTO\s+"?task_track"?(?!\w)/i,
  // `task_id =` in the SET list, not in the WHERE that follows it.
  /UPDATE\s+"?task_track"?\s+SET(?:(?!\bWHERE\b)[^;`])*\btask_id\s*=/i,
  // The file itself, by name or by a list of columns filled in from code.
  /UPDATE\s+"?task_track"?\s+SET(?:(?!\bWHERE\b)[^;`])*(\bigc_filename\s*=|\$\{)/i,
];

describe("the doors a tracklog can come through", () => {
  test("the source was found", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    for (const door of DOORS) expect(sources[door], door).toBeTypeOf("string");
  });

  test("only the listed files write a track's task", () => {
    const writers = Object.entries(sources)
      .filter(([, text]) => WRITES_A_TRACKS_TASK.some((re) => re.test(text)))
      .map(([path]) => path)
      .sort();
    expect(writers).toEqual([...DOORS].sort());
  });

  test("each of them asks the rule", () => {
    for (const door of DOORS) {
      expect(sources[door], door).toContain("trackPlacementRefusal(");
    }
  });
});
