import { describe, expect, test, vi } from "vitest";
import type { SubmitResponse } from "@/react/rac/form";
import type { OutboxEvent, OutboxItem } from "../../outbox";
import { SELF, type FileRow } from "./submit-files";
import {
  MAX_DECOMPRESSED_BYTES,
  UNREADABLE_FILE_MESSAGE,
  type OpenComp,
} from "./submit-track";
import {
  buildSubmissionAs,
  isOnTheCards,
  outboxReceiptFromEvent,
  ownRefusal,
  readFileRefusal,
  sendTrackFile,
  shownOnCards,
  submissionAbout,
} from "./submit-upload";

function makeRow(file: File, loggerId: string | null = null): FileRow {
  return {
    id: "file-1",
    file,
    preflight: { isIgc: true, loggerId, pilotName: null, summary: null },
    handTask: null,
    handPilot: null,
  };
}

function makeResponse(status: number, body: unknown): SubmitResponse {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text,
    json: async () => JSON.parse(text) as unknown,
  };
}

const COMPS: OpenComp[] = [
  {
    comp_id: "c1",
    name: "Corryong Cup",
    category: "hg",
    timezone: "Australia/Melbourne",
    close_date: null,
    suggested_task_id: "t1",
    tasks: [{ task_id: "t1", name: "Task 1", task_date: "2026-01-05", pilot_classes: ["open"], has_xctsk: true }],
  },
];

describe("shownOnCards and ownRefusal", () => {
  test("marks card-only refusals", async () => {
    const res = shownOnCards("Pick a task.");
    expect(res.ok).toBe(false);
    expect(isOnTheCards(await res.json())).toBe(true);
    expect(isOnTheCards(await ownRefusal("Bad file", "invalid_file").json())).toBe(false);
    expect(isOnTheCards(null)).toBe(false);
  });
});

describe("buildSubmissionAs", () => {
  test("chooses on-behalf or self when signed in", () => {
    expect(
      buildSubmissionAs({
        signedIn: true,
        pilot: "p2",
        chosenRegistration: "p1",
        proposal: null,
        loggerId: "L1",
        identifierKind: "email",
        identifierValue: "a@b.com",
      })
    ).toEqual({ kind: "on-behalf", compPilotId: "p2" });
    expect(
      buildSubmissionAs({
        signedIn: true,
        pilot: SELF,
        chosenRegistration: "p1",
        proposal: null,
        loggerId: "L1",
        identifierKind: "email",
        identifierValue: "a@b.com",
      })
    ).toEqual({ kind: "self", registration: "p1" });
  });

  test("chooses anonymous-logger when signed out with proposal and logger id", () => {
    expect(
      buildSubmissionAs({
        signedIn: false,
        pilot: SELF,
        chosenRegistration: null,
        proposal: { comp_pilot_id: "p1" },
        loggerId: "MFR:123",
        identifierKind: "email",
        identifierValue: "",
      })
    ).toEqual({ kind: "anonymous-logger", loggerId: "MFR:123", compPilotId: "p1" });
  });

  test("falls back to anonymous identifier when proposal or logger id is missing", () => {
    expect(
      buildSubmissionAs({
        signedIn: false,
        pilot: SELF,
        chosenRegistration: null,
        proposal: { comp_pilot_id: "p1" },
        loggerId: null,
        identifierKind: "civl_id",
        identifierValue: "12345",
      })
    ).toEqual({ kind: "anonymous", identifierKind: "civl_id", identifierValue: "12345" });
  });
});

describe("submissionAbout", () => {
  test("prefers open comp names and falls back to prefill and linked names", () => {
    expect(submissionAbout(COMPS, "c1", "t1")).toEqual({
      compId: "c1",
      taskId: "t1",
      compName: "Corryong Cup",
      taskName: "Task 1",
      timezone: "Australia/Melbourne",
    });
    expect(
      submissionAbout([], "c2", "t2", {
        prefillCompName: "Linked Comp",
        linkedTaskName: "Linked Task",
      })
    ).toEqual({
      compId: "c2",
      taskId: "t2",
      compName: "Linked Comp",
      taskName: "Linked Task",
      timezone: null,
    });
  });
});

describe("sendTrackFile", () => {
  const baseArgs = {
    toComp: "c1",
    offline: false,
    user: { id: "u1", name: "Jane" },
    comps: COMPS,
    linkedNames: null,
    chosenRegistration: "p1",
    proposal: null,
    identifierKind: "email" as const,
    identifierValue: "jane@example.com",
  };

  test("refuses unreadable files before posting", async () => {
    const post = vi.fn();
    const outcome = await sendTrackFile(
      { ...baseArgs, item: { row: makeRow(new File(["A"], "a.igc")), taskId: "t1", pilot: SELF } },
      { compress: async () => { throw new Error("boom"); }, post, isOnline: () => true }
    );
    expect("refused" in outcome).toBe(true);
    if ("refused" in outcome) {
      expect(await outcome.refused.json()).toEqual({ error: UNREADABLE_FILE_MESSAGE, code: "invalid_file" });
    }
    expect(post).not.toHaveBeenCalled();
  });

  test("refuses files over the size limit before posting", async () => {
    const post = vi.fn();
    const big = new File([new Uint8Array(MAX_DECOMPRESSED_BYTES + 1)], "big.igc");
    const outcome = await sendTrackFile(
      { ...baseArgs, item: { row: makeRow(big), taskId: "t1", pilot: SELF } },
      { compress: async () => new ArrayBuffer(10), post, isOnline: () => true }
    );
    expect("refused" in outcome).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });

  test("returns unsent draft when offline or post returns null", async () => {
    const body = new ArrayBuffer(8);
    const post = vi.fn(async () => null);
    const row = makeRow(new File(["A"], "a.igc"));

    const offlineOutcome = await sendTrackFile(
      { ...baseArgs, offline: true, item: { row, taskId: "t1", pilot: SELF } },
      { compress: async () => body, post, isOnline: () => true }
    );
    expect(post).not.toHaveBeenCalled();
    expect("unsent" in offlineOutcome).toBe(true);

    const droppedOutcome = await sendTrackFile(
      { ...baseArgs, item: { row, taskId: "t1", pilot: SELF } },
      { compress: async () => body, post, isOnline: () => true }
    );
    expect(post).toHaveBeenCalledTimes(1);
    expect("unsent" in droppedOutcome).toBe(true);
    if ("unsent" in droppedOutcome) {
      expect(droppedOutcome.unsent.draft).toMatchObject({
        path: "/api/comp/c1/task/t1/igc",
        headers: { "x-comp-pilot": "p1" },
        fileName: "a.igc",
        ownerUserId: "u1",
      });
      expect(droppedOutcome.unsent.body).toBe(body);
    }
  });

  test("returns refused response on non-ok server answer", async () => {
    const refused = makeResponse(400, { error: "Wrong day", code: "wrong_day" });
    const outcome = await sendTrackFile(
      { ...baseArgs, item: { row: makeRow(new File(["A"], "a.igc")), taskId: "t1", pilot: SELF } },
      { compress: async () => new ArrayBuffer(4), post: async () => refused, isOnline: () => true }
    );
    expect(outcome).toEqual({ refused });
  });

  test("returns accepted receipt on ok server answer", async () => {
    const accepted = makeResponse(200, { comp_pilot_id: "p1", pilot_name: "Jane Doe", replaced: true });
    const outcome = await sendTrackFile(
      { ...baseArgs, item: { row: makeRow(new File(["A"], "a.igc")), taskId: "t1", pilot: SELF } },
      { compress: async () => new ArrayBuffer(4), post: async () => accepted, isOnline: () => true }
    );
    expect("accepted" in outcome).toBe(true);
    if ("accepted" in outcome) {
      expect(outcome.accepted).toMatchObject({
        compId: "c1",
        taskId: "t1",
        compPilotId: "p1",
        pilotName: "Jane Doe",
        compName: "Corryong Cup",
        taskName: "Task 1",
        replaced: true,
      });
    }
  });
});

describe("readFileRefusal", () => {
  test("stops the batch for identity or comp-level refusals", async () => {
    const got = await readFileRefusal(
      makeResponse(404, { error: "Not found", code: "no_pilot_match" }),
      false
    );
    expect(got.stop).toBe(true);
    if (got.stop) {
      expect(await got.again.json()).toEqual({ error: "Not found", code: "no_pilot_match" });
    }
  });

  test("places task and file refusals on the card without stopping", async () => {
    const taskRefusal = await readFileRefusal(
      makeResponse(400, { error: "Wrong day", code: "wrong_day" }),
      true
    );
    expect(taskRefusal).toMatchObject({ stop: false, about: "task", failure: { error: "Wrong day" } });

    const fileRefusal = await readFileRefusal(
      makeResponse(400, { error: "Corrupt", code: "invalid_file" }),
      true
    );
    expect(fileRefusal).toMatchObject({ stop: false, about: "file", failure: { error: "Corrupt" } });
  });
});

describe("outboxReceiptFromEvent", () => {
  const item: OutboxItem = {
    id: "ob1",
    path: "/api/comp/c1/task/t1/igc",
    headers: {},
    fileName: "a.igc",
    compId: "c1",
    taskId: "t1",
    compName: "Corryong Cup",
    taskName: "Task 1",
    timezone: "Australia/Melbourne",
    ownerUserId: "u1",
    savedAt: "2026-01-05T10:00:00Z",
    refused: null,
  };

  test("ignores non-sent events and malformed payloads", () => {
    expect(outboxReceiptFromEvent({ type: "changed" }, null)).toBeNull();
    expect(outboxReceiptFromEvent({ type: "sent", item, data: {} }, null)).toBeNull();
  });

  test("builds receipt and includes current user name only when owner matches", () => {
    const event: OutboxEvent = { type: "sent", item, data: { comp_pilot_id: "p1" } };
    expect(outboxReceiptFromEvent(event, { id: "u1", name: "Jane" })?.pilotName).toBe("Jane");
    expect(outboxReceiptFromEvent(event, { id: "u2", name: "Other" })?.pilotName).toBeNull();
  });
});
