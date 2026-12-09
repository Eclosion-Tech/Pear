import { describe, expect, it } from "vitest";
import { narrationPassages, spokenText } from "./text";

describe("narration", () => {
  const script =
    "Good morning. [1][2]\n[Music fades]\nMore from [Burlington](https://example.com).\n## Sources\n1. Reference";
  it("reads the broadcast copy up to the source list", () => {
    expect(spokenText(script, true)).toBe(
      "Good morning.\nMore from Burlington.",
    );
  });
  it("preserves citations and source sections on ordinary pages", () => {
    expect(spokenText(script)).toContain("Sources\n1. Reference");
    expect(spokenText("I checked the sources today. [3]", true)).toBe(
      "I checked the sources today.",
    );
  });
  it("streams long scripts in bounded passages without losing words", () => {
    const text = "A short sentence. ".repeat(170);
    const chunks = [...narrationPassages(text)];
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((chunk) => chunk.length <= 1200)).toBe(true);
    expect(chunks.join(" ")).toBe(text.trim());
    expect([...narrationPassages("")]).toEqual([]);
  });
});
