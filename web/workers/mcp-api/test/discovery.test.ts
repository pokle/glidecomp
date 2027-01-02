/**
 * The discovery files, each held to the spec it claims to follow (docs/mcp.md):
 *
 * - the MCP Server Card mcp-api serves at /mcp/server-card — SEP-2127, the
 *   `io.modelcontextprotocol/server-card` extension, validated against its own
 *   JSON Schema;
 * - /.well-known/ard.json — Agentic Resource Discovery v1.0, validated against
 *   ARD's schema;
 * - /.well-known/ai-catalog.json — the AI Catalog spec (Agent-Card/ai-catalog),
 *   which publishes no JSON Schema, so its rules are checked as written, and
 *   ARD's schema, because ARD clients read this file too;
 * - /llms.txt — the llmstxt.org format.
 *
 * The two schemas are vendored in ./fixtures so the check runs offline:
 *   server-card.schema.json  github.com/modelcontextprotocol/ext-server-card  schema.json
 *   ard-entry.schema.json    github.com/ards-project/ard-spec  spec/schemas/ard-entry.schema.json
 * (fetched 2026-11-30 and 2026-12-31). Refresh them when either spec moves; the
 * card's `$schema` URL is an identifier the schema pattern-matches, not a
 * document — static.modelcontextprotocol.io serves nothing there.
 */
import { describe, expect, test } from "bun:test";
import { Validator } from "@cfworker/json-schema";
import { cardFor } from "../src/server-card";

const PUBLIC = new URL("../../../frontend/public/", import.meta.url);
const read = (path: string, base: URL = PUBLIC) => Bun.file(new URL(path, base)).text();
const json = async (path: string, base?: URL) => JSON.parse(await read(path, base)) as any;
const fixture = (name: string) => json(name, new URL("./fixtures/", import.meta.url));

/** A validator for one `$defs` member of a 2020-12 schema document. */
async function validatorFor(file: string, def: string) {
  const schema = await fixture(file);
  return new Validator({ ...schema, $ref: `#/$defs/${def}` }, "2020-12", false);
}

const PROD = "https://glidecomp.com";
const CARD_URL = `${PROD}/mcp/server-card`;

describe("the MCP Server Card", () => {
  test("validates against the extension's schema, in production and in dev", async () => {
    const v = await validatorFor("server-card.schema.json", "ServerCard");
    for (const origin of [PROD, "http://localhost:3000"]) {
      const r = v.validate(cardFor(origin));
      expect(r.errors, origin).toEqual([]);
    }
  });

  test("the validator bites: a card with no name is refused", async () => {
    const v = await validatorFor("server-card.schema.json", "ServerCard");
    const { name: _name, ...nameless } = cardFor(PROD);
    expect(v.validate(nameless).valid).toBe(false);
  });

  test("lives at the reserved <streamable-http-url>/server-card", () => {
    expect(`${cardFor(PROD).remotes[0]!.url}/server-card`).toBe(CARD_URL);
  });
});

describe("/.well-known/ard.json (ARD v1.0)", () => {
  // The schema leaves specVersion optional; the spec says SHOULD (§5.1). It is
  // the AI Catalog's version, not ARD's, so the two files must agree (#1075).
  test("carries the same specVersion as ai-catalog.json", async () => {
    const { specVersion } = await json(".well-known/ard.json");
    expect(specVersion).toBe("1.0");
    expect(specVersion).toBe((await json(".well-known/ai-catalog.json")).specVersion);
  });

  test("lists the card, with the 2–5 representative queries ARD asks for", async () => {
    const { entries } = await json(".well-known/ard.json");
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      identifier: "urn:air:glidecomp.com:glidecomp:mcp",
      displayName: "GlideComp",
      type: "application/mcp-server-card+json",
      url: CARD_URL,
    });
    expect(entries[0].representativeQueries.length).toBeGreaterThanOrEqual(2);
    expect(entries[0].representativeQueries.length).toBeLessThanOrEqual(5);
  });
});

describe("/.well-known/ai-catalog.json (AI Catalog v0.9 RC)", () => {
  test("has the members the spec requires, and points at the same card", async () => {
    const catalog = await json(".well-known/ai-catalog.json");
    // The RC says "0.9", but MCP's server-card discovery doc still shows
    // "1.0", so we keep "1.0" until one of them moves (#920).
    expect(catalog.specVersion).toBe("1.0");
    expect(Array.isArray(catalog.entries)).toBe(true);
    for (const entry of catalog.entries) {
      expect(typeof entry.identifier).toBe("string");
      expect(typeof entry.type).toBe("string");
      // Exactly one of url or data.
      expect(("url" in entry) !== ("data" in entry)).toBe(true);
    }
    // urn:air:{publisher}:{name}[:{kind}] — name "glidecomp", kind "mcp".
    expect(catalog.entries[0].identifier).toBe("urn:air:glidecomp.com:glidecomp:mcp");
    const ard = await json(".well-known/ard.json");
    const pick = ({ identifier, type, url }: Record<string, string>) => ({ identifier, type, url });
    expect(catalog.entries.map(pick)).toEqual(ard.entries.map(pick));
  });
});

describe("both /.well-known files", () => {
  // ARD clients read both paths, and read either one's entries as ARD entries.
  test.each(["ard.json", "ai-catalog.json"])("%s validates against ARD's manifest schema", async (name) => {
    const v = await validatorFor("ard-entry.schema.json", "ArdManifest");
    const r = v.validate(await json(`.well-known/${name}`));
    expect(r.errors).toEqual([]);
  });

  // Each is an AI Catalog document, and ARD §5.1 says to serve it as one.
  test.each(["ard.json", "ai-catalog.json"])("_headers gives %s the AI Catalog type, open to any origin", async (name) => {
    const lines = (await read("_headers")).split("\n");
    const start = lines.indexOf(`/.well-known/${name}`);
    expect(start).toBeGreaterThanOrEqual(0);
    const rest = lines.slice(start + 1);
    const end = rest.findIndex((l) => !/^\s+\S/.test(l));
    const block = (end === -1 ? rest : rest.slice(0, end)).map((l) => l.trim());
    expect(block).toContain("Content-Type: application/ai-catalog+json");
    expect(block).toContain("Access-Control-Allow-Origin: *");
  });
});

describe("every discovery file", () => {
  // Read by programs that may not decode UTF-8 kindly, and nothing in them
  // needs more than ASCII: a stray em dash or curly quote is a typo here.
  test("is plain ASCII", async () => {
    const files = {
      "llms.txt": await read("llms.txt"),
      "ard.json": await read(".well-known/ard.json"),
      "ai-catalog.json": await read(".well-known/ai-catalog.json"),
      "server card": JSON.stringify(cardFor(PROD)),
    };
    for (const [name, text] of Object.entries(files)) {
      const stray = [...text].filter((c) => c.charCodeAt(0) > 0x7f);
      expect(stray, name).toEqual([]);
    }
  });
});

describe("/llms.txt (llmstxt.org)", () => {
  test("an H1, a summary blockquote, prose without headings, then sections of link lists", async () => {
    const lines = (await read("llms.txt")).split("\n");
    expect(lines[0]).toMatch(/^# \S/);
    const body = lines.slice(1);
    expect(body.find((l) => l.trim() !== "")).toMatch(/^> \S/);
    // No heading but H2s after the H1, and no H1 again.
    expect(body.filter((l) => /^#/.test(l)).every((l) => /^## \S/.test(l))).toBe(true);
    // Inside an H2 section, every list item leads with a markdown link.
    const firstH2 = body.findIndex((l) => l.startsWith("## "));
    expect(firstH2).toBeGreaterThan(0);
    for (const line of body.slice(firstH2).filter((l) => l.trim() !== "" && !l.startsWith("## "))) {
      expect(line).toMatch(/^- \[[^\]]+\]\(https?:\/\/[^)]+\)/);
    }
  });

  test("names the MCP endpoint before anything else", async () => {
    const text = await read("llms.txt");
    const firstH2 = text.indexOf("\n## ");
    expect(text.slice(0, firstH2)).toContain("https://glidecomp.com/mcp");
  });
});
