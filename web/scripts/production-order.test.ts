/**
 * What stands between a push to master and production: the job graph in
 * .github/workflows/deploy.yml, and the check that an older run never deploys
 * over a newer one (./production-order.ts).
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { YAML } from "bun";
import { newerProductionRun, PRODUCTION_JOB, startedProduction, type OrderJob, type OrderRun } from "./production-order";

interface WorkflowJob {
  name: string;
  needs?: string[];
  if?: string;
  concurrency?: Record<string, unknown>;
  permissions?: Record<string, string>;
  "continue-on-error"?: unknown;
  steps: Array<{ name: string; if?: string; run?: string; with?: { command?: string }; "continue-on-error"?: unknown }>;
}

const workflow = YAML.parse(readFileSync(join(import.meta.dir, "../../.github/workflows/deploy.yml"), "utf8")) as {
  jobs: Record<string, WorkflowJob>;
};
const { deploy, "deploy-production": production, ...tests } = workflow.jobs;
const MASTER_ONLY = "github.ref_name == 'master'";

describe("the deploy jobs", () => {
  test("production waits for every other job, so a new test job can't be left out", () => {
    expect([...production.needs!].sort()).toEqual(Object.keys(tests).sort());
    expect(Object.keys(tests)).toContain("e2e");
    expect(Object.keys(tests)).toContain("e2e-ssr");
  });

  test("no test job can fail and still count as passed", () => {
    for (const job of Object.values(tests)) {
      expect(job["continue-on-error"]).toBeUndefined();
      expect(job.if).toBeUndefined();
      for (const step of job.steps) expect(step["continue-on-error"]).toBeUndefined();
    }
  });

  test("each branch takes exactly one of them", () => {
    // No always()/failure()/cancelled(): any of those drops the implied
    // success(), and the job would run after a failed test.
    expect(production.if).toBe(MASTER_ONLY);
    expect(deploy.if).toBe("github.ref_name != 'master'");
  });

  test("the names are the ones branch protection and production-order.ts look for", () => {
    expect(deploy.name).toBe("Deploy");
    expect(production.name).toBe(PRODUCTION_JOB);
  });

  test("both run the same steps", () => {
    expect(production.steps).toEqual(deploy.steps);
  });

  test("production deploys queue, and none is ever cancelled", () => {
    expect(production.concurrency).toEqual({ group: "deploy-production", "cancel-in-progress": false, queue: "max" });
    expect(production.permissions?.actions).toBe("read");
  });

  test("the order check comes before anything reaches Cloudflare", () => {
    const check = production.steps.findIndex((s) => s.run?.includes("production-order.ts"));
    const firstCommand = production.steps.findIndex((s) => s.with?.command !== undefined);
    expect(check).toBeGreaterThanOrEqual(0);
    expect(production.steps[check].if).toBe(MASTER_ONLY);
    expect(check).toBeLessThan(firstCommand);
  });
});

const job = (conclusion: string | null, steps: number, name = PRODUCTION_JOB): OrderJob => ({
  name,
  conclusion,
  steps: Array(steps).fill({}),
});

describe("startedProduction", () => {
  test("a deploy that succeeded, failed or was stopped part-way has started", () => {
    for (const c of ["success", "failure", "cancelled", null]) expect(startedProduction([job(c, 5)])).toBe(true);
  });

  test("one that was skipped, is queued, or was cancelled in the queue has not", () => {
    for (const c of ["skipped", "cancelled", null]) expect(startedProduction([job(c, 0)])).toBe(false);
  });

  test("other jobs don't count", () => {
    expect(startedProduction([job("success", 5, "Deploy"), job("success", 5, "Test")])).toBe(false);
  });
});

describe("newerProductionRun", () => {
  const run = (n: number): OrderRun => ({ id: n * 10, run_number: n, head_sha: `sha${n}`, html_url: "" });
  const runs = [run(7), run(6), run(5), run(4)];
  const deployed = (...ids: number[]) => async (id: number) => (ids.includes(id) ? [job("success", 5)] : [job("skipped", 0)]);

  test("finds a newer run that deployed", async () => {
    expect((await newerProductionRun(runs, 5, deployed(60)))?.run_number).toBe(6);
  });

  test("ignores itself, older runs, and newer runs that haven't deployed", async () => {
    expect(await newerProductionRun(runs, 5, deployed(50, 40))).toBeNull();
  });

  test("a failed question is a failure, not a go-ahead", async () => {
    const failing = async (): Promise<OrderJob[]> => {
      throw new Error("502");
    };
    await expect(newerProductionRun(runs, 5, failing)).rejects.toThrow("502");
  });
});
