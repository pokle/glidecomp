import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  inertForIssue,
  issueKeys,
  kindKey,
  marker,
  ownerOf,
  quietIssues,
  sampleOf,
  splitLine,
  summarise,
  type Issue,
  type LogLine,
} from "./browser-errors-check";

const NOW = Date.parse("2026-12-18T00:00:00Z");
const HOUR = 3_600_000;

const ours = (message: string, detail: Record<string, unknown>) =>
  `[browser-error] react-caught ${message} ${JSON.stringify({ kind: "react-caught", message, ...detail })}`;

const issue = (number: number, state: "open" | "closed", body: string): Issue => ({
  number,
  state,
  title: `Browser error ${number}`,
  closed_at: state === "closed" ? "2026-12-10T00:00:00Z" : null,
  html_url: `https://github.com/pokle/glidecomp/issues/${number}`,
  body,
});

describe("browser-errors-check", () => {
  test("splits a line into its title and its details", () => {
    const line = ours("TypeError: x is undefined", { build: "abc1234", page: "/comp/a" });
    expect(splitLine(line)).toEqual({
      title: "[browser-error] react-caught TypeError: x is undefined",
      detail: { kind: "react-caught", message: "TypeError: x is undefined", build: "abc1234", page: "/comp/a" },
    });
    const report = `[browser-report] crash oom {"type":"crash","reason":"oom"}`;
    expect(splitLine(report).title).toBe("[browser-report] crash oom");
  });

  test("keeps the title of a line whose details are cut short", () => {
    expect(splitLine(`[browser-report] crash oom {"type":"crash","rea`)).toEqual({
      title: "[browser-report] crash oom",
      detail: null,
    });
    expect(splitLine("[browser-error] something odd")).toEqual({ title: "[browser-error] something odd", detail: null });
  });

  test("masks a share key in a title, so a hidden comp's errors are one kind", () => {
    const a = splitLine(ours("Failed /api/comp/vzuq_7hq2m9xk4rwd", {})).title;
    const b = splitLine(ours("Failed /api/comp/vzuq_k4rwd7hq2m9x", {})).title;
    expect(a).toBe("[browser-error] react-caught Failed /api/comp/vzuq_[key]");
    expect(kindKey(a)).toBe(kindKey(b));
  });

  test("a key is 12 hex digits and the marker round-trips", () => {
    const key = kindKey("[browser-report] crash oom");
    expect(key).toMatch(/^[0-9a-f]{12}$/);
    expect(issueKeys(`Text\n\n${marker(key)}\n${marker("0123456789ab")}`)).toEqual([key, "0123456789ab"]);
    expect(issueKeys(null)).toEqual([]);
  });

  test("an open issue owns a kind before a closed one", () => {
    const key = kindKey("t");
    const issues = [issue(3, "closed", marker(key)), issue(5, "open", marker(key)), issue(7, "closed", marker(key))];
    expect(ownerOf(key, issues)?.number).toBe(5);
    expect(ownerOf(key, [issues[0], issues[2]])?.number).toBe(7);
    expect(ownerOf("ffffffffffff", issues)).toBeNull();
  });

  test("the sample keeps what helps, cut to length and masked", () => {
    const sample = sampleOf({
      kind: "error",
      stack: "x".repeat(700),
      page: "/comp/vzuq_7hq2m9xk4rwd/scores",
      firstSeen: "2026-12-17T00:00:00Z",
      count: 3,
    });
    expect(sample).toEqual({ kind: "error", stack: "x".repeat(600), page: "/comp/vzuq_[key]/scores", count: 3 });
    expect(sampleOf(null)).toEqual({});
  });

  test("a kind is new when its first line is in the last 24 hours", () => {
    const line = (hoursAgo: number, message: string, detail: Record<string, unknown> = {}): LogLine => ({
      t: NOW - hoursAgo * HOUR,
      message: ours(message, detail),
      level: "error",
    });
    const lines = [
      line(100, "Old", { build: "aaa", page: "/a", count: 1 }),
      line(2, "Old", { build: "bbb", page: "/a", count: 4, userAgent: "Safari" }),
      line(2, "Old", { build: "bbb", page: "/a", count: 4, userAgent: "Safari" }), // a repeat across pages
      line(3, "Fresh", { build: "bbb", page: "/b" }),
      line(30, "Gone quiet", {}),
    ];
    const key = kindKey("[browser-error] react-caught Old");
    const kinds = summarise(lines, NOW, [issue(9, "open", marker(key))]);
    expect(kinds.map((k) => [k.title.replace("[browser-error] react-caught ", ""), k.new])).toEqual([
      ["Fresh", true],
      ["Old", false],
      ["Gone quiet", false],
    ]);
    const old = kinds[1];
    expect(old).toMatchObject({
      lines_24h: 1,
      lines_7d: 2,
      occurrences_24h: 4,
      first_seen: new Date(NOW - 100 * HOUR).toISOString(),
      last_seen: new Date(NOW - 2 * HOUR).toISOString(),
      pages: [{ page: "/a", lines: 2 }],
      browsers: [{ userAgent: "Safari", lines: 1 }],
      issue: { number: 9, state: "open" },
    });
    expect(old.builds.map((b) => b.build)).toEqual(["bbb", "aaa"]);
    expect(old.sample.build).toBe("bbb");
    expect(kinds[0].issue).toBeNull();
    expect(kinds[2].lines_24h).toBe(0);
  });

  test("log text is plain text in an issue", () => {
    expect(inertForIssue("[browser-error] error Error: @claude and @someone")).toBe(
      "[browser-error] error Error: [at]claude and [at]someone"
    );
    expect(inertForIssue("render@https://glidecomp.com/assets/app.js:1:2")).toBe(
      "render@https://glidecomp.com/assets/app.js:1:2"
    );
    expect(inertForIssue("a\n```\nb ````text")).toBe("a\n'''\nb '''text");
    expect(issueKeys(inertForIssue(marker("0123456789ab")))).toEqual([]);
  });

  test("an issue the daily check files does not start the Claude workflow", () => {
    const yml = readFileSync(join(import.meta.dir, "../../.github/workflows/claude.yml"), "utf8");
    const line = yml.split("\n").find((l) => l.includes("github.event_name == 'issues'"));
    expect(line).toContain("!contains(github.event.issue.labels.*.name, 'browser-error') &&");
  });

  test("an open issue whose kinds were not logged this week is quiet", () => {
    const lines: LogLine[] = [{ t: NOW - HOUR, message: ours("Seen", {}), level: "error" }];
    const seen = kindKey("[browser-error] react-caught Seen");
    const issues = [issue(1, "open", marker(seen)), issue(2, "open", marker("0123456789ab")), issue(3, "closed", "")];
    expect(quietIssues(summarise(lines, NOW, issues), issues).map((i) => i.number)).toEqual([2]);
  });
});
