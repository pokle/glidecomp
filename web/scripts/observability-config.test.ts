/**
 * Every deployed worker records logs, traces and Issues the same way
 * (docs/observability.md). A worker is "deployed" when its package.json has a
 * `deploy` script — dev-router has none, on purpose, and is skipped.
 *
 * The block is compared whole, so a worker cannot quietly sample less, drop
 * invocation logs, or stop redacting query strings without this test (and the
 * doc) changing with it.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const WORKERS_DIR = join(import.meta.dir, "../workers");

const EXPECTED = {
  enabled: true,
  redact_query_string: true,
  logs: { enabled: true, head_sampling_rate: 1, invocation_logs: true },
  traces: { enabled: true, head_sampling_rate: 1 },
  issues: { enabled: true },
};

function deployedWorkers(): string[] {
  return readdirSync(WORKERS_DIR).filter((name) => {
    const pkg = join(WORKERS_DIR, name, "package.json");
    if (!existsSync(pkg) || !existsSync(join(WORKERS_DIR, name, "wrangler.toml"))) return false;
    const scripts = (JSON.parse(readFileSync(pkg, "utf8")) as { scripts?: Record<string, string> }).scripts;
    return typeof scripts?.deploy === "string";
  });
}

describe("worker observability config", () => {
  const workers = deployedWorkers();

  test("finds the deployed workers", () => {
    expect(workers).toEqual(expect.arrayContaining(["airscore-api", "auth-api", "browser-errors", "competition-api", "mcp-api"]));
    expect(workers).not.toContain("dev-router");
  });

  for (const name of workers) {
    test(`${name} has the shared observability block`, () => {
      const config = Bun.TOML.parse(readFileSync(join(WORKERS_DIR, name, "wrangler.toml"), "utf8")) as {
        observability?: unknown;
      };
      expect(config.observability).toEqual(EXPECTED);
    });
  }
});
