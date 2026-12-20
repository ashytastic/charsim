# Charsim

A companion web app for **A Tabletop RPG**: build and play characters, run fights on a battle grid, and let an assistant
game master help steer the story. It runs in the browser, on desktop and phone.

Live site: https://ashytastic.github.io/charsim/

> The rules content (character options, creatures, items, adventures) is **not** part of this repository. It is loaded
> after you sign in, and only for members of a campaign.

---

## Getting in

| What | Where |
| --- | --- |
| Make an account, sign in, reset your password | **Sign in** page |
| Join a campaign with the invite code your admin gave you (codes work once and expire after 14 days) | **Home** → *Join a campaign* |
| Change your display name or password | your name in the top bar (**Account**) |

There are two roles in each campaign: **players** and the **game master** (shown in the app as *DM*). The first person
to sign up becomes the site **admin**: they create campaigns, make invite codes and choose who runs each campaign
(**Admin** in the top bar).

---

## For players

### Making a character
- **New character** (on the campaign page) walks you through the steps: ancestry, class, background, ability scores,
  skills, spells, equipment, then a review. Your choices save as you go.
- **Random character** makes a complete character for you. You can lock the level, ancestry, class, background or how
  ability scores are rolled. It can also roll a life story with family, upbringing and life events, plus a fitting name.
- **Level up** (on a finished character) adds the next level and asks only the new choices.

### The living sheet (*Play*)
Opening a finished character takes you to its play sheet, made for use at the table:
- **Hit points**: damage, healing, temporary HP, death saves, hit dice, exhaustion and conditions.
- **Click to roll**: tap an ability, save, skill or attack to roll it, with advantage or disadvantage. Prefer your own dice?
  Switch on *I roll real dice*: the sheet tells you what to roll and you type in the result.
- **Turn tracker**: action, bonus action and reaction, plus a movement budget that understands difficult terrain, crawling,
  dashing and standing up.
- **Spells**: spell slots, casting at higher levels, concentration. Damage and healing are rolled for you.
- **Targets**: aim spells and attacks at party members (their sheet takes the damage, healing or buff) or at the
  game master's monsters (the combat tracker resolves the hit against their AC or saving throw).
- **Buffs and debuffs**: effects from you or your allies change your stats; changed numbers are highlighted.
- **Backpack**: equipment, coins, weight and encumbrance, containers, magic items with attunement and charges.
- **Shapechanging and companions**: change into an animal form, keep animal companions or summoned creatures, with
  their stat blocks and hit points.
- **Rests**: short rests (spend hit dice) and long rests restore what they should.
- **Notes** only you can see, plus the maps your game master has shared.

On a phone the panels open from a bottom bar; on a wide screen two panels stay pinned side by side.

---

## For the game master

Everything below is linked from the campaign page and visible only to the game master and admin.

### Campaign settings
Which rule sources are allowed, how characters level up (experience or milestones), optional rules, encumbrance,
diagonal movement on the grid, the published adventure you're running, and how lenient the monster AI and fate system are.

### Homebrew items
Make your own magic items with a questionnaire. The app shows what the item will change on a sheet. Players can then
add it to their backpack.

### Encounters
- Build an encounter for your party at a chosen difficulty, or let the app generate one, with a rating against the
  party's strength.
- Roll treasure, split coins and give items and experience to the right characters in one go.
- When running a published adventure: load the encounter for any area and roll on its random tables.

### Combat tracker
*Run* an encounter to open it:
- Initiative order, rounds and turns, monster hit points, conditions with timers, legendary and recharge abilities.
- **Monster turns**: pick a target and roll a monster's attacks. Characters' sheets check the hit against their own AC
  or roll their own save, then apply resistances and concentration.
- **Battle grid**: put the fight on a battle map in one click (with a preview of each map). Both sides are placed apart
  on open ground, and the map can be shared with the players at once.
- **Monster AI**: on a monster's turn the AI suggests where it moves and whom it attacks, explains why, and does it when
  you approve. On the gentler settings it doesn't finish off downed characters, and losing monsters may flee or surrender.
- **Fate**: when a character dies or the party is about to be wiped out, a limited budget of story interventions is
  offered (they cling to life, are captured, rescue arrives, and so on), each with a short telling you can read aloud.

### Maps
Add the adventure's maps or upload your own. Uncover areas with a lasso or rectangle (fog of war) and share maps with
the players: they see them live, on the Maps page and in their sheet. Battle maps have a grid with terrain (walls,
difficult ground, water, pits) and tokens. Movement, reach, range and cover follow the rules.

### Fate
The fate budget, characters waiting to return to the story, the history of interventions, and the tellings (which you
can edit).

### Cockpit: the assistant game master
For a supported published adventure, the cockpit keeps track of where the party is in the story:
- the current chapter and its goal, the location and scene, and the scene's **read-aloud text with narration**;
- the scene's encounters: **Run** starts the fight, **Resume** returns to it, and winning marks the scene done;
- a **map** of the location with a pin on every area (plus a region map for travel): click a pin to go there;
- **What's next**: ranked suggestions (explore a room, travel, accept a quest, start the next chapter, level up). Take or
  dismiss them; the suggestions learn from your choices;
- quests, story flags and a log.

The assistant makes suggestions and you decide. It's ordinary code in your browser: no AI service or API key is used.

### Narration
Read-aloud text can be narrated with voices that run on your own device. The first use downloads the voice model once.
Pick the narrator's voice and give characters their own voices, set the speed, and teach it how to pronounce names. On
a phone, open a scene and give it a moment before pressing Narrate: the device prepares the speech while you read.

---

## For developers

A TypeScript monorepo:

| Package | What it holds |
| --- | --- |
| `packages/engine` | The rules as pure functions: character derivation, levelling, encounters, combat, grid movement and cover, monster AI, fate, story flow, narration text. Unit-tested. |
| `packages/schema` | Data types and validation for all game content. |
| `packages/web` | The React app (Vite). |
| `supabase` | Database migrations and access tests (accounts, campaigns, row-level security). |

```sh
npm install
npm test          # engine and schema tests
npm run dev       # local app at http://localhost:5173 (needs packages/web/.env.local with the backend URL and key)
npm run build
```

Pushing to `main` deploys the site to GitHub Pages.
