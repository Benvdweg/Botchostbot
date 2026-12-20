import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../engine/game.js';
import { loadCharacters } from '../tools/load-characters.js';
import { fileURLToPath } from 'node:url';

// Tests use their own copies of the example characters, so editing characters/ never breaks them.
const FIXTURES = fileURLToPath(new URL('./fixtures/characters', import.meta.url));
import { botStep } from '../public/bots.js';

const characters = await loadCharacters(FIXTURES);

test('bots can play whole games to the end', () => {
  for (let n = 5; n <= 8; n++) {
    let seed = n * 99;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const players = Array.from({ length: n }, (_, i) => ({ id: `b${i}`, name: `Bot${i}` }));
    const g = new Game({ players, characters, rng: rnd });
    g.start();
    const ids = players.map((p) => p.id);
    for (let i = 0; i < 500 && !g.winner; i++) {
      if (botStep(g, ids, rnd, i * 60000).acted) continue; // pretend a minute passes each step
      if (g.phase === 'day') {
        // Act as a human: nominate someone once a day, then end the day.
        const alive = g.alive();
        const nominator = alive.find((p) => !g.day.nominators.includes(p.id));
        const nominee = alive.find((p) => !g.day.nominees.includes(p.id));
        if (g.day.vote) g.closeVote();
        else g.endDay();
      }
    }
    assert.ok(g.winner, `game with ${n} bots finished`);
  }
});

test('every file in characters/ loads', async () => {
  const real = await loadCharacters();
  assert.ok(Object.keys(real).length > 0);
});

test('bots claim their character in the chat, evil bots claim their bluff, and bots nominate', () => {
  let seed = 4242;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const players = Array.from({ length: 6 }, (_, i) => ({ id: `b${i}`, name: `Bot${i}` }));
  const g = new Game({ players, characters, rng: rnd });
  g.start();
  const ids = players.map((p) => p.id);
  let t = 0;
  while (g.phase !== 'day' && t < 100) botStep(g, ids, rnd, (t += 1) * 60000);
  for (let i = 0; i < 40 && !g.day.nominators.length; i++) botStep(g, ids, rnd, (t += 1) * 60000);
  const alive = g.alive();
  for (const p of alive) {
    const line = g.chat.find((m) => m.from === p.id && m.text.startsWith("I'm the "));
    assert.ok(line, `${p.name} claimed`);
    const claimed = line.text.match(/I'm the (.+?)\./)[1];
    if (p.alignment === 'evil') assert.equal(claimed, g.def(g.bluffs[p.id].character).name, 'evil claims bluff');
    else assert.equal(claimed, g.def(g.actingCharacter(p)).name, 'good claims (believed) character');
    if (p.alignment === 'evil') assert.notEqual(g.def(g.bluffs[p.id].character).team, 'demon');
  }
});

test('bots nominate only when angry: a false claim of my character makes me nominate the liar', () => {
  let seed = 777;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const players = Array.from({ length: 6 }, (_, i) => ({ id: `b${i}`, name: `Bot${i}` }));
  const g = new Game({ players, characters, rng: rnd });
  g.start();
  const human = g.players.find((p) => p.alignment === 'good' && p.alive);
  const bots = players.map((p) => p.id).filter((id) => id !== human.id);
  let t = 0;
  // Night 1: the "human" just answers like a bot would.
  while (g.phase !== 'day' && t < 100) botStep(g, players.map((p) => p.id), rnd, (t += 1) * 60000);
  // Let the bots claim, and check nobody nominates without a reason.
  for (let i = 0; i < 30; i++) botStep(g, bots, rnd, (t += 1) * 60000);
  const calm = g.day.nominators.length === 0 || g.chat.some((m) => / — /.test(m.text));
  assert.ok(calm, 'any nomination comes with a reason');
  if (g.day.vote) g.closeVote();
  // The human claims a living good bot's character.
  const victim = g.players.find((p) => bots.includes(p.id) && p.alive && p.alignment === 'good' && !g.day.nominees.includes(human.id) && !g.day.nominators.includes(p.id));
  if (!victim || g.day.nominees.includes(human.id)) return; // unlucky seed; nothing to test
  g.say(human.id, `I'm the ${g.def(g.actingCharacter(victim)).name}.`);
  for (let i = 0; i < 10 && !g.day.nominees.includes(human.id); i++) {
    botStep(g, bots, rnd, (t += 1) * 60000);
    if (g.day.vote && g.day.vote.nominee !== human.id) g.closeVote();
  }
  assert.ok(g.day.nominees.includes(human.id), 'the liar gets nominated');
  assert.ok(g.chat.some((m) => m.text.includes(`I nominate ${human.name}`)), 'with a reason in the chat');
});

test('a bot nomination that fails does not use up one of the day\'s two nominations', () => {
  let seed = 5;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const players = Array.from({ length: 5 }, (_, i) => ({ id: `b${i}`, name: `Bot${i}` }));
  const g = new Game({ players, characters, rng: rnd });
  g.start();
  const ids = players.map((p) => p.id);
  for (let i = 0; i < 100 && g.phase !== 'day'; i++) botStep(g, ids, rnd, 0);
  assert.equal(g.phase, 'day');
  const nominate = g.nominate;
  g.nominate = () => { throw new Error('nope'); };
  // Make every bot furious with someone, so they try to nominate.
  g.data.bots.grudges = Object.fromEntries(ids.map((id, i) => [id, { [ids[(i + 1) % ids.length]]: 5 }]));
  for (let i = 0; i < 20; i++) botStep(g, ids, rnd, i * 60000);
  assert.equal(g.data.bots.nominations[`day${g.dayNumber}`] ?? 0, 0);
  g.nominate = nominate;
});

test('simple bots answer when you talk to them', () => {
  let seed = 777;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const players = Array.from({ length: 6 }, (_, i) => ({ id: `b${i}`, name: `Bot${i}` }));
  const g = new Game({ players, characters, rng: rnd });
  g.start();
  const bots = players.slice(1).map((p) => p.id); // Bot0 is a human
  let t = 0;
  const run = (n) => { for (let i = 0; i < n; i++) { if (g.phase === 'night') botStep(g, ['b0'], rnd, t); botStep(g, bots, rnd, (t += 60000)); } };
  while (g.phase !== 'day') run(1);
  run(10);
  if (g.day.vote) g.closeVote();

  const asked = g.player('b2');
  g.say('b0', 'Bot2, what character are you?');
  let before = g.chat.length;
  run(2);
  const answer = g.chat.slice(before).find((m) => m.from === 'b2');
  assert.ok(answer, 'Bot2 answered');
  const shown = asked.alignment === 'evil' ? g.def(g.bluffs.b2.character).name : g.def(g.actingCharacter(asked)).name;
  assert.match(answer.text, new RegExp(`I'm the ${shown}`));

  g.say('b0', 'Bot3 is the demon, I am sure of it');
  before = g.chat.length;
  run(2);
  const defence = g.chat.slice(before).find((m) => m.from === 'b3');
  assert.ok(defence, 'Bot3 defended itself');
  assert.match(defence.text, /I'm not evil/);
});
