import { describe, expect, it } from "vitest";
import { emptyRow, pilotToRow, type CompPilot } from "./csv";
import {
  createBody,
  draftProblems,
  isBlankDraft,
  isDirtyDraft,
  linkedAccountLine,
  unlinkWords,
  patchBody,
} from "./pilot-edit";

const CLASSES = ["open", "sport"];

function pilot(overrides: Partial<CompPilot> = {}): CompPilot {
  return {
    comp_pilot_id: "p1",
    linked: false,
    linked_email: null,
    linked_username: null,
    name: "Tom Smith",
    email: "tom@example.com",
    civl_id: "123",
    safa_id: null,
    ushpa_id: null,
    bhpa_id: null,
    dhv_id: null,
    ffvl_id: null,
    fai_id: null,
    glider: "Litespeed RX",
    pilot_class: "open",
    team_name: "Alpha",
    driver_contact: null,
    wprs_points: 261.5,
    civl_ranking_slug: "hang-gliding-class-1-xc",
    civl_ranking_date: "2026-10-01",
    first_start_order: null,
    track_count: 0,
    ...overrides,
  };
}

describe("patchBody", () => {
  it("sends only the fields that changed", () => {
    const p = pilot();
    expect(patchBody(p, { ...pilotToRow(p), team_name: "Bravo" })).toEqual({ team_name: "Bravo" });
  });

  it("sends nothing for an untouched pilot, whitespace included", () => {
    const p = pilot();
    expect(patchBody(p, { ...pilotToRow(p), glider: "  Litespeed RX " })).toEqual({});
  });

  it("clears a field with null", () => {
    const p = pilot();
    expect(patchBody(p, { ...pilotToRow(p), team_name: "" })).toEqual({ team_name: null });
  });

  it("sends an identity field under its server name", () => {
    const p = pilot();
    expect(patchBody(p, { ...pilotToRow(p), civl_id: "999" })).toEqual({
      registered_pilot_civl_id: "999",
    });
  });

  it("a typed-over score drops the list it came from", () => {
    const p = pilot();
    const body = patchBody(p, {
      ...pilotToRow(p),
      wprs_points: "300",
      civl_ranking_slug: null,
      civl_ranking_date: null,
    });
    expect(body).toEqual({ wprs_points: 300, civl_ranking_slug: null, civl_ranking_date: null });
  });
});

describe("createBody", () => {
  it("is the bulk row without an id", () => {
    const body = createBody({ ...emptyRow(CLASSES), name: " Jo Ridge ", pilot_class: "open" });
    expect(body.registered_pilot_name).toBe("Jo Ridge");
    expect(body.pilot_class).toBe("open");
    expect("comp_pilot_id" in body).toBe(false);
  });
});

describe("isBlankDraft / isDirtyDraft", () => {
  it("a new row with only the single class chosen is blank", () => {
    expect(isBlankDraft(emptyRow(["open"]))).toBe(true);
    expect(isBlankDraft({ ...emptyRow(["open"]), name: "Jo" })).toBe(false);
  });

  it("dirty means a saved value would change", () => {
    const start = pilotToRow(pilot());
    expect(isDirtyDraft(start, { ...start, team_name: " Alpha " })).toBe(false);
    expect(isDirtyDraft(start, { ...start, team_name: "Bravo" })).toBe(true);
  });
});

describe("draftProblems", () => {
  it("needs a name and one of the comp's classes", () => {
    expect(draftProblems({ ...emptyRow(CLASSES), name: "" }, CLASSES)).toEqual({
      name: "Enter the pilot's name.",
      pilot_class: "Choose a class.",
    });
  });

  it("checks the email's shape and the points", () => {
    const row = { ...pilotToRow(pilot()), email: "tom", wprs_points: "lots" };
    const problems = draftProblems(row, CLASSES);
    expect(Object.keys(problems).sort()).toEqual(["email", "wprs_points"]);
  });

  it("an empty email and empty points are fine", () => {
    expect(draftProblems({ ...pilotToRow(pilot()), email: "", wprs_points: "" }, CLASSES)).toEqual({});
  });
});

describe("linkedAccountLine", () => {
  it("says nothing for a pilot with no account", () => {
    expect(linkedAccountLine(pilot())).toBeNull();
  });

  it("names the account's username and email", () => {
    const p = pilot({ linked: true, linked_username: "tsmith", linked_email: "tom@account.example" });
    expect(linkedAccountLine(p)).toBe(
      "Linked to the GlideComp account @tsmith · tom@account.example"
    );
  });

  it("names the email alone when the account has no username", () => {
    const p = pilot({ linked: true, linked_email: "tom@account.example" });
    expect(linkedAccountLine(p)).toBe("Linked to the GlideComp account tom@account.example");
  });

  it("still says an account is linked when the payload names neither", () => {
    expect(linkedAccountLine(pilot({ linked: true }))).toBe("Linked to a GlideComp account");
  });
});

describe("unlinkWords", () => {
  const rohan = (over: Partial<CompPilot> = {}) =>
    pilot({
      name: "Rohan Holtkamp",
      email: "rohanholtkamp@gmail.com",
      linked: true,
      linked_username: "piloty",
      linked_email: "tushar.pokle@gmail.com",
      ...over,
    });

  it("names the pilot and the account, and says where emails go next", () => {
    expect(unlinkWords(rohan())).toEqual({
      title: "Unlink Rohan Holtkamp from @piloty?",
      message:
        "Their tracks and scores stay as they are. Tracks submitted as “Myself” from @piloty will no longer go to Rohan Holtkamp, and emails about this entry will go to the address below instead.",
      done: "Unlinked Rohan Holtkamp from @piloty",
    });
  });

  it("says nobody will be emailed when the entry holds no address", () => {
    expect(unlinkWords(rohan({ email: null })).message).toMatch(
      /and nobody will be emailed about this entry until you add an address\.$/
    );
  });

  it("names the account by its address when it has no username", () => {
    expect(unlinkWords(rohan({ linked_username: null })).title).toBe(
      "Unlink Rohan Holtkamp from tushar.pokle@gmail.com?"
    );
  });
});
