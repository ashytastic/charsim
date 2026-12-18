# DnD Character Simulator — Spec (agreed 2026-12-16)

Private web app for one D&D 5e (2014) table: character builder + living sheet first,
random character generator and DM encounter generator second, build simulation last.

## Repos and content
- `app/` — **public** repo (GitHub Pages). Code only. Never contains book text.
- `data/` — **private** repo. Extracted book content (JSON), page-text cache, extraction
  and validation scripts. Seeded into Supabase; reaches users only behind login.
- Source PDFs live in `../5e/` (scanned copies the owner owns) and are never committed anywhere.
- Rules are 2014 5e **as printed** in the owner's books. Every entity carries `source: {book, page}`
  (printed page number).

## Content waves
- **Wave A (character creation)**: races/subraces, classes, subclasses, backgrounds, feats,
  spells, basic PHB gear (weapons, armor, adventuring gear, packs, tools).
  Book order: PHB → XGE → TCE → VGM → MToF → SCAG → EEPC → ERLW/GGR/Tortle (races + Artificer).
  Each book goes live once it passes validation.
- **Wave B**: DMG magic items, MM beasts/stat blocks, treasure + encounter tables, remaining items.
- No UA / homebrew races, classes or subclasses in v1 (schema supports `source.kind`).
  Homebrew **items** in v1 via an in-app questionnaire (admin/DM, campaign-scoped).

## Accounts (Supabase)
- One global admin. Admin creates campaigns, generates single-use license codes bound to a
  campaign (14-day expiry), appoints DMs per campaign, revokes players.
- Revocation archives characters (hidden from player, read-only to admin/DM, restorable).
- Roles are per campaign (DM in one, player in another).
- DM: party view, can override any resource (slots, charges, HP...).

## Campaign settings
Allowed books; stat generation (point buy / array / rolled); feats; multiclassing; variant human;
Tasha's custom origin + optional class features; encumbrance variant; XP vs milestone;
starting level; starting equipment (packages vs gold).

## Engine
Auto-calc everything with visible manual overrides. Multiclassing from day one. All limited
resources with recharge (short/long/dawn), short & long rest buttons incl. hit dice spending.
Prepared/known/spellbook casting, rituals, upcasting. Equipped items apply structured modifiers;
attunement max 3. Currency per coin type (+ weight with encumbrance). HP/temp HP/death saves/
conditions/exhaustion/concentration. Optional click-to-roll dice. Print view.
Wild Shape + companions arrive with Wave B.

## Encounters (DM)
DMG XP thresholds; easy/moderate/difficult → easy/medium/hard; risk-of-death toggle bumps one tier
(difficult+death = deadly) and favours dangerous monsters. Party strength adjusted for magic items;
optional "worn down" checkbox. Environment filters, per-monster reroll, saved to campaign.
Rewards from DMG treasure tables, editable, pushed into player inventories; XP in XP mode.
Combat tracker (done): initiative order, rounds, monster HP/conditions/notes saved with the encounter; PC damage via their sheets.

## Design
Modern, dark default + light mode, one accent, serif headings only. Clean main screen
(header: HP/AC/init/speed/prof/inspiration/conditions; abilities + saves + passive Perception;
actions + resource counters; rest buttons). Panels: Skills, Spells, Backpack, Features & Traits,
Proficiencies & Languages, Defenses, Backstory & Personality, Notes (private from DM).
Phone: bottom nav + full-height sheets. Foldable/tablet: docked side panel. Desktop: up to 2 pinned.
Clickable prototype signed off before the living sheet is built.

## Stack
Vite + React + TS + Tailwind + TanStack Query; Supabase (auth, Postgres, RLS, realtime, storage);
GitHub Pages on a subdomain with 404.html SPA redirect; GitHub Action keep-alive ping;
online-only + web manifest; English UI.

## Testing
PHB chapter-1 walkthrough character (Bruenor), plus reference characters per class at
levels 1/5/11 and two multiclass builds, each number traced to rule + page; owner spot-checks.

## Milestones
1. Schema, tooling, PHB Wave A
2. Accounts, licenses, campaigns
3. Builder + level-up (Wave A continues book by book in parallel)
4. Living sheet (prototype first)
5. Homebrew item questionnaire
6. Wave B + Wild Shape/companions
7. Encounter generator
8. Random character generator
