import { env } from "cloudflare:test";
import { describe, expect, test, beforeEach } from "vitest";
import { loginAs } from "./helpers";

/**
 * Sign-in pilot bootstrap (pilot-bootstrap.ts, wired via the Better Auth
 * session-create hook): every sign-in ensures a `pilot` row and claims
 * unlinked comp_pilot pre-registrations matching the account email.
 * dev-login constructs auth without an ExecutionContext, so in these tests
 * the bootstrap completes before the sign-in response returns.
 */

async function pilotRowFor(email: string) {
  return env.glidecomp_auth
    .prepare(
      `SELECT p.pilot_id, p.name FROM pilot p
       JOIN "user" u ON u.id = p.user_id WHERE u.email = ?`
    )
    .bind(email)
    .first<{ pilot_id: number; name: string }>();
}

beforeEach(async () => {
  await env.glidecomp_auth.batch([
    env.glidecomp_auth.prepare("DELETE FROM audit_log"),
    env.glidecomp_auth.prepare("DELETE FROM comp_pilot"),
    env.glidecomp_auth.prepare("DELETE FROM comp"),
    env.glidecomp_auth.prepare("DELETE FROM pilot"),
  ]);
});

describe("sign-in pilot bootstrap", () => {
  test("creates a pilot row on first sign-in", async () => {
    await loginAs("fresh@example.com", "Fresh Pilot");
    const pilot = await pilotRowFor("fresh@example.com");
    expect(pilot).not.toBeNull();
    expect(pilot!.name).toBe("Fresh Pilot");
  });

  test("is idempotent across repeat sign-ins", async () => {
    await loginAs("repeat@example.com", "Repeat Pilot");
    await loginAs("repeat@example.com", "Repeat Pilot");
    const rows = await env.glidecomp_auth
      .prepare(
        `SELECT COUNT(*) AS cnt FROM pilot p
         JOIN "user" u ON u.id = p.user_id WHERE u.email = ?`
      )
      .bind("repeat@example.com")
      .first<{ cnt: number }>();
    expect(rows!.cnt).toBe(1);
  });

  test("claims an email-matching pre-registration, closed comp included, and audits it", async () => {
    // Pre-register the pilot by email in a CLOSED comp before the account exists.
    await env.glidecomp_auth
      .prepare(
        `INSERT INTO comp (name, creation_date, close_date, category, pilot_classes, default_pilot_class)
         VALUES ('Historic Cup', '2024-01-01', '2024-01-20', 'hg', '["open"]', 'open')`
      )
      .run();
    const comp = await env.glidecomp_auth
      .prepare("SELECT comp_id FROM comp WHERE name = 'Historic Cup'")
      .first<{ comp_id: number }>();
    await env.glidecomp_auth
      .prepare(
        `INSERT INTO comp_pilot (comp_id, registered_pilot_name, registered_pilot_email, pilot_class)
         VALUES (?, 'Prereg Pilot', 'prereg@example.com', 'open')`
      )
      .bind(comp!.comp_id)
      .run();

    await loginAs("prereg@example.com", "Prereg Pilot");

    const pilot = await pilotRowFor("prereg@example.com");
    const linked = await env.glidecomp_auth
      .prepare("SELECT pilot_id FROM comp_pilot WHERE comp_id = ?")
      .bind(comp!.comp_id)
      .first<{ pilot_id: number | null }>();
    expect(linked!.pilot_id).toBe(pilot!.pilot_id);

    const audit = await env.glidecomp_auth
      .prepare("SELECT description, actor_name FROM audit_log WHERE comp_id = ?")
      .bind(comp!.comp_id)
      .first<{ description: string; actor_name: string }>();
    expect(audit!.description).toContain('Linked pre-registered pilot "Prereg Pilot"');
    expect(audit!.description).toContain("matched by email at sign-in");
  });

  test("claims a pre-registration whose email the organiser typed with capitals", async () => {
    await env.glidecomp_auth
      .prepare(
        `INSERT INTO comp (name, creation_date, category, pilot_classes, default_pilot_class)
         VALUES ('Capitals Cup', '2026-01-01', 'hg', '["open"]', 'open')`
      )
      .run();
    const comp = await env.glidecomp_auth
      .prepare("SELECT comp_id FROM comp WHERE name = 'Capitals Cup'")
      .first<{ comp_id: number }>();
    await env.glidecomp_auth
      .prepare(
        `INSERT INTO comp_pilot (comp_id, registered_pilot_name, registered_pilot_email, pilot_class)
         VALUES (?, 'Capital Pilot', 'Capital.Pilot@Example.com', 'open')`
      )
      .bind(comp!.comp_id)
      .run();

    await loginAs("capital.pilot@example.com", "Capital Pilot");

    const pilot = await pilotRowFor("capital.pilot@example.com");
    const linked = await env.glidecomp_auth
      .prepare("SELECT pilot_id FROM comp_pilot WHERE comp_id = ?")
      .bind(comp!.comp_id)
      .first<{ pilot_id: number | null }>();
    expect(linked!.pilot_id).toBe(pilot!.pilot_id);
  });

  test("does not claim rows with a different email", async () => {
    await env.glidecomp_auth
      .prepare(
        `INSERT INTO comp (name, creation_date, category, pilot_classes, default_pilot_class)
         VALUES ('Other Cup', '2026-01-01', 'hg', '["open"]', 'open')`
      )
      .run();
    const comp = await env.glidecomp_auth
      .prepare("SELECT comp_id FROM comp WHERE name = 'Other Cup'")
      .first<{ comp_id: number }>();
    await env.glidecomp_auth
      .prepare(
        `INSERT INTO comp_pilot (comp_id, registered_pilot_name, registered_pilot_email, pilot_class)
         VALUES (?, 'Someone Else', 'someone-else@example.com', 'open')`
      )
      .bind(comp!.comp_id)
      .run();

    await loginAs("not-that-person@example.com", "Not That Person");

    const row = await env.glidecomp_auth
      .prepare("SELECT pilot_id FROM comp_pilot WHERE comp_id = ?")
      .bind(comp!.comp_id)
      .first<{ pilot_id: number | null }>();
    expect(row!.pilot_id).toBeNull();
  });

  /** An entry with this address, linked to the account of `linkedTo`. */
  async function entry(address: string, linkedTo: string | null, basis: string | null) {
    const db = env.glidecomp_auth;
    const comp = await db
      .prepare(
        `INSERT INTO comp (name, creation_date, category, pilot_classes, default_pilot_class)
         VALUES ('Link Cup', '2026-01-01', 'hg', '["open"]', 'open')`
      )
      .run();
    const res = await db
      .prepare(
        `INSERT INTO comp_pilot (comp_id, registered_pilot_name, registered_pilot_email, pilot_class,
                                 pilot_id, link_basis)
         VALUES (?1, 'Jane Smith', ?2, 'open',
                 (SELECT p.pilot_id FROM pilot p JOIN "user" u ON u.id = p.user_id WHERE u.email = ?3), ?4)`
      )
      .bind(comp.meta.last_row_id, address, linkedTo, basis)
      .run();
    const id = res.meta.last_row_id;
    return {
      id,
      link: () =>
        db
          .prepare(
            `SELECT u.email, cp.link_basis AS basis FROM comp_pilot cp
             LEFT JOIN pilot p ON p.pilot_id = cp.pilot_id LEFT JOIN "user" u ON u.id = p.user_id
             WHERE cp.comp_pilot_id = ?`
          )
          .bind(id)
          .first<{ email: string | null; basis: string | null }>(),
    };
  }

  const auditLines = async () =>
    (
      await env.glidecomp_auth
        .prepare("SELECT description FROM audit_log ORDER BY audit_id")
        .all<{ description: string }>()
    ).results.map((r) => r.description);

  test("takes the entry from an account that is not confirmed, and says so", async () => {
    await loginAs("other@example.com", "Other Pilot");
    const jane = await entry("jane@example.com", "other@example.com", null);
    await loginAs("jane@example.com", "Jane Smith");
    expect(await jane.link()).toEqual({ email: "jane@example.com", basis: "email" });
    expect(await auditLines()).toEqual([
      'Linked "Jane Smith" to another GlideComp account, in place of one that was not confirmed ' +
        "(matched by email at sign-in)",
    ]);
    // The other account signing in changes nothing.
    await loginAs("other@example.com", "Other Pilot");
    expect(await jane.link()).toEqual({ email: "jane@example.com", basis: "email" });
  });

  test("leaves an entry whose account is confirmed", async () => {
    await loginAs("other@example.com", "Other Pilot");
    for (const basis of ["email", "organiser", "self"]) {
      const jane = await entry("jane@example.com", "other@example.com", basis);
      await loginAs("jane@example.com", "Jane Smith");
      expect(await jane.link()).toEqual({ email: "other@example.com", basis });
    }
    expect(await auditLines()).toEqual([]);
  });

  test("confirms its own link, once", async () => {
    await loginAs("jane@example.com", "Jane Smith");
    const jane = await entry("jane@example.com", "jane@example.com", null);
    await loginAs("jane@example.com", "Jane Smith");
    await loginAs("jane@example.com", "Jane Smith");
    expect(await jane.link()).toEqual({ email: "jane@example.com", basis: "email" });
    expect(await auditLines()).toEqual([
      'Confirmed the GlideComp account linked to "Jane Smith" (matched by email at sign-in)',
    ]);
  });

  test("does not link an account an organiser unlinked", async () => {
    await loginAs("jane@example.com", "Jane Smith");
    const jane = await entry("jane@example.com", null, null);
    const pilot = await pilotRowFor("jane@example.com");
    await env.glidecomp_auth
      .prepare("INSERT INTO comp_pilot_unlinked (comp_pilot_id, pilot_id) VALUES (?, ?)")
      .bind(jane.id, pilot!.pilot_id)
      .run();
    await loginAs("jane@example.com", "Jane Smith");
    expect(await jane.link()).toEqual({ email: null, basis: null });
    expect(await auditLines()).toEqual([]);
  });

  test("does not take a second entry in one competition", async () => {
    await loginAs("jane@example.com", "Jane Smith");
    const mine = await entry("typo@example.com", "jane@example.com", "self");
    const other = await env.glidecomp_auth
      .prepare(
        `INSERT INTO comp_pilot (comp_id, registered_pilot_name, registered_pilot_email, pilot_class)
         SELECT comp_id, 'Jane S', 'jane@example.com', 'open' FROM comp_pilot WHERE comp_pilot_id = ?`
      )
      .bind(mine.id)
      .run();
    await loginAs("jane@example.com", "Jane Smith");
    expect(await mine.link()).toEqual({ email: "jane@example.com", basis: "self" });
    const row = await env.glidecomp_auth
      .prepare("SELECT pilot_id FROM comp_pilot WHERE comp_pilot_id = ?")
      .bind(other.meta.last_row_id)
      .first<{ pilot_id: number | null }>();
    expect(row!.pilot_id).toBeNull();
  });
});
