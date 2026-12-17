import type { CharacterDetails } from "@dnd/engine";
import { Card, Field, Select, TextArea } from "../../components/ui";
import type { StepProps } from "./types";

const ALIGNMENTS = ["Lawful good", "Neutral good", "Chaotic good", "Lawful neutral", "Neutral", "Chaotic neutral", "Lawful evil", "Neutral evil", "Chaotic evil", "Unaligned"];

export default function StepDetails({ draft, set, setName, readOnly }: StepProps) {
  const d = draft.data.details;
  const setD = (k: keyof CharacterDetails) => (e: { target: { value: string } }) => set((c) => ({ ...c, details: { ...c.details, [k]: e.target.value } }));
  return (
    <>
      <Card title="Name and description">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Character name" value={draft.name} disabled={readOnly} maxLength={80} onChange={(e) => setName(e.target.value)} />
          <Select label="Alignment" value={d.alignment ?? ""} disabled={readOnly} onChange={setD("alignment")}>
            <option value="">–</option>{ALIGNMENTS.map((a) => <option key={a}>{a}</option>)}
          </Select>
          {(["gender", "age", "height", "weight", "eyes", "skin", "hair", "faith"] as const).map((k) => (
            <Field key={k} label={k[0]!.toUpperCase() + k.slice(1)} value={d[k] ?? ""} disabled={readOnly} maxLength={80} onChange={setD(k)} />
          ))}
        </div>
      </Card>
      <Card title="Story">
        <div className="space-y-3">
          <TextArea label="Appearance" value={d.appearance ?? ""} disabled={readOnly} onChange={setD("appearance")} />
          <TextArea label="Backstory" value={d.backstory ?? ""} disabled={readOnly} onChange={setD("backstory")} rows={6} />
        </div>
      </Card>
    </>
  );
}
