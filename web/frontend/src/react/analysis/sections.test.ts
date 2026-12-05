import { describe, expect, it } from "vitest";
import {
  METRIC_DETAILS_LABEL,
  TASK_ANALYSIS_GROUPS,
  TASK_ANALYSIS_SECTIONS,
  findTaskAnalysisSection,
} from "./sections";

/**
 * The contents page draws its boxes from TASK_ANALYSIS_GROUPS and the SSR
 * route pattern is built from TASK_ANALYSIS_SECTIONS. A section in one and
 * not the other would be a page with no box, or a box with no page.
 */
describe("the task analysis's pages, in their groups", () => {
  const grouped = TASK_ANALYSIS_GROUPS.flatMap((g) => g.pages);

  it("names the three groups, and leaves the method note under no heading", () => {
    expect(TASK_ANALYSIS_GROUPS.map((g) => g.label)).toEqual([
      "Behaviours",
      "The day",
      "Pilots compared",
      null,
    ]);
    expect(TASK_ANALYSIS_GROUPS.at(-1)?.pages).toEqual(["method"]);
  });

  it("puts every section in exactly one group, in the section list's own order", () => {
    expect(grouped.filter((key) => key !== "similar")).toEqual(
      TASK_ANALYSIS_SECTIONS.map((s) => s.slug)
    );
  });

  it("lists the boxes in the order the owner approved", () => {
    const label = (key: (typeof grouped)[number]) =>
      key === "similar" ? "Similar pilots" : findTaskAnalysisSection(key)?.label;
    expect(TASK_ANALYSIS_GROUPS.map((g) => g.pages.map(label))).toEqual([
      ["Winning strategies", "How each pilot flew"],
      ["Weather", "Thermals"],
      ["Against the furthest flight", "Similar pilots", "Flying style"],
      ["How this was measured"],
    ]);
  });

  it("places the similarity tool once, beside the flying style", () => {
    expect(grouped.filter((key) => key === "similar")).toHaveLength(1);
    expect(grouped.indexOf("similar") + 1).toBe(grouped.indexOf("style"));
  });

  it("keeps the slug of the renamed page", () => {
    expect(findTaskAnalysisSection("metrics")?.label).toBe(METRIC_DETAILS_LABEL);
    expect(METRIC_DETAILS_LABEL).toBe("How each pilot flew");
  });
});
