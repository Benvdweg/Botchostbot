# Making characters

Every character is **one small file** in the `characters/` folder.
Add a file and it shows up in the app; delete a file and it's gone.
You never have to touch the engine.

The included characters contain the complete Trouble Brewing set, the characters of three
Teensyville scripts (Lleech of Distrust, Race to the Bottom, Frankenstein's Mayor), two Fabled
(Sentinel, Doomsayer), plus a few extra examples (Lookout, Outcast, Villager).

---

## 1. The smallest possible character

`characters/baker.js`:

```js
export default {
  name: 'Baker',
  team: 'townsfolk',          // 'townsfolk' | 'outsider' | 'minion' | 'demon'
  ability: 'You have no ability.',  // text shown on the player's phone
};
```

The file name (`baker`) becomes the character's id. You can also set `id: 'baker'` yourself.

Then add the id to a script in `scripts/` (or tick it in the lobby).

---

## 2. All the fields

| Field | What it does |
|---|---|
| `name` | Name shown in the app. |
| `team` | `townsfolk`, `outsider`, `minion`, `demon` or `fabled`. Good = townsfolk/outsider, evil = minion/demon. A Fabled is never dealt: it's a rule for the whole game, and everyone may use its `day` ability. |
| `ability` | Text on the player's phone. |
| `unique` | Set `false` if several players may have this character. |
| `firstNight` | What happens on night 1. See [Night abilities](#3-night-abilities). |
| `otherNights` | What happens on nights 2, 3, … |
| `day` | A day ability, e.g. a public "shoot". See [Day abilities](#4-day-abilities). |
| `onSetup(ctx)` | Runs once when characters are dealt. |
| `modifyCounts(counts, { playerCount, roll })` | Change how many of each team are in play (e.g. more Outsiders). `roll('key')` is a random number that stays the same while counts are worked out. |
| `neighboursDemon: true` | This character is seated next to the Demon (Marionette). |
| `registration(ctx)` | How this player *appears* to other abilities. |
| `seesAs(ctx, player, registration)` | How *this* player's ability sees someone (return an override, e.g. the Fortune Teller's red herring as the Demon). |
| `mayVote(ctx)` | Return `true`, or a reason (string) why this player may not vote right now (Butler). |
| `answers: { name(ctx, answer) }` | Handlers for extra night questions asked with `ctx.ask(prompt, 'name')`. |
| `onDeath(ctx, { cause })` | Runs when this player dies. |
| `onOtherDeath(ctx, { player, cause, by })` | Runs for everyone else when a player dies (before the dying player's `onDeath`), e.g. a Minion who takes over when the Demon dies. |
| `preventDeath(ctx, { cause })` | Return `true` to survive a death, or `'fake'` to look dead but live on (Zombuul). |
| `afterBelievedAbility(ctx, { characterId, prompt, choice })` | For characters who *think* they're something else (Lunatic): runs after they used the believed ability. |
| `forcesFalseInfo(ctx, player)` | Return `true` to make that player's information false (Vortox). Info abilities should check `ctx.falseInfo`. |
| `onNominated(ctx, { nominator })` | Runs when this player is nominated. Return `false` to cancel the vote. |
| `onExecuted(ctx)` | Runs when executed. Return `false` to handle it yourself (e.g. don't die). |
| `checkWin(ctx)` | Return `{ winner: 'good' \| 'evil', reason }` to end the game. |

---

## 3. Night abilities

```js
const ability = {
  order: 30,   // lower acts first. Poisoners early, info late.
  prompt: { type: 'choosePlayers', count: 1, allowSelf: false, allowDead: false, text: 'Choose a player.' },
  resolve(ctx, choice) {
    // choice = what the player picked, e.g. ['p3'] (player ids)
  },
};

export default {
  name: 'Example',
  team: 'townsfolk',
  ability: '...',
  firstNight: ability,   // same thing every night? use the same object
  otherNights: ability,
};
```

* `prompt` can be left out: the player isn't asked anything, and `resolve(ctx, null)` still runs (good for "you learn…" abilities).
* `prompt` can also be a function `(ctx) => prompt | null`, e.g. to only ask once.
* `condition(ctx)` (optional): return `false` to skip this player tonight.
* `whileDead: true` lets dead players use it.
* Prompts of type `choosePlayers` may have `exclude: [ids]` (e.g. "different to last night").
* Abilities run **one at a time in `order`**. Only the player whose turn it is gets asked; a player who died earlier that night is skipped. When all are done, everyone sees their results together.

### Suggested order

| order | what |
|---|---|
| 1–9 | poison, drunk-making |
| 10–19 | protection |
| 20–29 | Demon kills |
| 30–39 | other kills / changes |
| 40–60 | information |

### Prompt types

| type | answer the `resolve` gets |
|---|---|
| `{ type: 'choosePlayers', count, allowSelf, allowDead, text }` | array of player ids |
| `{ type: 'chooseCharacter', options?, text }` | a character id (`options` defaults to the whole script) |
| `{ type: 'yesNo', text }` | `true` / `false` |
| `{ type: 'chooseOption', options: ['A', 'B'], text }` | one of the strings |
| `{ type: 'confirm', text }` | `true` |
| `{ type: 'guessCharacters', max, text }` | `[[playerId, characterId], …]` (Juggler) |

---

## 4. Day abilities

```js
day: {
  uses: 1,             // per game (leave out for unlimited)
  bluffable: true,     // ANYONE can publicly claim to use it — only the real one works
  label: 'Shoot a player',
  prompt: { type: 'choosePlayers', count: 1, allowSelf: false, allowDead: false, text: 'Who?' },
  resolve(ctx, [targetId]) {
    const t = ctx.player(targetId);
    ctx.announce(`${ctx.me.name} shoots ${t.name}!`);
    if (!ctx.impaired && ctx.registersAs(t, { team: 'demon' })) ctx.kill(t);
    else ctx.announce('Nothing happens.');
  },
},
```

`condition(ctx)` (optional) hides the ability when it returns `false` (e.g. only on day 1, only when dead).

`bluffable: true` matters: otherwise a bluffer could never fake a public ability.
When someone bluffs, `ctx.fake` and `ctx.impaired` are `true`, so effects do nothing automatically.

---

## 5. `ctx` — everything a character can do

**Who and what**

| | |
|---|---|
| `ctx.me` | this player `{ id, name, alive, … }` |
| `ctx.player(id)` | a player by id |
| `ctx.players()` / `ctx.alivePlayers()` / `ctx.others()` | lists of players |
| `ctx.neighbours(p)` | living neighbours left and right (`{ skipDead: false }` to include dead) |
| `ctx.name(p)` | a player's name |
| `ctx.nightNumber`, `ctx.dayNumber`, `ctx.isFirstNight`, `ctx.phase`, `ctx.dayEndedWithoutExecution` | timing |

**Characters and truth**

| | |
|---|---|
| `ctx.trueCharacter(p)` | real character id (the truth) |
| `ctx.teamOf(p)`, `ctx.alignmentOf(p)` | real team / `'good'`/`'evil'` |
| `ctx.registration(p)` | what abilities *see*: `{ character, team, alignment }` |
| `ctx.registersAs(p, { team, character, alignment })` | true/false, respecting misregistration |
| `ctx.character(id)`, `ctx.characterName(id)` | definition / name of a character |
| `ctx.scriptCharacters(team?)` | ids of characters in this game's script |
| `ctx.isInPlay(id)` | is anyone that character? |

👉 Info abilities should use `registration` / `registersAs`, not `trueCharacter`, so misregistering characters work.

**Effects** — automatically do nothing when `ctx.impaired` (pass `{ force: true }` to override)

| | |
|---|---|
| `ctx.kill(p, { cause })` | `cause: 'demon'` is blocked by protection |
| `ctx.poison(p)` | poisoned tonight + tomorrow; ends if this player dies |
| `ctx.makeDrunk(p, { expires })` | drunk until next dusk (or `'never'`) |
| `ctx.protect(p)` | safe from the Demon until dawn |
| `ctx.addStatus(p, kind, { expires, endsOnSourceDeath })` | any custom status. `expires`: `'dawn'`, `'dusk'`, `'never'`, or a night number (removed when that night starts) |
| status `'asleep'` | the player's night ability is skipped (Exorcist) |
| status `'safe-from-execution'` | the player survives being executed (Devil's Advocate) |
| `ctx.hasStatus(p, kind)`, `ctx.removeStatus(p, kind)` | |
| `ctx.isImpaired(p)` | is that player drunk/poisoned? |
| `ctx.changeCharacter(p, id)` | e.g. a Minion becomes the Demon |
| `ctx.setAlignment(p, 'good' \| 'evil')` | |
| `ctx.makeBelieve(p, id)` | drunk-style: p *thinks* they're `id`, their ability always malfunctions (use in `onSetup`) |
| `ctx.endGame(winner, reason)` | |

**Talking**

| | |
|---|---|
| `ctx.tell(text, to = me)` | private message (shown at the end of the night, saved in "My notes") |
| `ctx.announce(text)` | public message on every phone |
| `ctx.secret(text)` | a note only in the Storyteller log (the host's cheat view, and everyone's at the end) |
| `ctx.ask(prompt, 'name')` | at night: ask an extra question (an extra round before results) — e.g. when killed at night. The answer goes to `answers.name(ctx, answer)` in the same character file. (A function instead of a name also works, but is lost if the host reloads.) |
| `ctx.voteOf(p)` | how p voted in the current vote: `true`, `false`, or `undefined` |

**Being drunk or poisoned**

| | |
|---|---|
| `ctx.impaired` | `true` if this ability is drunk/poisoned/drunk-style/bluffed: effects do nothing. |
| `ctx.falseInfo` | `true` if this ability's information must be false (impaired, or the Vortox). The helpers use it. |
| `ctx.someoneDiedToday` | did anyone die during the day (at night: the day before)? |
| `ctx.bluffOf(p)` | the character an evil player claims (if they ticked "back me up"), else `null` |
| `ctx.bluffs()` | all backed-up bluffs `[{ player, character }]` |
| `ctx.demonBluffs()` | the good characters the Demon was told are not in play |

**Misc**

| | |
|---|---|
| `ctx.data` | storage for this player (e.g. `ctx.data.lastTarget`) |
| `ctx.globalData` | storage shared by all characters |
| `ctx.uses()`, `ctx.markUsed()` | count "once per game" uses |
| `ctx.random()`, `ctx.pick(arr)`, `ctx.shuffle(arr)`, `ctx.chance(0.5)` | randomness |

---

## 6. Helpers (they already handle false info and bluffs)

```js
import { pairInfo, numberInfo, yesNoInfo, characterInfo, falseCharacterFor } from '../engine/helpers.js';
```

| helper | example |
|---|---|
| `pairInfo(ctx, { team })` | "One of A and B is the X". Impaired → backs up an evil bluff of that team if one exists. If nobody fits: "There are no Outsiders in play." |
| `numberInfo(ctx, value, { min, max, format })` | a number; impaired → a different one |
| `yesNoInfo(ctx, truth, { yes, no })` | yes/no; impaired → the opposite |
| `characterInfo(ctx, player)` | "A is the X"; impaired → their bluff or a random character |
| `falseCharacterFor(ctx, player, { team })` | the lie to show for a player (their bluff if possible) |
| `claimedCharacter(ctx, player)` | the character they last claimed in the table talk ("I'm the Chef"), or `null` |

---

## 7. Recipes

**"You start knowing 2 players, one of whom is a particular Outsider"**

```js
import { pairInfo } from '../engine/helpers.js';
export default {
  name: 'My Info Role', team: 'townsfolk',
  ability: 'You start knowing that 1 of 2 players is a particular Outsider.',
  firstNight: { order: 40, resolve: (ctx) => pairInfo(ctx, { team: 'outsider' }) },
};
```

**"Each night, learn how many of your living neighbours are evil"**

```js
import { numberInfo } from '../engine/helpers.js';
const ability = {
  order: 50,
  resolve(ctx) {
    const n = ctx.neighbours().filter((p) => ctx.registersAs(p, { alignment: 'evil' })).length;
    numberInfo(ctx, n, { min: 0, max: 2, format: (x) => `${x} of your neighbours are evil.` });
  },
};
export default { name: '…', team: 'townsfolk', ability: '…', firstNight: ability, otherNights: ability };
```

**Drunk-style Outsider (thinks they're a Townsfolk)**

```js
export default {
  name: '…', team: 'outsider', ability: '…',
  onSetup(ctx) {
    const options = ctx.scriptCharacters('townsfolk').filter((id) => !ctx.isInPlay(id));
    ctx.makeBelieve(ctx.me, ctx.pick(options));
  },
};
```

**Minion that adds Outsiders**

```js
export default {
  name: '…', team: 'minion', ability: '…',
  modifyCounts(counts) { counts.outsider += 2; counts.townsfolk -= 2; },
};
```

**Registers as something else (sometimes)**

```js
registration(ctx) {
  if (ctx.chance(0.5)) return { character: ctx.pick(ctx.scriptCharacters('minion')), alignment: 'evil' };
  // return nothing = registers truthfully
},
```

**Demon that can kill itself to pass the role to a Minion**

Do the hand-over in `onDeath`: it runs *before* the engine checks whether a Demon is still alive.

```js
otherNights: {
  order: 20,
  prompt: { type: 'choosePlayers', count: 1, allowSelf: true, allowDead: true, text: 'Choose a player to kill.' },
  resolve(ctx, [id]) { ctx.kill(id, { cause: 'demon' }); },
},
onDeath(ctx, { cause, by }) {
  if (cause !== 'demon' || by !== ctx.me.id) return; // only when killing yourself
  const heir = ctx.pick(ctx.alivePlayers().filter((p) => ctx.teamOf(p) === 'minion'));
  if (heir) ctx.changeCharacter(heir, ctx.characterId);
},
```

**Learn something when you die at night**

```js
onDeath(ctx) {
  if (ctx.phase !== 'night') return;
  ctx.ask({ type: 'choosePlayers', count: 1, allowSelf: true, allowDead: true, text: 'Choose a player: learn their character.' }, 'learn');
},
answers: {
  learn: (ctx, [id]) => characterInfo(ctx, id),
},
```

**Something happens when you're nominated**

```js
onNominated(ctx, { nominator }) {
  if (!ctx.impaired && ctx.teamOf(nominator) === 'townsfolk' && !ctx.data.triggered) {
    ctx.data.triggered = true;
    ctx.announce(`${nominator.name} is executed!`);
    ctx.game.kill(nominator, { cause: 'execution' });
    return false; // no vote
  }
},
```

**Alternative win condition**

```js
checkWin(ctx) {
  if (ctx.dayNumber >= 5 && ctx.me.alive) return { winner: 'good', reason: `${ctx.me.name} survived to day 5.` };
},
```

---

## 8. Scripts

A script is a list of characters for a game, in `scripts/<name>.json`:

```json
{
  "name": "My first script",
  "characters": ["baker", "my-info-role", "imp", "poisoner"]
}
```

The host picks a script in the lobby and can tick characters on/off.
The engine deals characters randomly using the normal team counts (5–15 players).

---

## 9. Testing a character quickly

1. `npm start`, then open `http://localhost:3000/?local` in several tabs — each tab is a player.
   (`npm start` also checks every character file and tells you if one is broken.)
2. Or write a test in `test/` — see `test/engine.test.js` for examples using fixed characters.
3. If a character crashes, the game does not: the player sees "⚠️ Character error …" in their notes.
