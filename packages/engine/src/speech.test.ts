import { describe, expect, it } from "vitest";
import { nameWords, sentences, speechLines } from "./speech.ts";

// invented text, not from any book
const boxes = [
  "The lantern gutters. A tall elf named Mirelle Ashbough steps from the dark. \"Who goes there?\" she asks. \"Speak quickly.\"",
  "She lowers her bow. \"Then you are welcome,\" she says, \"for tonight.\"",
  "Behind you a gruff voice calls, “Oi! Wait for me!” It is old Tobb.",
];

describe("narration lines", () => {
  it("splits narration into sentences with offsets", () => {
    const s = sentences("One. Two two! Three?");
    expect(s.map((x) => x.text)).toEqual(["One.", "Two two!", "Three?"]);
    expect("One. Two two! Three?".slice(s[1].start, s[1].end)).toBe("Two two!");
  });
  it("gives quotes to the cast member named nearest, and keeps them for the next box", () => {
    const lines = speechLines(boxes, ["Mirelle Ashbough", "Tobb"]);
    const said = lines.filter((l) => l.speaker !== undefined).map((l) => [l.text, l.speaker]);
    expect(said).toEqual([
      ["Who goes there?", "Mirelle Ashbough"], ["Speak quickly.", "Mirelle Ashbough"],
      ["Then you are welcome,", "Mirelle Ashbough"], ["for tonight.", "Mirelle Ashbough"],
      ["Oi!", "Tobb"], ["Wait for me!", "Tobb"],
    ]);
    const narr = lines.filter((l) => l.speaker === undefined).map((l) => l.text);
    expect(narr).toContain("The lantern gutters.");
    expect(narr).toContain("she asks.");
    for (const l of lines) expect(boxes[l.box].slice(l.start, l.end)).toBe(l.text);
  });
  it("a speaker who names themself, names inside quotes, one speaker per paragraph", () => {
    const cast = ["Brannoc Ironfist", "Mirelle Ashbough", "Tobb"];
    const said = (t: string[]) => speechLines(t, cast).filter((l) => l.speaker !== undefined).map((l) => l.speaker);
    expect(said(["A dwarf stomps in. \"Brannoc Ironfist,\" he says. \"At your service.\""])).toEqual(["Brannoc Ironfist", "Brannoc Ironfist"]);
    expect(said(["\"I am Tobb.\""])).toEqual(["Tobb"]);
    expect(said(["Mirelle glares. \"Tobb is a fool,\" she says."])).toEqual(["Mirelle Ashbough"]);
    // no name in the box: the last speaker goes on
    expect(said(["Tobb waves.  \"Hello!\"", "\"Bye now.\""])).toEqual(["Tobb", "Tobb"]);
  });
  it("a quote with no cast member named goes to an unnamed character", () => {
    expect(speechLines(["A man shouts, \"Halt!\""]).find((l) => l.speaker !== undefined)?.speaker).toBe("");
    expect(nameWords("Sister Ilsa of the Vale")).toEqual(["Sister", "Ilsa", "Vale"]);
  });
});
