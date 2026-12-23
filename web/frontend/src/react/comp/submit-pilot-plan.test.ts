import { describe, expect, test } from "vitest";
import { SELF, type FileRow, type LoggerPilot } from "./submit-files";
import {
  createSubmitPlanner,
  ownClassOf,
  ownEntryOf,
  pilotOptionsFor,
  proposedLoggerPilot,
  rosterGrantsOnBehalf,
} from "./submit-pilot-plan";
import type { OpenComp, RegistrationState } from "./submit-track";

function makeRow(id: string, loggerId: string | null = null, handPilot: string | null = null): FileRow {
  return {
    id,
    file: new File(["A"], `${id}.igc`),
    preflight: {
      isIgc: true,
      loggerId,
      pilotName: null,
      summary: {
        flight_date: "2026-01-05",
        takeoff_at: "2026-01-05T02:00:00Z",
        landing_at: null,
        duration_seconds: null,
        first_fix_at: "2026-01-05T02:00:00Z",
        last_fix_at: null,
        track_length_m: null,
        track_length_airborne_only: false,
        max_altitude_m: null,
        max_altitude_above_takeoff_m: null,
        fix_count: 100,
        median_fix_interval_seconds: null,
        header_pilot_name: null,
        header_glider_type: null,
        header_glider_id: null,
        header_competition_id: null,
      },
    },
    handTask: null,
    handPilot,
  };
}

const JANE: LoggerPilot = {
  comp_pilot_id: "p1",
  name: "Jane",
  pilot_class: "open",
  via: "comp",
};

const COMPS: OpenComp[] = [
  {
    comp_id: "c1",
    name: "Corryong Cup",
    category: "hg",
    timezone: "Australia/Melbourne",
    close_date: null,
    suggested_task_id: "t-open",
    tasks: [
      { task_id: "t-open", name: "Task 1 Open", task_date: "2026-01-05", pilot_classes: ["open"], has_xctsk: true },
      { task_id: "t-sport", name: "Task 1 Sport", task_date: "2026-01-05", pilot_classes: ["sport"], has_xctsk: true },
    ],
  },
];

describe("rosterGrantsOnBehalf", () => {
  const pilots = [{ comp_pilot_id: "p1", name: "Jane", pilot_class: "open", linked_email: "jane@example.com" }];

  test("admins always have on-behalf rights", () => {
    expect(rosterGrantsOnBehalf({ openIgcUpload: false, pilots: [] }, "other@example.com", true)).toBe(true);
  });

  test("listed pilots have rights only when openIgcUpload is on", () => {
    expect(rosterGrantsOnBehalf({ openIgcUpload: true, pilots }, "jane@example.com", false)).toBe(true);
    expect(rosterGrantsOnBehalf({ openIgcUpload: false, pilots }, "jane@example.com", false)).toBe(false);
    expect(rosterGrantsOnBehalf({ openIgcUpload: true, pilots }, "stranger@example.com", false)).toBe(false);
  });
});

describe("ownEntryOf and ownClassOf", () => {
  const linked: RegistrationState = {
    state: "linked",
    comp_pilot: { comp_pilot_id: "p1", registered_pilot_name: "Jane", pilot_class: "sport" },
  };
  const choose: RegistrationState = {
    state: "choose",
    may_register: true,
    candidates: [
      { comp_pilot_id: "p1", registered_pilot_name: "Jane", pilot_class: "open", notify_email_masked: null },
      { comp_pilot_id: "p2", registered_pilot_name: "Jane B", pilot_class: "sport", notify_email_masked: null },
    ],
  };

  test("returns entry and class for linked registration", () => {
    expect(ownEntryOf(linked)).toBe("p1");
    expect(ownClassOf(linked, null)).toBe("sport");
  });

  test("returns chosen candidate class for ambiguous registration", () => {
    expect(ownEntryOf(choose)).toBeNull();
    expect(ownClassOf(choose, "p2")).toBe("sport");
    expect(ownClassOf(choose, null)).toBeNull();
  });

  test("returns null when registration is unknown or new", () => {
    expect(ownEntryOf(null)).toBeNull();
    expect(ownClassOf({ state: "new", may_register: true, candidates: [] }, null)).toBeNull();
  });
});

describe("proposedLoggerPilot", () => {
  test("proposes consensus pilot when signed out and not typed or dismissed", () => {
    const rows = [makeRow("r1", "L1"), makeRow("r2", "L1")];
    const got = proposedLoggerPilot({
      signedIn: false,
      rows,
      known: { L1: JANE },
      identityTyped: false,
      dismissedProposal: null,
    });
    expect(got).toEqual({ offered: JANE, proposal: JANE });
  });

  test("hides proposal after typing or dismissing while keeping offered", () => {
    const rows = [makeRow("r1", "L1")];
    expect(
      proposedLoggerPilot({
        signedIn: false,
        rows,
        known: { L1: JANE },
        identityTyped: true,
        dismissedProposal: null,
      })
    ).toEqual({ offered: JANE, proposal: null });
    expect(
      proposedLoggerPilot({
        signedIn: false,
        rows,
        known: { L1: JANE },
        identityTyped: false,
        dismissedProposal: "p1",
      })
    ).toEqual({ offered: JANE, proposal: null });
  });

  test("never proposes when signed in", () => {
    const got = proposedLoggerPilot({
      signedIn: true,
      rows: [makeRow("r1", "L1")],
      known: { L1: JANE },
      identityTyped: false,
      dismissedProposal: null,
    });
    expect(got).toEqual({ offered: null, proposal: null });
  });
});

describe("pilotOptionsFor", () => {
  test("puts own linked entry first as SELF and omits duplicate", () => {
    const options = pilotOptionsFor({
      pilots: [
        { comp_pilot_id: "p1", name: "Jane", pilot_class: "open" },
        { comp_pilot_id: "p2", name: "Sam", pilot_class: "sport" },
      ],
      ownEntry: "p1",
      registration: {
        state: "linked",
        comp_pilot: { comp_pilot_id: "p1", registered_pilot_name: "Jane Doe", pilot_class: "open" },
      },
      accountName: "Jane",
    });
    expect(options).toHaveLength(2);
    expect(options[0].value).toBe(SELF);
    expect(options[0].label).toContain("Jane Doe");
    expect(options[1]).toEqual({ value: "p2", label: "Sam (sport)" });
  });
});

describe("createSubmitPlanner", () => {
  test("uses proposed pilot class to pick the matching task when signed out", () => {
    const rows = [makeRow("r1", "L1")];
    const planner = createSubmitPlanner({
      signedIn: false,
      comps: COMPS,
      base: { compId: "c1", taskId: "", source: "default" },
      compNamed: true,
      preferCompId: null,
      canUploadOnBehalf: false,
      pilots: [],
      registration: null,
      chosenRegistration: null,
      known: { L1: { ...JANE, pilot_class: "sport" } },
      proposal: { ...JANE, pilot_class: "sport" },
      single: true,
      actsAsAdmin: false,
    });
    const plan = planner.planFor(rows);
    expect(plan.compId).toBe("c1");
    expect(plan.files[0].taskId).toBe("t-sport");
    expect(plan.files[0].pilot).toBe(SELF);
  });

  test("uses on-behalf pilot class to pick the matching task when signed in", () => {
    const rows = [makeRow("r1", "L2")];
    const planner = createSubmitPlanner({
      signedIn: true,
      comps: COMPS,
      base: { compId: "c1", taskId: "", source: "default" },
      compNamed: true,
      preferCompId: null,
      canUploadOnBehalf: true,
      pilots: [{ comp_pilot_id: "p2", pilot_class: "sport" }],
      registration: {
        state: "linked",
        comp_pilot: { comp_pilot_id: "p1", registered_pilot_name: "Jane", pilot_class: "open" },
      },
      chosenRegistration: null,
      known: { L2: { ...JANE, comp_pilot_id: "p2", pilot_class: "sport" } },
      proposal: null,
      single: true,
      actsAsAdmin: true,
    });
    expect(planner.pilotOf(rows[0])).toEqual({ value: "p2", fromLogger: true });
    const plan = planner.planFor(rows);
    expect(plan.files[0].taskId).toBe("t-sport");
    expect(plan.files[0].pilot).toBe("p2");
  });
});
