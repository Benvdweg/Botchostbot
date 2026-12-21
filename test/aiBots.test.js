// AI bots (public/aiBots.js) with a fake model: they must play whole games, use the model's choices,
// fall back to the simple bots when the model talks nonsense, and only ever see their own seat's secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Game } from '../engine/game.js';
import { loadCharacters } from '../tools/load-characters.js';
import { AiBots, parseReply, factSheet } from '../public/aiBots.js';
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
      if (q.includes('"thoughts"')) {
        const first = q.match(/alive players: ([^)]+)\)/)?.[1].split(', ')[0];
        return JSON.stringify({ thoughts: 'I have thought it through.', suspect: first, share: 'Nothing odd.', nominate: first });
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

test('the fact sheet lists claims, clashes, changed claims, info, deaths and votes', () => {
  const p = (id, name, alive = true, ghostVote = true) => ({ id, name, alive, ghostVote });
  const view = {
    you: { id: 'a' },
    dayNumber: 2,
    script: ['Washerwoman', 'Empath', 'Undertaker', 'Soldier', 'Imp'].map((name) => ({ name })),
    players: [p('a', 'Anna'), p('b', 'Ben'), p('c', 'Clara'), p('d', 'Dirk', false), p('e', 'Eva'), p('f', 'Femke')],
    chat: [
      { when: 'Day 1', from: 'c', name: 'Clara', text: "I'm the Washerwoman. One of Femke or Eva is the Undertaker." },
      { when: 'Day 1', from: 'e', name: 'Eva', text: 'I am the Empath, I got a 0.' },
      { when: 'Day 1', from: 'b', name: 'Ben', text: "I'm the soldier!" },
      { when: 'Day 2', from: 'e', name: 'Eva', text: "Fine, I'm the Washerwoman. Dirk was evil." },
    ],
    publicLog: [
      { when: 'Day 1', text: 'Ben nominates Dirk.' },
      { when: 'Day 1', text: '4 vote(s) to execute Dirk (Anna, Ben, Clara, Eva). Needed: 3.' },
      { when: 'Day 1', text: 'Dirk is about to be executed.' },
      { when: 'Day 1', text: 'Dirk is executed.' },
      { when: 'Day 2', text: 'Nobody died in the night.' },
    ],
  };
  const sheet = factSheet(view);
  assert.match(sheet, /- Anna \(you\): alive\. has not said what character they are\. voted to execute Dirk \(day 1\)\./);
  assert.match(sheet, /- Ben: alive\. claims the Soldier\./, 'claims are matched case-insensitively to the script');
  assert.match(sheet, /- Eva: alive\. claims the Washerwoman \(changed claim: first the Empath\)/);
  assert.match(sheet, /Clara: alive\. claims the Washerwoman\. said on day 1: "I'm the Washerwoman\. One of Femke or Eva is the Undertaker\."/);
  assert.match(sheet, /Clash: Clara and Eva both claim the Washerwoman\./);
  assert.match(sheet, /- Dirk: dead, executed on day 1, ghost vote left\./);
  assert.match(sheet, /day 1: Ben nominated Dirk: 4 of 3 needed votes \(Anna, Ben, Clara, Eva\), enough to be executed\./);
  assert.match(sheet, /5 of 6 players are alive\./);
});

test('AI bots think the day through in private before talking more than their opening claim', async () => {
  const log = [];
  const { g, ids, rnd } = newGame(6, 5 * 77);
  await play(g, new AiBots(sensibleModel(log), rnd), ids);
  let checked = 0;
  for (const when of new Set(g.chat.map((m) => m.when))) {
    for (const id of new Set(g.chat.filter((m) => m.when === when).map((m) => m.from))) {
      const p = g.player(id);
      const mine = (l) => l.system.startsWith(`You are ${p.name},`) && l.system.includes(`It is ${when.toLowerCase()}.`);
      const planned = log.findIndex((l) => l.question.startsWith(`It is the start of ${when.toLowerCase()}`) && l.system.startsWith(`You are ${p.name},`));
      const talks = log.map((l, i) => (mine(l) && /"say"/.test(l.question) && !/"vote"/.test(l.question) ? i : -1)).filter((i) => i >= 0);
      // Evil bots plan their story before their first message; good bots may open with their claim first.
      const mustBeBefore = p.alignment === 'evil' ? talks[0] : talks[1];
      if (mustBeBefore === undefined) continue;
      assert.ok(planned >= 0 && planned < mustBeBefore, `${p.name} (${p.alignment}) planned in time on ${when}`);
      checked++;
    }
  }
  assert.ok(checked > 0, 'some bots talked enough to check');
  assert.ok(log.some((l) => l.system.includes('Your plan for today, thought through in private this morning: I have thought it through.')));
});

test('once everyone has spoken, a bot makes its planned nomination even if the model forgets to', async () => {
  const forgetful = sensibleModel();
  const chat = forgetful.chat;
  forgetful.chat = async (messages, opts) => {
    const r = await chat(messages, opts);
    return messages[1].content.includes('"say"') ? JSON.stringify({ say: 'Hmm.', nominate: 'none' }) : r;
  };
  const { g, ids, rnd } = newGame(6, 5 * 77);
  const ai = new AiBots(forgetful, rnd);
  let now = Date.now();
  for (let i = 0; i < 200 && !(g.phase === 'day' && g.publicLog.some((l) => / nominates /.test(l.text))); i++) {
    ai.step(g, ids, () => {}, (now += 60_000));
    await new Promise((res) => setTimeout(res, 0));
  }
  assert.ok(g.publicLog.some((l) => / nominates /.test(l.text)), 'a bot nominated on day 1');
});

test("an evil AI bot is told who its teammates are, a good one isn't", async () => {
  const { g, ids, rnd } = newGame(7, 7 * 77);
  for (let i = 0; i < 50 && g.phase !== 'day'; i++) botStep(g, ids, rnd, Date.now());
  const ai = new AiBots(sensibleModel(), rnd);
  const demon = g.players.find((p) => g.teamOf(p) === 'demon');
  const minion = g.players.find((p) => g.teamOf(p) === 'minion' && !p.believes);
  const good = g.players.find((p) => p.alignment === 'good');
  const teamLine = (p) => ai.situation(g, p.id).split('\n').find((l) => l.startsWith('Your evil team: ')) ?? '';
  assert.ok(teamLine(minion).includes(`${demon.name} (your Demon)`), teamLine(minion));
  assert.ok(teamLine(demon).includes(`${minion.name} (your Minion)`), teamLine(demon));
  assert.doesNotMatch(ai.situation(g, good.id), /Your evil team/);
});
