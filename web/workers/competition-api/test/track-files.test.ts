/**
 * Deleting a competition, task or pilot removes their track FILES from R2,
 * not just the rows that name them (src/track-files.ts). The privacy policy
 * promises this, and before it the files outlived every delete.
 */
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, test } from "vitest";
import {
  authRequest,
  clearCompData,
  createComp,
  createTask,
  gzipIgc,
  uploadRequest,
} from "./helpers";

/** Each upload is its own file: one file cannot be two tasks' track
 * (track-day.ts), and these tests are about the files, not their content. */
let uploads = 0;
async function upload(compId: string, taskId: string): Promise<void> {
  const text = `AXCT001Test\r\nHFDTE050126\r\nLTEST upload ${++uploads}\r\n`;
  const res = await uploadRequest(
    `/api/comp/${compId}/task/${taskId}/igc`,
    await gzipIgc(text),
    { user: "user-1" }
  );
  expect(res.status).toBeLessThan(300);
}

async function r2Keys(): Promise<string[]> {
  return (await env.R2.list()).objects.map((o) => o.key).sort();
}

async function onlyPilotId(compId: string): Promise<string> {
  const res = await authRequest("GET", `/api/comp/${compId}/pilot`);
  const { pilots } = (await res.json()) as { pilots: { comp_pilot_id: string }[] };
  expect(pilots).toHaveLength(1);
  return pilots[0].comp_pilot_id;
}

beforeEach(async () => {
  await clearCompData();
  const listed = await env.R2.list();
  await Promise.all(listed.objects.map((o) => env.R2.delete(o.key)));
});

describe("track files go with their rows", () => {
  test("deleting a competition deletes its tracks, and only its tracks", async () => {
    const doomed = await createComp({ name: "Doomed" });
    await upload(doomed, await createTask(doomed));
    await upload(doomed, await createTask(doomed, { name: "Task 2" }));
    const kept = await createComp({ name: "Kept" });
    await upload(kept, await createTask(kept));
    const before = await r2Keys();
    expect(before).toHaveLength(3);

    expect((await authRequest("DELETE", `/api/comp/${doomed}`)).status).toBe(200);

    const after = await r2Keys();
    expect(after).toHaveLength(1);
    expect(before).toContain(after[0]);
  });

  test("deleting a task deletes its tracks, and not its siblings'", async () => {
    const compId = await createComp();
    const doomed = await createTask(compId);
    const kept = await createTask(compId, { name: "Task 2" });
    await upload(compId, doomed);
    await upload(compId, kept);
    expect(await r2Keys()).toHaveLength(2);

    expect((await authRequest("DELETE", `/api/comp/${compId}/task/${doomed}`)).status).toBe(200);

    expect(await r2Keys()).toHaveLength(1);
  });

  test("removing a pilot deletes their tracks", async () => {
    const compId = await createComp();
    await upload(compId, await createTask(compId));
    const pilotId = await onlyPilotId(compId);
    expect(await r2Keys()).toHaveLength(1);

    expect((await authRequest("DELETE", `/api/comp/${compId}/pilot/${pilotId}`)).status).toBe(200);

    expect(await r2Keys()).toEqual([]);
  });

  test("a bulk roster edit that drops a pilot deletes their tracks", async () => {
    const compId = await createComp();
    await upload(compId, await createTask(compId));
    await onlyPilotId(compId);
    expect(await r2Keys()).toHaveLength(1);

    // The bulk payload is the whole roster: leaving the uploader out removes them.
    const res = await authRequest("POST", `/api/comp/${compId}/pilot/bulk`, {
      pilots: [{ registered_pilot_name: "Someone Else", pilot_class: "open" }],
    });
    expect(res.status).toBe(200);

    expect(await r2Keys()).toEqual([]);
  });
});
