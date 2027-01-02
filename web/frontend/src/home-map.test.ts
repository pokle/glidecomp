/**
 * The home page's map: when there is one, what its band says, and the image of
 * its tracks. home-page-function.test.ts has the Function that puts it in, and
 * e2e/home-map.spec.ts how it looks in a browser.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOME_MAP_END, HOME_MAP_GROUND, HOME_MAP_START } from "./home-comps";
import { homeTracksResponse, homeTracksSvg, loadHomeMap, TRACK_COLOURS } from "./home-map";

const PICTURE = "00000000000000aa";
const TAKEOFF = { lat: -36.15, lon: 147.95 };

const task = (id: string, name: string, over: object = {}) => ({
  task_id: id,
  name,
  task_date: "2026-01-05",
  has_tracks: true,
  pilot_classes: ["open"],
  reach: [-36.3, 147.8, -36.0, 148.1],
  route: {
    turnpoints: [
      { radius: 400, waypoint: { name: "TO", ...TAKEOFF } },
      { radius: 5000, type: "SSS", waypoint: { name: "TO", ...TAKEOFF } },
      { radius: 400, waypoint: { name: "GOAL", lat: -36.1, lon: 148.05 } },
    ],
  },
  ...over,
});

const COMP = {
  comp_id: "voqc",
  name: "Corryong Cup 2026",
  test: false,
  map: {
    picture: PICTURE,
    frame: { lat0: -36.15, lon0: 147.95, metresPerUnit: 60, width: 1600, height: 1200 },
    towns: [{ name: "Walwa", x: 700, y: 450 }],
  },
  tasks: [
    task("t0", "Not flown", { has_tracks: false }),
    task("tx", "Called off", { cancelled: true }),
    task("t1", "Task 1"),
    task("t2", "Task 2"),
  ],
};

const pilot = (id: string, rank: number, over: object = {}) => ({
  comp_pilot_id: id,
  rank,
  pilot_name: `Pilot ${id}`,
  made_goal: true,
  speed_section_time: 5875,
  ...over,
});
const PILOTS = [pilot("aa", 1), pilot("bb", 2), pilot("cc", 3)];

/** competition-api with this competition in it, and two flights: the winner's,
 * 6 km east and then 3 km south, is the second. */
function api(comp: unknown = COMP, { status = 200, pilots = PILOTS as unknown[] } = {}) {
  return vi.fn(async (path: string) => {
    if (path.endsWith("/score")) return Response.json({ class_scores: pilots.length ? [{ pilots }] : [] });
    if (path.includes("/diagram-tracks")) {
      const steps = [0, 0, 100, 0, 0, -50];
      return Response.json({ grid_m: 60, tracks: [{ id: "bb", steps: [0, 0, 10, 0] }, { id: "aa", steps }] });
    }
    return Response.json(comp, { status });
  });
}

const dom = (html: string) => new DOMParser().parseFromString(html, "text/html");

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 500 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the map and its caption", () => {
  it("is one task: the winner's time, which line is whose, and a link to it", async () => {
    const page = dom(await loadHomeMap(api()));
    // The first that was flown.
    expect(page.querySelector(".home-map-words")!.textContent).toBe(
      "Task 1 of Corryong Cup 2026, on 5\u00a0January. The winner took 1:37:55."
    );
    expect([...page.querySelectorAll(".home-map-key li")].map((li) => li.textContent)).toEqual([
      "Winner",
      "The other 2 pilots",
      "The route",
    ]);
    expect(page.querySelector(".stage-link")!.getAttribute("href")).toBe("/comp/corryong-cup-2026-voqc/task/task-1-t1");
    expect([...page.querySelectorAll(".map-name")].map((n) => n.textContent)).toEqual(["Walwa", "Start", "Goal"]);
    expect(page.querySelectorAll(".map-lines circle")).toHaveLength(3);
    expect(page.querySelector(".home-map-light")!.getAttribute("src")).toContain("&winner=aa&");
    // No pilot is named on the home page.
    for (const p of PILOTS) expect(page.body.textContent).not.toContain(p.pilot_name);
  });

  it("gives no time when nobody made goal", async () => {
    const pilots = [pilot("aa", 1, { made_goal: false, speed_section_time: null })];
    const page = dom(await loadHomeMap(api(COMP, { pilots })));
    expect(page.querySelector(".home-map-words")!.textContent).toMatch(/, on 5\u00a0January\.$/);
    expect(page.querySelectorAll(".home-map-key li")).toHaveLength(2);
  });

  it("asks for the picture at once, and for the tracks of the theme that is shown", async () => {
    const page = dom(await loadHomeMap(api()));
    expect(page.querySelector(".map-picture")!.getAttribute("loading")).toBeNull();
    // Not lazy, the theme that is not shown would be fetched too.
    const tracks = [...page.querySelectorAll(".home-map-tracks")];
    expect(tracks.map((img) => img.getAttribute("loading"))).toEqual(["lazy", "lazy"]);
  });

  it("escapes what people typed", async () => {
    const bad = `<img src=x onerror="a">`;
    const html = await loadHomeMap(
      api({ ...COMP, name: bad, tasks: [task("t1", `<b>1</b>`)] })
    );
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>");
  });

  it.each([
    ["the picture is not painted", { ...COMP, map: null }],
    ["the competition is hidden", { ...COMP, test: true }],
    ["nobody has flown", { ...COMP, tasks: [task("t1", "Task 1", { has_tracks: false })] }],
    ["every task has several classes, so several winners", { ...COMP, tasks: [task("t1", "Task 1", { pilot_classes: ["open", "floater"] })] }],
  ])("is not there when %s", async (_why, comp) => {
    expect(await loadHomeMap(api(comp))).toBe("");
  });

  it("is not there when there are no scores", async () => {
    expect(await loadHomeMap(api(COMP, { pilots: [] }))).toBe("");
  });

  it("is not there when the competition is gone, but a failure to ask is an error", async () => {
    expect(await loadHomeMap(api({}, { status: 404 }))).toBe("");
    await expect(loadHomeMap(api({}, { status: 500 }))).rejects.toThrow("500");
  });
});

describe("the tracks", () => {
  const OF = { map: PICTURE, winner: "aa" };

  it("lie on the picture where the ground is, the winner's on top", async () => {
    const svg = (await homeTracksSvg(api(), { ...OF, scheme: "dark" }))!;
    const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
    // Four steps to a frame unit.
    expect(root.getAttribute("viewBox")).toBe("0 0 6400 4800");
    const paths = [...root.querySelectorAll("path")];
    const { winner, others, halo } = TRACK_COLOURS.dark;
    expect(paths.map((p) => p.getAttribute("stroke"))).toEqual([others, halo, winner]);
    // The take-off is the middle of this ground, and a unit is 60 m.
    expect(paths[2].getAttribute("d")).toBe("M3200 2400l400 0 0 200");
  });

  it("are an error when they do not load", async () => {
    const f = api();
    const down = async (path: string) => (path.includes("/diagram-tracks") ? new Response("", { status: 503 }) : f(path));
    await expect(homeTracksSvg(down, { ...OF, scheme: "light" })).rejects.toThrow("503");
    const res = await homeTracksResponse(down, new URLSearchParams({ ...OF, scheme: "light" }));
    expect([res.status, res.headers.get("Cache-Control")]).toEqual([502, "no-store"]);
  });

  it.each([
    ["another picture", { ...OF, map: "00000000000000bb", scheme: "light" }],
    ["no picture", { winner: "aa", scheme: "light" }],
    ["a winner with no track", { ...OF, winner: "zz", scheme: "light" }],
    ["no such scheme", { ...OF, scheme: "blue" }],
  ])("are not found for %s", async (_what, query) => {
    const res = await homeTracksResponse(api(), new URLSearchParams(query as Record<string, string>));
    expect([res.status, res.headers.get("Cache-Control")]).toEqual([404, "no-store"]);
  });

  it("are the colours the key has, in both themes", () => {
    const css = readFileSync(join(__dirname, "comp-map/comp-map.css"), "utf8");
    const all = (name: string) => [...css.matchAll(new RegExp(`--map-${name}: ([^;]+);`, "g"))].map((m) => m[1]);
    const { light, dark } = TRACK_COLOURS;
    expect(all("1")).toEqual([light.winner, dark.winner]);
    expect(all("ink")).toEqual([light.others, dark.others]);
    expect(all("halo")).toEqual([light.halo, dark.halo]);
  });
});

it("the page has one place for the map, after the headline and before the competitions", () => {
  const page = readFileSync(join(__dirname, "../static/src/pages/index.astro"), "utf8");
  for (const comment of [HOME_MAP_GROUND, HOME_MAP_START]) expect(page.split(comment)).toHaveLength(2);
  const at = [
    HOME_MAP_GROUND,
    "<h1",
    "hero-note",
    HOME_MAP_START,
    HOME_MAP_END,
    `id="competitions"`,
    "<h2>What is GlideComp?</h2>",
    "<h3>See why you got every point</h3>",
  ].map((s) => page.indexOf(s));
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
});
