/**
 * The home page's map: when there is one, what its band says, and the image of
 * its tracks. home-page-function.test.ts has the Function that puts it in, and
 * e2e/home-map.spec.ts how it looks in a browser.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOME_MAP_END, HOME_MAP_START } from "./home-comps";
import { homeTracksResponse, homeTracksSvg, loadHomeMap, SCHEMES, TASK_COLOURS } from "./home-map";

const PICTURE = "00000000000000aa";
const TAKEOFF = { lat: -36.15, lon: 147.95 };

const task = (id: string, name: string, over: object = {}) => ({
  task_id: id,
  name,
  has_tracks: true,
  reach: [-36.3, 147.8, -36.0, 148.1],
  route: { turnpoints: [{ radius: 400, waypoint: { name: "TO", ...TAKEOFF } }] },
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
  tasks: [task("t1", "Task 1"), task("t2", "Task 2", { has_tracks: false }), task("t3", "Task 3")],
};

/** competition-api with this competition in it, and one flight a task: 6 km
 * east, then 3 km south. */
function api(comp: unknown = COMP, status = 200) {
  return vi.fn(async (path: string) =>
    path.includes("/diagram-tracks")
      ? Response.json({ grid_m: 60, tracks: [{ id: 1, steps: [0, 0, 100, 0, 0, -50] }] })
      : Response.json(comp, { status })
  );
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

describe("the band", () => {
  it("names the competition, says which colour is which task, and links to it", async () => {
    const page = dom(await loadHomeMap(api()));
    expect(page.querySelector(".home-map-words")!.textContent).toContain(
      "Every track from both tasks of Corryong Cup 2026, in the colour of its task."
    );
    // A task keeps the colour it has on the competition's own page.
    expect([...page.querySelectorAll(".home-map-tasks li")].map((li) => [li.textContent, li.querySelector("i")!.getAttribute("style")])).toEqual([
      ["Task 1", "background:var(--map-1)"],
      ["Task 3", "background:var(--map-3)"],
    ]);
    expect(page.querySelector(".stage-link")!.getAttribute("href")).toBe("/comp/corryong-cup-2026-voqc");
    expect(page.querySelector(".map-name")!.textContent).toBe("Walwa");
    expect(page.querySelector("[role=img]")!.getAttribute("aria-label")).toBe("Map of the tracks flown at Corryong Cup 2026.");
  });

  it("leaves every image until the reader comes near it", async () => {
    const images = [...dom(await loadHomeMap(api())).querySelectorAll("img")];
    expect(images).toHaveLength(3);
    for (const img of images) expect(img.getAttribute("loading")).toBe("lazy");
  });

  it("escapes what an organiser typed", async () => {
    const html = await loadHomeMap(
      api({ ...COMP, name: `<img src=x onerror="a">`, tasks: [task("t1", "<b>1</b>"), task("t2", "2")] })
    );
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>");
  });

  it.each([
    ["the picture is not painted", { ...COMP, map: null }],
    ["the competition is hidden", { ...COMP, test: true }],
    ["nobody has flown", { ...COMP, tasks: [task("t1", "Task 1", { has_tracks: false })] }],
  ])("is not there when %s", async (_why, comp) => {
    expect(await loadHomeMap(api(comp))).toBe("");
  });

  it("is not there when the competition is gone, but a failure to ask is an error", async () => {
    expect(await loadHomeMap(api({}, 404))).toBe("");
    await expect(loadHomeMap(api({}, 500))).rejects.toThrow("500");
  });
});

describe("the tracks", () => {
  it("lie on the picture where the ground is, a colour for each task", async () => {
    const svg = (await homeTracksSvg(api(), { map: PICTURE, scheme: "dark" }))!;
    const root = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
    expect(root.getAttribute("viewBox")).toBe("0 0 1600 1200");
    const paths = [...root.querySelectorAll("path")];
    expect(paths.map((p) => p.getAttribute("stroke"))).toEqual([TASK_COLOURS.dark[0], TASK_COLOURS.dark[2]]);
    // The take-off is the middle of this ground, and a unit is 60 m.
    expect(paths[0].getAttribute("d")).toBe("M800 600l100 0 0 50");
  });

  it("are an error when one task's do not load, never a map without them", async () => {
    const f = api();
    const some = async (path: string) => (path.includes("/t3/") ? new Response("", { status: 503 }) : f(path));
    await expect(homeTracksSvg(some, { map: PICTURE, scheme: "light" })).rejects.toThrow("503");
    const res = await homeTracksResponse(some, new URLSearchParams({ map: PICTURE, scheme: "light" }));
    expect([res.status, res.headers.get("Cache-Control")]).toEqual([502, "no-store"]);
  });

  it.each([
    ["another picture", { map: "00000000000000bb", scheme: "light" }],
    ["no picture", { scheme: "light" }],
    ["no such scheme", { map: PICTURE, scheme: "blue" }],
  ])("are not found for %s", async (_what, query) => {
    const res = await homeTracksResponse(api(), new URLSearchParams(query as Record<string, string>));
    expect([res.status, res.headers.get("Cache-Control")]).toEqual([404, "no-store"]);
  });

  it("are the colours the legend has, in both themes", () => {
    const css = readFileSync(join(__dirname, "comp-map/comp-map.css"), "utf8");
    const all = [...css.matchAll(/--map-(\d+): (#[0-9a-f]{6});/g)].map((m) => m[2]);
    expect(all).toEqual(SCHEMES.flatMap((s) => TASK_COLOURS[s]));
  });
});

it("the page has one place for the band, between the list and the report card", () => {
  const page = readFileSync(join(__dirname, "../static/src/pages/index.astro"), "utf8");
  expect(page.split(HOME_MAP_START)).toHaveLength(2);
  const at = [`id="competitions"`, HOME_MAP_START, HOME_MAP_END, "Every score explained"].map((s) => page.indexOf(s));
  expect(at).toEqual([...at].sort((a, b) => a - b));
});
