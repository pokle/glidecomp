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
 * Order is the page's order, and it is deliberate: the basis first (what was
 * measured, and not a section — it IS the summary), then which behaviours
 * separated the field, then the day that shaped it, then where each pilot sat
 * in it. Method last: it is consulted once.
 *
 * The pilot-similarity page sits in the same list of boxes on the summary but
 * is NOT here: it predates these pages, has its own route, and is a tool
 * rather than a section of the report. The summary places it beside the flying
 * style it extends, which is to say ahead of the method note.
 *
 * The slug type is derived FROM this list, so a slug named in code — the
 * metric chart under `metrics`, the thermal map under `thermals`, their routes
 * in comp-routes.ts — is checked by the compiler against the sections that
 * really exist.
 */

/**
 * The name of the page that holds every pilot's reading on every behaviour.
 * ONE constant, because other pages quote it in a sentence ("…on the Metric
 * details page"): a rename is this line and nothing else.
 */
export const METRIC_DETAILS_LABEL = "Metric details";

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
    slug: "metrics",
    label: METRIC_DETAILS_LABEL,
    lede: "Every pilot's reading on every behaviour, family by family.",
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

export function findTaskAnalysisSection(
  slug: string | undefined
): TaskAnalysisSectionDef | undefined {
  return TASK_ANALYSIS_SECTIONS.find((s) => s.slug === slug);
}
