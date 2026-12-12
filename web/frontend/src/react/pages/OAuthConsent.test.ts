/**
 * The consent page must not offer Allow for a client it could not look up.
 * It used to read a 404, a 5xx and a dropped request alike as "no name", and
 * then asked whether to let "An assistant" act as the reader.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { lookUpClient } from "./OAuthConsent";

function res(status: number, body?: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

async function look(fetcher: Parameters<typeof lookUpClient>[0]) {
  const pending = lookUpClient(fetcher);
  await vi.runAllTimersAsync();
  return pending;
}

describe("lookUpClient", () => {
  test("names the client the provider knows", async () => {
    const got = await look(async () => res(200, { client_id: "abc", client_name: "Claude" }));
    expect(got).toEqual({ kind: "named", client: { client_id: "abc", client_name: "Claude" } });
  });

  test("a 404 is the provider's refusal, asked once", async () => {
    const fetcher = vi.fn(async () => res(404));
    expect(await look(fetcher)).toEqual({ kind: "refused" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test("a 5xx is retried, then unreachable, never a nameless client", async () => {
    const fetcher = vi.fn(async () => res(503));
    expect(await look(fetcher)).toEqual({ kind: "unreachable" });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  test("no connection is unreachable", async () => {
    expect(await look(() => Promise.reject(new TypeError("Failed to fetch")))).toEqual({
      kind: "unreachable",
    });
  });

  test("a blip is retried through", async () => {
    let calls = 0;
    const got = await look(async () =>
      ++calls === 1 ? res(502) : res(200, { client_id: "abc", client_name: "Claude" })
    );
    expect(got.kind).toBe("named");
  });
});
