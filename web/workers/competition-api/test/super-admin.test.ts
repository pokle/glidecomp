import { describe, expect, test, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { isSuperAdminEmail } from "@glidecomp/worker-kit/super-admin";
import { organisersOf } from "../src/submission-gate";
import { decodeId } from "../src/sqids";
import { request, createComp, clearCompData } from "./helpers";

// user-super's email is on the hardcoded super-admin allowlist. It owns no
// comps and holds no comp_admin rows, yet must be able to administer every
// competition. user-3 is a plain authenticated user (the negative control).

beforeEach(async () => {
  await clearCompData();
});

describe("isSuperAdminEmail", () => {
  test("matches whatever the capitals and spaces", () => {
    expect(isSuperAdminEmail("tushar.pokle@gmail.com")).toBe(true);
    expect(isSuperAdminEmail("  Tushar.Pokle@gmail.com ")).toBe(true);
  });

  test("nobody else, and no address at all", () => {
    for (const email of ["organiser@example.com", "", null, undefined]) {
      expect(isSuperAdminEmail(email)).toBe(false);
    }
  });
});

describe("super admin", () => {
  test("is an organiser, credited and contacted, of a comp that lists them as an admin", async () => {
    const compId = await createComp({ name: "Run By Super" });
    const saved = await request("PATCH", `/api/comp/${compId}`, {
      body: { admin_emails: ["tushar.pokle@gmail.com"] },
      user: "user-super",
    });
    expect(saved.status).toBe(200);

    const me = { email: "tushar.pokle@gmail.com", name: "Super Admin" };
    const res = await request("GET", `/api/comp/${compId}`);
    expect(((await res.json()) as { admins: unknown[] }).admins).toEqual([me]);
    expect(await organisersOf(env.DB, decodeId(env.SQIDS_ALPHABET, compId)!)).toEqual([me]);
  });

  test("can PATCH a comp it does not own, where a plain user is forbidden", async () => {
    // user-1 owns the comp.
    const compId = await createComp({ name: "Owned By One" });

    // Plain authenticated user cannot mutate it.
    const forbidden = await request("PATCH", `/api/comp/${compId}`, {
      body: { name: "Hijacked" },
      user: "user-3",
    });
    expect(forbidden.status).toBe(403);

    // Super admin can.
    const ok = await request("PATCH", `/api/comp/${compId}`, {
      body: { name: "Renamed By Super" },
      user: "user-super",
    });
    expect(ok.status).toBe(200);

    const row = await import("cloudflare:test").then(({ env }) =>
      env.DB.prepare("SELECT name FROM comp").first<{ name: string }>()
    );
    expect(row!.name).toBe("Renamed By Super");
  });

  test("holds no comp_admin row — access is purely the allowlist bypass", async () => {
    await createComp({ name: "Owned By One" });
    const { env } = await import("cloudflare:test");
    const row = await env.DB.prepare(
      "SELECT COUNT(*) as cnt FROM comp_admin WHERE user_id = ?"
    )
      .bind("user-super")
      .first<{ cnt: number }>();
    expect(row!.cnt).toBe(0);
  });

  test("GET comp detail reports is_admin without listing the super admin as an organiser", async () => {
    const compId = await createComp({ name: "Detail Comp" });

    const res = await request("GET", `/api/comp/${compId}`, {
      user: "user-super",
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      is_admin: boolean;
      admins: { email: string }[];
    };
    expect(data.is_admin).toBe(true);
    // Super admins administer via the allowlist, not a comp_admin row — they
    // must not appear in the public "Organised by" list.
    expect(data.admins.some((a) => a.email === "tushar.pokle@gmail.com")).toBe(
      false
    );
  });

  test("can view a test comp it does not own", async () => {
    const compId = await createComp({ name: "Hidden Test Comp", test: true });

    // Plain user: test comps are invisible (404).
    const hidden = await request("GET", `/api/comp/${compId}`, {
      user: "user-3",
    });
    expect(hidden.status).toBe(404);

    // Super admin: visible.
    const seen = await request("GET", `/api/comp/${compId}`, {
      user: "user-super",
    });
    expect(seen.status).toBe(200);
  });

  test("lists test comps created by any comp admin", async () => {
    // user-1 creates a test comp; the super admin holds no comp_admin row for it.
    const compId = await createComp({ name: "Someone Else's Test", test: true });

    // Plain user: the test comp is filtered out of the list entirely.
    const plain = await request("GET", "/api/comp", { user: "user-3" });
    const plainComps = ((await plain.json()) as { comps: { comp_id: string }[] })
      .comps;
    expect(plainComps.some((cp) => cp.comp_id === compId)).toBe(false);

    // Super admin: the test comp is listed, marked as admin.
    const res = await request("GET", "/api/comp", { user: "user-super" });
    const comps = (
      (await res.json()) as {
        comps: { comp_id: string; test: boolean; is_admin: boolean }[];
      }
    ).comps;
    const found = comps.find((cp) => cp.comp_id === compId);
    expect(found).toBeDefined();
    expect(found!.test).toBe(true);
    expect(found!.is_admin).toBe(true);
  });

  test("does not leak the super admin into other users' admin list", async () => {
    const compId = await createComp({ name: "Public Comp" });

    const res = await request("GET", `/api/comp/${compId}`, { user: "user-3" });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      is_admin: boolean;
      admins: { email: string }[];
    };
    expect(data.is_admin).toBe(false);
    expect(data.admins.some((a) => a.email === "tushar.pokle@gmail.com")).toBe(
      false
    );
  });
});
