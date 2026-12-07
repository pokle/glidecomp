/**
 * docs/database-erd.svg must show the database as the migrations leave it
 * (docs/database.md). The links draw themselves from the schema; what this
 * catches is a table with no place in the hand-kept layout, a place for a
 * table that is gone, and a committed picture that nobody regenerated.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { layoutProblems, loadLayout, readSchema, renderErd, SVG_PATH } from "./database-erd";

describe("database ERD", () => {
  const schema = readSchema();
  const layout = loadLayout();

  test("every table has a place, and every place a table", () => {
    expect(layoutProblems(schema, layout)).toEqual([]);
  });

  test("docs/database-erd.svg is up to date (run `bun run docs:erd`)", () => {
    expect(readFileSync(SVG_PATH, "utf8") === renderErd(schema, layout)).toBe(true);
  });

  test("a new table without a place is refused, not guessed", () => {
    const problems = layoutProblems({ ...schema, tables: [...schema.tables, "brand_new"] }, layout);
    expect(problems.some((p) => p.includes('"brand_new"'))).toBe(true);
  });

  test("reads foreign keys and their cardinality from the migrations", () => {
    const fk = (table: string, references: string) =>
      schema.foreignKeys.find((k) => k.table === table && k.references === references);
    expect(fk("task", "comp")?.oneToOne).toBe(false);
    expect(fk("task_scores", "task")?.oneToOne).toBe(true); // primary key is the FK
    expect(fk("pilot", "user")?.oneToOne).toBe(true); // UNIQUE column
    expect(fk("user_annotation", "user_track")?.columns).toEqual(["user_id", "track_id"]);
    expect(schema.tables).not.toContain("search_fts_data"); // FTS5 storage
  });
});
