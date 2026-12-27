import { describe, expect, test } from "vitest";
import { DEFAULT_UNITS } from "@glidecomp/engine";
import {
  IDENTIFIER_KINDS,
  LAST_SUBMISSION_KEY,
  MAX_COMPRESSED_BYTES,
  MAX_DECOMPRESSED_BYTES,
  NEW_PILOT_SENTINEL,
  describeUploadOutcome,
  formatClockInZone,
  readRefusalBody,
  tooLargeReason,
  formatDuration,
  formatRetryAfter,
  formatTrackAltitude,
  formatTrackDistance,
  igcPilotNameFromText,
  inferIdentifierKind,
  looksLikeIgc,
  needsSignIn,
  offersRegistration,
  sameName,
  registrationProfilePatch,
  pickDefaultTask,
  readLastSubmission,
  refusalField,
  repairStepFor,
  submissionRequest,
  submitErrorFrom,
  linkedTaskLabel,
  unnamedClasses,
  writeLastSubmission,
  type LastSubmission,
  type OpenComp,
} from "./submit-track";
import { SUBMIT_STRINGS as S } from "./submit-strings";

function comp(
  compId: string,
  tasks: { id: string; date: string }[],
  suggested?: string
): OpenComp {
  return {
    comp_id: compId,
    name: `Comp ${compId}`,
    category: "hg",
    timezone: "Australia/Melbourne",
    close_date: null,
    suggested_task_id: suggested ?? tasks[0].id,
    tasks: tasks.map((t) => ({
      task_id: t.id,
      name: `Task ${t.id}`,
      task_date: t.date,
      pilot_classes: ["open"],
      has_xctsk: true,
    })),
  };
}

/** A localStorage stand-in that can also be made to fail. */
function fakeStorage(initial: Record<string, string> = {}, throws = false) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => {
      if (throws) throw new Error("denied");
      return map.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (throws) throw new Error("quota");
      map.set(k, v);
    },
    read: (k: string) => map.get(k) ?? null,
  };
}

describe("pickDefaultTask", () => {
  const comps = [
    comp("aaa", [{ id: "t1", date: "2026-08-02" }]),
    comp("bbb", [
      { id: "t2", date: "2026-08-01" },
      { id: "t3", date: "2026-08-02" },
    ], "t3"),
  ];

  test("a link or QR code wins over everything", () => {
    expect(
      pickDefaultTask(comps, { fromUrl: { compId: "bbb", taskId: "t2" } })
    ).toEqual({ compId: "bbb", taskId: "t2" });
  });

  test("a comp named without a task falls through to that comp's own pick", () => {
    expect(pickDefaultTask(comps, { fromUrl: { compId: "bbb" } })).toEqual({
      compId: "bbb",
      taskId: "t3",
    });
  });

  test("a URL naming a comp that is not open picks nothing rather than guessing", () => {
    // Silently substituting a different competition is how a track ends up
    // filed against the wrong event.
    expect(pickDefaultTask(comps, { fromUrl: { compId: "zzz" } })).toBeNull();
  });

  test("prefers where the pilot submitted last", () => {
    const last: LastSubmission = {
      compId: "bbb",
      taskId: "t2",
      identifierKind: "civl_id",
      identifierValue: "12345",
    };
    expect(pickDefaultTask(comps, { last })).toEqual({
      compId: "bbb",
      taskId: "t2",
    });
  });

  test("moves a returning pilot on to the comp's current task", () => {
    // Day two of a six-day comp: the remembered task is gone from the list,
    // so the comp's own suggestion takes over rather than the pilot being
    // dropped back to the top of the list.
    const last: LastSubmission = {
      compId: "bbb",
      taskId: "gone",
      identifierKind: "civl_id",
      identifierValue: "12345",
    };
    expect(pickDefaultTask(comps, { last })).toEqual({
      compId: "bbb",
      taskId: "t3",
    });
  });

  test("ignores a remembered comp that is no longer open", () => {
    const last: LastSubmission = {
      compId: "old",
      taskId: "t9",
      identifierKind: "email",
      identifierValue: "a@b.com",
    };
    expect(pickDefaultTask(comps, { last })).toEqual({
      compId: "aaa",
      taskId: "t1",
    });
  });

  test("falls back to the nearest comp, which the endpoint listed first", () => {
    expect(pickDefaultTask(comps)).toEqual({ compId: "aaa", taskId: "t1" });
  });

  test("picks nothing when nothing is open", () => {
    expect(pickDefaultTask([])).toBeNull();
  });
});

describe("inferIdentifierKind", () => {
  test("an @ means an email address", () => {
    expect(inferIdentifierKind("jane@example.com", "civl_id")).toBe("email");
  });

  test("digits typed into the email field mean a CIVL ID", () => {
    expect(inferIdentifierKind("12345", "email")).toBe("civl_id");
  });

  test("leaves a deliberate choice alone", () => {
    // Somebody who picked SAFA and typed a SAFA number must not be overridden.
    expect(inferIdentifierKind("12345", "safa_id")).toBe("safa_id");
  });

  test("does not guess between national bodies", () => {
    // "A-4821" could be any of six. A coin toss dressed up as help is worse
    // than leaving the pilot's own choice in place.
    expect(inferIdentifierKind("A-4821", "ffvl_id")).toBe("ffvl_id");
    expect(inferIdentifierKind("A-4821", "email")).toBe("email");
  });

  test("an empty field changes nothing", () => {
    expect(inferIdentifierKind("   ", "bhpa_id")).toBe("bhpa_id");
  });

  test("offers email first, because it is the only kind not on the public roster", () => {
    expect(IDENTIFIER_KINDS[0].value).toBe("email");
  });
});

describe("unnamedClasses", () => {
  test("says nothing when the task name already names the class", () => {
    // "Task 1 (Open) · open" is noise, and noise is what stops the useful
    // half being read.
    expect(unnamedClasses("Task 1 (Open)", ["open"])).toBeNull();
    expect(unnamedClasses("Task 2 (Floater)", ["floater"])).toBeNull();
  });

  test("names the class when the task name does not", () => {
    // A task called "Boosfy" gives the pilot no way to see which field they
    // are filing into.
    expect(unnamedClasses("Boosfy", ["sport"])).toBe("sport");
  });

  test("matches case-insensitively, as organisers type it", () => {
    expect(unnamedClasses("TASK 1 (OPEN)", ["open"])).toBeNull();
    expect(unnamedClasses("Task 1 (open)", ["Open"])).toBeNull();
  });

  test("names only the classes the title left out", () => {
    expect(unnamedClasses("Task 3 (Open)", ["open", "sport"])).toBe("sport");
  });

  test("says nothing when there are no classes to say", () => {
    expect(unnamedClasses("Task 1", [])).toBeNull();
    expect(unnamedClasses("Task 1", undefined)).toBeNull();
  });

  test("does not mistake a substring for the class being named", () => {
    // "Sportsmans Trophy" contains "sport", so this is the honest limit of a
    // substring rule — documented rather than pretended away.
    expect(unnamedClasses("Sportsmans Trophy", ["sport"])).toBeNull();
  });
});

describe("repairStepFor", () => {
  test("sends a wrong identifier back to the identity step", () => {
    expect(repairStepFor("no_pilot_match")).toBe("identity");
    expect(repairStepFor("bad_identifier")).toBe("identity");
  });

  test("sends a bad file back to the file step", () => {
    expect(repairStepFor("invalid_file")).toBe("file");
  });

  test("sends a missing task back to the task step", () => {
    expect(repairStepFor("task_not_found")).toBe("task");
    expect(repairStepFor("comp_not_found")).toBe("task");
  });

  test("admits when no amount of retrying will help", () => {
    // A duplicated roster row, a closed comp and a spent budget are all
    // somebody else's to fix. Offering a retry would be a lie.
    for (const code of [
      "ambiguous_pilot_match",
      "comp_closed",
      "task_pilot_limit",
      "rate_limited",
      "anonymous_not_permitted",
      "anonymous_too_late",
      "others_too_late",
      "link_not_confirmed",
      "comp_full",
      "replace_needs_sign_in",
      "replaced_too_often",
    ] as const) {
      expect(repairStepFor(code)).toBeNull();
    }
  });

  test("a file with no flight in it is answered with another file", () => {
    expect(repairStepFor("no_flight_in_file")).toBe("file");
  });

  test("knows which failure a sign-in answers", () => {
    expect(needsSignIn("anonymous_not_permitted")).toBe(true);
    expect(needsSignIn("anonymous_too_late")).toBe(true);
    expect(needsSignIn("replace_needs_sign_in")).toBe(true);
    // They are signed in already: the other pilot has to, or an organiser.
    expect(needsSignIn("others_too_late")).toBe(false);
    expect(needsSignIn("link_not_confirmed")).toBe(false);
    expect(needsSignIn("no_pilot_match")).toBe(false);
  });
});

describe("registering from the submit form", () => {
  test("is offered only when nobody matched and the comp has open registration", () => {
    expect(offersRegistration({ error: "x", code: "no_pilot_match", may_register: true })).toBe(true);
    expect(offersRegistration({ error: "x", code: "no_pilot_match", may_register: false })).toBe(false);
    // A server from before the field says nothing, which is not a yes.
    expect(offersRegistration({ error: "x", code: "no_pilot_match" })).toBe(false);
    expect(offersRegistration({ error: "x", code: "comp_closed", may_register: true })).toBe(false);
  });

  test("a new account takes the typed name and IDs", () => {
    expect(
      registrationProfilePatch("", " Brett Example ", [{ kind: "safa_id", value: " 12345 " }])
    ).toEqual({ name: "Brett Example", safa_id: "12345" });
  });

  test("a returning pilot's name is never overwritten", () => {
    expect(
      registrationProfilePatch("Brett Example", "Bretto", [{ kind: "civl_id", value: "777" }])
    ).toEqual({ civl_id: "777" });
  });

  test("an empty row writes nothing, so it cannot clear an ID already held", () => {
    expect(registrationProfilePatch("Brett", "Brett", [{ kind: "safa_id", value: "  " }])).toBeNull();
  });

  test("the first of two rows of one kind wins", () => {
    expect(
      registrationProfilePatch("Brett", "", [
        { kind: "safa_id", value: "1" },
        { kind: "safa_id", value: "2" },
      ])
    ).toEqual({ safa_id: "1" });
  });
});

describe("remembering the last submission", () => {
  test("round-trips", () => {
    const storage = fakeStorage();
    const value: LastSubmission = {
      compId: "aaa",
      taskId: "t1",
      identifierKind: "civl_id",
      identifierValue: "12345",
    };
    writeLastSubmission(storage, value);
    expect(storage.read(LAST_SUBMISSION_KEY)).toBeTruthy();
    expect(readLastSubmission(storage)).toEqual(value);
  });

  test("treats anything malformed as nothing remembered", () => {
    expect(readLastSubmission(fakeStorage({ [LAST_SUBMISSION_KEY]: "{" }))).toBeNull();
    expect(
      readLastSubmission(fakeStorage({ [LAST_SUBMISSION_KEY]: '{"compId":1}' }))
    ).toBeNull();
    expect(
      readLastSubmission(
        fakeStorage({
          [LAST_SUBMISSION_KEY]: JSON.stringify({
            compId: "a",
            taskId: "b",
            identifierKind: "passport",
            identifierValue: "x",
          }),
        })
      )
    ).toBeNull();
  });

  test("survives storage being unavailable", () => {
    // Private browsing throws on both reads and writes. Neither is worth
    // failing an upload over.
    expect(readLastSubmission(fakeStorage({}, true))).toBeNull();
    expect(() => writeLastSubmission(fakeStorage({}, true), {
      compId: "a",
      taskId: "b",
      identifierKind: "email",
      identifierValue: "x@y.com",
    })).not.toThrow();
    expect(readLastSubmission(undefined)).toBeNull();
  });
});

describe("the size limits are the server's own", () => {
  const MB = 1024 * 1024;

  test("both caps match igc-validation.ts exactly", () => {
    // web/workers/competition-api/src/igc-validation.ts:37-38. A client limit
    // that is merely near the server's is not a stricter rule, it is a
    // different one — which is the bug this replaced.
    expect(MAX_COMPRESSED_BYTES).toBe(1 * MB);
    expect(MAX_DECOMPRESSED_BYTES).toBe(2 * MB);
  });

  test("an ordinary all-day tracklog is refused HERE, not by a bare 400", () => {
    // 3 MB of raw IGC gzips to roughly 350 KB, so a compressed-only check
    // waves it through and the server then refuses it on the decompressed cap.
    // This is the case that actually happens, and the case the form
    // silently missed.
    const reason = tooLargeReason(3 * MB, 350 * 1024);
    expect(reason).not.toBeNull();
    // It has to name the limit and say what to do — "too large" alone is the
    // same dead end as the 400.
    expect(reason).toContain("2 MB");
    expect(reason).toMatch(/trim/i);
  });

  test("the old 5 MB rule would have passed exactly that file", () => {
    // Pins WHY this changed: under the previous check a 3 MB IGC was fine.
    expect(3 * MB > 5 * MB).toBe(false);
  });

  test("a file that only breaches the compressed cap is still caught", () => {
    expect(tooLargeReason(1.5 * MB, 1.2 * MB)).toContain("even compressed");
  });

  test("an ordinary flight passes", () => {
    expect(tooLargeReason(600 * 1024, 80 * 1024)).toBeNull();
  });

  test("the boundaries are inclusive, as the server's are", () => {
    // The server rejects on `>`, so a file exactly at the cap is accepted and
    // the client must not refuse what the server would take.
    expect(tooLargeReason(2 * MB, 1 * MB)).toBeNull();
    expect(tooLargeReason(2 * MB + 1, 1 * MB)).not.toBeNull();
    expect(tooLargeReason(1024, 1 * MB + 1)).not.toBeNull();
  });
});

describe("what an upload is announced as", () => {
  const finding = (title: string) => ({
    id: "wrong-day",
    severity: "hard",
    title,
    detail: "The tracklog is dated 3 January; the task was flown on 5 January.",
  });

  test("a clean track is a plain success", () => {
    expect(describeUploadOutcome("Jane Smith", false, { hard_failed: false, findings: [] }))
      .toEqual({ tone: "success", message: "Track uploaded for Jane Smith" });
  });

  test("a replacement says so", () => {
    expect(describeUploadOutcome("Jane Smith", true, { hard_failed: false, findings: [] }))
      .toEqual({ tone: "success", message: "Track replaced for Jane Smith" });
  });

  test("a withheld track is never announced as a success", () => {
    // The whole point: the file IS stored, so the naive reading is "it worked".
    // But it will not be scored, and on the admin grid the pilot it belongs to
    // is not present to notice — so the tone has to carry the warning.
    const outcome = describeUploadOutcome("Jane Smith", false, {
      hard_failed: true,
      findings: [finding("Wrong day")],
    });
    expect(outcome.tone).toBe("warning");
    expect(outcome.message).toBe(
      "Track uploaded for Jane Smith, but it will not be scored: wrong day"
    );
  });

  test("a soft finding still asks to be looked at", () => {
    const outcome = describeUploadOutcome("Jane Smith", false, {
      hard_failed: false,
      findings: [finding("Never left take off")],
    });
    expect(outcome.tone).toBe("warning");
    expect(outcome.message).toContain("needs checking: never left take off");
  });

  test("a hard fail with no findings still warns", () => {
    // Defensive: hard_failed is the verdict, findings are the explanation, and
    // an older cached body can carry the first without the second.
    const outcome = describeUploadOutcome("Jane Smith", true, {
      hard_failed: true,
      findings: [],
    });
    expect(outcome.tone).toBe("warning");
    expect(outcome.message).toBe("Track replaced for Jane Smith, but it will not be scored");
  });

  test("a response with no quality block at all is a success", () => {
    // A route that has not been taught to return track_quality must not turn
    // every upload into a warning.
    expect(describeUploadOutcome("Jane Smith", false, null).tone).toBe("success");
    expect(describeUploadOutcome("Jane Smith", false, undefined).tone).toBe("success");
  });
});

describe("what a task a link named is called", () => {
  test("uses the name a caller passed in", () => {
    expect(linkedTaskLabel({ taskName: "Task 3" })).toBe("Task 3");
  });

  test("uses the name looked up for a task given as a bare id", () => {
    // /submit?comp=…&task=… off a poster: two sqids and nothing readable.
    // Saying "Selected task" there is exactly the failure the form exists to
    // prevent — filing against yesterday's task without being shown which.
    expect(linkedTaskLabel(undefined, { taskName: "Task 3", pilotClasses: ["sports"] })).toBe(
      "Task 3 (sports)"
    );
  });

  test("still names the class when the looked-up title does not", () => {
    expect(linkedTaskLabel(undefined, { taskName: "Boosfy", pilotClasses: ["open"] })).toBe(
      "Boosfy (open)"
    );
  });

  test("does not repeat a class the title already carries", () => {
    expect(
      linkedTaskLabel(undefined, { taskName: "Task 1 (Open)", pilotClasses: ["open"] })
    ).toBe("Task 1 (Open)");
  });

  test("has no name until one is known", () => {
    // Still reachable — a lookup can fail — and the form then says
    // "Selected task". It must be the last resort, not the ordinary answer.
    expect(linkedTaskLabel(undefined, null)).toBeNull();
    expect(linkedTaskLabel({}, { taskName: null })).toBeNull();
  });
});

describe("which step can fix a failure", () => {
  test("an unanswered identity question sends the pilot to the identity step", () => {
    // The 409 the server answers when it will not guess which registration a
    // signed-in pilot is. Sending them to the file step, or nowhere, would
    // leave the one control that can fix it unhighlighted.
    expect(repairStepFor("identity_ambiguous")).toBe("identity");
    expect(repairStepFor("claim_rejected")).toBe("identity");
  });

  test("a closed task sends them back to the task list", () => {
    // A real repair, not a shrug: they may well have meant yesterday's task,
    // which is probably still open.
    expect(repairStepFor("submissions_closed")).toBe("task");
  });

  test("the sentinel cannot collide with a real registration id", () => {
    // Sqids use a-z only, so a hyphen makes this unambiguous. Same trick as
    // the open-submit and open-now route segments.
    expect(NEW_PILOT_SENTINEL).toContain("-");
    expect(/^[a-z]+$/.test(NEW_PILOT_SENTINEL)).toBe(false);
  });
});

describe("formatting the summary", () => {
  test("durations read as a pilot would say them", () => {
    expect(formatDuration(16291)).toBe("4h 32m"); // 4h 31m 31s, to the minute
    expect(formatDuration(1080)).toBe("18m");
    expect(formatDuration(3600)).toBe("1h 00m");
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(0)).toBe("—");
  });

  test("times are shown in the competition's own zone", () => {
    // 02:41 UTC is 13:41 in Melbourne in January — the clock the pilot flew by.
    expect(
      formatClockInZone("2026-01-05T02:41:13.000Z", "Australia/Melbourne")
    ).toBe("13:41");
  });

  test("a missing time is a dash, never a fake zero", () => {
    expect(formatClockInZone(null, "Australia/Melbourne")).toBe("—");
    expect(formatClockInZone("not a date", null)).toBe("—");
  });

  // The receipt is the one screen that confirms what was just filed for a
  // pilot, so it reads in the units they chose — it used to hard-code km and m
  // whatever the account said.
  test("the receipt reads in the pilot's own units", () => {
    const metric = { ...DEFAULT_UNITS, distance: "km", altitude: "m" } as const;
    const imperial = { ...DEFAULT_UNITS, distance: "mi", altitude: "ft" } as const;

    // The engine joins value and unit with a non-breaking space, so a
    // figure never wraps away from its unit. Written as an escape here:
    // an invisible character in a test literal is a trap for the next
    // reader, who cannot tell it from a plain space.
    expect(formatTrackDistance(143820, metric)).toBe("143.8\u00a0km");
    expect(formatTrackDistance(143820, imperial)).toBe("89.4\u00a0mi");

    expect(formatTrackAltitude(2130, metric)).toBe("2130\u00a0m");
    expect(formatTrackAltitude(2130, imperial)).toBe("6988\u00a0ft");
  });

  test("a figure the file did not carry is a dash, never a fake zero", () => {
    expect(formatTrackDistance(null, DEFAULT_UNITS)).toBe("—");
    expect(formatTrackAltitude(null, DEFAULT_UNITS)).toBe("—");
  });

  test("a daily budget does not tell the pilot to wait 1440 minutes", () => {
    // The budgets are per day, so the naive minutes rendering reads as a bug
    // rather than an answer.
    // The whole phrase, preposition included: the units change the grammar,
    // and "Try again in tomorrow" is what happens when they don't.
    expect(`Try again ${formatRetryAfter(86372)}.`).toBe("Try again tomorrow.");
    expect(formatRetryAfter(7200)).toBe("in about 2 hours");
    expect(formatRetryAfter(600)).toBe("in about 10 minutes");
    expect(formatRetryAfter(30)).toBe("in a moment");
  });
});

describe("submissionRequest — which endpoint, decided once for every client", () => {
  test("signed in for themselves: the plain route, no header unless they answered", () => {
    expect(submissionRequest("abc", "def", { kind: "self" })).toEqual({
      path: "/api/comp/abc/task/def/igc",
      headers: {},
    });
    expect(submissionRequest("abc", "def", { kind: "self", registration: null }).headers).toEqual({});
  });

  test("the registration answer travels in one header", () => {
    expect(
      submissionRequest("abc", "def", { kind: "self", registration: "xyz" }).headers
    ).toEqual({ "x-comp-pilot": "xyz" });
    expect(
      submissionRequest("abc", "def", { kind: "self", registration: NEW_PILOT_SENTINEL })
        .headers
    ).toEqual({ "x-comp-pilot": "new-pilot" });
  });

  test("on behalf: the pilot is in the path", () => {
    expect(submissionRequest("abc", "def", { kind: "on-behalf", compPilotId: "pqr" })).toEqual({
      path: "/api/comp/abc/task/def/igc/pqr",
      headers: {},
    });
  });

  test("anonymous: the identifier rides in headers, trimmed and encoded, never the URL", () => {
    const req = submissionRequest("abc", "def", {
      kind: "anonymous",
      identifierKind: "email",
      identifierValue: "  jo+hg@example.com ",
    });
    expect(req.path).toBe("/api/comp/abc/task/def/igc/open-submit");
    expect(req.path).not.toContain("example");
    expect(req.headers).toEqual({
      "x-pilot-ident-kind": "email",
      "x-pilot-ident": "jo%2Bhg%40example.com",
    });
  });
});

describe("refusalField", () => {
  test("the server's field wins", () => {
    expect(refusalField({ error: "x", code: "no_pilot_match", field: "identifier" }, false)).toBe(
      "identifier"
    );
    expect(refusalField({ error: "x", field: "file" }, true)).toBe("file");
  });

  test("otherwise the field of the step that can fix it", () => {
    expect(refusalField({ error: "x", code: "task_not_found" }, false)).toBe("task");
    expect(refusalField({ error: "x", code: "invalid_file" }, true)).toBe("file");
    // Who the track is for is typed when signed out, and picked when signed in.
    expect(refusalField({ error: "x", code: "bad_identifier" }, false)).toBe("identifier");
    expect(refusalField({ error: "x", code: "identity_ambiguous" }, true)).toBe("registration");
  });

  test("no field for a refusal no field can fix", () => {
    for (const code of [
      "anonymous_not_permitted",
      "rate_limited",
      "ambiguous_pilot_match",
      "comp_closed",
      "registration_closed",
      "task_pilot_limit",
    ] as const) {
      expect(refusalField({ error: "x", code }, false)).toBeNull();
    }
    expect(refusalField({ error: "x" }, false)).toBeNull();
  });
});

describe("submitErrorFrom", () => {
  test("keeps the server's sentence and code", () => {
    expect(submitErrorFrom({ error: "No pilot matches", code: "no_pilot_match" })).toEqual({
      error: "No pilot matches",
      code: "no_pilot_match",
    });
  });

  test("a body with nothing to read still says something", () => {
    expect(submitErrorFrom(null).error).toBe("We could not accept that track.");
    expect(submitErrorFrom({ code: "invalid_file" })).toEqual({
      code: "invalid_file",
      error: "We could not accept that track.",
    });
  });
});

describe("looksLikeIgc", () => {
  const igc = "AXCT0f3a2b\r\nHFDTEDATE:140126\r\nB1203004730123S15302456EA0045600512\r\n";

  test("a .igc name is enough, whatever the case", () => {
    expect(looksLikeIgc("Task 3.IGC", "")).toBe(true);
  });

  test("no name: the A record and a fix decide", () => {
    expect(looksLikeIgc(null, igc)).toBe(true);
    expect(looksLikeIgc("12345", igc)).toBe(true);
  });

  test("anything else is not a track", () => {
    expect(looksLikeIgc("photo.jpg", "\u00ff\u00d8\u00ff")).toBe(false);
    expect(looksLikeIgc(null, "A note to myself")).toBe(false);
  });
});

describe("igcPilotNameFromText", () => {
  test("reads the pilot in charge, and ignores placeholders", () => {
    expect(igcPilotNameFromText("HFPLTPILOTINCHARGE:Jo Bloggs\r\n")).toBe("Jo Bloggs");
    expect(igcPilotNameFromText("HOPLTPILOT: not set\r\n")).toBeNull();
    expect(igcPilotNameFromText("HFDTE140126\r\n")).toBeNull();
  });
});

// Big K 2026: an organiser's account was linked to a pilot's roster entry, and
// the picker said "Myself (Tushar Pokle)" over "Filing as Rohan Holtkamp".
describe("the submitter's own entry", () => {
  test("is named by the entry, not the account", () => {
    expect(S.ownEntry("Rohan Holtkamp", "open")).toBe("Rohan Holtkamp (open) — your entry");
    expect(S.myself("Tushar Pokle")).toBe("Myself (Tushar Pokle)");
    expect(S.myself(null)).toBe("Myself");
  });

  test("an entry under the account's own name is no mismatch", () => {
    expect(sameName("Tushar Pokle", "Tushar Pokle")).toBe(true);
    expect(sameName("tushar  pokle ", "Tushar Pokle")).toBe(true);
    expect(sameName("José Pérez", "Jose Perez")).toBe(true);
  });

  test("another pilot's name is", () => {
    expect(sameName("Rohan Holtkamp", "Tushar Pokle")).toBe(false);
  });
});

describe("readRefusalBody", () => {
  const response = (status: number, text: string) => ({
    ok: false,
    status,
    text: async () => text,
    json: async () => JSON.parse(text) as unknown,
  });

  test("reads the refusal once, and hands back a response still readable", async () => {
    const body = JSON.stringify({ error: "Registration is closed.", code: "comp_closed" });
    const { failure, again } = await readRefusalBody(response(403, body));
    expect(failure.error).toBe("Registration is closed.");
    expect(failure.code).toBe("comp_closed");
    expect(again.status).toBe(403);
    expect(await again.text()).toBe(body);
    expect(await again.text()).toBe(body);
  });

  test("a body that is not JSON is still a refusal", async () => {
    const { failure, again } = await readRefusalBody(response(502, "<html>"));
    expect(typeof failure.error).toBe("string");
    expect(await again.text()).toBe("<html>");
  });
});
