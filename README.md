# Botc Host Bot

A Storyteller in everyone's pocket, for in-person social deduction games
(the "Blood on the Clocktower" style: good vs. evil, a Demon, Minions, night abilities, nominations and executions).

Everyone sits together and talks as usual. The phones do the Storyteller's job:

* **Secret characters** on each player's phone.
* **The night**: everyone closes their eyes and looks at their own phone. Players with a night
  ability choose on their phone; results are shown to everyone at the same time when all are done.
* **The automatic Storyteller**: night order, poison, drunkenness, protection, misregistration,
  deaths, and false info for drunk/poisoned players.
* **Evil bluffs**: evil players can tell the app which character they're claiming.
  When a drunk/poisoned player gets false info, the app backs up that bluff where it can.
* **The day**: a countdown timer (the host picks the time per day in the lobby, and can add or take away a minute;
  when time runs out the day ends), nominations, voting (with ghost votes), executions, and public "claim" abilities
  that anyone can use — or fake.
* **Win conditions**, and the full grimoire revealed at the end.
* **Table talk**: a chat on the day screen.
* **Bots** 🤖: the host can add bots in the lobby to fill seats or practise alone.
  By day they say their character and what they learnt in the chat (evil bots claim their bluff
  and make up false info for it), vote, and nominate — but only when they're angry about something
  (a clashing claim, their info pointing at you, you nominating them…), and they say why.
  Name a bot in the chat and it answers: what it is, what it learnt, who it suspects, or it defends itself
  when you accuse it (and holds a grudge).
* **AI bots** (optional): in the lobby the host can let a free, open AI model play the bots instead.
  Each bot gets only its own seat's view of the game, talks in its own style, bluffs when evil, and
  decides its night choices, nominations and votes. It answers what people say (name it, ask the table a
  question, or accuse it) and keeps private notes on who it suspects. It runs on the host's computer; nothing goes online.
  * *In this browser*: pick a model (Qwen 2.5 3B is the default, about 2.5 GB). It downloads once, then the
    browser keeps it. Needs Chrome or Edge on a computer with a reasonable graphics card (WebGPU).
  * *From a local app*: run [Ollama](https://ollama.com) (`ollama pull qwen2.5:14b`, about 9 GB; with less than
    12 GB of graphics memory use `qwen2.5:7b`) or LM Studio and enter its address (Ollama:
    `http://localhost:11434/v1`, LM Studio: `http://localhost:1234/v1`), then pick a model from the list.
    Bigger models play better; 14B answers in about 3 seconds on a recent graphics card. On the GitHub Pages site, let the app accept the site: Ollama needs
    `OLLAMA_ORIGINS=https://benvdweg.github.io`, LM Studio needs CORS switched on; the browser may also ask
    to allow access to local devices.
  * If the model is still loading, fails or answers nonsense, the simple bots play for it, so the game never stalls.
* **Storyteller log** 🕵️: everything that happens, secrets included (who is what, every choice, poison,
  protection, kills, bluffs). The host can open it any time as a cheat; everyone sees it when the game ends.
  (The host's phone *is* the game server, so the host can always see everything: pick a host you trust,
  or one who doesn't play.)

## Characters

Characters are small files in [`characters/`](characters/). The ones included are **examples** —
make your own! See the guide: **[docs/CHARACTERS.md](docs/CHARACTERS.md)**.

Scripts (which characters are in a game) live in [`scripts/`](scripts/): Trouble Brewing, and the
Teensyville scripts (5–6 players) Lleech of Distrust, Race to the Bottom and Frankenstein's Mayor.

## How it works

There is no server. **The phone that creates the game is the host**: it runs the game and keeps the secrets.
The other phones connect straight to it (WebRTC, via [PeerJS](https://peerjs.com)'s free matchmaking server).
So the whole app is just static files on GitHub Pages: **https://benvdweg.github.io/Botchostbot/**

* The host's phone must keep the app open during the game (it asks the screen to stay on).
* If the host's page reloads, the game is saved on that phone and continues; other phones reconnect by themselves.
* Players can reload too — they get their seat back.

## Put it online

Every push to `main` runs the tests and publishes the site with GitHub Actions
([`.github/workflows/pages.yml`](.github/workflows/pages.yml)). One-time setup on GitHub:
**Settings → Pages → Source: GitHub Actions**. (GitHub Pages needs a public repository, or a paid plan for private ones.)

## Run it locally

Needs [Node.js](https://nodejs.org) 20+. No dependencies to install.

```sh
npm start      # builds into _site/ and serves http://localhost:3000
npm test
```

Testing alone: open `http://localhost:3000/?local` in several tabs of the same browser.
In `?local` mode the tabs talk to each other directly (no internet), and each tab is a separate player.

## How a game goes

1. One person **creates a game** and gets a 4-letter code; the others **join** with it.
2. The host sorts the **seat order** (as you sit around the table) and picks the characters.
3. **Night 1**: everyone sees their character, then everyone answers a prompt, then everyone reads what they learnt.
4. **Day**: talk! Nominate and vote on the phones. The host ends the day.
5. Repeat until good or evil wins.

## Project layout

```
public/       the phone app (room.js = the host's game server, net.js = phone-to-phone)
engine/       game rules (the Storyteller) — no character knowledge
  game.js     phases, night rounds, voting, deaths, wins
  context.js  the `ctx` API characters use
  helpers.js  ready-made info abilities with false-info + bluff support
characters/   one file per character
scripts/      character lists
tools/        build (makes _site/, checks characters) and local server
test/         tests
```
