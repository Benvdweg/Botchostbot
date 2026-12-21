# Development rules

The rules for working on this project, so it stays easy to change.
**After every big update, go through the [checklist](#9-checklist-after-a-big-update)**
and keep the [known tech debt](#10-known-tech-debt) list up to date.

For *writing characters*, see [CHARACTERS.md](CHARACTERS.md). This file is about the code around them.

---

## 1. Architecture: who does what

| Part | Files | Job |
|---|---|---|
| **Engine** | `engine/` | The Storyteller: rules, night order, deaths, votes, win checks. Pure logic: no DOM, no network, no `localStorage`. |
| **Characters** | `characters/` | One file per character. Only talks to the game through `ctx` and the helpers. |
| **Room** | `public/room.js` | Runs on the host's phone: players, connections, saving, timers, turning messages into engine calls. |
| **Bots** | `public/bots.js` | Play through the same engine methods as humans. |
| **UI** | `public/app.js`, `style.css` | Draws whatever `view` the host sends. Has no game rules. |
| **Network** | `public/net.js` | Moves messages. Knows nothing about the game. |
| **Tools** | `tools/` | Build, local server, character loading for Node. |

Rules:

1. **The engine knows no specific character.** No `'butler'`, `'imp'` or other ids in `engine/`.
   If a character needs something new, add a **general hook or status** (like `onOtherDeath`,
   `preventDeath → 'fake'`, `forcesFalseInfo`, status `'asleep'`), document it in CHARACTERS.md, and use it.
2. **A character never reaches into another character.** No `trueCharacter(p) === 'scarletwoman'` checks
   in another file. React through a hook instead (the Scarlet Woman uses `onOtherDeath`).
3. **The host's phone is the only source of truth.** Other phones only send requests (`{ t: 'vote', … }`)
   and draw the `view` they get back. Never trust a phone: every rule is checked in the room/engine,
   even if the UI already hides the button.
4. **The UI has no rules.** If the UI has to work something out ("may I nominate?"), the engine should
   put the answer in the view instead.

## 2. Secrets

- `viewFor(playerId)` is the **only** way game state reaches a phone. Each player gets only what they
  may know: never send the whole game, other players' characters, statuses or inboxes.
- The Storyteller log goes to the host (who *is* the server anyway) and to everyone when the game ends.
- Everything secret that happens gets a line in the Storyteller log (`game.secret` / `ctx.secret`),
  so the log can explain the whole game afterwards.
- Public text (`announce`) must never give away a secret. Example: "Nobody died", not "the Soldier survived".

## 3. Engine rules

- **Player mistakes throw `GameError`** (from `engine/errors.js`) with a short message for the player.
  Anything else is a bug. Character code runs inside `runSafely`, so a broken character never stops the game.
- **Game state must stay saveable:** `toJSON()` uses `structuredClone`. No functions, class instances or
  `Map`s in the game state. Extra night questions use a *named* handler (`ctx.ask(prompt, 'name')` +
  `answers`), so they survive a reload.
- **Randomness goes through `game.rng`** (`ctx.random/pick/shuffle/chance`), so tests can fix the seed.
  `Math.random` only in the UI/room, `Date.now` only for real-time things (the day timer).
- **Effects vs. information:**
  `ctx.impaired` → effects do nothing (drunk, poisoned, bluffing).
  `ctx.falseInfo` → information must be false (impaired *or* the Vortox).
  Information abilities use `ctx.falseInfo`; effects use `ctx.impaired`.
- **Info abilities use `registration` / `registersAs`**, never `trueCharacter`, so misregistration
  (Recluse, Spy, red herrings) keeps working.
- **"Alive" vs. "looks alive":** `p.alive` is what the table sees. `game.reallyAlive(p)` also counts
  a player who only looks dead (Zombuul). Win checks use `reallyAlive`.
- **Every new prompt type** needs: validation in `validateChoice`, a description in `describeChoice`,
  a UI in `promptUI`/`promptValue`, a bot answer in `answerFor`, and a line in CHARACTERS.md.
- **Every new prompt option** (like `exclude`) must be respected in three places: engine validation,
  the UI, and the bots. (Bots once ignored `exclude` and the game stalled.)

## 4. Room, network and saving

- Every message type in `Room.handle` checks **who** may send it (`hostOnly()`), and **when** (`needGame()`).
- The room saves after every change (`broadcast()` → `save()`), so the host can reload. New room-level
  settings (like `dayMinutes`) must be saved and loaded too.
- Timers (bots, the day timer) are restarted from `broadcast()` and must survive a host reload.
- The game must never wait forever for one player: anyone can be replaced by a bot (`botTakeOver`).
  A new "everyone must…" step has to work with bots too.
- Send the **time left**, not a clock time: phones' clocks differ.

## 5. UI rules

- **Escape all text** that goes into HTML with `esc()`, especially names, chat and character text.
- The screen is redrawn from `view` on every update. State the user is typing or choosing must live
  in `ui` (like `ui.guesses`, `ui.scriptId`) or it gets lost. Don't redraw under an open dropdown.
- Every action button sends one message; the host answers with the new state or an error toast.
- Player-facing text is plain, short English. No ids, no stack traces.
- **One look: a medieval town, flat.** Parchment sheets on soot with oxblood buttons by day; slate and moonlight by night.
  - Fonts are bundled in `public/fonts/` (OFL licensed): Grenze Gotisch (gothic) for headings, names and buttons;
    IM Fell English for text. Never set all-caps or Roman numerals in the gothic font (unreadable): use `numerals()` / the serif.
  - Colours come from the context variables in `style.css` (`--surface`, `--text`, `--heading`, `--accent` …), which switch
    automatically on parchment (`.panel`), at night and in the vote; don't hard-code colours per element.
  - **No gradients, glows, box/text shadows or blur.** Solid colours only; depth comes from thin frame lines and borders.
  - Icons come from `public/icons.js` (`icon('moon')`), never emoji. Add a new line icon there if needed.
  - Characters are shown as tokens (`token(c)`), day/night numbers in Roman numerals (`roman(n)`).
  - Panels are framed parchment sheets; oxblood (`primary`) for the main action on a screen, one per screen where possible.
- **No entrance animations on things that redraw on every update** (they replay each time and look faded).
  Looping animations (a blinking outline, breathing) are fine; one-off effects go outside `#app` (like the phase title card).
- Respect `prefers-reduced-motion`.
- **Made for a full screen** (laptop or tablet): a top bar with the phase and host controls, and screens laid out in columns
  that use the whole window (day: you | the town | the talk). Below 980px the columns stack, so a phone still works.
- **Few words.** Labels, not sentences: "Nominate", not "Tap here to nominate someone". No instructions the screen already
  makes obvious. A longer explanation, if really needed, goes in a `title` tooltip.
- Works without internet in `?local` mode.

## 6. Bots

- Bots only use the public game methods humans use (`answer`, `ack`, `vote`, `nominate`, `say`, `setBluff`).
- Bots follow every prompt rule (`allowSelf`, `allowDead`, `exclude`, `count`). A refused bot action
  must not be counted as done.
- Bots may read the game state to *decide* (they run on the host), but must not act on secrets a
  human in their seat wouldn't have, unless it's clearly marked as a simplification.
- **AI bots** (`public/aiBots.js`, model in `public/brain.js`): what the model is told is built **only from
  `game.viewFor(botId)`**, never from the game object itself, so a model can't learn another seat's secrets.
  There's a test for this.
- Don't make the model dig facts out of the chat: work them out in code and give them to it. `factSheet(view)`
  lists claims (and changed claims), each player's info, deaths, nominations, votes and clashing claims.
  Small models are bad at bookkeeping but fine at talking about a list.
- Let the model **reason in one go, then talk**: each day every AI bot makes a private plan (`plan()`: thoughts,
  suspect, what to tell the table, who to nominate), stored in `game.data.aiPlans`. Its chat and votes build on
  that plan. Don't add model calls to the start of the day: good bots open with their claim before planning,
  so the table isn't silent while the model thinks.
- Every AI decision has a **fallback** to the simple bot (`bots.js`) for when the model fails, is too slow or
  answers nonsense. Check whether the question still matters (`still()`) before acting on a late answer.
- Models only ever run on the host's own computer (in the browser or a local app). No online AI services
  and no API keys in the page.

## 7. Tests and tooling

- `npm test` and `npm run build` must pass on **Windows and Linux** (paths: use `pathToFileURL`/`path`,
  not string concatenation).
- **Every new character gets a test** of its main rule (and its drunk/poisoned case if it gives info).
- **Every script gets a bots-play-to-the-end test** (see `test/teensyville.test.js`): it catches stalls
  and character crashes (`⚠️` messages).
- Every bug fix gets a test that failed before the fix, where possible.
- Tests in `test/engine.test.js` and `test/bots.test.js` use `test/fixtures/characters`, so editing
  real characters never breaks them. Don't edit the fixtures.
- Room behaviour (messages, permissions, bots taking over, timers, saving) is tested in `test/room.test.js`
  with fake phones. New message types get a test there.
- Character files are checked by one shared function (`engine/register.js`) in both the browser and Node.

## 8. Code style

- Small files, small functions. A character file should usually be under ~40 lines.
- Comments explain **why** or **what the rule is**, not what the next line does.
- No leftovers: unused imports, stray comments, debug logs, copy-pasted duplicates.
- One way to do one thing: if two places do the same work, share it (or note it in the debt list).
- Docs move with the code: new hook/prompt/status → CHARACTERS.md. New feature → README.
- Commits: one topic per commit, a message that says what changed.

---

## 9. Checklist after a big update

Go through this after every big change, and fix or note what fails.

**Architecture**
- [ ] No character ids in `engine/`. Check with
      `for f in characters/*.js; do grep -Hn "'$(basename $f .js)'" engine/*.js; done`
      (`'drunk'` is the status, that's fine; anything else is a problem).
- [ ] No character file checks for another specific character.
- [ ] No game rules in `app.js`; no DOM/network in `engine/`.

**Secrets and safety**
- [ ] New view fields reveal nothing the player shouldn't know.
- [ ] New messages in `Room.handle` check host/game/phase; the engine re-checks the rules.
- [ ] All new HTML text goes through `esc()`.

**Engine**
- [ ] Player errors are `GameError`; new character code runs inside `runSafely`.
- [ ] Game state is still saveable (no functions/classes added to it).
- [ ] Randomness via `game.rng`; info uses `falseInfo` + `registration`; effects use `impaired`.
- [ ] New prompt types/options handled in engine, UI and bots.

**Never stuck**
- [ ] A game can't wait forever on one player (bots can take over, prompts can always be answered).
- [ ] Bots-play-to-the-end tests pass for every script.

**Tests, docs, tools**
- [ ] `npm test` passes, `npm run build` builds `_site/` (on Windows too).
- [ ] New characters/bug fixes have tests.
- [ ] CHARACTERS.md / README match the code.
- [ ] No leftovers (unused imports, debug code, stray comments).
- [ ] The [known tech debt](#10-known-tech-debt) list is updated: remove what's fixed, add what's new.

---

## 10. Known tech debt

Things we know are not as they should be. Fix them when touching that code; add new ones here.

| What | Where | Why it matters |
|---|---|---|
| The UI and the network code have **no automated tests**. | `public/app.js`, `net.js` | Need a browser to test; check by hand with `npm start` + `?local` in a few tabs. |
| The UI **redraws everything** with `innerHTML`. | `public/app.js` | By design (simple). `keepUserState()` keeps typed text, the cursor and scroll; choices live in `ui`. Revisit if the UI grows a lot. |
| Simplified rules (no human Storyteller): Pixie madness = chat claim, Fisherman advice, Doomsayer victim, Klutz not forced, Lunatic has no bluff panel. | `characters/` | Fine for now; revisit if players find them unfair. |
| Mayor + Vortox on the same day: winner depends on seat order. | `engine/game.js` (`checkWin`) | Needs a rules decision: which win condition goes first. |
| Room codes are 4 letters on a public PeerJS server. | `public/net.js` | Accepted: easy to type. Anyone who guesses a code can join an open lobby. |
| AI bot prompts are tuned on **one model** (Qwen 2.5 14B via Ollama) over a few two-day games; the automated tests use a fake model. | `public/aiBots.js` | Bots still misread some abilities (an Undertaker thinking a night death was an execution) and day 1 rarely ends in an execution. Smaller models (3B in the browser) are untested with the current prompts. Needs per-character hints and a test bench that plays whole games. |
| `claimedIn` (recognising "I'm the Chef" in chat) exists twice: in `engine/game.js` and in `public/aiBots.js`. | `engine/game.js`, `public/aiBots.js` | `public/` can't import `engine/` in both the tests and the built site (different paths). Keep them the same, or give `public/` and `engine/` one shared import path. |
| The in-browser model engine (WebLLM 0.2.x) loads from a CDN (esm.run). | `public/brain.js` | Needs internet the first time; a CDN outage breaks the in-browser mode (the local app mode still works). |
