/**
 * The submit form's lookups must tell "the server said no" from "no answer
 * came" (CLAUDE.md, "A failure to ask is not an answer"). A roster that did
 * not arrive gave an organiser a picker holding only "Myself", and a task
 * lookup that met a 5xx said "Selected task" for good.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { askLinkedNames, askOnBehalf, reaskDelayMs } from "./use-submit-data";

function res(status: number, body?: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

const dropped = () => Promise.reject(new TypeError("Failed to fetch"));

/** Run an asking to its end through fetchWithRetry's pauses. */
async function settled<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return promise;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

const PILOTS = [{ comp_pilot_id: "p1", name: "Jane", pilot_class: "open", linked_email: null }];

describe("askOnBehalf", () => {
  test("an organiser gets the roster", async () => {
    const got = await settled(
      askOnBehalf("c1", {
        comp: async () => res(200, { is_admin: true, open_igc_upload: false }),
        roster: async () => res(200, { pilots: PILOTS }),
      })
    );
    expect(got).toEqual({
      compId: "c1",
      state: "known",
      isAdmin: true,
      openIgcUpload: false,
      pilots: PILOTS,
    });
  });

  test("a pilot with no rights is a known answer, and the roster is not asked for", async () => {
    const roster = vi.fn(async () => res(200, { pilots: PILOTS }));
    const got = await settled(
      askOnBehalf("c1", { comp: async () => res(200, { is_admin: false }), roster })
    );
    expect(got).toMatchObject({ state: "known", isAdmin: false, pilots: [] });
    expect(roster).not.toHaveBeenCalled();
  });

  test("a roster that failed is not an empty roster", async () => {
    const roster = vi.fn(async () => res(503));
    const got = await settled(
      askOnBehalf("c1", { comp: async () => res(200, { is_admin: true }), roster })
    );
    expect(got).toEqual({ compId: "c1", state: "failed" });
    // Asked more than once before deciding.
    expect(roster).toHaveBeenCalledTimes(3);
  });

  test("a competition that failed is not 'no rights'", async () => {
    const got = await settled(
      askOnBehalf("c1", { comp: async () => res(500), roster: async () => res(200) })
    );
    expect(got).toEqual({ compId: "c1", state: "failed" });
  });

  test("no connection is told apart from a server error", async () => {
    const got = await settled(askOnBehalf("c1", { comp: dropped, roster: dropped }));
    expect(got).toEqual({ compId: "c1", state: "unreachable" });

    const rosterDropped = await settled(
      askOnBehalf("c1", { comp: async () => res(200, { is_admin: true }), roster: dropped })
    );
    expect(rosterDropped).toEqual({ compId: "c1", state: "unreachable" });
  });

  test("a blip is retried through", async () => {
    let calls = 0;
    const got = await settled(
      askOnBehalf("c1", {
        comp: async () => (++calls === 1 ? res(503) : res(200, { is_admin: true })),
        roster: async () => res(200, { pilots: PILOTS }),
      })
    );
    expect(got).toMatchObject({ state: "known", isAdmin: true, pilots: PILOTS });
  });

  test("a 4xx is an answer, and is asked once", async () => {
    const comp = vi.fn(async () => res(404));
    const got = await settled(askOnBehalf("c1", { comp, roster: async () => res(200) }));
    expect(got).toMatchObject({ state: "known", isAdmin: false, pilots: [] });
    expect(comp).toHaveBeenCalledTimes(1);
  });
});

describe("askLinkedNames", () => {
  const COMP = { name: "Corryong Cup", category: "hg", timezone: "Australia/Melbourne" };
  const TASK = { name: "Task 3", task_date: "2026-01-05", pilot_classes: ["open"], xctsk: {} };

  test("both answers give the names and the task", async () => {
    const got = await settled(
      askLinkedNames("c1", "t1", {
        comp: async () => res(200, COMP),
        task: async () => res(200, TASK),
      })
    );
    expect(got.compName).toBe("Corryong Cup");
    expect(got.taskName).toBe("Task 3");
    expect(got.linked?.task.task_date).toBe("2026-01-05");
    expect(got.unanswered).toBeUndefined();
  });

  test("a 404 is an answer: no names, and nothing to ask again", async () => {
    const got = await settled(
      askLinkedNames("c1", "t1", { comp: async () => res(404), task: async () => res(404) })
    );
    expect(got).toEqual({ compName: null, taskName: null, linked: null, pilotClasses: undefined });
  });

  test("a 5xx is unanswered, and keeps what the other request brought", async () => {
    const got = await settled(
      askLinkedNames("c1", "t1", {
        comp: async () => res(200, COMP),
        task: async () => res(503),
      })
    );
    expect(got.unanswered).toBe(true);
    expect(got.compName).toBe("Corryong Cup");
    expect(got.taskName).toBeNull();
  });

  test("no connection is unanswered", async () => {
    const got = await settled(askLinkedNames("c1", "t1", { comp: dropped, task: dropped }));
    expect(got.unanswered).toBe(true);
  });
});

describe("reaskDelayMs", () => {
  test("grows from five seconds to a minute", () => {
    expect(reaskDelayMs(0)).toBe(5_000);
    expect(reaskDelayMs(1)).toBe(10_000);
    expect(reaskDelayMs(10)).toBe(60_000);
  });
});
