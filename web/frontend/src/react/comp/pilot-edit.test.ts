import { describe, expect, it } from "vitest";
import { emptyRow, pilotToRow, type CompPilot } from "./csv";
import {
  confirmHint,
  createBody,
  draftProblems,
  emailHint,
  isBlankDraft,
  isDirtyDraft,
  linkedAccountLine,
  linkedAgain,
  unlinkWords,
  patchBody,
} from "./pilot-edit";

const CLASSES = ["open", "sport"];

function pilot(overrides: Partial<CompPilot> = {}): CompPilot {
  return {
    comp_pilot_id: "p1",
    linked: false,
    link_state: null,
    linked_account: null,
    linked_name: null,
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
  const linked = (over: Partial<CompPilot> = {}) =>
    pilot({ linked: true, link_state: "confirmed", linked_username: "tsmith", ...over });

  it("says nothing for a pilot with no account", () => {
    expect(linkedAccountLine(pilot())).toBeNull();
  });

  it("names the account by its name, username and the address the organiser entered", () => {
    expect(
      linkedAccountLine(linked({ linked_name: "Tom Smith", linked_email: "tom@account.example" }))
    ).toBe("Linked to the GlideComp account Tom Smith · @tsmith · tom@account.example");
    expect(linkedAccountLine(linked({ linked_username: null, linked_name: "Tom Smith" }))).toBe(
      "Linked to the GlideComp account Tom Smith"
    );
  });

  it("still says an account is linked when the payload names nothing", () => {
    expect(linkedAccountLine(linked({ linked_username: null }))).toBe("Linked to a GlideComp account");
  });

  it("says when nothing has confirmed the link, and when the pilot added themselves", () => {
    expect(linkedAccountLine(linked({ link_state: "unconfirmed" }))).toBe(
      "Linked to the GlideComp account @tsmith, not confirmed"
    );
    expect(linkedAccountLine(linked({ link_state: "self" }))).toBe(
      "Linked to the GlideComp account @tsmith. They added themselves."
    );
  });
});

describe("confirmHint", () => {
  it("says what the account cannot do until then, and where emails go", () => {
    expect(confirmHint(pilot())).toBe(
      "Confirm it if the account is Tom Smith’s. Until then it cannot change a result that " +
        "somebody else entered, and emails about their tracks go to the address below."
    );
    expect(confirmHint(pilot({ email: null }))).toBe(
      "Confirm it if the account is Tom Smith’s. Until then it cannot change a result that " +
        "somebody else entered, and it is not sent the link that puts a replaced track back."
    );
  });
});

describe("emailHint", () => {
  it("says what the address does for this entry", () => {
    expect(emailHint(null)).toMatch(/^The address they sign in with — /);
    expect(emailHint(pilot())).toMatch(/^The address they sign in with — /);
    expect(emailHint(pilot({ linked: true, link_state: "unconfirmed" }))).toMatch(
      /The account that has it gets this entry\.$/
    );
    expect(emailHint(pilot({ linked: true, link_state: "self" }))).toMatch(/^Leave empty unless /);
    // Emptied, it would take the link with it.
    expect(
      emailHint(pilot({ linked: true, link_state: "confirmed", linked_email: "tom@example.com" }))
    ).toBe("The address of their account. It links them to this entry.");
    // The account that has it was unlinked, so it links nobody.
    expect(emailHint(pilot({ link_state: "unlinked" }))).toBe(
      "The address they sign in with. Change it if they use another."
    );
  });
});

describe("unlinkWords", () => {
  const rohan = (over: Partial<CompPilot> = {}) =>
    pilot({
      name: "Rohan Holtkamp",
      email: "rohan@example.com",
      linked: true,
      link_state: "confirmed",
      linked_name: "Pilot Why",
      linked_username: "piloty",
      ...over,
    });
  const AGAIN =
    "The account cannot be linked to this entry again unless you enter its email address here.";

  it("names the pilot and the account, and says where emails go next", () => {
    expect(unlinkWords(rohan())).toEqual({
      title: "Unlink Rohan Holtkamp from @piloty?",
      message:
        "Their tracks and scores stay as they are. Tracks submitted as “Myself” from @piloty will no longer go to Rohan Holtkamp, and emails about this entry will go to the address below instead. " +
        AGAIN,
      done: "Unlinked Rohan Holtkamp from @piloty",
    });
  });

  it("says nobody will be emailed when the entry holds no address", () => {
    expect(unlinkWords(rohan({ email: null })).message).toContain(
      "and nobody will be emailed about this entry until you add an address. " + AGAIN
    );
  });

  it("says nothing of emails that never went to the account", () => {
    expect(unlinkWords(rohan({ link_state: "unconfirmed" })).message).toBe(
      "Their tracks and scores stay as they are. Tracks submitted as “Myself” from @piloty will no longer go to Rohan Holtkamp. " +
        AGAIN
    );
  });

  it("with the account's address on the entry, says what brings it back", () => {
    // The emails went to that address before, and go there after.
    expect(unlinkWords(rohan({ linked_email: "rohan@example.com" })).message).toBe(
      "Their tracks and scores stay as they are. Tracks submitted as “Myself” from @piloty will no longer go to Rohan Holtkamp. " +
        "The account stays unlinked until you press Link account."
    );
  });

  it("names an account with no username by its address, else by its name", () => {
    expect(
      unlinkWords(rohan({ linked_username: null, linked_email: "rohan@example.com" })).title
    ).toBe("Unlink Rohan Holtkamp from rohan@example.com?");
    expect(unlinkWords(rohan({ linked_username: null })).title).toBe(
      "Unlink Rohan Holtkamp from Pilot Why’s account?"
    );
  });
});

describe("linkedAgain", () => {
  it("names the pilot and the account", () => {
    expect(linkedAgain("Tom Smith", pilot({ linked: true, linked_username: "tsmith" }))).toBe(
      "Linked Tom Smith to @tsmith"
    );
    expect(linkedAgain("Tom Smith", pilot({ linked: true }))).toBe(
      "Linked Tom Smith to their GlideComp account"
    );
  });
});
