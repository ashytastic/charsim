import { describe, expect, it } from "vitest";
import { instructPrompt, modelSize, sentences } from "./horde";

describe("AI writer helpers", () => {
  it("reads a model's size from its name", () => {
    expect(modelSize("koboldcpp/gemma-4-31B-it-heretic")).toBe(31);
    expect(modelSize("Qwen/Qwen4-35B-A3B")).toBe(35);
    expect(modelSize("koboldcpp/L3-8B-Stheno-v3.2")).toBe(8);
    expect(modelSize("koboldcpp/gemma-3-270m-it-F16")).toBe(0);
    expect(modelSize("koboldcpp/debug-Gemma-4-E2B-it")).toBe(0);
    expect(modelSize("koboldcpp/Qwen3-Coder-Next")).toBe(0);
    expect(modelSize("Qwen/Qwen3.8-Flash-Next")).toBe(0);
  });
  it("keeps at most n sentences, on one line", () => {
    expect(sentences("You creep in.  The goblins\nsnore. Then a dwarf appears! More.", 2)).toBe("You creep in. The goblins snore.");
    expect(sentences("No full stop here", 2)).toBe("No full stop here");
    expect(sentences("\u201cRun!\u201d they cry. Done.", 1)).toBe("\u201cRun!\u201d");
  });
  it("builds an instruction prompt", () => {
    expect(instructPrompt("Role.", "Task.")).toBe("### Instruction:\nRole.\n\nTask.\n\n### Response:\n");
  });
});
