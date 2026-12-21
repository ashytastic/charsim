import { describe, expect, it } from "vitest";
import { Content } from "./content.ts";
import { emptyCharacter, type CharacterData } from "./character.ts";
import { derive } from "./derive.ts";
import { applyHpToCharacter } from "./hp.ts";
import { DEFAULT_SETTINGS } from "./settings.ts";
import { autoPick, hasContent, loadRows } from "./load-test-content.ts";

describe.skipIf(!hasContent)("a hit applied without the sheet open", () => {
  const content = hasContent ? new Content(loadRows(), DEFAULT_SETTINGS) : (null as never);
  const fighter = (play: Partial<CharacterData["play"]> = {}): CharacterData => {
    const ch = emptyCharacter();
    ch.race = { id: "human" }; ch.background = "soldier";
    ch.abilities = { method: "manual", base: { str: 16, dex: 14, con: 14, int: 8, wis: 12, cha: 10 } };
    ch.levels = [{ class: "fighter" }, { class: "fighter" }];
    autoPick(ch, content);
    ch.complete = true;
    ch.play = { ...ch.play, ...play };
    return ch;
  };
  const roll = (nat: number) => () => (nat - 1) / 20; // the d20 shows `nat`

  it("an attack that beats the AC deals its damage; one that doesn't misses", () => {
    const ch = fighter();
    const max = derive(ch, content).hp.max, ac = derive(ch, content).ac.value;
    const hit = applyHpToCharacter(ch, { kind: "damage", spell: "Goblin: Scimitar", parts: [{ amount: 5, type: "slashing" }], attack: { total: ac, crit: false } }, { content, rng: roll(10) });
    expect(hit.data.play.hp).toBe(max - 5);
    expect(hit.lines.map((l) => l.label)).toContain("Hit");
    const miss = applyHpToCharacter(ch, { kind: "damage", spell: "Goblin: Scimitar", parts: [{ amount: 5, type: "slashing" }], attack: { total: ac - 1, crit: false } }, { content, rng: roll(10) });
    expect(miss.data.play.hp ?? max).toBe(max);
    expect(miss.lines[0]!.label).toBe("Missed");
  });
  it("temporary hit points go first; a made save halves", () => {
    const ch = fighter({ tempHp: 3 });
    const max = derive(ch, content).hp.max;
    const r = applyHpToCharacter(ch, { kind: "damage", spell: "Breath", parts: [{ amount: 10, type: "fire" }], save: { ability: "dex", dc: 10, half: true } }, { content, rng: roll(20) });
    expect(r.data.play.tempHp).toBe(0);
    expect(r.data.play.hp).toBe(max - 2); // 5 after the save, 3 of them from temporary hit points
  });
  it("dropping to 0 starts death saves; healing brings them back up and resets them", () => {
    const ch = fighter({ hp: 4 });
    const down = applyHpToCharacter(ch, { kind: "damage", spell: "Club", parts: [{ amount: 6, type: "bludgeoning" }] }, { content, rng: roll(10) });
    expect(down.data.play.hp).toBe(0);
    expect(down.lines.some((l) => l.label === "Down")).toBe(true);
    const again = applyHpToCharacter(down.data, { kind: "damage", spell: "Club", parts: [{ amount: 2, type: "bludgeoning" }] }, { content, rng: roll(10) });
    expect(again.data.play.deathSaves?.fail).toBe(1);
    const up = applyHpToCharacter(again.data, { kind: "healing", spell: "Potion", parts: [{ amount: 7 }] }, { content, rng: roll(10) });
    expect(up.data.play.hp).toBe(7);
    expect(up.data.play.deathSaves).toEqual({ ok: 0, fail: 0 });
  });
  it("a failed concentration save ends the spell and reports the cast as ended", () => {
    const cast = { uid: "c1", name: "Bless", targets: ["x"], summary: "", concentration: true };
    const ch = fighter({ concentration: "Bless", cast: [cast] });
    const r = applyHpToCharacter(ch, { kind: "damage", spell: "Arrow", parts: [{ amount: 4, type: "piercing" }] }, { content, rng: roll(1) });
    expect(r.data.play.concentration).toBeUndefined();
    expect(r.ended.map((c) => c.uid)).toEqual(["c1"]);
  });
});
