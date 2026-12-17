import type { CampaignSettings, CharacterData, Content, Derived } from "@dnd/engine";
import type { Draft } from "../../lib/characters";

export type StepProps = {
  draft: Draft;
  /** Change the character's data (autosaved). */
  set: (fn: (d: CharacterData) => CharacterData) => void;
  setName: (name: string) => void;
  content: Content;
  settings: CampaignSettings;
  derived: Derived;
  readOnly: boolean;
};
