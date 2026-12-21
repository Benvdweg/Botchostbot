// AI bots (public/aiBots.js) with a fake model: they must play whole games, use the model's choices,
// fall back to the simple bots when the model talks nonsense, and only ever see their own seat's secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Game } from '../engine/game.js';
import { loadCharacters } from '../tools/load-characters.js';
import { AiBots, parseReply } from '../public/aiBots.js';
import { botStep } from '../public/bots.js';

const characters = await loadCharacters(fileURLToPath(new URL('./fixtures/characters', import.meta.url)));

/** A fake model: answers each question with the first option it offers. */
function sensibleModel(log = []) {
  return {
    ready: true,
    async chat(messages, { still = () => true } = {}) {
      if (!still()) return '';
      const q = messages[1].content;
      log.push({ system: messages[0].content, question: q });
      const list = (label) => q.match(new RegExp(`${label}:? ([^.\\n]+)\\.`))?.[1].split(/, | \| /) ?? [];
      if (q.includes('"players"')) {
        const n = Number(q.match(/Choose (\d+) player/)?.[1] ?? 1);
        return JSON.stringify({ players: list('from').slice(0, n) });
      }
      if (q.includes('Safe choices')) return JSON.stringify({ character: list('Safe choices')[0] });
      if (q.includes('"character"')) return JSON.stringify({ character: list('from')[0] });
      if (q.includes('"option"')) return JSON.stringify({ option: list('one of')[0] });
      if (q.includes('"yes"')) return '{"yes": true}';
      if (q.includes('"vote"')) return 'Sure. {"vote": true, "say": ""}';
      const nominate = q.match(/suspicious enough of them: ([^.\n]+)\./)?.[1].split(', ')[0] ?? 'none';
      return JSON.stringify({ say: 'I have my eye on someone.', nominate });
    },
  };
}
const nonsenseModel = { ready: true, chat: async () => 'I am a teapot' };

function newGame(n, seed) {
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const players = Array.from({ length: n }, (_, i) => ({ id: `b${i}`, name: `Bot${i}` }));
  const g = new Game({ players, characters, rng: rnd });
  g.start();
  return { g, ids: players.map((p) => p.id), rnd };
}

/** Run the bots until the game ends; act as the host when they have nothing left to do. */
async function play(g, ai, ids) {
  let now = Date.now();
  for (let i = 0; i < 2000 && !g.winner; i++) {
    let answered = false;
    const r = ai.step(g, ids, () => { answered = true; }, (now += 60_000));
    await new Promise((res) => setTimeout(res, 0)); // let the model's answers arrive
    if (r.acted || answered || ai.busy.size) continue;
    if (g.phase === 'day') { if (g.day.vote) g.closeVote(); else g.endDay(); }
  }
}

test('AI bots play whole games to the end', async () => {
  for (let n = 5; n <= 8; n++) {
    const { g, ids, rnd } = newGame(n, n * 77);
    await play(g, new AiBots(sensibleModel(), rnd), ids);
    assert.ok(g.winner, `game with ${n} AI bots finished`);
  }
});

test('AI bots talk, nominate and vote with what the model says', async () => {
  const { g, ids, rnd } = newGame(7, 1234);
  await play(g, new AiBots(sensibleModel(), rnd), ids);
  assert.ok(g.chat.some((m) => m.text === 'I have my eye on someone.'), 'the model wrote the table talk');
  assert.ok(g.publicLog.some((l) => /nominates/.test(l.text)), 'a bot nominated');
});

test('the same AI bots play a second game in the room just like the first', async () => {
  const log = [];
  const model = sensibleModel(log);
  const first = newGame(7, 7 * 77);
  const ai = new AiBots(model, first.rnd);
  await play(first.g, ai, first.ids);
  assert.ok(first.g.winner);

  const second = newGame(7, 6 * 77); // same seat ids and day numbers as the first game
  const asked = log.length;
  await play(second.g, ai, second.ids);
  assert.ok(second.g.winner, 'the second game finished');
  assert.ok(log.length > asked, 'the model was asked again');
  assert.ok(second.g.chat.some((m) => m.text === 'I have my eye on someone.'), 'the bots talk in the second game');
  const evil = second.g.players.filter((p) => p.alignment === 'evil');
  assert.ok(evil.every((p) => second.g.bluffs[p.id]), 'every evil bot picked a cover story');
});

test('a model that talks nonsense never stalls the game: the simple bots take over', async () => {
  const { g, ids, rnd } = newGame(6, 99);
  await play(g, new AiBots(nonsenseModel, rnd), ids);
  assert.ok(g.winner);
});

test("each bot only sees its own seat's secrets", async () => {
  const log = [];
  const { g, ids, rnd } = newGame(7, 555);
  await play(g, new AiBots(sensibleModel(log), rnd), ids);
  for (const { system } of log) {
    const me = g.players.find((p) => system.startsWith(`You are ${p.name},`));
    for (const other of g.players) {
      if (other === me) continue;
      // The Storyteller log writes "Name (Character)": that must never reach another player's prompt.
      assert.ok(!system.includes(`${other.name} (${g.def(other.character).name})`), `${me.name} must not see ${other.name}'s character`);
    }
  }
  assert.ok(log.length > 20, 'the model was asked many times');
});

/** Bot0 is a human; the rest are AI bots. Plays until day 1 has started and the bots have had their say. */
async function dayWithHuman(log) {
  const { g, ids, rnd } = newGame(6, 321);
  const bots = ids.slice(1);
  const ai = new AiBots(sensibleModel(log), rnd);
  let now = Date.now();
  const run = async (steps) => {
    for (let i = 0; i < steps; i++) {
      if (g.phase === 'night') botStep(g, ['b0'], rnd, now); // the human taps through the night
      const v = g.day?.vote;
      if (v && v.votes.b0 === undefined && g.canSubmitVote(g.player('b0'))) g.vote('b0', false); // and votes no
      ai.step(g, bots, () => {}, (now += 60_000));
      await new Promise((res) => setTimeout(res, 0));
    }
  };
  while (g.phase !== 'day') await run(1);
  await run(40);
  return { g, run };
}

test('when you talk to a bot by name, that bot answers you', async () => {
  const log = [];
  const { g, run } = await dayWithHuman(log);
  const named = g.players[3];
  g.say('b0', `${named.name}, what did you learn last night?`);
  const before = g.chat.length;
  await run(10);
  assert.ok(g.chat.slice(before).some((m) => m.from === named.id), `${named.name} answered`);
  assert.ok(log.some((l) => l.question.includes(`Bot0 just said: "${named.name}, what did you learn last night?" (talking to you)`)), 'the model saw the question');
});

test('a question to the table gets an answer', async () => {
  const { g, run } = await dayWithHuman([]);
  g.say('b0', 'Who does everyone suspect?');
  const before = g.chat.length;
  await run(10);
  assert.ok(g.chat.slice(before).some((m) => m.from !== 'b0'), 'a bot answered');
});

test('replies are read even with extra text around the JSON', () => {
  assert.deepEqual(parseReply('Okay! {"vote": false} done'), { vote: false });
  assert.equal(parseReply('no json here'), null);
});
