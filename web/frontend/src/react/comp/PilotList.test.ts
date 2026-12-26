import { describe, expect, it } from "vitest";
import type { CompPilot } from "./csv";
import { pilotDetail } from "./PilotList";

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
    email: null,
    civl_id: null,
    safa_id: null,
    ushpa_id: null,
    bhpa_id: null,
    dhv_id: null,
    ffvl_id: null,
    fai_id: null,
    glider: null,
    pilot_class: "open",
    team_name: null,
    driver_contact: null,
    wprs_points: null,
    civl_ranking_slug: null,
    civl_ranking_date: null,
    first_start_order: null,
    track_count: 0,
    ...overrides,
  };
}

describe("pilotDetail", () => {
  it("reads class, glider and points in that order", () => {
    const p = pilot({ glider: "Litespeed RX", wprs_points: 261.5, email: "tom@example.com" });
    expect(pilotDetail(p)).toBe("open · Litespeed RX · 261.5 pts");
  });

  it("shows the address the organiser entered, not the username", () => {
    const p = pilot({ linked: true, linked_username: "tsmith", linked_email: "tom@account.example" });
    expect(pilotDetail(p)).toBe("open · tom@account.example");
  });

  it("falls back to the username where the organiser holds no address", () => {
    expect(pilotDetail(pilot({ linked: true, linked_username: "tsmith" }))).toBe("open · @tsmith");
  });

  it("says which links nothing has confirmed", () => {
    const linked = { linked: true, linked_username: "tsmith" };
    expect(pilotDetail(pilot({ ...linked, link_state: "unconfirmed" }))).toBe(
      "open · @tsmith · not confirmed"
    );
    expect(pilotDetail(pilot({ ...linked, link_state: "self" }))).toBe(
      "open · @tsmith · added themselves"
    );
    expect(pilotDetail(pilot({ ...linked, link_state: "confirmed" }))).toBe("open · @tsmith");
  });

  it("says 'no email' only when neither an account nor an email reaches them", () => {
    expect(pilotDetail(pilot())).toBe("open · no email");
    expect(pilotDetail(pilot({ email: "tom@example.com" }))).toBe("open");
    expect(pilotDetail(pilot({ linked: true }))).toBe("open");
  });
});
