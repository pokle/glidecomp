/** Text read out of an uploaded file is one line, and no longer than a typed name. */
import { describe, expect, it } from "vitest";
import { parseIGC } from "@glidecomp/engine";
import { fileText, MAX_FILE_TEXT } from "../src/lib/file-text";
import { igcPilotNameOf } from "../src/track-upload";

describe("fileText", () => {
  it("leaves an ordinary name alone", () => {
    expect(fileText("Zoë O'Brien")).toBe("Zoë O'Brien");
  });

  it("answers null when there is nothing to show", () => {
    for (const v of [undefined, null, "", "   ", "\u0000\u0007"]) expect(fileText(v)).toBeNull();
  });

  it("cuts long text, and never through a character", () => {
    expect(fileText("x".repeat(100_000))).toHaveLength(MAX_FILE_TEXT);
    const gliders = fileText("🪂".repeat(500))!;
    expect(Array.from(gliders)).toEqual(Array(MAX_FILE_TEXT).fill("🪂"));
  });

  it("turns control characters into spaces", () => {
    expect(fileText("Jane\tSmith\u009b")).toBe("Jane Smith");
  });
});

describe("igcPilotNameOf", () => {
  const igc = (headers: string) => parseIGC(`AXCT001Test\r\nHFDTE010126\r\n${headers}`);

  it("cuts a long pilot header", () => {
    expect(igcPilotNameOf(igc(`HFPLTPILOT:${"x".repeat(5000)}\r\n`))).toHaveLength(MAX_FILE_TEXT);
  });

  it("falls back to the competition ID when the pilot header is blank", () => {
    expect(igcPilotNameOf(igc("HFPLTPILOT:\r\nHFCIDCOMPETITIONID:42\r\n"))).toBe("42");
  });
});
