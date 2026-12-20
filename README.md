# Campaignion

A **campaign companion** for A Tabletop RPG: build and play characters, run fights on a battle grid, and let an assistant
game master help steer the story. It runs in the browser, on desktop and phone.

Live site: https://ashytastic.github.io/charsim/

> No game content is part of this repository. It is loaded after you sign in, and only for members of a campaign.

---

## Getting in

| What | Where |
| --- | --- |
| Make an account, sign in, reset your password | **Sign in** page |
| Join a campaign with the invite code you were given (codes work once and expire after 14 days) | **Home** → *Join a campaign* |
| Change your display name or password | your name in the top bar |

Each campaign has **players** and a **game master**. The first person to sign up becomes the site **admin**: they create
campaigns, make invite codes and choose who runs each campaign (**Admin** in the top bar).

---

## For players

### Making a character
- **New character** (on the campaign page) walks you through creating a character step by step. Your choices save as
  you go.
- **Random character** makes a complete character for you, with a name and, if you like, a rolled life story. Lock any
  choice you want to keep.
- **Level up** (on a finished character) adds the next level and asks only what's new.

### The living sheet
Open a finished character to get a sheet made for use at the table:
- Keeps track of your health, conditions and everything you can use a limited number of times.
- **Tap to roll** anything on the sheet. Prefer your own dice? Turn on *I roll real dice*: the sheet tells you what to
  roll and you type in the result.
- Tracks your turn and how far you can still move.
- Casts your spells for you and works out their effects.
- **Aim at allies or enemies**: healing, help and harm go straight to your friends' sheets, or to the game master's
  monsters.
- Shows what's changed you: effects from allies or enemies are highlighted on the sheet.
- **Backpack** with your gear, money, carried weight and magic items.
- Animal forms and companions, each with its own sheet.
- Resting puts back what a rest should.
- Private **notes**, and the maps your game master has shared.

On a phone the panels open from a bottom bar; on a wide screen two panels stay pinned side by side.

---

## For the game master

Everything below is linked from the campaign page and is visible only to the game master and the admin.

### Campaign settings
Choose which content is allowed, how characters are made and how they advance, optional rules, the published
adventure you're running, and how gentle the assistant should be.

### Homebrew items
Make your own magic items by answering a few questions. You see what the item will do on a sheet, and players can add it
to their backpack.

### Encounters
- Build a fight that suits your party, or let the app put one together.
- Roll the loot and hand money, items and rewards to the right characters in one go.
- Running a published adventure? Load the fight for any area, or roll on its random tables.

### Combat tracker
*Run* an encounter to open it:
- Turn order, rounds, monster health and conditions, monsters' special abilities.
- **Monster attacks** go to the players' sheets, which work out whether they hit and what they do.
- **Battle grid**: put the fight on a battle map in one click (with a preview of each map). Both sides are placed apart,
  and the map can be shared with the players at once.
- **Monster AI**: on a monster's turn the assistant suggests where it moves and whom it attacks, explains why, and does it
  when you approve. On the gentler settings it won't finish off a fallen hero, and losing monsters may run or give up.
- **Fate**: when a hero falls or the whole party is about to, a limited number of story twists can save the day (rescue
  arrives, they're captured instead, someone clings to life…), each with a short telling to read aloud.

### Maps
Add the adventure's maps or upload your own. Reveal areas as the party explores (fog of war) and share maps with the
players, who see them live. Battle maps have a grid with walls, rough ground, water and pits, plus tokens. Movement,
reach and cover are worked out for you.

### Fate
How many story twists are left, heroes waiting to return to the story, the history, and the tellings (which you can edit).

### Cockpit: the assistant game master
For a supported published adventure, the cockpit keeps track of where the party is in the story:
- the current chapter and its goal, where the party is, and the scene's **read-aloud text with narration**;
- the scene's fights: **Run** starts one, **Resume** returns to it, and winning marks the scene as done;
- a **map** of the place with a pin on every area, and a map of the region for travel. Click a pin to go there;
- **What's next**: ranked suggestions (explore, travel, take on a quest, start the next chapter, level up). Take or
  dismiss them; the suggestions learn from your choices;
- quests, story progress and a log.

The assistant suggests and you decide. It's ordinary code in your browser: no AI service or API key is used.

### Narration
Read-aloud text can be narrated by voices that run on your own device (the voice model downloads once). Pick a narrator,
give characters their own voices, set the speed and teach it how to say names. On a phone, open a scene and give it a
moment before pressing Narrate: the device prepares the speech while you read.

---

## For developers

A TypeScript monorepo:

| Package | What it holds |
| --- | --- |
| `packages/engine` | The rules as pure, unit-tested functions: characters, levelling, encounters, combat, the grid, the assistant, story flow, narration text. |
| `packages/schema` | Data types and validation for game content. |
| `packages/web` | The React app (Vite). |
| `supabase` | Database migrations and access tests. |

```sh
npm install
npm test          # engine and schema tests
npm run dev       # local app at http://localhost:5173 (needs packages/web/.env.local with the backend URL and key)
npm run build
```

Pushing to `main` deploys the site to GitHub Pages. More background is in [docs/SPEC.md](docs/SPEC.md).

## Copyright

© 2026 ashytastic. All rights reserved. The source is public so it can be read, but no licence is granted: you may not
copy, modify, host or redistribute this software, in whole or in part, without written permission. The only authorised
deployment is the one run by the copyright holder.

Third-party software keeps its own licence. The narration's phonemizer, espeak-ng (GPL-3.0, in the Apache-2.0
phonemizer package), is not part of this repository or its build: the browser downloads it separately, unmodified, from
a public CDN when narration first needs it. No game content is included in this repository.
