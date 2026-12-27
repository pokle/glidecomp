/**
 * The page reads a tracklog the same whether the worker sent one gzip layer
 * (since 2026-12), two (before), or fetch() left one in place.
 */
import { describe, expect, it } from "vitest";
import { gunzipBytes, gunzipResponse } from "./gunzip";

const IGC = "AXCT001Test\r\nHFDTE050126\r\nB0100000000000N00000000EA0100001000\r\n";

async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Response(bytes as BodyInit).body!.pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const plain = new TextEncoder().encode(IGC);

describe("gunzipBytes", () => {
  it("returns plain text as it is", async () => {
    expect(await gunzipBytes(plain)).toBe(IGC);
  });

  it("takes off one layer", async () => {
    expect(await gunzipBytes(await gzip(plain))).toBe(IGC);
  });

  it("takes off two layers, as the worker sent before 2026-12", async () => {
    expect(await gunzipBytes(await gzip(await gzip(plain)))).toBe(IGC);
  });

  it("stops after two layers", async () => {
    const three = await gzip(await gzip(await gzip(plain)));
    const out = await gunzipBytes(three);
    expect(out).not.toBe(IGC);
  });
});

describe("gunzipResponse", () => {
  it("ignores a Content-Encoding header fetch() already acted on", async () => {
    // fetch() decoded the body but the header is still visible to the page.
    const res = new Response(plain as BodyInit, { headers: { "Content-Encoding": "gzip" } });
    expect(await gunzipResponse(res)).toBe(IGC);
  });

  it("decodes a body that is still gzipped, with or without the header", async () => {
    expect(await gunzipResponse(new Response((await gzip(plain)) as BodyInit))).toBe(IGC);
  });
});
