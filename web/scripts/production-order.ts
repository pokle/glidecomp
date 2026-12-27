#!/usr/bin/env bun
/**
 * Refuses to deploy a master run to production once a newer one has.
 *
 * The production job in .github/workflows/deploy.yml waits for every test, so
 * two master runs close together can reach it in either order, and a person
 * can re-run an old run's failed jobs days later. Either would put old code
 * back over new. The job's `concurrency` group lets one run deploy at a time,
 * but it takes them in the order they arrive, not the order they were pushed.
 * So this runs inside that group, before anything is deployed, and exits 1
 * when a run with a higher number has already started its production job.
 *
 * "Started", not "succeeded": a newer run that failed half way may have
 * deployed Workers and applied migrations, and old Workers must not go over
 * them. The fix there is to re-run the newer run.
 *
 * If GitHub can't be asked, it exits 1 too. Re-run the job.
 *
 * Usage (GitHub Actions sets the variables; GH_TOKEN needs `actions: read`):
 *   GITHUB_REPOSITORY=… GITHUB_RUN_NUMBER=… bun web/scripts/production-order.ts
 */

/** The production job's name in deploy.yml (production-order.test.ts checks it). */
export const PRODUCTION_JOB = "Deploy (production)";

export interface OrderRun {
  id: number;
  run_number: number;
  head_sha: string;
  html_url: string;
}

export interface OrderJob {
  name: string;
  conclusion: string | null;
  steps?: unknown[];
}

/**
 * Whether the production job ran any step. A job that was skipped, is queued,
 * or was cancelled while it queued has no steps.
 */
export function startedProduction(jobs: OrderJob[]): boolean {
  return jobs.some((j) => j.name === PRODUCTION_JOB && j.conclusion !== "skipped" && (j.steps?.length ?? 0) > 0);
}

/** The newest run after `current` that started deploying to production, if any. */
export async function newerProductionRun(
  runs: OrderRun[],
  current: number,
  jobsOf: (runId: number) => Promise<OrderJob[]>,
): Promise<OrderRun | null> {
  const newer = runs.filter((r) => r.run_number > current).sort((a, b) => b.run_number - a.run_number);
  for (const run of newer) {
    if (startedProduction(await jobsOf(run.id))) return run;
  }
  return null;
}

async function ghJson<T>(path: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const out = Bun.spawnSync(["gh", "api", path], { stdout: "pipe", stderr: "pipe" });
    if (out.exitCode === 0) return JSON.parse(out.stdout.toString()) as T;
    if (attempt === 4) throw new Error(`gh api ${path} failed: ${out.stderr.toString().trim()}`);
    await Bun.sleep(attempt * 2000);
  }
}

if (import.meta.main) {
  const repo = process.env.GITHUB_REPOSITORY;
  const current = Number(process.env.GITHUB_RUN_NUMBER);
  if (!repo || !current) {
    console.error("::error::GITHUB_REPOSITORY and GITHUB_RUN_NUMBER must be set");
    process.exit(1);
  }
  // Newest first. A hundred is enough: it only misses a newer deploy if the
  // last hundred master runs all failed before deploying.
  const { workflow_runs } = await ghJson<{ workflow_runs: OrderRun[] }>(
    `repos/${repo}/actions/workflows/deploy.yml/runs?branch=master&event=push&per_page=100`,
  );
  // `filter=all`: every attempt, not only the latest.
  const newer = await newerProductionRun(workflow_runs, current, async (id) =>
    (await ghJson<{ jobs: OrderJob[] }>(`repos/${repo}/actions/runs/${id}/jobs?filter=all&per_page=100`)).jobs,
  );
  if (newer) {
    console.error(
      `::error title=Not deployed: a newer commit got there first::Run ${newer.run_number} (${newer.head_sha.slice(0, 7)}) ` +
        `has already started deploying to production, so this older run deployed nothing. If that run succeeded there is ` +
        `nothing to do. If it failed, re-run it, not this one: ${newer.html_url}`,
    );
    process.exit(1);
  }
  console.log(`No newer run has started deploying to production. Going ahead with run ${current}.`);
}
