/**
 * The nightly purge behind /legal's "How Long We Keep Data"
 * (src/data-retention.ts).
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import {
  DELETION_ACTOR_RETENTION_MS,
  purgeExpiredAuthData,
  RATE_LIMIT_RETENTION_MS,
  REVOKED_TOKEN_RETENTION_MS,
  UNUSED_CLIENT_GRACE_MS,
} from "../src/data-retention";

const NOW = new Date("2026-10-01T03:43:00.000Z");
const iso = (msFromNow: number) => new Date(NOW.getTime() + msFromNow).toISOString();
const HOUR = 60 * 60 * 1000;

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM "session"`),
    env.DB.prepare(`DELETE FROM "verification"`),
    env.DB.prepare(`DELETE FROM "rateLimit"`),
    env.DB.prepare(`DELETE FROM "oauthRefreshToken"`),
    env.DB.prepare(`DELETE FROM "oauthConsent"`),
    env.DB.prepare(`DELETE FROM "oauthClient"`),
    env.DB.prepare("DELETE FROM comp_deletion"),
    env.DB.prepare(`DELETE FROM "user" WHERE id = 'retention-user'`),
    env.DB.prepare(
      `INSERT INTO "user" (id, name, email, createdAt, updatedAt)
       VALUES ('retention-user', 'R', 'retention@test.local', ?, ?)`
    ).bind(iso(0), iso(0)),
  ]);
});

async function ids(table: string): Promise<string[]> {
  const rows = await env.DB.prepare(`SELECT id FROM "${table}" ORDER BY id`).all<{ id: string }>();
  return rows.results.map((r) => r.id);
}

describe("purgeExpiredAuthData", () => {
  test("clears who deleted a competition within 12 months, keeps the rest", async () => {
    const insert = (name: string, deletedAt: string) =>
      env.DB.prepare(
        `INSERT INTO comp_deletion (comp_id, comp_name, was_hidden, deleted_at,
           task_count, pilot_count, track_count, in_app, actor_user_id, actor_name)
         VALUES (1, ?, 0, ?, 3, 20, 50, 1, 'retention-user', 'R')`
      ).bind(name, deletedAt);
    await env.DB.batch([
      insert("Old Cup", iso(-DELETION_ACTOR_RETENTION_MS - HOUR)),
      insert("Recent Cup", iso(-DELETION_ACTOR_RETENTION_MS + HOUR)),
    ]);

    expect((await purgeExpiredAuthData(env.DB, NOW)).deletionActors).toBe(1);
    // A second night has nothing left to clear.
    expect((await purgeExpiredAuthData(env.DB, NOW)).deletionActors).toBe(0);

    const rows = await env.DB.prepare(
      "SELECT comp_name, track_count, in_app, actor_user_id, actor_name FROM comp_deletion ORDER BY deletion_id"
    ).all();
    expect(rows.results).toEqual([
      { comp_name: "Old Cup", track_count: 50, in_app: 1, actor_user_id: null, actor_name: null },
      { comp_name: "Recent Cup", track_count: 50, in_app: 1, actor_user_id: "retention-user", actor_name: "R" },
    ]);
  });

  test("deletes expired sessions with their IP address, keeps live ones", async () => {
    const insert = (id: string, expiresAt: string) =>
      env.DB.prepare(
        `INSERT INTO "session" (id, expiresAt, token, ipAddress, userId, createdAt, updatedAt)
         VALUES (?, ?, ?, '203.0.113.9', 'retention-user', ?, ?)`
      ).bind(id, expiresAt, `tok-${id}`, iso(0), iso(0));
    await env.DB.batch([insert("expired", iso(-HOUR)), insert("live", iso(HOUR))]);

    const counts = await purgeExpiredAuthData(env.DB, NOW);

    expect(counts.sessions).toBe(1);
    expect(await ids("session")).toEqual(["live"]);
  });

  test("deletes expired sign-in codes, keeps live ones", async () => {
    const insert = (id: string, expiresAt: string) =>
      env.DB.prepare(
        `INSERT INTO "verification" (id, identifier, value, expiresAt) VALUES (?, 'x@test.local', 'h', ?)`
      ).bind(id, expiresAt);
    await env.DB.batch([insert("expired", iso(-1000)), insert("live", iso(10 * 60 * 1000))]);

    const counts = await purgeExpiredAuthData(env.DB, NOW);

    expect(counts.verifications).toBe(1);
    expect(await ids("verification")).toEqual(["live"]);
  });

  test("deletes rate-limit rows (IP-keyed) untouched for two days, and only those", async () => {
    const insert = (id: string, lastRequest: number) =>
      env.DB.prepare(
        `INSERT INTO "rateLimit" (id, key, count, lastRequest) VALUES (?, ?, 1, ?)`
      ).bind(id, `203.0.113.9|/sign-in/${id}`, lastRequest);
    await env.DB.batch([
      insert("stale", NOW.getTime() - RATE_LIMIT_RETENTION_MS - 1),
      // Inside the longest (one-day) budget window: must survive.
      insert("recent", NOW.getTime() - 23 * HOUR),
    ]);

    const counts = await purgeExpiredAuthData(env.DB, NOW);

    expect(counts.rateLimits).toBe(1);
    expect(await ids("rateLimit")).toEqual(["recent"]);
  });

  describe("MCP OAuth rows", () => {
    const client = (clientId: string, createdAt: string, userId: string | null = null) =>
      env.DB.prepare(
        `INSERT INTO "oauthClient" (id, "clientId", "redirectUris", "userId", "createdAt", "updatedAt")
         VALUES (?, ?, '["http://127.0.0.1/cb"]', ?, ?, ?)`
      ).bind(`row-${clientId}`, clientId, userId, createdAt, createdAt);
    const refresh = (id: string, clientId: string, expiresAt: string, revoked: string | null = null) =>
      env.DB.prepare(
        `INSERT INTO "oauthRefreshToken" (id, token, "clientId", "userId", "expiresAt", "revoked", scopes, "createdAt")
         VALUES (?, ?, ?, 'retention-user', ?, ?, '["comp:read"]', ?)`
      ).bind(id, `tok-${id}`, clientId, expiresAt, revoked, iso(0));

    test("deletes expired refresh tokens and ones revoked over a day ago, keeps live and freshly revoked ones", async () => {
      await env.DB.batch([
        client("kept", iso(-30 * 24 * HOUR)),
        refresh("expired", "kept", iso(-HOUR)),
        refresh("revoked-long-ago", "kept", iso(24 * HOUR), iso(-REVOKED_TOKEN_RETENTION_MS - HOUR)),
        refresh("revoked-just-now", "kept", iso(24 * HOUR), iso(-HOUR)),
        refresh("live", "kept", iso(24 * HOUR)),
      ]);

      const counts = await purgeExpiredAuthData(env.DB, NOW);

      expect(counts.refreshTokens).toBe(2);
      expect(await ids("oauthRefreshToken")).toEqual(["live", "revoked-just-now"]);
    });

    test("deletes self-registered clients nobody consented to after a day, and nothing else", async () => {
      const old = iso(-UNUSED_CLIENT_GRACE_MS - HOUR);
      await env.DB.batch([
        client("abandoned", old),
        client("too-new", iso(-HOUR)),
        client("owned", old, "retention-user"),
        client("consented", old),
        env.DB.prepare(
          `INSERT INTO "oauthConsent" (id, "clientId", "userId", scopes, "createdAt", "updatedAt")
           VALUES ('c1', 'consented', 'retention-user', '["comp:read"]', ?, ?)`
        ).bind(old, old),
        client("live-token", old),
        refresh("lt", "live-token", iso(24 * HOUR)),
      ]);

      const counts = await purgeExpiredAuthData(env.DB, NOW);

      expect(counts.oauthClients).toBe(1);
      const left = await env.DB.prepare(`SELECT "clientId" FROM "oauthClient" ORDER BY "clientId"`).all<{
        clientId: string;
      }>();
      expect(left.results.map((r) => r.clientId)).toEqual(["consented", "live-token", "owned", "too-new"]);
    });
  });
});
