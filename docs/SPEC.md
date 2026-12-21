# Campaignion: spec

Campaignion is a private web app for one tabletop RPG group: a **campaign companion** for the players and the game
master. It started as a character builder and a living character sheet, and grew into a toolkit for running the whole
campaign: encounters, fights on a battle grid, maps, and an assistant game master that helps steer the story.

## Repositories and content
- This repository is **public** and holds code only. It contains no rules text or other game content.
- Game content lives in a separate **private** repository, together with the tools that prepare and check it. It
  reaches users only through the backend, after sign-in, and only for members of a campaign.
- Every piece of content keeps a reference to where it came from, so each number can be traced back.

## Accounts
- One site admin. The admin creates campaigns, makes single-use invite codes for a campaign (valid for 14 days),
  chooses each campaign's game master and can remove players.
- Removing a player archives their characters: hidden from the player, read-only for the admin and game master,
  restorable.
- Roles belong to a campaign: someone can run one campaign and play in another.

## Campaign settings
Which content sources are allowed, how characters are created and advance, optional rules, starting equipment, grid
movement, the published adventure being run, and how gentle the assistant is in fights.

## The engine
- Calculates everything on a character from their choices and equipment, with visible manual overrides.
- Tracks every limited resource and when it comes back, rests, hit points and conditions, magic items and their charges,
  coins and carried weight.
- Optional click-to-roll dice, or the player's own dice with the result typed in.
- Pure, unit-tested functions, shared by every page.

## Game master tools
- **Encounters**: built or generated for the party's strength, with treasure and rewards handed straight to the
  characters.
- **Combat tracker**: turn order, rounds, monster health and conditions. Players' attacks and spells reach the monsters,
  and monster attacks reach the players' sheets, which resolve them.
- **Maps**: fog of war shared live with the players; battle maps with a grid, terrain and tokens.
- **Assistant game master**: suggestions, never automatic. It plans monster turns on the grid, follows the story of a
  published adventure (scenes, quests, story flags, chapters), links scenes to the adventure's maps, and offers story
  interventions instead of senseless deaths. It's plain code in the game master's browser: **no external AI service and
  no API keys**. It learns only from the game master's own choices.
- **Narration**: read-aloud text spoken by voices that run on the user's own device.

## Design
Modern, dark by default with a light mode, one accent colour, serif headings only. The character sheet keeps the main
numbers on one clean screen with panels for the rest. Phone: bottom bar and full-height panels. Tablet: one docked panel.
Desktop: up to two pinned panels.

## Stack
Vite, React, TypeScript, Tailwind and TanStack Query; Supabase (auth, Postgres with row-level security, realtime,
storage); GitHub Pages with a 404.html redirect for deep links; a scheduled keep-alive ping. Online only; English UI.

## Testing
- Engine unit tests use invented examples only (no game content in this repository).
- The access rules are tested against the database.
- End-to-end tests drive a real browser through every feature with throwaway accounts.
- Reference characters are traced number by number against the rules; the owner spot-checks.

## Milestones
1. Data schema and content tooling
2. Accounts, invite codes and campaigns
3. Character builder and levelling up
4. Living character sheet (clickable prototype first)
5. Homebrew magic items
6. Creatures, magic items, shapechanging and companions
7. Encounters, treasure and the combat tracker
8. Random characters with life stories
9. Assistant game master: battle grid, movement rules, monster turns, fate, story flow, map links, narration
10. Story flows for more adventures; smarter monsters (formations, spells, learning from the game master's choices)
11. Assisted mode: several players with the AI DM; it tells the story, places fights on a battle map and runs the monsters (legendary actions, healing, control and support spells); being tested
