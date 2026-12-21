import type { Ability, Class, Effect, Feat, Item, Skill, SourceRef, Spell, Subclass } from "@cs/schema";
import { evaluateFormula, type FormulaScope } from "@cs/schema/formula";
import { classLevels, type CharacterData } from "./character.ts";
import { carriedWeight, magicItemView, type Content } from "./content.ts";
import {
  ABILITY_NAMES, FULL_CASTER_SLOTS, PACT_SLOTS, PICKABLE_LANGUAGES, POINT_BUY_BUDGET, POINT_BUY_COST, STANDARD_ARRAY,
  modifier, multiclassCasterLevel, proficiencyBonus, singleClassCasterLevel, titleCase, type Progression,
} from "./rules.ts";

export const ABILITIES: Ability[] = ["str", "dex", "con", "int", "wis", "cha"];
export const SKILL_ABILITY: Record<Skill, Ability> = {
  acrobatics: "dex", "animal-handling": "wis", arcana: "int", athletics: "str", deception: "cha", history: "int",
  insight: "wis", intimidation: "cha", investigation: "int", medicine: "wis", nature: "int", perception: "wis",
  performance: "cha", persuasion: "cha", religion: "int", "sleight-of-hand": "dex", stealth: "dex", survival: "wis",
};
export const SKILLS = Object.keys(SKILL_ABILITY) as Skill[];

// ------------------------------------------------------------------ output types

export type ChoiceKind = "ability" | "proficiency" | "expertise" | "spell" | "option" | "feat" | "asi" | "choice" | "custom-origin" | "origin-swap";
export type ChoiceOption = { id: string; name: string; disabled?: boolean; hint?: string };
export type ChoiceSlot = {
  key: string;
  kind: ChoiceKind;
  /** What is being chosen ("Skill proficiencies", "Fighting Style"). */
  title: string;
  /** Where it comes from ("Fighter 1", "Dwarf", "Feat: Skilled"). */
  origin: string;
  count: number;
  selected: string[];
  options: ChoiceOption[];
  /** Character level at which the choice was gained. */
  level: number;
  /** asi: two ability picks (same one twice = +2), or one "feat:<id>". */
  allowFeat?: boolean;
  /** For proficiency choices: the category (skill, tool, language…). */
  category?: string;
  /** origin-swap: the racial proficiency or language this slot may replace (selected = it, when kept). */
  swapOf?: string;
};

export type FeatureView = { key: string; id: string; name: string; text: string; source: SourceRef; origin: string; level: number };
export type ResourceView = { id: string; name: string; uses: number; recharge: string; die?: string; origin: string };
export type ActionView = { id: string; name: string; activation: string; text: string; origin: string };
export type InnateSpell = { spell: string; origin: string; usage: string; ability?: string; recharge?: string; castLevel?: number };
export type Caster = {
  id: string; name: string; classId: string; ability: Ability; dc: number; attack: number;
  preparation: "prepared" | "known" | "spellbook";
  cantrips: number; known?: number; prepared?: number; spellbookMin?: number; maxSpellLevel: number;
  lists: string[]; extraSpells: string[]; ritual: string; progression: Progression; classLevel: number;
};
/** magical: a magic weapon (monsters' resistance to nonmagical attacks doesn't apply). */
export type Attack = { uid: string; name: string; bonus: number; damage: string; type?: string; notes: string[]; custom?: boolean; magical?: boolean };

export type Derived = {
  level: number;
  prof: number;
  classes: { id: string; name: string; level: number; hitDie: number; subclass?: { id: string; name: string } }[];
  race?: { id: string; name: string; subrace?: string; size: string };
  background?: { id: string; name: string };
  /** check = ability check bonus (modifier + half proficiency + check bonuses). */
  abilities: Record<Ability, { score: number; mod: number; check: number; save: number; saveProf: boolean; base: number; bonus: number }>;
  skills: Record<Skill, { bonus: number; prof: 0 | 0.5 | 1 | 2 }>;
  passive: { perception: number; investigation: number; insight: number };
  hp: { max: number; perLevel: number[]; hitDice: Record<string, number> };
  ac: { value: number; formula: string };
  initiative: number;
  speed: Record<string, number>;
  senses: Record<string, number>;
  proficiencies: { armor: string[]; weapons: string[]; tools: string[]; languages: string[]; skills: string[]; saves: Ability[] };
  defenses: { resistances: string[]; immunities: string[]; vulnerabilities: string[]; conditionImmunities: string[] };
  advantages: string[];
  notes: { text: string; origin: string }[];
  conditional: { text: string; origin: string }[];
  features: FeatureView[];
  resources: ResourceView[];
  actions: ActionView[];
  casters: Caster[];
  slots: number[];
  pact?: { slots: number; level: number };
  innateSpells: InnateSpell[];
  attacks: Attack[];
  extraAttack: number;
  critMin: number;
  feats: string[];
  choices: ChoiceSlot[];
  /** Carried weight (lb.) against carrying capacity, and the campaign's encumbrance rule applied to speed. */
  encumbrance: { carried: number; capacity: number; status: "ok" | "encumbered" | "heavily-encumbered" | "over-capacity"; rule: "none" | "standard" | "variant" };
  /** Why walking speed is lower than usual (exhaustion, grappled, encumbered…). */
  speedReasons: string[];
  /** Things the player still has to do, or that break the rules. */
  issues: string[];
  pointBuySpent: number;
};

// ------------------------------------------------------------------ helpers

type Ctx = { classId?: string; classLevel: number; charLevel: number; origin: string; gainedAt: number };

function amount(a: unknown, ctx: Ctx, scope: FormulaScope, byClass: boolean): number {
  if (typeof a === "number") return a;
  if (typeof a === "string") { try { return Math.floor(evaluateFormula(a, { ...scope, classLevel: ctx.classLevel })); } catch { return 0; } }
  if (a && typeof a === "object" && "byLevel" in a) {
    const arr = (a as { byLevel: (number | null)[] }).byLevel;
    return arr[(byClass ? ctx.classLevel : ctx.charLevel) - 1] ?? 0;
  }
  return 0;
}
function byLevelText(a: unknown, ctx: Ctx, byClass: boolean): string | undefined {
  if (typeof a === "string") return a;
  if (a && typeof a === "object" && "byLevel" in a) return (a as { byLevel: (string | null)[] }).byLevel[(byClass ? ctx.classLevel : ctx.charLevel) - 1] ?? undefined;
  return undefined;
}
const uniq = <T,>(a: T[]) => [...new Set(a)];

/** Very small condition reader for armor-dependent bonuses; anything else stays conditional. */
function armorCondition(cond: string | undefined, armor: Item | undefined, shield: boolean): boolean | undefined {
  if (!cond) return true;
  const c = cond.toLowerCase().trim();
  if (c === "wearing armor") return !!armor;
  if (c === "wearing heavy armor") return armor?.armor?.type === "heavy";
  if (c === "not wearing heavy armor") return armor?.armor?.type !== "heavy";
  if (/^(not wearing (any )?armor|no armor)( (or|and) (not )?(wielding|using) a shield)?$/.test(c)) return !armor && (!/shield/.test(c) || !shield);
  return undefined;
}

// ------------------------------------------------------------------ main

export function derive(ch: CharacterData, content: Content): Derived {
  const settings = content.settings;
  const charLevel = Math.max(1, ch.levels.length);
  const prof = proficiencyBonus(charLevel);
  const levelsByClass = classLevels(ch);
  const issues: string[] = [];
  const choices: ChoiceSlot[] = [];
  const features: FeatureView[] = [];
  const pending: { e: Effect; key: string; ctx: Ctx }[] = [];
  const featsTaken: string[] = [];
  const listAdds: Record<string, string[]> = {};
  const knownFromSecrets: Record<string, number> = {};
  const optionalTaken = new Set(ch.optionalFeatures);

  // character level at which the n-th level of a class was taken
  const gainedAt = (cid: string, classLevel: number) => {
    let n = 0;
    for (let i = 0; i < ch.levels.length; i++) if (ch.levels[i]!.class === cid && ++n === classLevel) return i + 1;
    return charLevel;
  };

  const sel = (key: string) => ch.choices[key] ?? [];
  const slot = (s: Omit<ChoiceSlot, "selected" | "options"> & { options?: ChoiceOption[] }) => {
    const c: ChoiceSlot = { ...s, options: s.options ?? [], selected: sel(s.key).slice(0, s.kind === "asi" ? 2 : s.count) };
    choices.push(c);
    return c.selected;
  };

  /**
   * Customizing Your Origin (TCE p. 7-8): each racial language may become another from the list, and each racial
   * proficiency another per the Proficiency Swaps table. A slot per proficiency, kept unless the player picks another;
   * the effect keeps its index (so the keys of choices after it stay put) and the replacements are added after it.
   */
  const swapOrigin = (effects: Effect[], parentKey: string, origin: string): Effect[] => {
    const extra: Effect[] = [];
    const out = effects.map((e, i): Effect => {
      if (e.type !== "proficiency" || !SWAPPABLE.has(e.category)) return e;
      const kept: string[] = [];
      for (const id of e.ids) {
        const key = `swap:${parentKey}#${i}:${id}`;
        const pick = sel(key)[0];
        choices.push({ key, kind: "origin-swap", title: `${profName(e.category, id, content)} (${e.category})`, origin: `${origin} · Customizing Your Origin`, count: 1, level: 1, category: e.category, swapOf: id, options: [], selected: [pick ?? id] });
        if (!pick || pick === id) kept.push(id);
        else extra.push({ type: "proficiency", category: swapCategory(pick, content), ids: [pick] });
      }
      return { ...e, ids: kept };
    });
    return [...out, ...extra];
  };

  // ---------------- walk effects (structure only; numbers are evaluated after ability scores are known)
  const provisional: FormulaScope = { level: charLevel, classLevel: 1, prof, mod: Object.fromEntries(ABILITIES.map((a) => [a, modifier(ch.abilities.base[a])])), score: { ...ch.abilities.base }, col: {} };

  const walk = (effects: Effect[], parentKey: string, ctx: Ctx) => {
    effects.forEach((e, i) => {
      const key = `${parentKey}#${i}`;
      pending.push({ e, key, ctx });
      switch (e.type) {
        case "ability-bonus-choice":
          slot({ key, kind: "ability", title: `Ability score increase (+${e.bonus})`, origin: ctx.origin, count: e.choose, level: ctx.gainedAt });
          break;
        case "proficiency-choice":
          slot({ key, kind: "proficiency", category: e.category, title: `${titleCase(e.category === "skill-or-tool" ? "skill or tool" : e.category)} proficienc${e.choose > 1 ? "ies" : "y"}`, origin: ctx.origin, count: e.choose, level: ctx.gainedAt });
          break;
        case "expertise":
          slot({ key, kind: "expertise", title: "Expertise", origin: ctx.origin, count: e.choose, level: ctx.gainedAt });
          break;
        case "spell-choice":
          // A class's own spellbook/known spells are chosen on the Spells step (Caster), not as a separate choice.
          if (ctx.classId && e.usage === "spellbook") break;
          // Magical Secrets: the picks are part of the class's Spells Known (PHB p. 54).
          if (ctx.classId && e.usage === "known" && e.level === "any-castable") knownFromSecrets[ctx.classId] = (knownFromSecrets[ctx.classId] ?? 0) + e.choose;
          slot({ key, kind: "spell", title: e.level === 0 ? "Cantrip" : "Spell", origin: ctx.origin, count: e.choose, level: ctx.gainedAt });
          break;
        case "spell-list-add":
          if (ctx.classId) (listAdds[ctx.classId] ??= []).push(...e.spells);
          break;
        case "feat-choice": {
          const picked = slot({ key, kind: "feat", title: "Feat", origin: ctx.origin, count: e.count, level: ctx.gainedAt });
          for (const f of picked) takeFeat(f, `${key}/${f}`, ctx);
          break;
        }
        case "option-pick": {
          const n = amount(e.count, ctx, provisional, !!ctx.classId);
          if (n <= 0) break;
          const picked = slot({ key, kind: "option", title: titleCase(e.category), origin: ctx.origin, count: n, level: ctx.gainedAt });
          for (const id of picked) {
            const o = content.optionalFeatures.get(id);
            if (!o) continue;
            features.push({ key: `${key}/${id}`, id, name: o.name, text: o.text, source: o.source, origin: ctx.origin, level: ctx.gainedAt });
            walk(o.effects, `${key}/${id}`, { ...ctx, origin: `${ctx.origin} · ${o.name}` });
          }
          break;
        }
        case "choice": {
          const picked = slot({ key, kind: "choice", title: e.name, origin: ctx.origin, count: e.choose, level: ctx.gainedAt, options: e.options.map((o) => ({ id: o.id, name: o.name, hint: o.text })) });
          for (const id of picked) {
            const o = e.options.find((x) => x.id === id);
            if (o) walk(o.effects, `${key}/${id}`, { ...ctx, origin: `${ctx.origin} · ${o.name}` });
          }
          break;
        }
      }
    });
  };

  const takeFeat = (id: string, key: string, ctx: Ctx) => {
    const f = content.feats.get(id);
    if (!f) return;
    featsTaken.push(id);
    const fctx = { ...ctx, classId: undefined, classLevel: charLevel, origin: `Feat: ${f.name}` };
    features.push({ key, id, name: f.name, text: f.text, source: f.source, origin: fctx.origin, level: ctx.gainedAt });
    walk(f.effects, key, fctx);
  };

  // ---------------- race
  const race = ch.race.id ? content.races.get(ch.race.id) : undefined;
  const subrace = ch.race.subrace ? content.subraces.get(ch.race.subrace) : undefined;
  const customOrigin = settings.customOrigin && !!ch.race.customOrigin;
  const racialFixed: { ability: Ability; bonus: number }[] = [];
  if (!race) issues.push("Choose a race.");
  else {
    if (race.subraceRequired && !subrace) issues.push(`Choose a ${race.name} subrace.`);
    const replaced = new Set(subrace?.replacesTraits ?? []);
    const traits = [...race.traits.filter((t) => !replaced.has(t.id)).map((t) => ({ t, origin: race.name })), ...(subrace?.traits ?? []).map((t) => ({ t, origin: subrace!.name }))];
    for (const { t, origin } of traits) {
      if ((t.level ?? 1) > charLevel) continue;
      const ctx: Ctx = { classLevel: charLevel, charLevel, origin, gainedAt: t.level ?? 1 };
      features.push({ key: t.id, id: t.id, name: t.name, text: t.text, source: t.source, origin, level: t.level ?? 1 });
      let effects = customOrigin ? t.effects.filter((e) => e.type !== "ability-bonus") : t.effects;
      if (customOrigin) for (const e of t.effects) if (e.type === "ability-bonus") racialFixed.push({ ability: e.ability, bonus: e.bonus });
      if (customOrigin) effects = swapOrigin(effects, t.id, origin);
      walk(effects, t.id, ctx);
    }
    if (customOrigin && racialFixed.length) {
      slot({ key: "custom-origin", kind: "custom-origin", title: `Reassign racial increases (${racialFixed.map((r) => "+" + r.bonus).join(", ")})`, origin: "Customizing Your Origin", count: racialFixed.length, level: 1 });
    }
  }

  // ---------------- background
  const background = ch.background ? content.backgrounds.get(ch.background) : undefined;
  if (!background) issues.push("Choose a background.");
  else {
    const ctx: Ctx = { classLevel: charLevel, charLevel, origin: background.name, gainedAt: 1 };
    walk(background.grants, `bg:${background.id}`, ctx);
    features.push({ key: background.feature.id, id: background.feature.id, name: background.feature.name, text: background.feature.text, source: background.feature.source, origin: background.name, level: 1 });
    walk(background.feature.effects, background.feature.id, ctx);
  }

  // ---------------- classes
  const classOrder = uniq(ch.levels.map((l) => l.class));
  if (classOrder.length === 0) issues.push("Choose a class.");
  const classViews: Derived["classes"] = [];
  const classTables: Record<string, Record<string, number>> = {};
  classOrder.forEach((cid, idx) => {
    const cls = content.classes.get(cid);
    if (!cls) { issues.push(`Class "${cid}" is not available in this campaign.`); return; }
    const lvl = levelsByClass[cid]!;
    const sub = ch.subclasses[cid] ? content.subclasses.get(ch.subclasses[cid]!) : undefined;
    classViews.push({ id: cid, name: cls.name, level: lvl, hitDie: cls.hitDie, subclass: sub && { id: sub.id, name: sub.name } });
    classTables[cid] = Object.fromEntries(Object.entries(cls.levels[lvl - 1]?.columns ?? {}).filter(([, v]) => typeof v === "number")) as Record<string, number>;
    if (lvl >= cls.subclassLevel && !sub) issues.push(`Choose a ${cls.subclassTitle} for ${cls.name}.`);
    const origin = (l: number) => `${cls.name} ${l}`;

    // starting / multiclass proficiencies
    walk(idx === 0 ? cls.proficiencies : cls.multiclass.proficiencies, `class:${cid}:${idx === 0 ? "start" : "multi"}`, { classId: cid, classLevel: lvl, charLevel, origin: origin(1), gainedAt: gainedAt(cid, 1) });

    const ocf = content.optionalClassFeatures(cid);
    const replacedByOcf = new Set(ocf.filter((f) => optionalTaken.has(f.id) && f.replaces).map((f) => f.replaces!));
    const classFeatures = [...cls.features.filter((f) => !replacedByOcf.has(f.id)), ...ocf.filter((f) => optionalTaken.has(f.id))];
    for (const f of classFeatures) {
      const fl = f.level ?? 1;
      if (fl > lvl) continue;
      const ctx: Ctx = { classId: cid, classLevel: lvl, charLevel, origin: origin(fl), gainedAt: gainedAt(cid, fl) };
      features.push({ key: f.id, id: f.id, name: f.name, text: f.text, source: f.source, origin: cls.name, level: ctx.gainedAt });
      walk(f.effects.filter((e) => e.type !== "asi"), f.id, ctx);
    }
    if (sub) for (const f of sub.features) {
      const fl = f.level ?? cls.subclassLevel;
      if (fl > lvl) continue;
      const ctx: Ctx = { classId: cid, classLevel: lvl, charLevel, origin: `${sub.name} ${fl}`, gainedAt: gainedAt(cid, fl) };
      features.push({ key: f.id, id: f.id, name: f.name, text: f.text, source: f.source, origin: sub.name, level: ctx.gainedAt });
      walk(f.effects.filter((e) => e.type !== "asi"), f.id, ctx);
    }
    // Ability Score Improvements
    for (let l = 1; l <= lvl; l++) {
      if (!cls.levels[l - 1]?.features.includes("asi")) continue;
      const key = `asi:${cid}:${l}`;
      const ctx: Ctx = { classId: cid, classLevel: lvl, charLevel, origin: `${cls.name} ${l}`, gainedAt: gainedAt(cid, l) };
      const picked = slot({ key, kind: "asi", title: settings.feats ? "Ability Score Improvement or feat" : "Ability Score Improvement", origin: ctx.origin, count: 2, level: ctx.gainedAt, allowFeat: settings.feats });
      const feat = picked.find((p) => p.startsWith("feat:"));
      if (feat) takeFeat(feat.slice(5), `${key}/${feat.slice(5)}`, ctx);
    }
  });

  // ---------------- active buffs and debuffs from the living sheet (spells cast on the character, custom effects)
  for (const b of ch.play?.effects ?? []) walk(b.effects, `buff:${b.uid}`, { classLevel: 1, charLevel, origin: b.name, gainedAt: charLevel });

  // ---------------- magic items: effects apply while worn/wielded, and attuned when the item needs it (DMG p. 136–138)
  const magicBonus = new Map<string, { attackDamage?: number; ac?: number; spellAttackDc?: number }>();
  let attunedCount = 0;
  for (const inv of ch.inventory) {
    const mv = magicItemView(content, inv);
    if (!mv) continue;
    if (inv.attuned && mv.attunement) attunedCount++;
    if (mv.attunement && !inv.attuned) continue;
    if (mv.bonus) magicBonus.set(inv.uid, mv.bonus);
    if (inv.equipped) walk(mv.effects, `item:${inv.uid}`, { classLevel: 1, charLevel, origin: mv.name, gainedAt: charLevel });
  }
  if (attunedCount > 3) issues.push(`Attuned to ${attunedCount} magic items: the limit is 3.`);

  // ---------------- ability scores
  const base = { ...ch.abilities.base };
  const bonus: Record<Ability, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  const max: Record<Ability, number> = { str: 20, dex: 20, con: 20, int: 20, wis: 20, cha: 20 };
  /** "Your Strength score is 19 while you wear these" (Gauntlets of Ogre Power): no effect if it's already higher. */
  const setTo: Partial<Record<Ability, number>> = {};
  for (const { e, key } of pending) {
    if (e.type === "ability-bonus") bonus[e.ability] += e.bonus;
    else if (e.type === "ability-bonus-choice") {
      for (const a of sel(key).slice(0, e.choose)) if (ABILITIES.includes(a as Ability)) bonus[a as Ability] += e.bonus;
    } else if (e.type === "ability-max") max[e.ability] = Math.max(max[e.ability], e.max);
    else if (e.type === "ability-set") setTo[e.ability] = Math.max(setTo[e.ability] ?? 0, e.value);
  }
  if (customOrigin) sel("custom-origin").forEach((a, i) => { if (racialFixed[i] && ABILITIES.includes(a as Ability)) bonus[a as Ability] += racialFixed[i]!.bonus; });
  for (const c of choices) if (c.kind === "asi" && !c.selected.some((s) => s.startsWith("feat:"))) for (const a of c.selected) if (ABILITIES.includes(a as Ability)) bonus[a as Ability] += 1;
  const score = Object.fromEntries(ABILITIES.map((a) => [a, Math.max(setTo[a] ?? 0, Math.min(max[a], base[a] + bonus[a]))])) as Record<Ability, number>;
  const mod = Object.fromEntries(ABILITIES.map((a) => [a, modifier(score[a])])) as Record<Ability, number>;
  const scope = (ctx?: Ctx): FormulaScope => ({ level: charLevel, classLevel: ctx?.classLevel ?? charLevel, prof, mod, score, col: (ctx?.classId && classTables[ctx.classId]) || {} });

  // ability generation checks
  let pointBuySpent = 0;
  if (ch.abilities.method === "point-buy") {
    for (const a of ABILITIES) {
      const c = POINT_BUY_COST[base[a]];
      if (c === undefined) issues.push(`Point buy: ${ABILITY_NAMES[a]} must be between 8 and 15.`);
      else pointBuySpent += c;
    }
    if (pointBuySpent > POINT_BUY_BUDGET) issues.push(`Point buy: ${pointBuySpent} of ${POINT_BUY_BUDGET} points spent.`);
    else if (pointBuySpent < POINT_BUY_BUDGET) issues.push(`Point buy: ${POINT_BUY_BUDGET - pointBuySpent} points left to spend.`);
  } else if (ch.abilities.method === "standard-array") {
    const used = ABILITIES.map((a) => base[a]).sort((x, y) => y - x);
    if (used.join() !== [...STANDARD_ARRAY].join()) issues.push("Standard array: assign 15, 14, 13, 12, 10 and 8 once each.");
  }
  if (!settings.abilityMethods.includes(ch.abilities.method)) issues.push("This campaign doesn't allow that ability score method.");

  // ---------------- proficiencies
  const profs = { armor: new Set<string>(), weapon: new Set<string>(), tool: new Set<string>(), language: new Set<string>(), skill: new Set<string>(), save: new Set<string>() };
  const addProf = (cat: string, id: string) => {
    if (cat === "skill-or-tool") (SKILLS as string[]).includes(id) ? profs.skill.add(id) : profs.tool.add(id);
    else profs[cat as keyof typeof profs]?.add(id);
  };
  const expertise = new Set<string>();
  const half: { appliesTo: string; roundUp: boolean }[] = [];
  for (const { e, key } of pending) {
    if (e.type === "proficiency") e.ids.forEach((id) => addProf(e.category, id));
    else if (e.type === "proficiency-choice") sel(key).slice(0, e.choose).forEach((id) => addProf(e.category, id));
    else if (e.type === "half-proficiency") half.push(e);
  }
  for (const { e, key } of pending) if (e.type === "expertise") sel(key).slice(0, e.choose).forEach((id) => expertise.add(id));
  // only the first class grants saving throws
  const firstClass = content.classes.get(classOrder[0] ?? "");
  if (firstClass) firstClass.savingThrows.forEach((s) => profs.save.add(s));

  const abilities = Object.fromEntries(ABILITIES.map((a) => {
    const saveProf = profs.save.has(a);
    return [a, { score: score[a], mod: mod[a], check: mod[a], save: mod[a] + (saveProf ? prof : 0), saveProf, base: base[a], bonus: bonus[a] }];
  })) as Derived["abilities"];

  const halfFor = (ab: Ability) => {
    let best = 0;
    for (const h of half) {
      if (h.appliesTo === "ability-checks" || (h.appliesTo === "str-dex-con-checks" && ["str", "dex", "con"].includes(ab))) {
        best = Math.max(best, h.roundUp ? Math.ceil(prof / 2) : Math.floor(prof / 2));
      }
    }
    return best;
  };
  const skills = Object.fromEntries(SKILLS.map((s) => {
    const ab = SKILL_ABILITY[s];
    const level: 0 | 0.5 | 1 | 2 = expertise.has(s) && profs.skill.has(s) ? 2 : profs.skill.has(s) ? 1 : halfFor(ab) ? 0.5 : 0;
    const b = mod[ab] + (level === 2 ? 2 * prof : level === 1 ? prof : level === 0.5 ? halfFor(ab) : 0);
    return [s, { bonus: b, prof: level }];
  })) as Derived["skills"];

  // ---------------- equipment-dependent: armor, shield
  const equipped = ch.inventory.filter((i) => i.equipped && i.item).map((i) => ({ inv: i, item: content.items.get(i.item!) })).filter((x) => x.item);
  const armorInv = equipped.find((x) => x.item!.armor), shieldInv = equipped.find((x) => x.item!.shield);
  const armor = armorInv?.item;
  const shield = shieldInv?.item;
  const magicAc = (magicBonus.get(armorInv?.inv.uid ?? "")?.ac ?? 0) + (magicBonus.get(shieldInv?.inv.uid ?? "")?.ac ?? 0);
  const magicSpell = Math.max(0, ...ch.inventory.filter((i) => i.equipped).map((i) => magicBonus.get(i.uid)?.spellAttackDc ?? 0));

  // ---------------- collect simple effects
  const notes: Derived["notes"] = [], conditional: Derived["conditional"] = [], advantages: string[] = [];
  const res = new Set<string>(), imm = new Set<string>(), vul = new Set<string>(), cimm = new Set<string>();
  const senses: Record<string, number> = {};
  const senseBonus: Record<string, number> = {};
  const speed: Record<string, number> = { walk: race?.speed ?? 30 };
  const speedSets: { mode: string; value: unknown; ctx: Ctx }[] = [];
  const speedBonus: { mode: string; value: number }[] = [];
  let ignoreHeavy = false, extraAttack = 1, critMin = 20;
  let hpBonus = 0;
  const acBases: { formula: string; requires: string; origin: string }[] = [];
  let acBonus = 0, acMin = 0, speedFactor = 1;
  const bonuses: Record<string, number> = {};
  const resources: ResourceView[] = [];
  const actions: ActionView[] = [];
  const innate: InnateSpell[] = [];
  const featureText = new Map(features.map((f) => [f.key, f.text]));

  for (const { e, key, ctx } of pending) {
    const sc = scope(ctx);
    switch (e.type) {
      case "speed": {
        const applies = armorCondition(e.condition, armor, !!shield);
        if (applies === undefined) { conditional.push({ text: `${titleCase(e.mode)} speed ${e.kind === "bonus" ? "+" : ""}${typeof e.value === "number" ? e.value + " ft." : "equal to walking speed"} (${e.condition})`, origin: ctx.origin }); break; }
        if (!applies) break;
        if (e.kind === "bonus") speedBonus.push({ mode: e.mode, value: amount(e.value, ctx, sc, !!ctx.classId) });
        else speedSets.push({ mode: e.mode, value: e.value, ctx });
        break;
      }
      case "ignore-heavy-armor-speed-penalty": ignoreHeavy = true; break;
      case "sense":
        if (e.kind === "bonus") senseBonus[e.sense] = (senseBonus[e.sense] ?? 0) + e.range;
        else senses[e.sense] = Math.max(senses[e.sense] ?? 0, e.range);
        break;
      case "resistance": case "immunity": case "vulnerability": {
        const set = e.type === "resistance" ? res : e.type === "immunity" ? imm : vul;
        if (e.condition) conditional.push({ text: `${titleCase(e.type)} to ${e.damage.join(", ")} (${e.condition})`, origin: ctx.origin });
        else e.damage.forEach((d) => set.add(d));
        break;
      }
      case "condition-immunity": e.conditions.forEach((c) => cimm.add(c)); break;
      case "advantage": advantages.push(e.on); break;
      case "disadvantage": advantages.push(`Disadvantage: ${e.on}`); break;
      case "hp-bonus": hpBonus += e.value * (e.per === "flat" ? 1 : e.per === "level" ? charLevel : ctx.classLevel); break;
      case "ac-base": acBases.push({ formula: e.formula, requires: e.requires, origin: ctx.origin }); break;
      case "ac-bonus": {
        const applies = armorCondition(e.condition, armor, !!shield);
        if (applies) acBonus += e.value;
        else if (applies === undefined) conditional.push({ text: `+${e.value} AC (${e.condition})`, origin: ctx.origin });
        break;
      }
      case "ac-min": acMin = Math.max(acMin, e.value); break;
      case "speed-multiplier": speedFactor *= e.factor; break;
      case "bonus": {
        const v = amount(e.value, ctx, sc, !!ctx.classId);
        if (e.condition) conditional.push({ text: `+${v} ${e.target.replace(/-/g, " ")} (${e.condition})`, origin: ctx.origin });
        else {
          const k = e.ability ? `${e.target}:${e.ability}` : e.target;
          bonuses[k] = (bonuses[k] ?? 0) + v;
        }
        break;
      }
      case "extra-attack": extraAttack = Math.max(extraAttack, e.attacks); break;
      case "crit-range": critMin = Math.min(critMin, e.min); break;
      case "resource": {
        const uses = amount(e.uses, ctx, sc, !!ctx.classId);
        if (uses > 0) resources.push({ id: e.id, name: e.name, uses, recharge: e.recharge, die: e.die ? byLevelText(e.die, ctx, !!ctx.classId) : undefined, origin: ctx.origin });
        break;
      }
      case "action":
        actions.push({ id: e.id, name: e.name, activation: e.activation, text: featureText.get(key.split("#")[0]!) ?? "", origin: ctx.origin });
        break;
      case "spell": {
        const need = e.minLevel ?? 1;
        if ((ctx.classId ? ctx.classLevel : charLevel) < need) break;
        innate.push({ spell: e.spell, origin: ctx.origin, usage: e.usage, ability: e.ability, recharge: e.recharge, castLevel: e.castLevel });
        break;
      }
      case "spell-choice":
        for (const id of sel(key).slice(0, e.choose)) innate.push({ spell: id, origin: ctx.origin, usage: e.usage, ability: e.ability, recharge: e.recharge });
        break;
      case "note": notes.push({ text: e.text, origin: ctx.origin }); break;
    }
  }
  for (const r of resources) for (const { e } of pending) if (e.type === "resource-recharge" && e.resource === r.id) r.recharge = e.recharge;

  // flat save and ability-check bonuses (all abilities or one: Bless-like dice are rolled by the sheet, not here)
  for (const a of ABILITIES) {
    abilities[a].save += (bonuses.save ?? 0) + (bonuses[`save:${a}`] ?? 0);
    abilities[a].check = mod[a] + halfFor(a) + (bonuses["ability-check"] ?? 0) + (bonuses[`ability-check:${a}`] ?? 0);
  }
  for (const s of SKILLS) skills[s].bonus += (bonuses["ability-check"] ?? 0) + (bonuses[`ability-check:${SKILL_ABILITY[s]}`] ?? 0);

  for (const s of speedSets) {
    const v = s.value === "walk" ? speed.walk! : amount(s.value, s.ctx, scope(s.ctx), !!s.ctx.classId);
    if (s.mode === "walk") speed.walk = Math.max(speed.walk!, v);
    else speed[s.mode] = Math.max(speed[s.mode] ?? 0, v);
  }
  for (const b of speedBonus) speed[b.mode] = (speed[b.mode] ?? 0) + b.value;
  if (armor?.armor?.strength && score.str < armor.armor.strength && !ignoreHeavy) speed.walk = Math.max(0, speed.walk! - 10);
  if (speedFactor !== 1) for (const k of Object.keys(speed)) speed[k] = Math.floor(speed[k]! * speedFactor);
  for (const [s, v] of Object.entries(senseBonus)) senses[s] = (senses[s] ?? 0) + v;

  // ---------------- carrying capacity (PHB p. 176): Strength × 15, doubled per size above Medium, halved for Tiny;
  // Powerful Build counts one size larger. Variant encumbrance: over 5 × Str −10 ft., over 10 × Str −20 ft. and disadvantage.
  const speedReasons: string[] = [];
  const SIZE_STEP: Record<string, number> = { tiny: -1, small: 0, medium: 0, large: 1, huge: 2, gargantuan: 3 };
  const sizeStep = (SIZE_STEP[String(race?.size ?? "medium").toLowerCase()] ?? 0) + (features.some((f) => f.id.endsWith("/powerful-build")) ? 1 : 0);
  const sizeFactor = sizeStep < 0 ? 0.5 : 2 ** sizeStep;
  const coinCount = ch.coins.cp + ch.coins.sp + ch.coins.ep + ch.coins.gp + ch.coins.pp;
  const carried = carriedWeight(content, ch.inventory, coinCount).total;
  const capacity = score.str * 15 * sizeFactor;
  let encStatus: Derived["encumbrance"]["status"] = "ok";
  if (settings.encumbrance === "variant") {
    if (carried > score.str * 10 * sizeFactor) {
      encStatus = "heavily-encumbered"; speed.walk = Math.max(0, speed.walk! - 20); speedReasons.push("heavily encumbered (−20 ft.)");
      advantages.push("Disadvantage: ability checks, attack rolls and saving throws that use Strength, Dexterity or Constitution (heavily encumbered)");
    } else if (carried > score.str * 5 * sizeFactor) { encStatus = "encumbered"; speed.walk = Math.max(0, speed.walk! - 10); speedReasons.push("encumbered (−10 ft.)"); }
  }
  if (carried > capacity) {
    encStatus = "over-capacity";
    if (settings.encumbrance !== "none") { speed.walk = Math.min(speed.walk!, 5); speedReasons.push("over carrying capacity: push or drag only (5 ft.)"); }
  }

  // ---------------- exhaustion (PHB p. 291) and conditions that stop movement
  const exhaustion = ch.play?.exhaustion ?? 0;
  if (exhaustion >= 1) advantages.push("Disadvantage: ability checks (exhaustion)");
  if (exhaustion >= 3) advantages.push("Disadvantage: attack rolls and saving throws (exhaustion)");
  if (exhaustion >= 2 && exhaustion < 5) { for (const k of Object.keys(speed)) speed[k] = Math.floor(speed[k]! / 2); speedReasons.push("halved by exhaustion"); }
  const stop = exhaustion >= 5 ? "exhaustion" : (ch.play?.conditions ?? []).find((c) => ["grappled", "restrained", "paralyzed", "petrified", "stunned", "unconscious"].includes(c));
  if (stop) { for (const k of Object.keys(speed)) speed[k] = 0; speedReasons.push(stop === "exhaustion" ? "exhaustion 5" : titleCase(stop)); }

  // ---------------- HP
  const perLevel: number[] = [];
  const hitDice: Record<string, number> = {};
  ch.levels.forEach((l, i) => {
    const die = content.classes.get(l.class)?.hitDie ?? 8;
    hitDice[`d${die}`] = (hitDice[`d${die}`] ?? 0) + 1;
    const roll = i === 0 ? die : l.hp ?? Math.floor(die / 2) + 1;
    perLevel.push(Math.max(1, roll + mod.con));
  });
  let hpMax = perLevel.reduce((a, b) => a + b, 0) + hpBonus;
  if (exhaustion >= 4) hpMax = Math.floor(hpMax / 2);

  // ---------------- AC
  const acOptions: { value: number; formula: string }[] = [];
  if (armor?.armor) {
    const d = armor.armor.dexCap === null ? mod.dex : Math.min(mod.dex, armor.armor.dexCap);
    acOptions.push({ value: armor.armor.baseAc + d, formula: `${armor.name} ${armor.armor.baseAc}${armor.armor.dexCap === 0 ? "" : " + Dex" + (armor.armor.dexCap !== null ? ` (max ${armor.armor.dexCap})` : "")}` });
  } else {
    acOptions.push({ value: 10 + mod.dex, formula: "10 + Dex" });
    for (const b of acBases) {
      if (b.requires === "no-armor-no-shield" && shield) continue;
      try { acOptions.push({ value: Math.floor(evaluateFormula(b.formula, scope())), formula: `${b.formula.replace(/mod\.(\w+)/g, (_, a) => titleCase(a))} (${b.origin})` }); } catch { /* invalid formula: ignore */ }
    }
  }
  const bestAc = acOptions.reduce((a, b) => (b.value > a.value ? b : a));
  let acValue = bestAc.value + (shield?.shield?.acBonus ?? 0) + acBonus + magicAc;
  let acFormula = bestAc.formula + (shield ? ` + shield ${shield.shield!.acBonus}` : "") + (magicAc ? ` + ${magicAc} magic` : "") + (acBonus ? ` ${acBonus < 0 ? "−" : "+"} ${Math.abs(acBonus)}` : "");
  if (acMin > acValue) { acValue = acMin; acFormula = `at least ${acMin}`; }

  // ---------------- spellcasting
  const casters: Caster[] = [];
  for (const cv of classViews) {
    const cls = content.classes.get(cv.id)!;
    const sub = cv.subclass ? content.subclasses.get(cv.subclass.id) : undefined;
    const sc = cls.spellcasting ?? sub?.spellcasting;
    if (!sc || cv.level < (sc.startsAt ?? 1)) continue;
    const ctx: Ctx = { classId: cv.id, classLevel: cv.level, charLevel, origin: cv.name, gainedAt: 1 };
    const s = scope(ctx);
    const abilityMod = mod[sc.ability];
    const spellbook = sc.ritual === "spellbook";
    const preparation = spellbook ? "spellbook" : sc.preparation === "prepared" ? "prepared" : "known";
    const maxSpellLevel = sc.progression === "pact"
      ? PACT_SLOTS[cv.level - 1]![1]
      : (FULL_CASTER_SLOTS[singleClassCasterLevel(sc.progression, cv.level) - 1]?.length ?? 0);
    casters.push({
      id: cv.id, classId: cv.id, name: sub?.spellcasting ? `${cv.name} (${sub.name})` : cv.name, ability: sc.ability,
      dc: 8 + prof + abilityMod + (bonuses["spell-dc"] ?? 0) + magicSpell, attack: prof + abilityMod + (bonuses["spell-attack"] ?? 0) + magicSpell,
      preparation, cantrips: sc.cantripsKnown?.[cv.level - 1] ?? 0,
      known: sc.spellsKnown ? Math.max(0, sc.spellsKnown[cv.level - 1]! - (knownFromSecrets[cv.id] ?? 0)) : undefined,
      prepared: sc.preparedFormula ? Math.max(1, Math.floor(evaluateFormula(sc.preparedFormula, s))) : undefined,
      spellbookMin: spellbook ? 6 + 2 * (cv.level - 1) : undefined,
      maxSpellLevel, lists: [sc.list], extraSpells: uniq(listAdds[cv.id] ?? []), ritual: sc.ritual, progression: sc.progression, classLevel: cv.level,
    });
  }
  const slotCasters = casters.filter((c) => c.progression !== "pact");
  const casterLevel = slotCasters.length === 1
    ? singleClassCasterLevel(slotCasters[0]!.progression, slotCasters[0]!.classLevel)
    : slotCasters.reduce((a, c) => a + multiclassCasterLevel(c.progression, c.classLevel), 0);
  const slots = casterLevel > 0 ? [...FULL_CASTER_SLOTS[casterLevel - 1]!] : [];
  const warlock = casters.find((c) => c.progression === "pact");
  const pact = warlock ? { slots: PACT_SLOTS[warlock.classLevel - 1]![0], level: PACT_SLOTS[warlock.classLevel - 1]![1] } : undefined;

  // spell counts
  for (const c of casters) {
    const chosen = ch.spells[c.id] ?? { known: [], prepared: [] };
    const known = chosen.known.map((id) => content.spells.get(id)).filter(Boolean) as Spell[];
    const cantrips = known.filter((s) => s.level === 0).length;
    const leveled = known.filter((s) => s.level > 0).length;
    if (cantrips < c.cantrips) issues.push(`${c.name}: choose ${c.cantrips - cantrips} more cantrip${c.cantrips - cantrips > 1 ? "s" : ""}.`);
    if (cantrips > c.cantrips) issues.push(`${c.name}: too many cantrips (${cantrips} of ${c.cantrips}).`);
    if (c.preparation === "known" && c.known !== undefined) {
      if (leveled < c.known) issues.push(`${c.name}: choose ${c.known - leveled} more spell${c.known - leveled > 1 ? "s" : ""}.`);
      if (leveled > c.known) issues.push(`${c.name}: too many spells known (${leveled} of ${c.known}).`);
    }
    if (c.preparation === "spellbook" && c.spellbookMin !== undefined && leveled < c.spellbookMin) issues.push(`${c.name}: add ${c.spellbookMin - leveled} more spell${c.spellbookMin - leveled > 1 ? "s" : ""} to your spellbook.`);
    if (c.prepared !== undefined && chosen.prepared.length > c.prepared) issues.push(`${c.name}: too many prepared spells (${chosen.prepared.length} of ${c.prepared}).`);
  }

  // ---------------- attacks
  const weaponProf = (it: Item) => profs.weapon.has(it.id) || (it.weapon && profs.weapon.has(it.weapon.category));
  const attacks: Attack[] = [];
  for (const inv of ch.inventory) {
    const it = inv.item ? content.items.get(inv.item) : undefined;
    if (!it?.weapon) continue;
    const w = it.weapon;
    const ranged = w.kind === "ranged";
    const finesse = w.properties.includes("finesse");
    const ab: Ability = ranged ? "dex" : finesse && mod.dex > mod.str ? "dex" : "str";
    const plus = magicBonus.get(inv.uid)?.attackDamage ?? 0;
    const atkBonus = mod[ab] + (weaponProf(it) ? prof : 0) + (bonuses.attack ?? 0) + (bonuses[ranged ? "ranged-attack" : "melee-attack"] ?? 0) + plus;
    const dmgBonus = mod[ab] + (bonuses.damage ?? 0) + (bonuses[ranged ? "ranged-damage" : "melee-damage"] ?? 0) + plus;
    const dice = w.damage?.dice ?? "1";
    const fmt = (d: string) => (d === "1" ? `${Math.max(0, 1 + dmgBonus)}` : `${d}${dmgBonus ? (dmgBonus > 0 ? " + " : " − ") + Math.abs(dmgBonus) : ""}`);
    const notesW: string[] = [];
    if (w.versatile) notesW.push(`two-handed ${fmt(w.versatile)}`);
    if (w.range) notesW.push(`range ${w.range.normal}/${w.range.long} ft.`);
    if (!weaponProf(it)) notesW.push("not proficient");
    attacks.push({ uid: inv.uid, name: magicItemView(content, inv)?.name ?? it.name, bonus: atkBonus, damage: fmt(dice), type: w.damage?.type, notes: notesW, ...(inv.magic ? { magical: true } : {}) });
  }
  attacks.push({ uid: "unarmed", name: "Unarmed strike", bonus: mod.str + prof + (bonuses.attack ?? 0) + (bonuses["melee-attack"] ?? 0), damage: `${Math.max(0, 1 + mod.str)}`, type: "bludgeoning", notes: [] });

  for (const a of ch.customAttacks) {
    const m = a.ability === "none" ? 0 : mod[a.ability];
    const dmgMod = a.addMod ? m : 0;
    attacks.push({
      uid: a.uid, name: a.name, custom: true,
      bonus: m + (a.proficient ? prof : 0) + a.bonus,
      damage: a.damage ? `${a.damage}${dmgMod ? (dmgMod > 0 ? " + " : " − ") + Math.abs(dmgMod) : ""}` : "–",
      type: a.type, notes: a.notes ? [a.notes] : [],
    });
  }

  // ---------------- choice options (needs final proficiencies and scores)
  const derivedLite = { score, profs, casters, slots, pact, featsTaken, charLevel, race, subrace, levelsByClass };
  for (const c of choices) {
    const p = pending.find((x) => x.key === c.key)?.e;
    const owner = pending.find((x) => x.key === c.key)?.ctx.classId;
    c.options = c.options.length ? c.options : optionsFor(c, p, content, derivedLite, owner);
    if (c.kind !== "origin-swap" && c.selected.length < (c.kind === "asi" ? (c.selected[0]?.startsWith("feat:") ? 1 : 2) : Math.min(c.count, c.options.filter((o) => !o.disabled).length || c.count))) {
      issues.push(`${c.origin}: ${c.title.toLowerCase()} — choose ${c.kind === "asi" ? "two abilities or a feat" : c.count - c.selected.length + " more"}.`);
    }
  }

  // multiclass prerequisites
  if (classOrder.length > 1) for (const cid of classOrder) {
    const cls = content.classes.get(cid);
    if (cls && !meetsMulticlass(cls, base)) issues.push(`${cls.name}: multiclassing needs ${multiclassText(cls)}.`);
  }

  return {
    level: charLevel, prof, classes: classViews,
    race: race && { id: race.id, name: subrace ? subrace.name : race.name, subrace: subrace?.id, size: race.size },
    background: background && { id: background.id, name: background.name },
    abilities, skills,
    passive: {
      perception: 10 + skills.perception.bonus + (bonuses["passive-perception"] ?? 0),
      investigation: 10 + skills.investigation.bonus + (bonuses["passive-investigation"] ?? 0),
      insight: 10 + skills.insight.bonus,
    },
    hp: { max: hpMax, perLevel, hitDice },
    encumbrance: { carried, capacity, status: encStatus, rule: settings.encumbrance },
    speedReasons,
    ac: { value: acValue, formula: acFormula },
    initiative: mod.dex + halfFor("dex") + (bonuses.initiative ?? 0),
    speed, senses,
    proficiencies: {
      armor: [...profs.armor], weapons: [...profs.weapon], tools: [...profs.tool], languages: [...profs.language],
      skills: [...profs.skill], saves: [...profs.save] as Ability[],
    },
    defenses: { resistances: [...res], immunities: [...imm], vulnerabilities: [...vul], conditionImmunities: [...cimm] },
    advantages, notes, conditional,
    features: features.sort((a, b) => a.level - b.level),
    resources, actions, casters, slots, pact, innateSpells: innate, attacks, extraAttack, critMin,
    feats: featsTaken, choices, issues, pointBuySpent,
  };
}

// ------------------------------------------------------------------ multiclassing

/** PHB p. 163: the scores you need in your current classes and the new one. Uses scores before... the book says ability scores, so final scores are used. */
export function meetsMulticlass(cls: Class, score: Record<Ability, number>): boolean {
  return cls.multiclass.requires.every((r) => (typeof r === "string" ? score[r] >= 13 : r.anyOf.some((a) => score[a] >= 13)));
}
export function multiclassText(cls: Class): string {
  return cls.multiclass.requires.map((r) => (typeof r === "string" ? `${ABILITY_NAMES[r]} 13` : r.anyOf.map((a) => `${ABILITY_NAMES[a]} 13`).join(" or "))).join(" and ");
}

// ------------------------------------------------------------------ choice options

type Lite = {
  score: Record<Ability, number>;
  profs: Record<string, Set<string>>;
  casters: Caster[];
  slots: number[];
  pact?: { slots: number; level: number };
  featsTaken: string[];
  charLevel: number;
  race?: { id: string; size: string };
  subrace?: { id: string };
  levelsByClass: Record<string, number>;
};

/** Tasha's extra fighting styles per class (TCE p. 41, 53, 57), available with optional class features. */
const TCE_FIGHTING_STYLES: Record<string, string[]> = {
  fighter: ["blind-fighting", "interception", "superior-technique", "thrown-weapon-fighting", "unarmed-fighting"],
  paladin: ["blessed-warrior", "blind-fighting", "interception"],
  ranger: ["blind-fighting", "druidic-warrior", "thrown-weapon-fighting"],
};
/** TCE options that are part of a TCE class or subclass itself, not optional class features. */
const TCE_CORE_CATEGORIES = new Set(["artificer-infusion", "rune"]);

function optionsFor(c: ChoiceSlot, e: Effect | undefined, content: Content, d: Lite, classId?: string): ChoiceOption[] {
  const mine = new Set(c.selected);
  const abilityOpts = (from: Ability[] | "any", exclude: Ability[] = []) =>
    (from === "any" ? ABILITIES : from).filter((a) => !exclude.includes(a)).map((a) => ({ id: a, name: ABILITY_NAMES[a] }));
  switch (c.kind) {
    case "custom-origin": return ABILITIES.map((a) => ({ id: a, name: ABILITY_NAMES[a] }));
    case "origin-swap": {
      const from = c.swapOf!;
      const cats = swapTargets(c.category!, from, content);
      const out: ChoiceOption[] = [{ id: from, name: `Keep ${profName(c.category!, from, content)}` }];
      for (const [cat, ids] of cats) for (const id of ids) {
        if (id === from) continue;
        const have = !mine.has(id) && (d.profs[cat]?.has(id) ?? false);
        const w = cat === "weapon" ? content.items.get(id)?.weapon?.category : undefined;
        out.push({ id, name: profName(cat, id, content), disabled: have, hint: have ? "already proficient" : w ? `${w} weapon` : cat === "skill" ? undefined : cat });
      }
      return out;
    }
    case "ability": return e?.type === "ability-bonus-choice" ? abilityOpts(e.from, e.exclude) : [];
    case "asi": {
      const abil = ABILITIES.map((a) => ({ id: a, name: ABILITY_NAMES[a], disabled: d.score[a] >= 20 && !mine.has(a) }));
      return c.allowFeat ? [...abil, ...featOptions(content, d, mine).map((f) => ({ ...f, id: `feat:${f.id}` }))] : abil;
    }
    case "feat": return featOptions(content, d, mine);
    case "proficiency": {
      if (e?.type !== "proficiency-choice") return [];
      const cats = e.category === "skill-or-tool" ? ["skill", "tool"] : [e.category];
      const out: ChoiceOption[] = [];
      for (const cat of cats) {
        const ids = e.from === "any" ? allOf(cat, content) : e.from.flatMap((id) => expandGroup(cat, id, content));
        for (const id of uniq(ids)) out.push({ id, name: profName(cat, id, content), disabled: !mine.has(id) && (d.profs[cat === "weapon" ? "weapon" : cat]?.has(id) ?? false), hint: !mine.has(id) && d.profs[cat]?.has(id) ? "already proficient" : undefined });
      }
      return out;
    }
    case "expertise": {
      if (e?.type !== "expertise") return [];
      const ids = e.from === "proficient-skills" ? [...d.profs.skill!] : e.from.flatMap((x) => (x === "proficient-skills" ? [...d.profs.skill!] : [x]));
      return uniq(ids).map((id) => ({ id, name: profName((SKILLS as string[]).includes(id) ? "skill" : "tool", id, content), disabled: !d.profs.skill!.has(id) && !d.profs.tool!.has(id) }));
    }
    case "spell": {
      if (e?.type !== "spell-choice") return [];
      const pool = new Set<string>();
      for (const l of e.lists) for (const id of content.spellList(l)) pool.add(id);
      const maxLevel = Math.max(d.slots.length, d.pact?.level ?? 0, 1);
      return [...pool].map((id) => content.spells.get(id)!).filter((s) => {
        if (e.level === "any-castable" ? s.level < 1 || s.level > maxLevel : s.level !== e.level) return false;
        if (e.school && !e.school.includes(s.school)) return false;
        if (e.ritual && !s.ritual) return false;
        if (e.attackRoll && !/spell attack/i.test(s.text)) return false;
        return true;
      }).sort((a, b) => a.level - b.level || a.name.localeCompare(b.name)).map((s) => ({ id: s.id, name: s.name, hint: s.level ? `level ${s.level} ${s.school}` : `cantrip, ${s.school}` }));
    }
    case "option": {
      if (e?.type !== "option-pick") return [];
      const ocf = content.settings.optionalClassFeatures;
      const className = classId ? content.classes.get(classId)?.name : undefined;
      return [...content.optionalFeatures.values()].filter((o) => {
        if (o.category !== e.category) return false;
        const tceOptional = o.source.book === "TCE" && !TCE_CORE_CATEGORIES.has(o.category);
        if (tceOptional && !ocf) return false;
        // options restricted to another class ("Prerequisite: Paladin")
        if (o.prerequisite && content.classes.has(o.prerequisite.toLowerCase()) && o.prerequisite !== className) return false;
        if (o.category === "fighting-style" && tceOptional) return !!classId && (TCE_FIGHTING_STYLES[classId] ?? []).includes(o.id.split("/")[1]!);
        return !e.only || e.only.includes(o.id);
      }).map((o) => {
        const lvl = o.requires?.level;
        const classLevel = Math.max(0, ...Object.values(d.levelsByClass));
        const blocked = (lvl !== undefined && classLevel < lvl) || (o.requires?.spell && !d.casters.length);
        return { id: o.id, name: o.name, hint: o.prerequisite, disabled: !mine.has(o.id) && !!blocked };
      }).sort((a, b) => a.name.localeCompare(b.name));
    }
    default: return [];
  }
}

function featOptions(content: Content, d: Lite, mine: Set<string>): ChoiceOption[] {
  return [...content.feats.values()].map((f) => {
    const ok = featAllowed(f, d);
    const taken = d.featsTaken.includes(f.id) && !f.repeatable && !mine.has(f.id) && !mine.has(`feat:${f.id}`);
    return { id: f.id, name: f.name, hint: f.prerequisite, disabled: !ok || taken };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function featAllowed(f: Feat, d: Lite): boolean {
  const r = f.requires;
  if (!r) return true;
  if (r.abilities && !r.abilities.every((a) => d.score[a.ability] >= a.min)) return false;
  if (r.anyAbility && !r.anyAbility.abilities.some((a) => d.score[a] >= r.anyAbility!.min)) return false;
  if (r.races) {
    const mine = [d.race?.id, d.subrace?.id].filter(Boolean) as string[];
    const raceOk = r.races.some((x) => mine.includes(x));
    const sizeOk = r.size ? d.race?.size === r.size : false;
    if (!raceOk && !sizeOk) return false;
  }
  if (r.spellcasting && !d.casters.length) return false;
  if (r.proficiency) {
    const p = r.proficiency.toLowerCase();
    const armor = ["light", "medium", "heavy"].find((t) => p.includes(t));
    if (armor && !d.profs.armor!.has(armor)) return false;
    if (p.includes("martial") && !d.profs.weapon!.has("martial")) return false;
  }
  return true;
}

/** Racial proficiency categories Customizing Your Origin may swap (TCE p. 7-8). */
const SWAPPABLE = new Set(["skill", "armor", "weapon", "tool", "language"]);
/** TCE's language list for swaps (p. 7). */
const SWAP_LANGUAGES = ["abyssal", "celestial", "common", "deep-speech", "draconic", "dwarvish", "elvish", "giant", "gnomish", "goblin", "halfling", "infernal", "orc", "primordial", "sylvan", "undercommon"];
/**
 * The Proficiency Swaps table (TCE p. 8): skill -> skill; armor -> simple/martial weapon or tool; simple weapon ->
 * simple weapon or tool; martial weapon -> simple/martial weapon or tool; tool -> tool or simple weapon.
 */
function swapTargets(cat: string, from: string, content: Content): [string, string[]][] {
  const weapons = (kinds: string[]) => [...content.items.values()].filter((i) => i.weapon && kinds.includes(i.weapon.category)).sort((a, b) => a.name.localeCompare(b.name)).map((i) => i.id);
  const tools = allOf("tool", content);
  switch (cat) {
    case "skill": return [["skill", [...SKILLS]]];
    case "language": return [["language", SWAP_LANGUAGES]];
    case "armor": return [["weapon", weapons(["simple", "martial"])], ["tool", tools]];
    case "weapon": {
      const w = content.items.get(from)?.weapon?.category ?? (from === "simple" ? "simple" : "martial");
      return [["weapon", weapons(w === "simple" ? ["simple"] : ["simple", "martial"])], ["tool", tools]];
    }
    case "tool": return [["tool", tools], ["weapon", weapons(["simple"])]];
    default: return [];
  }
}
/** The proficiency category an id picked as a swap belongs to. */
function swapCategory(id: string, content: Content): "skill" | "weapon" | "tool" | "language" {
  if ((SKILLS as string[]).includes(id)) return "skill";
  if (SWAP_LANGUAGES.includes(id)) return "language";
  return content.items.get(id)?.weapon ? "weapon" : "tool";
}

const GROUPS: Record<string, string[]> = { tool: ["artisans-tools", "gaming-set", "musical-instrument"] };
function expandGroup(cat: string, id: string, content: Content): string[] {
  if (cat === "tool" && GROUPS.tool!.includes(id)) return content.itemsInGroup(id).map((i) => i.id);
  if (cat === "skill" && id === "any") return [...SKILLS];
  return [id];
}
function allOf(cat: string, content: Content): string[] {
  switch (cat) {
    case "skill": return [...SKILLS];
    case "language": return PICKABLE_LANGUAGES.map((l) => l.id);
    case "tool": return [...content.tools().map((i) => i.id), "vehicles-land", "vehicles-water"];
    case "weapon": return [...content.items.values()].filter((i) => i.weapon).map((i) => i.id);
    case "save": return [...ABILITIES];
    case "armor": return ["light", "medium", "heavy", "shield"];
    default: return [];
  }
}
export function profName(cat: string, id: string, content: Content): string {
  if (cat === "save") return ABILITY_NAMES[id as Ability] ?? id;
  if (cat === "tool" || cat === "weapon") return content.items.get(id)?.name ?? titleCase(id);
  return titleCase(id);
}

/** Drop selections whose slot no longer exists (e.g. after changing race), so stale picks don't linger. */
export function pruneChoices(ch: CharacterData, d: Derived): CharacterData {
  const keys = new Set(d.choices.map((c) => c.key));
  const choices = Object.fromEntries(Object.entries(ch.choices).filter(([k]) => keys.has(k)));
  return { ...ch, choices };
}

export type { Subclass };
