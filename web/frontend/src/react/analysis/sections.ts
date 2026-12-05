/**
 * The task analysis, as a set of pages rather than one long scroll.
 *
 * The chapter page (/comp/:c/task/:t/analysis) is a contents list: a box per
 * section, naming it and stating what this task has in it. Everything a box
 * stands for lives on its own page, /analysis/<slug>, which shows that one
 * thing and nothing else. A box carries no explanation — it is there to be
 * chosen between, and whatever needs explaining is on the other side of it.
 *
 * This module is the single list both ends read: the summary page builds its
 * boxes from it, the section page resolves :section against it, and the SSR
 * Function's route pattern is built from the same slugs. A section added in
 * one place and forgotten in the others would be a 404 nobody notices.
 *
 * Order is the page's order, and it is deliberate. The basis is first (what
 * was measured, and not a section: it IS the summary). Then the boxes, in
 * three named groups ({@link TASK_ANALYSIS_GROUPS}): the behaviours, the day
 * that shaped them, and the pilots compared with each other. The method note
 * is last and under no heading: it is consulted once.
 *
 * The pilot-similarity page has a box in the same list but is NOT a section:
 * it predates these pages, has its own route, and is a tool rather than a
 * part of the report. The groups place it, as `similar`, beside the flying
 * style it extends.
 *
 * The slug type is derived FROM this list, so a slug named in code — the
 * metric chart under `metrics`, the thermal map under `thermals`, their routes
 * in comp-routes.ts — is checked by the compiler against the sections that
 * really exist.
 */

/**
 * The name of the page that holds every pilot's reading on every behaviour.
 * ONE constant, because other pages quote it in a sentence ("The same figures
 * as tables: How each pilot flew"): a rename is this line and nothing else.
 * The slug stays `metrics`.
 */
export const METRIC_DETAILS_LABEL = "How each pilot flew";

interface SectionEntry {
  slug: string;
  /** Heading of the section's own page, and the box that leads to it. */
  label: string;
  /** The section page's standfirst, under its heading. Not shown on the box. */
  lede: string;
}

export const TASK_ANALYSIS_SECTIONS = [
  {
    slug: "strategies",
    label: "Winning strategies",
    lede: "Which behaviours went with better ranks on this task.",
  },
  {
    slug: "metrics",
    label: METRIC_DETAILS_LABEL,
    lede: "Every pilot's reading on every behaviour, family by family.",
  },
  {
    slug: "weather",
    label: "Weather",
    lede: "The day as forecast, and as the field flew it.",
  },
  {
    slug: "thermals",
    label: "Thermals",
    lede: "The thermals the field shared, and how each of them leaned.",
  },
  {
    // Open distance only: a race report carries no benchmark, and the box
    // and the menu row are left out (isEmptySection).
    slug: "furthest",
    label: "Against the furthest flight",
    lede: "Each pilot beside the furthest flight, over the distance both flew.",
  },
  {
    slug: "style",
    label: "Flying style",
    lede: "Pilots grouped by how alike their flying was.",
  },
  {
    slug: "method",
    label: "How this was measured",
    lede: "Who could not be analysed, how the field is compared, and what each behaviour measures.",
  },
] as const satisfies readonly SectionEntry[];

export type TaskAnalysisSectionSlug = (typeof TASK_ANALYSIS_SECTIONS)[number]["slug"];

export interface TaskAnalysisSectionDef extends SectionEntry {
  slug: TaskAnalysisSectionSlug;
}

/** A box on the contents page: a section, or the similarity tool. */
export type TaskAnalysisPageKey = TaskAnalysisSectionSlug | "similar";

/**
 * The contents page's boxes in their groups, and so the order of everything
 * that lists these pages (the bar's title menu reads the same list). A group
 * with no `label` is drawn under no heading.
 *
 * `sections.test.ts` holds this against {@link TASK_ANALYSIS_SECTIONS}: every
 * section is in exactly one group, in the list's own order.
 */
export const TASK_ANALYSIS_GROUPS: readonly {
  label: string | null;
  pages: readonly TaskAnalysisPageKey[];
}[] = [
  { label: "Behaviours", pages: ["strategies", "metrics"] },
  { label: "The day", pages: ["weather", "thermals"] },
  // `furthest` is on an open-distance report only (isEmptySection).
  { label: "Pilots compared", pages: ["furthest", "similar", "style"] },
  { label: null, pages: ["method"] },
];

export function findTaskAnalysisSection(
  slug: string | undefined
): TaskAnalysisSectionDef | undefined {
  return TASK_ANALYSIS_SECTIONS.find((s) => s.slug === slug);
}
