/**
 * The home page's list of competitions: which six, in what words, and what a
 * page looks like when there is no list. e2e/ssr.spec.ts checks the same page
 * through the real Pages Function.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  HOME_COMP_COUNT,
  homeCompsOr,
  loadHomeComps,
  pickHomeComps,
  renderHomeComps,
  splitHomePage,
} from "./home-comps";

type Listed = Parameters<typeof pickHomeComps>[0][number];

const NOW = new Date("2026-12-25T02:00:00Z");

function comp(id: string, over: Partial<Listed> = {}): Listed {
  return {
    comp_id: id,
    name: `Comp ${id}`,
    category: "hg",
    scoring_format: "gap",
    test: false,
    first_task_date: "2026-01-05",
    last_task_date: "2026-01-07",
    timezone: "Australia/Melbourne",
    ...over,
  };
}

function dom(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

describe("pickHomeComps", () => {
  it("puts the competitions flown today first, then keeps the API's order", () => {
    const names = pickHomeComps(
      [
        comp("next", { first_task_date: "2027-01-05", last_task_date: "2027-01-12" }),
        comp("now", { first_task_date: "2026-12-20", last_task_date: "2026-12-26" }),
        comp("last"),
      ],
      NOW
    );
    expect(names.map((c) => [c.name, c.current])).toEqual([
      ["Comp now", true],
      ["Comp next", false],
      ["Comp last", false],
    ]);
  });

  it("reads today where the competition is flown", () => {
    // 02:00 UTC on the 25th is still the 24th in Los Angeles.
    const day = { first_task_date: "2026-12-24", last_task_date: "2026-12-24" };
    const [la] = pickHomeComps([comp("a", { ...day, timezone: "America/Los_Angeles" })], NOW);
    const [melbourne] = pickHomeComps([comp("b", day)], NOW);
    expect(la.current).toBe(true);
    expect(melbourne.current).toBe(false);
  });

  it("reads a missing or unknown zone in UTC rather than failing the page", () => {
    const day = { first_task_date: "2026-12-25", last_task_date: "2026-12-25" };
    const picked = pickHomeComps(
      [comp("a", { ...day, timezone: null }), comp("b", { ...day, timezone: "Not/AZone" })],
      NOW
    );
    expect(picked.map((c) => c.current)).toEqual([true, true]);
  });

  it(`stops at ${HOME_COMP_COUNT}, and lifts a current one from below the cut`, () => {
    const many = Array.from({ length: 9 }, (_, i) => comp(`c${i}`));
    many[8] = comp("now", { first_task_date: "2026-12-25", last_task_date: "2026-12-25" });
    const picked = pickHomeComps(many, NOW);
    expect(picked).toHaveLength(HOME_COMP_COUNT);
    expect(picked[0].name).toBe("Comp now");
  });

  it("never names a hidden competition, even if the list holds one", () => {
    const picked = pickHomeComps([comp("secret", { test: true }), comp("open")], NOW);
    expect(picked.map((c) => c.name)).toEqual(["Comp open"]);
  });

  it("says the sport, the format and the dates in our own words", () => {
    const [gap, od, none] = pickHomeComps(
      [
        comp("voqc", { name: "Corryong Cup 2026" }),
        comp("b", {
          category: "pg",
          scoring_format: "open_distance",
          first_task_date: "2026-09-06",
          last_task_date: "2026-09-06",
        }),
        comp("c", { first_task_date: null, last_task_date: null }),
      ],
      NOW
    );
    expect(gap).toEqual({
      href: "/comp/corryong-cup-2026-voqc",
      name: "Corryong Cup 2026",
      facts: "Hang gliding · GAP",
      dates: "5 Jan\u2009–\u20097 Jan 2026",
      current: false,
    });
    expect([od.facts, od.dates]).toEqual(["Paragliding · Open distance", "6 Sept 2026"]);
    expect(none.dates).toBe("No tasks yet");
  });
});

describe("renderHomeComps", () => {
  it("prints an organiser's text as text", () => {
    const name = `<img src=x onerror=alert(1)> "$&" & Co`;
    const doc = dom(renderHomeComps(pickHomeComps([comp("abc", { name })], NOW)));
    expect(doc.querySelector("img")).toBeNull();
    expect(doc.querySelector(".comp-row-name")!.textContent).toBe(name);
  });

  it("makes each competition one link, and says which is on now in words", () => {
    const today = { first_task_date: "2026-12-25", last_task_date: "2026-12-25" };
    const doc = dom(renderHomeComps(pickHomeComps([comp("a", today), comp("b")], NOW)));
    const links = [...doc.querySelectorAll("ul > li > a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/comp/comp-a-a", "/comp/comp-b-b"]);
    expect(links.map((a) => a.textContent)).toEqual([
      "Comp a Hang gliding · GAP 25 Dec 2026 On now",
      "Comp b Hang gliding · GAP 5 Jan\u2009–\u20097 Jan 2026",
    ]);
  });
});

describe("loadHomeComps", () => {
  it("fails on a refusal, so that it is never taken for an empty list", async () => {
    const f = vi.fn(async () => new Response("no", { status: 429 }));
    await expect(loadHomeComps(f, NOW)).rejects.toThrow("429");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("asks again after a 5xx", async () => {
    const f = vi
      .fn<(path: string) => Promise<Response>>()
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(Response.json({ comps: [comp("a")] }));
    expect(await loadHomeComps(f, NOW)).toHaveLength(1);
    expect(f).toHaveBeenCalledWith("/api/comp");
  });
});

describe("the place in the page", () => {
  // vitest runs with web/frontend as cwd.
  const source = readFileSync(join(process.cwd(), "static/src/pages/index.astro"), "utf8");

  it("is in index.astro, with a sentence for a page that has no list", () => {
    const page = splitHomePage(source);
    expect(page, "index.astro lost its home-comps comments").not.toBeNull();
    expect(page!.placeholder).toContain("competitions page");
    expect(page!.after, "the link to every competition stays whatever happens").toMatch(
      /^\s*<a class="stage-link" href="\/comp">\s*All competitions/
    );
  });

  it("keeps the sentence when there is no list, or nothing in it", () => {
    expect(homeCompsOr("<p>All of them</p>", null)).toBe("<p>All of them</p>");
    expect(homeCompsOr("<p>All of them</p>", [])).toBe("<p>All of them</p>");
  });

  it("is null for a page without the comments", () => {
    expect(splitHomePage("<main></main>")).toBeNull();
  });
});
