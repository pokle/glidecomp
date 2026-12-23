import { describe, expect, test } from "bun:test";
import { bunCacheMB, jobsThatRan, median, parseListLine, percentile, shardOfJob, weekOf } from "./ci-timings";

describe("ci-timings", () => {
  test("reads a list-reporter line from a job log", () => {
    const line =
      "2026-12-08T09:07:02.6985820Z   ✓    1 [chromium] › e2e/analysis-bar.spec.ts:115:3 › the analysis page's bar › Back leads (11.9s)";
    expect(parseListLine(line)).toEqual({
      project: "chromium",
      file: "analysis-bar.spec.ts",
      title: "the analysis page's bar › Back leads",
      seconds: 11.9,
      passed: true,
    });
  });

  test("reads milliseconds, minutes and a failed attempt", () => {
    expect(parseListLine("Z  ✓   13 [mobile] › e2e/a.spec.ts:1:1 › x (656ms)")?.seconds).toBeCloseTo(0.656);
    expect(parseListLine("Z  ✘   14 [mobile] › e2e/a.spec.ts:1:1 › x (1.5m)")).toMatchObject({ seconds: 90, passed: false });
  });

  test("ignores every other line", () => {
    expect(parseListLine("Running 174 tests using 1 worker")).toBeNull();
    expect(parseListLine("  173 passed (10.2m)")).toBeNull();
  });

  test("the first cache size in a log is the bun cache", () => {
    expect(bunCacheMB("Cache Size: ~1198 MB (1255947547 B)\n…\nCache Size: ~293 MB (307155114 B)")).toBe(1198);
    expect(bunCacheMB("no cache here")).toBeNull();
  });

  test("names a shard from its job, and nothing else", () => {
    expect(shardOfJob("E2E Tests (analysis-map)")).toBe("analysis-map");
    expect(shardOfJob("E2E Tests (SSR)")).toBeNull();
    expect(shardOfJob("Test (competition-api)")).toBeNull();
  });

  test("a week starts on Monday, in UTC", () => {
    expect(weekOf("2026-12-08T09:05:20Z")).toBe("2026-12-07"); // a Tuesday
    expect(weekOf("2026-12-07T00:00:00Z")).toBe("2026-12-07"); // the Monday itself
    expect(weekOf("2026-12-06T23:59:59Z")).toBe("2026-11-30"); // the Sunday before
  });

  test("median and percentile", () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(Number.isNaN(median([]))).toBe(true);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
  });
});

describe("jobsThatRan", () => {
  test("leaves out the deploy job the branch skipped, and nothing else", () => {
    const jobs = [
      { name: "Test", conclusion: "success" },
      { name: "Deploy", conclusion: "success" },
      { name: "Deploy (production)", conclusion: "skipped" },
      { name: "E2E Tests (SSR)", conclusion: "failure" },
    ];
    expect(jobsThatRan(jobs).map((j) => j.name)).toEqual(["Test", "Deploy", "E2E Tests (SSR)"]);
  });
});
