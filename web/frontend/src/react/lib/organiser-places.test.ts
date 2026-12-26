import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isSpaRoute } from "../../spa-routes";
import type { TaskSummary } from "../comp/types";
import {
  ORGANISER_PLACES,
  organiserPlace,
  organiserPlaceHref,
  tasksToChoose,
  type OrganiserPlaceKey,
} from "./organiser-places";

const KEYS = Object.keys(ORGANISER_PLACES) as OrganiserPlaceKey[];

/** Where a place opens, for one competition and one task. */
function opens(key: OrganiserPlaceKey): string {
  const place = ORGANISER_PLACES[key];
  if ("to" in place) return place.to;
  if ("comp" in place) return place.comp("vzuq", "Corryong Cup");
  return place.task("vzuq", "Corryong Cup", "bqlf", "Task 1");
}

describe("the organiser guide's places", () => {
  it("each has an address the app answers, that names it again", () => {
    for (const key of KEYS) {
      const href = organiserPlaceHref(key);
      expect(isSpaRoute(href), href).toBe(true);
      if (href.startsWith("/organise/")) {
        expect(organiserPlace(href.slice("/organise/".length))).toBe(ORGANISER_PLACES[key]);
      }
    }
  });

  it("an address that names no place has none", () => {
    for (const key of ["", "nonsense", "toString"]) expect(organiserPlace(key), key).toBeNull();
  });

  it("each opens a page of its own", () => {
    expect(opens("settings/access")).toBe("/comp/corryong-cup-vzuq/settings/access");
    expect(opens("task/route")).toBe("/comp/corryong-cup-vzuq/task/task-1-bqlf/route");
    expect(opens("task/pilots")).toBe("/comp/corryong-cup-vzuq/task/task-1-bqlf#manage-pilots");
    expect(new Set(KEYS.map(opens)).size).toBe(KEYS.length);
  });

  it("the guide uses every place, and only these", () => {
    const dir = resolve(import.meta.dirname, "../../../static/src/pages/organisers");
    const used = readdirSync(dir).flatMap((file) =>
      [...readFileSync(resolve(dir, file), "utf8").matchAll(/<AppPlace to="([^"]+)"/g)].map((m) => m[1]!)
    );
    expect([...new Set(used)].sort()).toEqual([...KEYS].sort());
  });
});

describe("tasksToChoose", () => {
  const task = (name: string, task_date: string, pilot_classes = ["open"]) =>
    ({ task_id: name, name, task_date, pilot_classes }) as TaskSummary;

  it("puts today's first, then the newest day first", () => {
    const tasks = [
      task("Mon", "2026-01-05"),
      task("Tue", "2026-01-06"),
      task("Wed", "2026-01-07"),
      task("Thu", "2026-01-08"),
    ];
    const names = tasksToChoose(tasks, ["open"], "2026-01-06").map((t) => t.name);
    expect(names).toEqual(["Tue", "Thu", "Wed", "Mon"]);
  });

  it("keeps a day's tasks in the order of the competition's classes", () => {
    const tasks = [
      task("Floater", "2026-01-06", ["floater"]),
      task("Open", "2026-01-06", ["open"]),
      task("Later", "2026-01-07"),
    ];
    const names = tasksToChoose(tasks, ["open", "floater"], "2026-01-06").map((t) => t.name);
    expect(names).toEqual(["Open", "Floater", "Later"]);
  });
});
