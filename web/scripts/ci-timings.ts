#!/usr/bin/env bun
/**
 * How long the Deploy workflow takes, and where the time goes.
 *
 * The mechanical half of the monthly build-speed check
 * (.claude/commands/build-speed-check.md). It reads the GitHub Actions API
 * through `gh api` and prints:
 *
 *   1. the median and p90 wall clock of green first-attempt Deploy runs, a
 *      row per week, so drift shows up as a trend rather than a feeling;
 *   2. each job's median over the most recent green runs, and which job
 *      finished last in each (the long pole);
 *   3. each step's median, for the steps that take 5 seconds or more;
 *   4. each e2e spec's test time per shard, from the Playwright list
 *      reporter's lines in the job logs, set against the shard lists in
 *      e2e/fixtures/shards.ts;
 *   5. the size of the bun package cache each job restores.
 *
 * Deciding what to change is the routine's job, not this script's.
 *
 * "Wall clock" is from the first job's creation to the last job's end, which
 * leaves out a re-run's earlier attempts. Only green runs are counted: a red
 * run stops early and would pull every median down.
 *
 * Usage:
 *   bun web/scripts/ci-timings.ts                 the report
 *   bun web/scripts/ci-timings.ts --weeks 12      a longer trend (default 8)
 *   bun web/scripts/ci-timings.ts --runs 30       more runs for the job and
 *                                                 step medians (default 20)
 *   bun web/scripts/ci-timings.ts --logs 3        fewer runs' logs for the
 *                                                 spec table (default 5)
 *   bun web/scripts/ci-timings.ts --json          the same data as JSON
 *
 * Needs `gh` signed in with read access to the repository's Actions. Logs are
 * kept for 90 days and run history for longer, so the weekly table can reach
 * further back than the spec table.
 */
import { E2E_SHARDS } from "../../e2e/fixtures/shards";

const REPO = "pokle/glidecomp";
const WORKFLOW = "deploy.yml";

// ── Pure helpers (unit-tested in ci-timings.test.ts) ─────────────────────────

/** The median of a list of numbers; NaN for an empty one. */
export function median(values: number[]): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** The value below which `p` of the list falls (nearest rank). */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[rank];
}

/** The Monday (UTC) of the week an ISO timestamp falls in, as YYYY-MM-DD. */
export function weekOf(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day));
  return monday.toISOString().slice(0, 10);
}

export interface SpecLine {
  project: string;
  file: string;
  title: string;
  seconds: number;
  passed: boolean;
}

/**
 * One line of Playwright's list reporter, as GitHub prints it in a job log:
 * `2026-12-08T09:07:02.69Z   ✓    1 [chromium] › e2e/analysis-bar.spec.ts:115:3 › … (11.9s)`.
 * A retried test prints a line per attempt, and each is counted, because each
 * attempt took that long.
 */
const LIST_LINE =
  /(✓|✘|-)\s+\d+ \[([\w-]+)\] › e2e\/([\w.-]+\.spec\.ts):\d+:\d+ › (.*) \(([\d.]+)(ms|s|m)\)\s*$/;

export function parseListLine(line: string): SpecLine | null {
  const m = LIST_LINE.exec(line);
  if (!m) return null;
  const unit = m[6] === "ms" ? 0.001 : m[6] === "m" ? 60 : 1;
  return { project: m[2], file: m[3], title: m[4], seconds: Number(m[5]) * unit, passed: m[1] === "✓" };
}

/** The first `Cache Size: ~N MB` in a job log: the bun cache, restored first. */
export function bunCacheMB(log: string): number | null {
  const m = /Cache Size: ~(\d+) MB/.exec(log);
  return m ? Number(m[1]) : null;
}

/** "E2E Tests (organiser-comp)" → "organiser-comp"; null for any other job. */
export function shardOfJob(name: string): string | null {
  const m = /^E2E Tests \((.+)\)$/.exec(name);
  return m && m[1] !== "SSR" ? m[1] : null;
}

/**
 * The jobs that ran. Every run skips one of the two deploy jobs (`Deploy` on
 * master, `Deploy (production)` on a branch), and a skipped job took no time.
 */
export function jobsThatRan<T extends { conclusion: string | null }>(jobs: T[]): T[] {
  return jobs.filter((j) => j.conclusion !== "skipped");
}

// ── GitHub ────────────────────────────────────────────────────────────────────

interface Run {
  id: number;
  head_branch: string;
  run_attempt: number;
  run_started_at: string;
  updated_at: string;
  conclusion: string | null;
}

interface Step {
  name: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
}

interface Job {
  id: number;
  name: string;
  conclusion: string | null;
  created_at: string;
  started_at: string;
  completed_at: string | null;
  steps: Step[];
}

function gh(path: string): string {
  const out = Bun.spawnSync(["gh", "api", path], { stdout: "pipe", stderr: "pipe" });
  if (out.exitCode !== 0) {
    throw new Error(`gh api ${path} failed: ${out.stderr.toString().trim()}`);
  }
  return out.stdout.toString();
}

const ghJson = <T>(path: string): T => JSON.parse(gh(path)) as T;

/** Green Deploy runs started on or after `since`, newest first. */
function greenRuns(since: Date): Run[] {
  const runs: Run[] = [];
  const created = `>=${since.toISOString().slice(0, 10)}`;
  // `--paginate` can stop after the first page; page by hand.
  for (let page = 1; page <= 30; page++) {
    const { workflow_runs } = ghJson<{ workflow_runs: Run[] }>(
      `repos/${REPO}/actions/workflows/${WORKFLOW}/runs?status=success&per_page=100&page=${page}&created=${encodeURIComponent(created)}`,
    );
    runs.push(...workflow_runs);
    if (workflow_runs.length < 100) break;
  }
  return runs;
}

function jobsOf(runId: number): Job[] {
  return ghJson<{ jobs: Job[] }>(`repos/${REPO}/actions/runs/${runId}/jobs?per_page=100`).jobs;
}

const seconds = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 1000;

// ── The report ────────────────────────────────────────────────────────────────

function arg(name: string, fallback: number): number {
  const i = process.argv.indexOf(name);
  return i >= 0 ? Number(process.argv[i + 1]) : fallback;
}

const fmt = (s: number) => (Number.isNaN(s) ? "-" : s >= 120 ? `${(s / 60).toFixed(1)}m` : `${Math.round(s)}s`);
const pad = (s: string, n: number) => s.padEnd(n);
const lpad = (s: string, n: number) => s.padStart(n);

if (import.meta.main) {
  const weeks = arg("--weeks", 8);
  const nRuns = arg("--runs", 20);
  const nLogs = arg("--logs", 5);
  const asJson = process.argv.includes("--json");

  const since = new Date(Date.now() - weeks * 7 * 86_400_000);
  const runs = greenRuns(since).filter((r) => r.run_attempt === 1);

  // 1. The weekly trend. Reading every run's jobs would be thousands of calls,
  // so it uses the run's own start and last update, which for a green first
  // attempt is when its last job ended.
  const byWeek = new Map<string, { all: number[]; master: number[] }>();
  for (const r of runs) {
    const w = weekOf(r.run_started_at);
    const entry = byWeek.get(w) ?? { all: [], master: [] };
    const s = seconds(r.run_started_at, r.updated_at);
    entry.all.push(s);
    if (r.head_branch === "master") entry.master.push(s);
    byWeek.set(w, entry);
  }
  const weekly = [...byWeek.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, v]) => ({
      week,
      runs: v.all.length,
      median: median(v.all),
      p90: percentile(v.all, 0.9),
      masterMedian: median(v.master),
    }));

  // 2–3. Jobs and steps of the most recent green runs.
  const recent: Array<{ run: Run; jobs: Job[] }> = [];
  for (const run of runs) {
    if (recent.length >= nRuns) break;
    const jobs = jobsThatRan(jobsOf(run.id));
    if (jobs.every((j) => j.conclusion === "success" && j.completed_at)) recent.push({ run, jobs });
  }
  const jobTimes = new Map<string, number[]>();
  const queueTimes: number[] = [];
  const stepTimes = new Map<string, number[]>();
  const lastToFinish = new Map<string, number>();
  const wallClock: number[] = [];
  for (const { jobs } of recent) {
    const first = Math.min(...jobs.map((j) => Date.parse(j.created_at)));
    const lastJob = jobs.reduce((a, b) => (Date.parse(a.completed_at!) >= Date.parse(b.completed_at!) ? a : b));
    wallClock.push((Date.parse(lastJob.completed_at!) - first) / 1000);
    lastToFinish.set(lastJob.name, (lastToFinish.get(lastJob.name) ?? 0) + 1);
    for (const j of jobs) {
      jobTimes.set(j.name, [...(jobTimes.get(j.name) ?? []), seconds(j.started_at, j.completed_at!)]);
      queueTimes.push(seconds(j.created_at, j.started_at));
      for (const st of j.steps) {
        if (st.conclusion !== "success" || !st.started_at || !st.completed_at) continue;
        const key = `${j.name} › ${st.name}`;
        stepTimes.set(key, [...(stepTimes.get(key) ?? []), seconds(st.started_at, st.completed_at)]);
      }
    }
  }
  const jobs = [...jobTimes.entries()]
    .map(([name, v]) => ({ name, median: median(v), p90: percentile(v, 0.9), lastToFinish: lastToFinish.get(name) ?? 0 }))
    .sort((a, b) => b.median - a.median);
  const steps = [...stepTimes.entries()]
    .map(([name, v]) => ({ name, median: median(v) }))
    .filter((s) => s.median >= 5)
    .sort((a, b) => a.name.localeCompare(b.name));

  // 4–5. Spec times and cache sizes from the e2e jobs' logs.
  const specTimes = new Map<string, number[]>(); // "shard › file" → per-log totals
  const shardTotals = new Map<string, number[]>();
  const cacheMB: number[] = [];
  for (const { jobs: js } of recent.slice(0, nLogs)) {
    for (const j of js) {
      const shard = shardOfJob(j.name);
      if (!shard) continue;
      let log: string;
      try {
        log = gh(`repos/${REPO}/actions/jobs/${j.id}/logs`);
      } catch {
        continue; // expired or unavailable
      }
      const mb = bunCacheMB(log);
      if (mb !== null) cacheMB.push(mb);
      const perFile = new Map<string, number>();
      for (const line of log.split("\n")) {
        const parsed = parseListLine(line);
        if (parsed) perFile.set(parsed.file, (perFile.get(parsed.file) ?? 0) + parsed.seconds);
      }
      let total = 0;
      for (const [file, s] of perFile) {
        const key = `${shard} › ${file}`;
        specTimes.set(key, [...(specTimes.get(key) ?? []), s]);
        total += s;
      }
      shardTotals.set(shard, [...(shardTotals.get(shard) ?? []), total]);
    }
  }
  const specs = [...specTimes.entries()]
    .map(([key, v]) => {
      const [shard, file] = key.split(" › ");
      return { shard, file, median: median(v), logs: v.length };
    })
    .sort((a, b) => a.shard.localeCompare(b.shard) || b.median - a.median);
  const listed = new Set(Object.values(E2E_SHARDS).flat() as string[]);
  const unmeasured = specs.length === 0 ? [] : [...listed].filter((f) => !specs.some((s) => s.file === f));

  const report = {
    weekly,
    recentRuns: recent.length,
    wallClockMedian: median(wallClock),
    queueMedian: median(queueTimes),
    queueP90: percentile(queueTimes, 0.9),
    jobs,
    steps,
    shards: [...shardTotals.entries()].map(([shard, v]) => ({ shard, testTimeMedian: median(v) })),
    specs,
    unmeasured,
    bunCacheMB: cacheMB.length ? median(cacheMB) : null,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Green first-attempt Deploy runs, a row per week (Monday, UTC)\n`);
    console.log(`${pad("week", 12)}${lpad("runs", 6)}${lpad("median", 9)}${lpad("p90", 8)}${lpad("master", 9)}`);
    for (const w of weekly) {
      console.log(`${pad(w.week, 12)}${lpad(String(w.runs), 6)}${lpad(fmt(w.median), 9)}${lpad(fmt(w.p90), 8)}${lpad(fmt(w.masterMedian), 9)}`);
    }
    console.log(
      `\nThe last ${recent.length} green runs: wall clock median ${fmt(report.wallClockMedian)}, ` +
        `job queue median ${fmt(report.queueMedian)} (p90 ${fmt(report.queueP90)})\n`,
    );
    console.log(`${pad("job", 44)}${lpad("median", 8)}${lpad("p90", 8)}${lpad("last", 6)}`);
    for (const j of jobs) {
      console.log(`${pad(j.name, 44)}${lpad(fmt(j.median), 8)}${lpad(fmt(j.p90), 8)}${lpad(String(j.lastToFinish), 6)}`);
    }
    console.log(`\nSteps of 5s or more (median)\n`);
    for (const s of steps) console.log(`${pad(s.name, 80)}${lpad(fmt(s.median), 8)}`);
    console.log(`\nE2E test time per shard (median over ${Math.min(nLogs, recent.length)} runs' logs)\n`);
    for (const s of report.shards.sort((a, b) => b.testTimeMedian - a.testTimeMedian)) {
      console.log(`${pad(s.shard, 24)}${lpad(fmt(s.testTimeMedian), 8)}`);
    }
    console.log(`\nE2E test time per spec, both projects together (median)\n`);
    for (const s of specs) console.log(`${pad(s.shard, 22)}${pad(s.file, 50)}${lpad(s.median.toFixed(1) + "s", 8)}`);
    if (unmeasured.length) {
      console.log(`\nIn a shard list but in no log read (renamed, new, or not yet run on master):`);
      for (const f of unmeasured) console.log(`  ${f}`);
    }
    if (report.bunCacheMB !== null) console.log(`\nBun cache restored per job: ~${report.bunCacheMB} MB`);
  }
}
