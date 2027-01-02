/**
 * Moving from one competition's roster page to another's: react-router keeps
 * the page mounted, and the first comp's pilots must not be read, or written,
 * as the second's.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Get = (args: { param: { comp_id: string } }) => Promise<unknown>;
const compGet = vi.fn<Get>();
const rosterGet = vi.fn<Get>();
vi.mock("../../comp/api", () => ({
  api: { api: { comp: { ":comp_id": { $get: compGet, pilot: { $get: rosterGet } } } } },
}));
vi.mock("../lib/user", () => ({
  useUser: () => ({ loading: false, user: { id: "u1" } }),
  useAdminView: (isAdmin: boolean) => isAdmin,
}));

import type { RosterAdminPage } from "./use-roster-admin-page";
const { useRosterAdminPage } = await import("./use-roster-admin-page");

const answer = (json: () => Promise<unknown>, ok = true) => ({ ok, status: ok ? 200 : 404, json });
const comp = (id: string) => ({ comp_id: id, name: id, is_admin: true, test: false });
const roster = (name: string) => ({ pilots: [{ comp_pilot_id: name, name }] });
function deferred() {
  let resolve!: (v: unknown) => void;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

let container: HTMLDivElement;
let root: Root;
let page!: RosterAdminPage;
let navigate!: ReturnType<typeof useNavigate>;

function Probe() {
  page = useRosterAdminPage({ current: "Import CSV", canonicalPath: (id) => `/comp/${id}` });
  navigate = useNavigate();
  return null;
}

const open = (path: string) =>
  act(async () =>
    root.render(
      createElement(
        MemoryRouter,
        { initialEntries: [path] },
        createElement(
          Routes,
          null,
          createElement(Route, { path: "/comp/:compId", element: createElement(Probe) })
        )
      )
    )
  );
const go = (path: string) => act(async () => void navigate(path));
/** What the page would show: the comp and its pilots, or null while it waits. */
const shown = () =>
  page.ready ? { comp: page.comp.comp_id, pilots: page.roster.map((p) => p.name) } : null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  compGet.mockReset().mockImplementation(async ({ param }) => answer(async () => comp(param.comp_id)));
  rosterGet.mockReset().mockImplementation(async ({ param }) => answer(async () => roster(param.comp_id)));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it("drops a roster whose body arrives after the reader moved to another comp", async () => {
  const first = deferred();
  rosterGet.mockImplementationOnce(async () => answer(() => first.promise));
  await open("/comp/aaaa");
  await go("/comp/bbbb");
  expect(shown()).toEqual({ comp: "bbbb", pilots: ["bbbb"] });

  await act(async () => first.resolve(roster("aaaa")));
  expect(shown()).toEqual({ comp: "bbbb", pilots: ["bbbb"] });
});

it("waits for the new comp's roster rather than showing the last one's", async () => {
  await open("/comp/aaaa");
  expect(shown()).toEqual({ comp: "aaaa", pilots: ["aaaa"] });

  const second = deferred();
  rosterGet.mockImplementationOnce(async () => answer(() => second.promise));
  await go("/comp/bbbb");
  expect(shown()).toBeNull();

  await act(async () => second.resolve(roster("bbbb")));
  expect(shown()).toEqual({ comp: "bbbb", pilots: ["bbbb"] });
});

it("waits for the new comp when its roster arrives first", async () => {
  await open("/comp/aaaa");
  const second = deferred();
  compGet.mockImplementationOnce(async () => answer(() => second.promise));
  await go("/comp/bbbb");
  expect(shown()).toBeNull();

  await act(async () => second.resolve(comp("bbbb")));
  expect(shown()).toEqual({ comp: "bbbb", pilots: ["bbbb"] });
});

it("does not carry one comp's failed load over to the next", async () => {
  rosterGet.mockImplementationOnce(async () => answer(async () => ({}), false));
  await open("/comp/aaaa");
  expect(shown()).toBeNull();

  await go("/comp/bbbb");
  expect(shown()).toEqual({ comp: "bbbb", pilots: ["bbbb"] });
});

it("keeps the page up when a hidden comp's URL gains its share key", async () => {
  compGet.mockImplementation(async () =>
    answer(async () => ({ ...comp("aaaa"), test: true, share_key: "key" }))
  );
  // The page settles on the keyed URL itself, which asks for the roster again.
  rosterGet.mockImplementation(async ({ param }) =>
    answer(() => (param.comp_id === "aaaa" ? Promise.resolve(roster("aaaa")) : new Promise(() => {})))
  );
  await open("/comp/aaaa");
  expect(rosterGet).toHaveBeenLastCalledWith({ param: { comp_id: "aaaa_key" } });
  expect(shown()).toEqual({ comp: "aaaa", pilots: ["aaaa"] });
});
