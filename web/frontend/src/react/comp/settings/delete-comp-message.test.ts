import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DELETIONS_RECORDED_FROM, deleteCompMessage } from "./delete-comp-message";

describe("deleteCompMessage", () => {
  test("mentions the record only once deletions are recorded", () => {
    expect(deleteCompMessage(Date.parse("2027-01-06T23:59:59.999Z"))).not.toContain("record");
    expect(deleteCompMessage(Date.parse("2027-01-07T00:00:00Z"))).toContain(
      "GlideComp keeps a private record of who deleted it."
    );
  });

  test("starts on the same day as the database trigger", () => {
    const migration = readFileSync(
      resolve(process.cwd(), "../db/migrations/0045_comp_deletion.sql"),
      "utf8"
    );
    const day = new Date(DELETIONS_RECORDED_FROM).toISOString().slice(0, 10);
    expect(migration).toContain(`>= '${day}'`);
  });
});
