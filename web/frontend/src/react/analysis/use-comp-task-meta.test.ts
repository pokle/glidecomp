/**
 * The comp and task around an analysis page. The comp's zone sets every time
 * on the task analysis, so a blip must be retried, not shrugged off as
 * cosmetic and the day shown in UTC.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { CompDetailData, TaskDetailData } from "../comp/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const compGet = vi.fn<(args: { param: { comp_id: string } }) => Promise<unknown>>();
const taskGet = vi.fn<(args: { param: { comp_id: string; task_id: string } }) => Promise<unknown>>();
vi.mock("../../comp/api", () => ({
  api: { api: { comp: { ":comp_id": { $get: compGet, task: { ":task_id": { $get: taskGet } } } } } },
}));

const { loadCompTaskMeta, useCompTaskMeta } = await import("./use-comp-task-meta");

const comp = (timezone: string) => ({ name: "Corryong Cup", timezone }) as CompDetailData;
const task = { name: "Task 1" } as TaskDetailData;

function res(status: number, body?: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  compGet.mockReset();
  taskGet.mockReset();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("loadCompTaskMeta", () => {
  test("a blip on the comp is retried through", async () => {
    let calls = 0;
    const pending = loadCompTaskMeta({
      comp: async () => (++calls === 1 ? res(503) : res(200, comp("Australia/Melbourne"))),
      task: async () => res(200, task),
    });
    await vi.runAllTimersAsync();
    expect(await pending).toEqual({ comp: comp("Australia/Melbourne"), task });
  });

  test("what never came is null, and the rest still arrives", async () => {
    const pending = loadCompTaskMeta({
      comp: () => Promise.reject(new TypeError("Failed to fetch")),
      task: async () => res(200, task),
    });
    await vi.runAllTimersAsync();
    expect(await pending).toEqual({ comp: null, task });
  });

  test("no task is asked for when there is none", async () => {
    const pending = loadCompTaskMeta({ comp: async () => res(200, comp("UTC")) });
    await vi.runAllTimersAsync();
    expect((await pending).task).toBeNull();
  });
});

describe("useCompTaskMeta", () => {
  function mount(props: { compId: string; seeded: { comp: CompDetailData | null; task: null } | null }) {
    const seen: { comp: CompDetailData | null }[] = [];
    function Probe(p: typeof props) {
      seen.push(useCompTaskMeta(p.compId, undefined, p.seeded));
      return null;
    }
    act(() => root.render(createElement(Probe, props)));
    return {
      last: () => seen[seen.length - 1],
      update: (next: typeof props) => act(() => root.render(createElement(Probe, next))),
    };
  }

  test("a full seed spares the request", async () => {
    const probe = mount({ compId: "c1", seeded: { comp: comp("UTC"), task: null } });
    await act(() => vi.runAllTimersAsync());
    expect(probe.last().comp?.timezone).toBe("UTC");
    expect(compGet).not.toHaveBeenCalled();
  });

  test("a seed without its comp is asked for again", async () => {
    compGet.mockResolvedValue(res(200, comp("Australia/Melbourne")));
    const probe = mount({ compId: "c1", seeded: { comp: null, task: null } });
    await act(() => vi.runAllTimersAsync());
    expect(probe.last().comp?.timezone).toBe("Australia/Melbourne");
  });

  test("the comp before does not answer for the comp now", async () => {
    let answerC1: (r: unknown) => void = () => {};
    compGet.mockImplementation(({ param }) =>
      param.comp_id === "c1"
        ? new Promise((resolve) => {
            answerC1 = resolve;
          })
        : Promise.resolve(res(200, comp("Europe/Zurich")))
    );
    const probe = mount({ compId: "c1", seeded: null });
    probe.update({ compId: "c2", seeded: null });
    await act(() => vi.runAllTimersAsync());
    answerC1(res(200, comp("Australia/Melbourne")));
    await act(() => vi.runAllTimersAsync());
    expect(probe.last().comp?.timezone).toBe("Europe/Zurich");
  });
});
