#!/usr/bin/env bun
/**
 * Draw docs/database-erd.svg: every table in the D1 database and the links
 * between them, laid out so that distance means relatedness.
 *
 * Two inputs, kept apart on purpose:
 *
 *  - The SCHEMA comes from the migrations. They are run, in the order wrangler
 *    runs them, into an in-memory SQLite database, and the tables and foreign
 *    keys are read back with PRAGMA. So a link in the picture cannot go stale:
 *    a new foreign key draws itself, and a dropped table disappears.
 *  - The LAYOUT comes from docs/database-erd.layout.json, by hand: where each
 *    table sits, which group it belongs to, and the few links that have no
 *    foreign key (trigger-fed tables, values copied rather than joined).
 *    Placing a table is a judgement a script should not make, so a table with
 *    no place is an error, never a guess — see database-erd.test.ts.
 *
 * Usage:
 *   bun web/scripts/database-erd.ts           # rewrite docs/database-erd.svg
 *   bun web/scripts/database-erd.ts --check   # exit 1 if it is out of date
 */

import { Database } from "bun:sqlite";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "../..");
export const MIGRATIONS_DIR = join(REPO_ROOT, "web/db/migrations");
export const LAYOUT_PATH = join(REPO_ROOT, "docs/database-erd.layout.json");
export const SVG_PATH = join(REPO_ROOT, "docs/database-erd.svg");

// ---------------------------------------------------------------- schema --

export interface ForeignKey {
  table: string;
  columns: string[];
  references: string;
  /** The columns are the table's whole primary key, or carry a UNIQUE index. */
  oneToOne: boolean;
}

export interface Schema {
  tables: string[];
  foreignKeys: ForeignKey[];
}

/** Run every migration into a fresh in-memory database and read it back. */
export function readSchema(dir = MIGRATIONS_DIR): Schema {
  const db = new Database(":memory:");
  // Wrangler applies migrations in file-name order.
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    try {
      db.exec(readFileSync(join(dir, file), "utf8"));
    } catch (err) {
      throw new Error(`database-erd: migration ${file} failed in SQLite: ${err}`);
    }
  }
  const rows = db
    .query("SELECT name, sql FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string; sql: string | null }[];
  // FTS5 keeps its index in shadow tables named after the virtual table
  // (search_fts_data, search_fts_idx, ...). They are its storage, not tables.
  const virtual = rows.filter((r) => /^CREATE VIRTUAL TABLE/i.test(r.sql ?? "")).map((r) => r.name);
  const tables = rows
    .map((r) => r.name)
    .filter((n) => !virtual.some((v) => n.startsWith(`${v}_`)))
    .sort();

  const foreignKeys: ForeignKey[] = [];
  for (const table of tables) {
    const fkRows = db.query(`PRAGMA foreign_key_list("${table}")`).all() as {
      id: number;
      seq: number;
      table: string;
      from: string;
    }[];
    if (!fkRows.length) continue;
    const pk = (db.query(`PRAGMA table_info("${table}")`).all() as { name: string; pk: number }[])
      .filter((c) => c.pk > 0)
      .map((c) => c.name);
    const uniques = (db.query(`PRAGMA index_list("${table}")`).all() as { name: string; unique: number }[])
      .filter((i) => i.unique)
      .map((i) => (db.query(`PRAGMA index_info("${i.name}")`).all() as { name: string }[]).map((c) => c.name));
    const byId = new Map<number, { references: string; columns: string[] }>();
    for (const r of [...fkRows].sort((a, b) => a.id - b.id || a.seq - b.seq)) {
      const fk = byId.get(r.id) ?? { references: r.table, columns: [] };
      fk.columns.push(r.from);
      byId.set(r.id, fk);
    }
    for (const { references, columns } of byId.values()) {
      const same = (set: string[]) => set.length === columns.length && set.every((c) => columns.includes(c));
      foreignKeys.push({ table, columns, references, oneToOne: same(pk) || uniques.some(same) });
    }
  }
  foreignKeys.sort((a, b) =>
    `${a.table} ${a.references} ${a.columns}`.localeCompare(`${b.table} ${b.references} ${b.columns}`),
  );
  db.close();
  return { tables, foreignKeys };
}

// ---------------------------------------------------------------- layout --

export interface Group {
  label: string | null;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  light?: string;
  dark?: string;
}

export interface Layout {
  canvas: { width: number; height: number };
  /** An FK to `user` whose column matches this records who did something. */
  actorColumn: string;
  groups: Record<string, Group>;
  tables: Record<string, { group: string; x: number; y: number; hub?: boolean }>;
  links: { from: string; to: string; label?: string }[];
}

export function loadLayout(path = LAYOUT_PATH): Layout {
  return JSON.parse(readFileSync(path, "utf8")) as Layout;
}

// Box sizes. The names are set in a 12px monospace (13.8px for a hub), whose
// advance is close to 0.6em in every monospace a viewer is likely to have.
const CHAR_W = 7.25;
const PAD = 22;
const BOX_H = 30;
const HUB_H = 40;

export interface Box {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function tableBox(name: string, layout: Layout): Box {
  const t = layout.tables[name];
  const w = name.length * CHAR_W * (t.hub ? 1.15 : 1) + PAD;
  return { name, x: t.x, y: t.y, w, h: t.hub ? HUB_H : BOX_H };
}

const isActor = (fk: ForeignKey, layout: Layout) =>
  fk.references === "user" && fk.columns.length === 1 && new RegExp(layout.actorColumn).test(fk.columns[0]);

/** Everything wrong with the layout against the schema, as sentences. */
export function layoutProblems(schema: Schema, layout: Layout): string[] {
  const problems: string[] = [];
  const known = new Set(schema.tables);
  for (const t of schema.tables) {
    if (!layout.tables[t]) {
      problems.push(
        `Table "${t}" is in the migrations but has no place in docs/database-erd.layout.json. ` +
          `Add it beside the tables it belongs with (distance means relatedness), then run \`bun run docs:erd\`.`,
      );
    }
  }
  for (const [t, spec] of Object.entries(layout.tables)) {
    if (!known.has(t)) problems.push(`docs/database-erd.layout.json places "${t}", which no longer exists. Remove it.`);
    if (!layout.groups[spec.group]) problems.push(`Table "${t}" names group "${spec.group}", which is not defined.`);
  }
  for (const l of layout.links) {
    for (const end of [l.from, l.to]) {
      if (!known.has(end)) problems.push(`Link ${l.from} → ${l.to} names "${end}", which no longer exists.`);
    }
  }
  // Boxes must not overlap, and must sit inside their group's area.
  const boxes = Object.keys(layout.tables).filter((t) => known.has(t)).map((t) => tableBox(t, layout));
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 + 6 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + 6) {
        problems.push(`Tables "${a.name}" and "${b.name}" overlap. Move one of them.`);
      }
    }
  }
  for (const b of boxes) {
    const g = layout.groups[layout.tables[b.name].group];
    if (!g || g.x === undefined || g.y === undefined || g.w === undefined || g.h === undefined) continue;
    if (b.x - b.w / 2 < g.x || b.x + b.w / 2 > g.x + g.w || b.y - b.h / 2 < g.y + 28 || b.y + b.h / 2 > g.y + g.h) {
      problems.push(`Table "${b.name}" sticks out of its group "${g.label}". Move it, or grow the group.`);
    }
  }
  for (const b of boxes) {
    if (b.x - b.w / 2 < 0 || b.x + b.w / 2 > layout.canvas.width || b.y - b.h / 2 < 0 || b.y + b.h / 2 > layout.canvas.height - 50) {
      problems.push(`Table "${b.name}" is off the canvas.`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------- render --

const f = (n: number) => n.toFixed(1);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The point where the line from a's centre towards b leaves a's box. */
function edgePoint(a: Box, b: Box): [number, number] {
  const dx = b.x - a.x, dy = b.y - a.y;
  const s = Math.min(a.w / 2 / Math.abs(dx || 1e-9), a.h / 2 / Math.abs(dy || 1e-9));
  return [a.x + dx * s, a.y + dy * s];
}

export function renderErd(schema: Schema, layout: Layout): string {
  const problems = layoutProblems(schema, layout);
  if (problems.length) throw new Error(`database-erd:\n  ${problems.join("\n  ")}`);

  const { width: W, height: H } = layout.canvas;
  const box = (t: string) => tableBox(t, layout);
  const groupsWithArea = Object.entries(layout.groups).filter(([, g]) => g.label && g.w);
  const linked = new Set<string>();
  for (const fk of schema.foreignKeys) linked.add(fk.table).add(fk.references);
  const actors = new Set(schema.foreignKeys.filter((fk) => isActor(fk, layout)).map((fk) => fk.table));

  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" ` +
      `aria-labelledby="erd-title">`,
    `<!-- Generated by web/scripts/database-erd.ts from web/db/migrations and docs/database-erd.layout.json. Do not edit by hand: run \`bun run docs:erd\`. -->`,
    `<title id="erd-title">GlideComp database: every table and the links between them, placed so that distance means relatedness.</title>`,
  );

  const light = groupsWithArea.map(([k, g]) => `--g-${k}:${g.light}`).join(";");
  const dark = groupsWithArea.map(([k, g]) => `--g-${k}:${g.dark}`).join(";");
  out.push(
    `<style>`,
    `svg{--bg:#fff;--ink:#101418;--mute:#5b6670;--line:#7b8792;--card:#fff;--act:#d2451e;${light}}`,
    `@media (prefers-color-scheme:dark){svg{--bg:#101418;--ink:#e8ebee;--mute:#9aa5ae;--line:#7d8893;--card:#171d23;--act:#ff7a4d;${dark}}}`,
    `.bg{fill:var(--bg)}`,
    ...groupsWithArea.map(([k]) => `.g-${k}{fill:var(--g-${k})}.h-${k}{stroke:var(--g-${k})}`),
    `.h-bg{stroke:var(--bg)}`,
    `.cl,.el,.lg{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;fill:var(--mute);paint-order:stroke;stroke-width:5px;stroke-linejoin:round}`,
    `.cl{font-size:13px;font-weight:700}.el,.lg{font-size:11.5px}.lg{stroke:none}`,
    `.n rect{fill:var(--card);stroke:var(--line);stroke-width:1.2}`,
    `.n text{font:500 12px "JetBrains Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,"DejaVu Sans Mono",monospace;fill:var(--ink)}`,
    `.hub rect{fill:#ffd84a;stroke:#101418;stroke-width:1.5}.hub text{font-weight:700;font-size:13.8px;fill:#101418}`,
    `.alone rect{stroke-dasharray:3 3;fill:none}.alone text{fill:var(--mute)}`,
    `.e{stroke:var(--line);stroke-width:1.3;fill:none}.one{stroke-width:1.8}.soft{stroke-dasharray:5 4}`,
    `.actor{fill:var(--act);stroke:var(--card);stroke-width:1.5}`,
    `</style>`,
    `<rect class="bg" width="${W}" height="${H}"/>`,
  );

  for (const [k, g] of groupsWithArea) {
    out.push(`<rect class="g-${k}" x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" rx="18"/>`);
  }

  const line = (a: Box, b: Box, cls: string, many: boolean) => {
    const [x1, y1] = edgePoint(a, b), [x2, y2] = edgePoint(b, a);
    let s = `<line class="${cls}" x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}"/>`;
    if (many) {
      // Crow's foot at the "many" end (a).
      const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
      const bx = x1 + ux * 11, by = y1 + uy * 11, px = -uy * 6, py = ux * 6;
      s += `<path class="e" d="M${f(bx)} ${f(by)}L${f(x1 + px)} ${f(y1 + py)}M${f(bx)} ${f(by)}L${f(x1 - px)} ${f(y1 - py)}"/>`;
    }
    return s;
  };

  for (const fk of schema.foreignKeys) {
    if (isActor(fk, layout)) continue; // shown as a dot instead
    out.push(line(box(fk.table), box(fk.references), fk.oneToOne ? "e one" : "e", !fk.oneToOne));
  }
  for (const l of layout.links) out.push(line(box(l.from), box(l.to), "e soft", false));

  for (const t of Object.keys(layout.tables).sort()) {
    const b = box(t);
    const cls = ["n", layout.tables[t].hub ? "hub" : "", linked.has(t) ? "" : "alone"].filter(Boolean).join(" ");
    let s = `<g class="${cls}"><rect x="${f(b.x - b.w / 2)}" y="${f(b.y - b.h / 2)}" width="${f(b.w)}" height="${b.h}" rx="${layout.tables[t].hub ? 10 : 7}"/>`;
    s += `<text x="${b.x}" y="${f(b.y + 4.5)}" text-anchor="middle">${esc(t)}</text>`;
    if (actors.has(t)) s += `<circle class="actor" cx="${f(b.x + b.w / 2)}" cy="${f(b.y - b.h / 2)}" r="5.5"/>`;
    out.push(s + `</g>`);
  }

  // Labels last, each with a halo in the colour behind it, so a line passing
  // under one reads as passing behind it.
  for (const [k, g] of groupsWithArea) {
    out.push(`<text class="cl h-${k}" x="${g.x! + 16}" y="${g.y! + 22}">${esc(g.label!)}</text>`);
  }
  for (const l of layout.links) {
    if (!l.label) continue;
    const a = box(l.from), b = box(l.to);
    const [x1, y1] = edgePoint(a, b), [x2, y2] = edgePoint(b, a);
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const under = groupsWithArea.find(([, g]) => mx >= g.x! && mx <= g.x! + g.w! && my >= g.y! && my <= g.y! + g.h!);
    out.push(`<text class="el h-${under ? under[0] : "bg"}" x="${f(mx)}" y="${f(my + 4)}" text-anchor="middle">${esc(l.label)}</text>`);
  }

  // Key, along the bottom.
  const ky = H - 22;
  out.push(
    `<g transform="translate(30 ${ky})">`,
    `<line class="e" x1="0" y1="0" x2="44" y2="0"/><path class="e" d="M11 0L0 -6M11 0L0 6"/><text class="lg" x="54" y="4">many to one (fork at the many end)</text>`,
    `<line class="e one" x1="270" y1="0" x2="314" y2="0"/><text class="lg" x="324" y="4">one to one</text>`,
    `<line class="e soft" x1="420" y1="0" x2="464" y2="0"/><text class="lg" x="474" y="4">no foreign key</text>`,
    `<g class="n alone"><rect x="590" y="-9" width="44" height="18" rx="5"/></g><text class="lg" x="644" y="4">table with no foreign keys</text>`,
    `<circle class="actor" cx="820" cy="0" r="5.5"/><text class="lg" x="832" y="4">also records which user did it (link to user not drawn)</text>`,
    `</g>`,
  );

  out.push(`</svg>`);
  return out.join("\n") + "\n";
}

// ------------------------------------------------------------------ main --

if (import.meta.main) {
  const svg = renderErd(readSchema(), loadLayout());
  if (process.argv.includes("--check")) {
    const current = readFileSync(SVG_PATH, "utf8");
    if (current !== svg) {
      console.error("docs/database-erd.svg is out of date. Run `bun run docs:erd` and commit the result.");
      process.exit(1);
    }
    console.log("docs/database-erd.svg is up to date.");
  } else {
    writeFileSync(SVG_PATH, svg);
    console.log("Wrote docs/database-erd.svg");
  }
}
