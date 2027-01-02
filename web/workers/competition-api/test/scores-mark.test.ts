/**
 * The mark on a task's scores (migration 0053, pokle/glidecomp#1052):
 * provisional, with the time complaints close, or official. What is pinned
 * here is who may set it, what the log says, that it moves no score, and how
 * "changed since they were made official" is known: by comparing the scores
 * themselves, so it is true whatever moved them and silent when nothing did.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { SCORING_ENGINE_VERSION } from "@glidecomp/engine";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  onTheTaskDay,
  request,
  SAMPLE_TASK_DATE,
  uploadRequest,
} from "./helpers";
import { bumpScoreInputs, revalidateTaskScores } from "../src/score-store";
import { fencedRoute, fieldsOutsideGrant } from "../src/middleware/mcp-fence";
import { decodeId, encodeId } from "../src/sqids";

const ALPHABET = env.SQIDS_ALPHABET;
const ROUTE = () => JSON.parse(env.SAMPLE_TASK_XCTSK) as Record<string, unknown>;
const IGCS = Object.values(JSON.parse(env.SAMPLE_IGC_FILES) as Record<string, string>);
const num = (id: string) => decodeId(ALPHABET, id)!;

interface Mark {
  status: string;
  marked_at: string;
  complaints_close_at: string | null;
  changed_classes?: string[];
}
interface Pilot {
  comp_pilot_id: string;
  pilot_name: string;
  rank: number;
  total_score: number;
}
interface Score {
  stale: boolean;
  scores_mark: Mark | null;
  class_scores: Array<{ pilot_class: string; pilots: Pilot[] }>;
}

beforeEach(async () => {
  await clearCompData();
});

/** Scores as a rescore would store them, fresh. */
async function storeScores(taskId: string, classes: Record<string, Array<[id: number, rank: number, points: number]>>) {
  const at = new Date().toISOString();
  const blob = JSON.stringify({
    task_id: taskId,
    computed_at: at,
    classes: Object.entries(classes).map(([pilot_class, pilots]) => ({
      pilot_class,
      task_validity: { task: 1 },
      pilots: pilots.map(([id, rank, total_score]) => ({
        comp_pilot_id: encodeId(ALPHABET, id),
        pilot_name: `Pilot ${id}`,
        rank,
        total_score,
      })),
    })),
  });
  await env.DB.prepare(
    `INSERT INTO task_scores (task_id, response_json, state_key, computed_at,
                              engine_version, inputs_rev, computed_rev, revalidating_until)
     VALUES (?, ?, ?, ?, ?, 5, 5, '')
     ON CONFLICT(task_id) DO UPDATE SET
       response_json = excluded.response_json, state_key = excluded.state_key,
       computed_at = excluded.computed_at, engine_version = excluded.engine_version,
       inputs_rev = 5, computed_rev = 5, revalidating_until = ''`
  )
    .bind(num(taskId), blob, `key-${taskId}`, at, SCORING_ENGINE_VERSION)
    .run();
}

const patch = (compId: string, taskId: string, body: unknown) =>
  authRequest("PATCH", `/api/comp/${compId}/task/${taskId}`, body);

async function setMark(compId: string, taskId: string, scores_mark: unknown): Promise<Mark | null> {
  const res = await patch(compId, taskId, { scores_mark });
  expect(res.status, await res.clone().text()).toBe(200);
  return ((await res.json()) as { scores_mark: Mark | null }).scores_mark;
}

async function readScore(compId: string, taskId: string): Promise<Score> {
  const res = await request("GET", `/api/comp/${compId}/task/${taskId}/score`);
  expect(res.status).toBe(200);
  return (await res.json()) as Score;
}

async function auditLines(compId: string): Promise<string[]> {
  const res = await request("GET", `/api/comp/${compId}/audit`, { user: "user-1" });
  return ((await res.json()) as { entries: Array<{ description: string }> }).entries.map((e) => e.description);
}

const revOf = async (taskId: string) =>
  (await env.DB.prepare("SELECT inputs_rev, computed_rev FROM task_scores WHERE task_id = ?")
    .bind(num(taskId))
    .first<{ inputs_rev: number; computed_rev: number }>())!;

async function scoredTask(comp: Record<string, unknown> = {}, task: Record<string, unknown> = {}) {
  const compId = await createComp({ timezone: "Australia/Melbourne", ...comp });
  const taskId = await createTask(compId, { xctsk: ROUTE(), ...task });
  await storeScores(taskId, { open: [[1, 1, 900], [2, 2, 712.4]] });
  return { compId, taskId };
}

describe("setting the mark", () => {
  test("none, provisional with a deadline, official, and none again, each in the log", async () => {
    const { compId, taskId } = await scoredTask();
    expect((await readScore(compId, taskId)).scores_mark).toBeNull();
    const rev = await revOf(taskId);

    const provisional = await setMark(compId, taskId, {
      status: "provisional",
      complaints_close_at: "2026-01-05T09:30:00Z",
    });
    expect(provisional).toMatchObject({
      status: "provisional",
      complaints_close_at: "2026-01-05T09:30:00.000Z",
    });
    expect((await readScore(compId, taskId)).scores_mark).toEqual({ ...provisional, changed_classes: [] });
    // In the competition's zone, in words.
    expect((await auditLines(compId))[0]).toBe(
      "Marked the scores provisional — complaints close Mon 5 Jan 2026, 20:30 (Australia/Melbourne)"
    );

    // A later deadline is the same issue of the scores.
    const later = await setMark(compId, taskId, {
      status: "provisional",
      complaints_close_at: "2026-01-05T10:30:00Z",
    });
    expect(later!.marked_at).toBe(provisional!.marked_at);
    expect((await auditLines(compId))[0]).toBe(
      "Changed the time complaints about the scores close from Mon 5 Jan 2026, 20:30 (Australia/Melbourne) " +
        "to Mon 5 Jan 2026, 21:30 (Australia/Melbourne)"
    );

    expect(await setMark(compId, taskId, { status: "official" })).toMatchObject({
      status: "official",
      complaints_close_at: null,
    });
    expect((await auditLines(compId))[0]).toBe("Made the scores official — they were provisional");

    expect(await setMark(compId, taskId, null)).toBeNull();
    expect((await readScore(compId, taskId)).scores_mark).toBeNull();
    expect((await auditLines(compId))[0]).toBe("Took the official mark off the scores");

    // It says something about the scores, and moves none.
    expect(await revOf(taskId)).toEqual(rev);
  });

  test("the same mark again writes nothing", async () => {
    const { compId, taskId } = await scoredTask();
    const first = await setMark(compId, taskId, { status: "official" });
    const lines = await auditLines(compId);
    for (const again of [undefined, true]) {
      expect(await setMark(compId, taskId, { status: "official", again })).toEqual(first);
    }
    expect(await auditLines(compId)).toEqual(lines);
  });

  test("a time is UTC where the competition has no zone", async () => {
    const { compId, taskId } = await scoredTask();
    await env.DB.prepare("UPDATE comp SET timezone = NULL").run();
    await setMark(compId, taskId, { status: "provisional", complaints_close_at: "2026-01-05T09:30:00Z" });
    expect((await auditLines(compId))[0]).toContain("Mon 5 Jan 2026, 09:30 (UTC)");
  });

  test("the scores' ETag changes with it", async () => {
    const { compId, taskId } = await scoredTask();
    const path = `/api/comp/${compId}/task/${taskId}/score`;
    const etag = async () => (await request("GET", path)).headers.get("ETag");
    const before = await etag();
    await setMark(compId, taskId, { status: "provisional" });
    const provisional = await etag();
    expect(provisional).not.toBe(before);
    await setMark(compId, taskId, { status: "official" });
    expect(await etag()).not.toBe(provisional);
    await setMark(compId, taskId, null);
    expect(await etag()).toBe(before);
  });

  test("is an organiser's, and not an assistant's", async () => {
    const { compId, taskId } = await scoredTask();
    const body = { scores_mark: { status: "official" } };
    const path = `/api/comp/${compId}/task/${taskId}`;
    expect((await request("PATCH", path, { body })).status).toBe(401);
    expect((await request("PATCH", path, { body, user: "user-2" })).status).toBe(403);
    expect(fieldsOutsideGrant(fencedRoute("PATCH", path)!, body)).toEqual(["scores_mark"]);
  });

  test("a clone starts with none", async () => {
    const { compId, taskId } = await scoredTask();
    await setMark(compId, taskId, { status: "official" });
    const res = await authRequest("POST", `/api/comp/${compId}/task/${taskId}/clone`);
    const { task_id } = (await res.json()) as { task_id: string };
    const clone = await request("GET", `/api/comp/${compId}/task/${task_id}`);
    expect(((await clone.json()) as { scores_mark: unknown }).scores_mark).toBeNull();
  });
});

describe("a mark that is refused saves nothing", () => {
  async function refusal(compId: string, taskId: string, body: Record<string, unknown>, status: number) {
    const before = await auditLines(compId);
    const res = await patch(compId, taskId, { name: "Renamed", ...body });
    expect(res.status).toBe(status);
    const refused = (await res.json()) as { error: string; field: string };
    expect(refused.field).toBe("scores_mark");
    expect(await auditLines(compId)).toEqual(before);
    return refused.error;
  }

  test("official, while the scores are being worked out again", async () => {
    const { compId, taskId } = await scoredTask();
    await bumpScoreInputs(env.DB, [num(taskId)]);
    expect(await refusal(compId, taskId, { scores_mark: { status: "official" } }, 409)).toContain(
      "being worked out again"
    );
    // Provisional scores are expected to move.
    await setMark(compId, taskId, { status: "provisional" });
  });

  test("official, in a save that moves the scores", async () => {
    const { compId, taskId } = await scoredTask();
    const error = await refusal(
      compId,
      taskId,
      { scores_mark: { status: "official" }, stop_announcement_time: "2026-01-05T04:00:00Z" },
      409
    );
    expect(error).toContain("Save them first");
  });

  test("any mark, on a task with no scores", async () => {
    const { compId, taskId } = await scoredTask();
    const noRoute = await createTask(compId, { name: "No route" });
    for (const scores_mark of [{ status: "official" }, { status: "provisional" }]) {
      expect(await refusal(compId, noRoute, { scores_mark }, 400)).toContain("no route");
      expect(await refusal(compId, taskId, { scores_mark, cancelled: true }, 400)).toContain("cancelled");
    }
  });
});

describe("what the mark is about", () => {
  test("a practice day's scores can be marked", async () => {
    const { compId, taskId } = await scoredTask({}, { practice: true });
    await setMark(compId, taskId, { status: "official" });
    expect((await readScore(compId, taskId)).scores_mark).toMatchObject({ status: "official", changed_classes: [] });
  });

  test("a cancelled task keeps its mark, which comes back with its scores", async () => {
    const { compId, taskId } = await scoredTask();
    const official = await setMark(compId, taskId, { status: "official" });
    await patch(compId, taskId, { cancelled: true });
    expect((await request("GET", `/api/comp/${compId}/task/${taskId}/score`)).status).toBe(422);
    await patch(compId, taskId, { cancelled: false });
    await storeScores(taskId, { open: [[1, 1, 900], [2, 2, 712.4]] });
    expect((await readScore(compId, taskId)).scores_mark).toEqual({ ...official, changed_classes: [] });
  });

  test("with several classes it is on them all, and says which has changed", async () => {
    const compId = await createComp({ pilot_classes: ["open", "sport", "floater"] });
    const taskId = await createTask(compId, { xctsk: ROUTE(), pilot_classes: ["open", "sport"] });
    const open = [[1, 1, 900]] as Array<[number, number, number]>;
    await storeScores(taskId, { open, sport: [[2, 1, 500]] });
    await setMark(compId, taskId, { status: "official" });
    const changed = async () => (await readScore(compId, taskId)).scores_mark!.changed_classes;

    await storeScores(taskId, { open, sport: [[2, 1, 480]] });
    expect(await changed()).toEqual(["sport"]);
    // A class that is no longer scored had scores that were official.
    await storeScores(taskId, { open });
    expect(await changed()).toEqual(["sport"]);
    // A class added with nobody in it has no scores to have changed.
    await storeScores(taskId, { open, sport: [[2, 1, 500]], floater: [] });
    expect(await changed()).toEqual([]);
  });
});

describe("what counts as a change", () => {
  const WAS: Array<[number, number, number]> = [[1, 1, 900], [2, 2, 712.4], [3, 2, 712.4]];
  const cases: Array<[string, Array<[number, number, number]>, boolean]> = [
    ["nothing", WAS, false],
    ["the order of two pilots who share a place", [WAS[0], WAS[2], WAS[1]], false],
    ["a difference too small to be published", [[1, 1, 900.0000001], WAS[1], WAS[2]], false],
    ["a tenth of a point", [[1, 1, 900.1], WAS[1], WAS[2]], true],
    ["a pilot more, with nobody else's points moved", [...WAS, [4, 4, 0]], true],
    ["a pilot less", WAS.slice(0, 2), true],
    ["one pilot's points given to another", [[4, 1, 900], WAS[1], WAS[2]], true],
  ];
  test.each(cases)("%s", async (_name, now, changed) => {
    const { compId, taskId } = await scoredTask();
    await storeScores(taskId, { open: WAS });
    await setMark(compId, taskId, { status: "official" });
    await storeScores(taskId, { open: now });
    expect((await readScore(compId, taskId)).scores_mark!.changed_classes).toEqual(changed ? ["open"] : []);
  });
});

/** The real scorer, on real tracks. */
describe("scores that move after they were made official", () => {
  onTheTaskDay();

  async function gzip(text: string): Promise<Uint8Array> {
    const stream = new Response(text).body!.pipeThrough(new CompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  const upload = async (compId: string, taskId: string, igc: string, user: string) => {
    const res = await uploadRequest(`/api/comp/${compId}/task/${taskId}/igc`, await gzip(igc), { user });
    expect(res.status, await res.clone().text()).toBe(201);
    return ((await res.json()) as { comp_pilot_id: string }).comp_pilot_id;
  };

  /** Wait for the rescore that a change or a read started. */
  const settled = async (compId: string, taskId: string) =>
    vi.waitFor(
      async () => {
        await revalidateTaskScores(env, num(taskId));
        const score = await readScore(compId, taskId);
        expect(score.stale).toBe(false);
        return score;
      },
      { timeout: 15_000, interval: 100 }
    );

  async function official() {
    const compId = await createComp({ timezone: "Australia/Melbourne" });
    const taskId = await createTask(compId, { task_date: SAMPLE_TASK_DATE, xctsk: ROUTE() });
    const pilot = await upload(compId, taskId, IGCS[0], "user-1");
    await settled(compId, taskId);
    await setMark(compId, taskId, { status: "official" });
    expect((await readScore(compId, taskId)).scores_mark!.changed_classes).toEqual([]);
    return { compId, taskId, pilot };
  }
  const penalise = (compId: string, taskId: string, pilot: string, penalty_points: number) =>
    authRequest("PATCH", `/api/comp/${compId}/task/${taskId}/igc/${pilot}`, {
      penalty_points,
      penalty_reason: penalty_points ? "Airspace" : null,
    });

  test("a late track", async () => {
    const { compId, taskId } = await official();
    await upload(compId, taskId, IGCS[1], "user-2");
    expect((await settled(compId, taskId)).scores_mark).toMatchObject({
      status: "official",
      changed_classes: ["open"],
    });
  });

  test("a penalty, until it is taken off again; and they can be made official as they are", async () => {
    const { compId, taskId, pilot } = await official();
    expect((await penalise(compId, taskId, pilot, 1)).status).toBe(200);
    const moved = await settled(compId, taskId);
    expect(moved.scores_mark!.changed_classes).toEqual(["open"]);

    await penalise(compId, taskId, pilot, 0);
    expect((await settled(compId, taskId)).scores_mark!.changed_classes).toEqual([]);

    await penalise(compId, taskId, pilot, 1);
    await settled(compId, taskId);
    const again = await setMark(compId, taskId, { status: "official", again: true });
    expect(again!.marked_at >= moved.scores_mark!.marked_at).toBe(true);
    expect((await readScore(compId, taskId)).scores_mark!.changed_classes).toEqual([]);
    expect((await auditLines(compId))[0]).toContain("Made the scores official again");
  });

  test("a new engine, and not one that moves nothing", async () => {
    const { compId, taskId } = await official();
    const olderEngine = (points: string) =>
      env.DB.prepare(
        `UPDATE task_scores SET engine_version = engine_version - 1,
           response_json = json_set(response_json, '$.classes[0].pilots[0].total_score', ${points})
         WHERE task_id = ?`
      )
        .bind(num(taskId))
        .run();

    // Same numbers from the last engine and this one.
    await olderEngine("json_extract(response_json, '$.classes[0].pilots[0].total_score')");
    expect((await settled(compId, taskId)).scores_mark!.changed_classes).toEqual([]);

    // Made official on the last engine's numbers, which this one does not give.
    await setMark(compId, taskId, null);
    await env.DB.prepare(
      `UPDATE task_scores SET response_json = json_set(response_json, '$.classes[0].pilots[0].total_score', 1.5)
       WHERE task_id = ?`
    )
      .bind(num(taskId))
      .run();
    await setMark(compId, taskId, { status: "official" });
    await olderEngine("1.5");
    // Still the scores that were made official, until the new ones land.
    const stale = await readScore(compId, taskId);
    expect(stale).toMatchObject({ stale: true });
    expect(stale.scores_mark!.changed_classes).toEqual([]);
    expect((await settled(compId, taskId)).scores_mark!.changed_classes).toEqual(["open"]);
  });

  test("a rescore asked for by hand moves nothing", async () => {
    const { compId, taskId } = await official();
    await authRequest("POST", `/api/comp/${compId}/rescore`);
    expect((await settled(compId, taskId)).scores_mark!.changed_classes).toEqual([]);
  });
});
