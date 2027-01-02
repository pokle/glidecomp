/**
 * One task's score, as the task page, the page for one pilot on one task and
 * the comp's "Scores by task" tab load it. Two faults the hand-written copies
 * had: a blip read as "Scores not available" for good, and an answer for the
 * task before landing under the task now.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { TaskScoreData } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The score route, answered per test. */
const scoreGet = vi.fn<(args: { param: { comp_id: string; task_id: string } }) => Promise<unknown>>();
vi.mock("../../comp/api", () => ({
  api: { api: { comp: { ":comp_id": { task: { ":task_id": { score: { $get: scoreGet } } } } } } },
}));

const { loadTaskScore, useTaskScore, hasScoredPilots } = await import("./use-task-score");

function score(name: string, pilots = 0): TaskScoreData {
  return {
    computed_at: name,
    class_scores: [{ pilot_class: "open", pilots: Array.from({ length: pilots }, () => ({})) }],
  } as unknown as TaskScoreData;
}

function res(status: number, body?: unknown, etag: string | null = null) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    headers: { get: (name: string) => (name === "ETag" ? etag : null) },
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  scoreGet.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("loadTaskScore", () => {
  async function load(fetcher: Parameters<typeof loadTaskScore>[0]) {
    const pending = loadTaskScore(fetcher);
    await vi.runAllTimersAsync();
    return pending;
  }

  test("a score comes with its ETag", async () => {
    const got = await load(async () => res(200, score("T1"), '"abc"'));
    expect(got).toEqual({ state: "ok", score: score("T1"), etag: '"abc"' });
  });

  test("a 422 is a task without a route, asked once", async () => {
    const fetcher = vi.fn(async () => res(422));
    expect((await load(fetcher)).state).toBe("not-scored");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("a blip is retried through", async () => {
    let calls = 0;
    const got = await load(async () => (++calls === 1 ? res(503) : res(200, score("T1"))));
    expect(got.state).toBe("ok");
  });

  test("no answer after the retries is unavailable", async () => {
    const fetcher = vi.fn(() => Promise.reject(new TypeError("Failed to fetch")));
    expect((await load(fetcher)).state).toBe("unavailable");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

describe("useTaskScore", () => {
  function mount(props: { taskId: string; seed?: TaskScoreData | null; enabled?: boolean }) {
    const seen: ReturnType<typeof useTaskScore>[] = [];
    function Probe(p: typeof props) {
      seen.push(useTaskScore({ compId: "c1", ...p }));
      return null;
    }
    act(() => root.render(createElement(Probe, props)));
    return {
      last: () => seen[seen.length - 1],
      update: (next: typeof props) => act(() => root.render(createElement(Probe, next))),
    };
  }

  test("the seed is the first render, and no fetch", async () => {
    const probe = mount({ taskId: "t1", seed: score("T1") });
    await act(() => vi.runAllTimersAsync());
    expect(probe.last()).toEqual({ state: "ok", score: score("T1"), etag: null });
    expect(scoreGet).not.toHaveBeenCalled();
  });

  test("a late answer for the task before is not shown under the task now", async () => {
    let answerT1: (r: unknown) => void = () => {};
    scoreGet.mockImplementation(({ param }) =>
      param.task_id === "t1"
        ? new Promise((resolve) => {
            answerT1 = resolve;
          })
        : Promise.resolve(res(200, score("T2")))
    );
    const probe = mount({ taskId: "t1" });
    probe.update({ taskId: "t2" });
    await act(() => vi.runAllTimersAsync());
    expect(probe.last().score?.computed_at).toBe("T2");

    // T1's answer arrives after T2's.
    answerT1(res(200, score("T1")));
    await act(() => vi.runAllTimersAsync());
    expect(probe.last().score?.computed_at).toBe("T2");
  });

  test("a caller handed the score fetches nothing", async () => {
    mount({ taskId: "t1", enabled: false });
    await act(() => vi.runAllTimersAsync());
    expect(scoreGet).not.toHaveBeenCalled();
  });
});

test("hasScoredPilots is what reveals the replay", () => {
  expect(hasScoredPilots({ state: "ok", score: score("T1", 2), etag: null })).toBe(true);
  expect(hasScoredPilots({ state: "ok", score: score("T1", 0), etag: null })).toBe(false);
  expect(hasScoredPilots({ state: "loading", score: null, etag: null })).toBe(false);
});
