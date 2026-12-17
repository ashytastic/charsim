import { anyOfSlots, applyStartingEquipment, equipmentLines, refLabel } from "@dnd/engine";
import { Badge, Button, Card, Select } from "../../components/ui";
import { rollExpr } from "../../lib/dice";
import type { StepProps } from "./types";

export default function StepEquipment({ draft, set, content, settings, readOnly }: StepProps) {
  const ch = draft.data;
  const cls = content.classes.get(ch.levels[0]?.class ?? "");
  const forced = settings.startingEquipment !== "either" ? settings.startingEquipment : undefined;
  const mode = forced ?? ch.equipment.mode ?? "packages";
  const lines = equipmentLines(ch, content, mode);
  const setEq = (fn: (e: typeof ch.equipment) => typeof ch.equipment) => set((d) => ({ ...d, equipment: { ...fn(d.equipment), applied: false } }));
  const missing = lines.flatMap((l) => anyOfSlots(l, ch.equipment.picks[l.key] ?? 0)).filter((s) => !ch.equipment.anyOf[s.key]);

  if (!cls) return <Card title="Equipment"><p className="text-sm text-muted">Choose a class first.</p></Card>;
  return (
    <>
      <Card title="Starting equipment">
        {!forced && (
          <div className="mb-3 flex flex-wrap gap-2">
            <Button variant={mode === "packages" ? "primary" : "secondary"} disabled={readOnly} onClick={() => setEq((e) => ({ ...e, mode: "packages" }))}>Class equipment</Button>
            <Button variant={mode === "gold" ? "primary" : "secondary"} disabled={readOnly} onClick={() => setEq((e) => ({ ...e, mode: "gold" }))}>Starting gold instead</Button>
          </div>
        )}
        {mode === "gold" && (
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <span>{cls.name}: {cls.startingGold.dice} × {cls.startingGold.multiplier} gp.</span>
            {ch.equipment.gold === undefined
              ? <Button disabled={readOnly} onClick={() => setEq((e) => ({ ...e, gold: rollExpr(cls.startingGold.dice) * cls.startingGold.multiplier }))}>Roll</Button>
              : <strong>{ch.equipment.gold} gp</strong>}
            <span className="text-xs text-subtle">You keep your background's equipment. Buy gear from the PHB tables with your gold.</span>
          </div>
        )}
        <div className="space-y-3">
          {lines.map((l) => {
            const oi = ch.equipment.picks[l.key] ?? 0;
            return (
              <div key={l.key} className="rounded-md border border-line p-3">
                <p className="mb-1 text-xs text-subtle">{l.origin}</p>
                {l.options.length === 1 ? (
                  <p className="text-sm">{l.options[0]!.map((r) => refLabel(r, content)).join(", ")}</p>
                ) : l.options.map((o, i) => (
                  <label key={i} className="flex items-start gap-2 py-0.5 text-sm">
                    <input type="radio" className="mt-1 accent-accent-solid" disabled={readOnly} checked={oi === i} onChange={() => setEq((e) => ({ ...e, picks: { ...e.picks, [l.key]: i } }))} />
                    <span>({String.fromCharCode(97 + i)}) {o.map((r) => refLabel(r, content)).join(", ")}</span>
                  </label>
                ))}
                {anyOfSlots(l, oi).map((s) => (
                  <div key={s.key} className="mt-2 max-w-xs">
                    <Select disabled={readOnly} value={ch.equipment.anyOf[s.key] ?? ""} onChange={(e) => setEq((x) => ({ ...x, anyOf: { ...x.anyOf, [s.key]: e.target.value } }))}>
                      <option value="">Choose {s.group.replace(/-/g, " ")}…</option>
                      {content.itemsInGroup(s.group).sort((a, b) => a.name.localeCompare(b.name)).map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}
                    </Select>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button disabled={readOnly || missing.length > 0 || (mode === "gold" && ch.equipment.gold === undefined)} onClick={() => set((d) => applyStartingEquipment({ ...d, equipment: { ...d.equipment, mode } }, content))}>
            {ch.equipment.applied ? "Re-apply to inventory" : "Add to inventory"}
          </Button>
          {ch.equipment.applied ? <Badge tone="green">In inventory</Badge> : <Badge tone="amber">Not applied yet</Badge>}
          {missing.length > 0 && <span className="text-xs text-subtle">Pick the {missing.length} open item{missing.length > 1 ? "s" : ""} first.</span>}
        </div>
      </Card>
      {ch.inventory.length > 0 && (
        <Card title="Inventory">
          <ul className="divide-y divide-line text-sm">
            {ch.inventory.map((i) => {
              const it = i.item ? content.items.get(i.item) : undefined;
              const wearable = !!(it?.armor || it?.shield);
              return (
                <li key={i.uid} className="flex items-center gap-2 py-1.5">
                  <span className="flex-1">{i.qty > 1 && `${i.qty} × `}{it?.name ?? i.name}</span>
                  {wearable && (
                    <label className="flex items-center gap-1 text-xs text-muted">
                      <input type="checkbox" className="accent-accent-solid" disabled={readOnly} checked={!!i.equipped}
                        onChange={(e) => set((d) => ({ ...d, inventory: d.inventory.map((x) => {
                          if (x.uid === i.uid) return { ...x, equipped: e.target.checked };
                          const xi = x.item ? content.items.get(x.item) : undefined;
                          // one armor and one shield at a time
                          if (e.target.checked && ((it?.armor && xi?.armor) || (it?.shield && xi?.shield))) return { ...x, equipped: false };
                          return x;
                        }) }))} />
                      Equipped
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="mt-2 text-sm">Coins: {(["pp", "gp", "ep", "sp", "cp"] as const).filter((k) => ch.coins[k]).map((k) => `${ch.coins[k]} ${k}`).join(", ") || "none"}</p>
        </Card>
      )}
    </>
  );
}
