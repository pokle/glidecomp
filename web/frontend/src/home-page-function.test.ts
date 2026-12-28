/**
 * functions/index.ts, the Pages Function that sends the home page, with its
 * bindings faked: what it does when the list is slow, missing or cached cannot
 * be arranged against the real runtime, where e2e/ssr.spec.ts checks the rest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onRequestGet } from "../../../functions/index";
import { HOME_COMPS_END, HOME_COMPS_START, HOME_MAP_END, HOME_MAP_START } from "./home-comps";

const PAGE =
  `<main><h1>Hero</h1>${HOME_COMPS_START}<p>All of them</p>${HOME_COMPS_END}` +
  `<a href="/comp">All competitions</a>${HOME_MAP_START}${HOME_MAP_END}</main>`;

/** The same competition as `GET /api/comp/:id` has it, with a picture. */
const DETAIL = {
  comp_id: "voqc",
  name: "Corryong Cup 2026",
  test: false,
  map: {
    picture: "00000000000000aa",
    frame: { lat0: -36.15, lon0: 147.95, metresPerUnit: 60, width: 1600, height: 1200 },
    towns: [],
  },
  tasks: [
    {
      task_id: "t1",
      name: "Task 1",
      task_date: "2026-01-05",
      pilot_classes: ["open"],
      has_tracks: true,
      reach: null,
      route: { turnpoints: [{ radius: 400, waypoint: { name: "TO", lat: -36.15, lon: 147.95 } }] },
    },
  ],
};

/** Its scores. */
const SCORES = {
  class_scores: [
    { pilots: [{ rank: 1, comp_pilot_id: "aa", pilot_name: "A Pilot", made_goal: true, speed_section_time: 5875 }] },
  ],
};

const COMP = {
  comp_id: "voqc",
  name: "Corryong Cup 2026",
  category: "hg",
  scoring_format: "gap",
  test: false,
  first_task_date: "2026-01-05",
  last_task_date: "2026-01-07",
  timezone: null,
};

let stored: Map<string, Response>;
let api: ReturnType<typeof vi.fn<(req: Request) => Promise<Response>>>;
/** The map's competition, which has no picture unless a test gives it one. */
let detail: () => Promise<Response>;
let assets: ReturnType<typeof vi.fn<(req: Request) => Promise<Response>>>;

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("caches", {
    default: {
      match: async (req: Request) => stored.get(req.url)?.clone(),
      put: async (req: Request, res: Response) => void stored.set(req.url, res),
    },
  });
  detail = async () => Response.json({ ...DETAIL, map: null });
  api = vi.fn(async (req) => {
    const { pathname } = new URL(req.url);
    if (pathname === "/api/comp") return Response.json({ comps: [COMP] });
    return pathname.endsWith("/score") ? Response.json(SCORES) : detail();
  });
  assets = vi.fn(
    async () =>
      new Response(PAGE, { headers: { ETag: '"built"', "Content-Type": "text/html" } })
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function get(headers: Record<string, string> = {}): Promise<Response> {
  const context = {
    request: new Request("https://glidecomp.com/", { headers }),
    env: { ASSETS: { fetch: assets }, COMPETITION_API: { fetch: api } },
    waitUntil: () => {},
  };
  return Promise.resolve(onRequestGet(context as unknown as Parameters<typeof onRequestGet>[0]));
}

describe("the home page's Function", () => {
  it("puts the list where the sentence was, and keeps it for the next visitor", async () => {
    const html = await (await get()).text();
    expect(html).toContain('href="/comp/corryong-cup-2026-voqc"');
    expect(html).not.toContain("All of them");
    expect(html).toContain("All competitions</a></main>");

    expect(await (await get()).text()).toBe(html);
    // One for the list and one for the map.
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("asks as a signed-out visitor, so an organiser's hidden competitions never come back", async () => {
    await (await get({ Cookie: "better-auth.session_token=organiser" })).text();
    expect(api).toHaveBeenCalledTimes(2);
    for (const [asked] of api.mock.calls) expect(asked.headers.get("Cookie")).toBeNull();
  });

  it("never answers with, or for, the built file's ETag", async () => {
    const res = await get({ "If-None-Match": '"built"' });
    expect(assets.mock.calls[0][0].headers.get("If-None-Match")).toBeNull();
    expect(res.headers.get("ETag")).toBeNull();
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=0, must-revalidate");
  });

  it("sends the headline without waiting for the list, and gives a slow one up", async () => {
    vi.useFakeTimers();
    api.mockImplementation(() => new Promise(() => {}));
    const reader = (await get()).body!.getReader();
    const text = new TextDecoder();
    const first = text.decode((await reader.read()).value);
    expect(first).toBe("<main><h1>Hero</h1>");

    const rest = reader.read();
    await vi.advanceTimersByTimeAsync(3000);
    expect(text.decode((await rest).value)).toContain("<p>All of them</p>");
  });

  it("sends the whole page when the list fails, and does not keep the failure", async () => {
    vi.useFakeTimers();
    api.mockImplementation(async () => new Response("", { status: 500 }));
    const body = get().then((res) => res.text());
    await vi.advanceTimersByTimeAsync(3000);
    expect(await body).toBe(
      `<main><h1>Hero</h1><p>All of them</p><a href="/comp">All competitions</a></main>`
    );
    expect(stored.size).toBe(0);
  });

  it("puts the map after the list, and keeps it", async () => {
    detail = async () => Response.json(DETAIL);
    const html = await (await get()).text();
    expect(html).toMatch(/All competitions<\/a><section class="home-map".*<\/section><\/main>$/);
    expect(await (await get()).text()).toBe(html);
    // The list, the competition and the task's scores, once each.
    expect(api).toHaveBeenCalledTimes(3);
  });

  it("sends the list without waiting for the map, and gives a slow one up", async () => {
    vi.useFakeTimers();
    detail = () => new Promise(() => {});
    const reader = (await get()).body!.getReader();
    const text = new TextDecoder();
    await reader.read();
    expect(text.decode((await reader.read()).value)).toMatch(/voqc.*All competitions<\/a>$/);
    const rest = reader.read();
    await vi.advanceTimersByTimeAsync(3000);
    expect(text.decode((await rest).value)).toBe("</main>");
  });

  it("sends the page without the map when it fails, and does not keep the failure", async () => {
    vi.useFakeTimers();
    detail = async () => new Response("", { status: 500 });
    const body = get().then((res) => res.text());
    await vi.advanceTimersByTimeAsync(3000);
    expect(await body).toMatch(/All competitions<\/a><\/main>$/);
    expect([...stored.keys()].some((k) => k.includes("home-map"))).toBe(false);
  });
});
