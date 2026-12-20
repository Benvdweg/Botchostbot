import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Game } from '../engine/game.js';
import { makeContext } from '../engine/context.js';
import { loadCharacters } from '../tools/load-characters.js';
import { botStep } from '../public/bots.js';

const characters = await loadCharacters();
const SCRIPTS = ['lleech-of-distrust', 'race-to-the-bottom', 'frankensteins-mayor'];
const scripts = Object.fromEntries(await Promise.all(SCRIPTS.map(async (id) => [id, JSON.parse(await readFile(new URL(`../scripts/${id}.json`, import.meta.url), 'utf8'))])));
const allIds = [...new Set(SCRIPTS.flatMap((id) => scripts[id].characters))];

function seeded(seed = 1) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

/** A game with fixed characters, seated in the given order (p0, p1, …). */
function fixedGame(ids, { script = allIds, seed = 7 } = {}) {
  const game = new Game({ players: ids.map((_, i) => ({ id: `p${i}`, name: `P${i}` })), characters, script, rng: seeded(seed) });
  game.assignCharacters = function () {
    this.players.forEach((p, i) => {
      p.character = ids[i];
      p.alignment = ['minion', 'demon'].includes(characters[ids[i]].team) ? 'evil' : 'good';
    });
    this.placeNextToDemon();
    for (const p of this.players) characters[p.character].onSetup?.(makeContext(this, p));
  };
  return game;
}

const ack = (g) => { const st = g.night?.stage; for (const p of g.players) if (g.night?.stage === st && ['reveal', 'results'].includes(st)) g.ack(p.id); };

/** Answer the night's questions: choices[playerId] = answer (or a list of answers, in order). Others pick the first allowed player / yes. */
function night(g, choices = {}) {
  if (g.night?.stage === 'reveal') ack(g);
  // choices[id] = one answer, or answers(a, b, …) for several questions in a row.
  const queue = Object.fromEntries(Object.entries(choices).map(([k, v]) => [k, v?.several ? [...v.several] : [v]]));
  while (g.phase === 'night' && g.night.stage === 'choices') {
    const [id, pr] = Object.entries(g.night.prompts)[0] ?? [];
    if (!id) break;
    let c = queue[id]?.length ? queue[id].shift() : undefined;
    if (c === undefined) {
      if (pr.type === 'choosePlayers') {
        const me = g.player(id);
        c = g.players.filter((p) => (pr.allowSelf || p !== me) && (pr.allowDead || p.alive) && !pr.exclude?.includes(p.id)).slice(0, pr.count ?? 1).map((p) => p.id);
      } else if (pr.type === 'yesNo') c = false;
      else if (pr.type === 'chooseCharacter') c = g.script[0];
      else c = true;
    }
    g.answer(id, c);
  }
}
const answers = (...several) => ({ several });
const results = (g, id) => (g.night?.messages[id] ?? []).join(' ');
const finish = (g, choices) => { night(g, choices); ack(g); };

test('the three Teensyville scripts: 6 Townsfolk, 2 Outsiders, 2 Minions, 1 Demon (+ Fabled)', () => {
  for (const id of SCRIPTS) {
    const s = scripts[id];
    for (const c of s.characters) assert.ok(characters[c], `${id}: ${c} exists`);
    const count = (team) => s.characters.filter((c) => characters[c].team === team).length;
    assert.deepEqual([count('townsfolk'), count('outsider'), count('minion'), count('demon')], [6, 2, 2, 1], id);
    assert.ok(count('fabled') >= 1, `${id} has its Fabled`);
  }
});

test('bots can play each Teensyville script to the end with 5 and 6 players', () => {
  for (const id of SCRIPTS) {
    for (const n of [5, 6]) {
      for (let seed = 1; seed <= 6; seed++) {
        const rnd = seeded(seed * 31 + n);
        const players = Array.from({ length: n }, (_, i) => ({ id: `b${i}`, name: `Bot${i}` }));
        const g = new Game({ players, characters, script: scripts[id].characters, rng: rnd });
        g.start();
        const ids = players.map((p) => p.id);
        for (let i = 0; i < 600 && !g.winner; i++) {
          if (botStep(g, ids, rnd, i * 60000).acted) continue;
          if (g.phase === 'day') { if (g.day.vote) g.closeVote(); else g.endDay(); }
        }
        assert.ok(g.winner, `${id}, ${n} players, seed ${seed}: game ended`);
        const errors = g.players.flatMap((p) => p.inbox).filter((m) => m.text.startsWith('⚠️'));
        assert.deepEqual(errors, [], `${id}, ${n} players, seed ${seed}: no character errors`);
      }
    }
  }
});

test('Sentinel: the number of Outsiders may be one more or one fewer', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const players = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));
    const g = new Game({ players, characters, script: scripts['frankensteins-mayor'].characters, rng: seeded(seed) });
    g.start();
    seen.add(g.players.filter((p) => characters[p.character].team === 'outsider').length);
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2]);
});

test('Lunatic thinks they are the Demon, gets fake Demon info, kills nobody; the Demon learns their choices', () => {
  const g = fixedGame(['lleech', 'lunatic', 'poisoner', 'chef', 'empath']);
  g.start();
  night(g, { p0: ['p3'] });
  assert.equal(g.viewFor('p1').you.character.id, 'lleech');
  assert.equal(g.viewFor('p1').you.alignment, 'evil');
  assert.match(results(g, 'p1'), /Your minions:/);
  assert.match(results(g, 'p0'), /P1 is the Lunatic/);
  assert.doesNotMatch(results(g, 'p2'), /P1/); // the Poisoner doesn't learn about the Lunatic
  ack(g);
  g.endDay();
  night(g, { p1: ['p4'], p0: ['p3'] });
  assert.equal(g.player('p4').alive, true, "the Lunatic's kill does nothing");
  assert.match(results(g, 'p0'), /The Lunatic \(P1\) chose P4/);
});

test('Marionette sits next to the Demon, thinks they are good, and only the Demon knows', () => {
  const g = fixedGame(['vortox', 'chef', 'empath', 'marionette', 'mayor']);
  g.start();
  const mario = g.players.find((p) => p.character === 'marionette');
  const demon = g.players.find((p) => p.character === 'vortox');
  const ctx = makeContext(g, demon);
  assert.ok(ctx.neighbours(demon).includes(mario), 'seated next to the Demon');
  assert.equal(g.viewFor(mario.id).you.alignment, 'good');
  night(g);
  assert.doesNotMatch(results(g, mario.id), /demon/i);
  assert.match(results(g, demon.id), new RegExp(`${mario.name} is your Marionette`));
});

test('Lleech: host is poisoned, the Lleech cannot die while the host lives, and dies with the host', () => {
  const g = fixedGame(['lleech', 'chef', 'empath', 'slayer', 'mayor']);
  g.start();
  finish(g, { p0: ['p1'] });
  assert.ok(g.isImpaired(g.player('p1')), 'host poisoned');
  g.useDayAbility('p3', 'slayer', ['p0']);
  assert.equal(g.player('p0').alive, true, 'the Slayer cannot kill the Lleech');
  g.kill(g.player('p1'), { cause: 'execution' });
  assert.equal(g.player('p0').alive, false);
  assert.equal(g.winner, 'good');
});

test('Zombuul: first death is fake, it kills only if nobody died today, the second death is real', () => {
  const g = fixedGame(['zombuul', 'chef', 'empath', 'ravenkeeper', 'mayor', 'oracle']);
  g.start();
  finish(g);
  g.nominate('p1', 'p0');
  for (const p of g.players) g.vote(p.id, true);
  g.endDay();
  assert.equal(g.player('p0').alive, false, 'looks dead');
  assert.equal(g.winner, null, 'the game goes on');
  assert.equal(g.night.prompts.p0, undefined, 'someone died today: no kill');
  finish(g);
  g.endDay(); // nobody died today
  night(g, { p0: ['p4'] });
  assert.equal(g.player('p4').alive, false, 'the "dead" Zombuul kills');
  ack(g);
  g.nominate('p1', 'p0');
  for (const p of g.players) if (g.canVote(p)) g.vote(p.id, true);
  g.endDay();
  assert.equal(g.winner, 'good');
});

test('Vortox: Townsfolk get false info, and a day without execution makes evil win', () => {
  const g = fixedGame(['empath', 'vortox', 'chef', 'scarletwoman', 'mayor', 'clockmaker']);
  g.start();
  night(g);
  assert.doesNotMatch(results(g, 'p0'), /^1 of/, 'the Empath (true: 1) hears something else');
  ack(g);
  g.endDay();
  assert.equal(g.winner, 'evil');
});

test("Devil's Advocate: the chosen player survives their execution, and may not be chosen twice in a row", () => {
  const g = fixedGame(['imp', 'devilsadvocate', 'chef', 'empath', 'mayor']);
  g.start();
  finish(g, { p1: ['p2'] });
  g.nominate('p3', 'p2');
  for (const p of g.players) g.vote(p.id, true);
  g.endDay();
  assert.equal(g.player('p2').alive, true);
  assert.ok(g.publicLog.some((l) => l.text === 'P2 does not die.'));
  assert.throws(() => night(g, { p1: ['p2'] }), /may not choose P2/);
});

test('Exorcist: the chosen Demon learns who they are and does not wake', () => {
  const g = fixedGame(['imp', 'exorcist', 'chef', 'empath', 'mayor']);
  g.start();
  finish(g);
  g.endDay();
  night(g, { p1: ['p0'] });
  assert.equal(g.night.stage, 'results');
  assert.ok(g.players.every((p) => p.alive), 'the Demon did not kill');
  assert.match(results(g, 'p0'), /it is P1/);
});

test('Courtier: the chosen character is drunk for 3 nights and 3 days', () => {
  const g = fixedGame(['imp', 'courtier', 'empath', 'chef', 'mayor', 'oracle', 'sage', 'clockmaker'], { script: [...allIds, 'imp'] });
  g.start();
  night(g, { p1: answers(true, 'empath') });
  const empath = g.player('p2');
  for (let i = 0; i < 3; i++) {
    assert.ok(g.isImpaired(empath), `still drunk (night ${g.nightNumber})`);
    ack(g);
    assert.ok(g.isImpaired(empath), `still drunk (day ${g.dayNumber})`);
    g.endDay();
    night(g, { p0: [`p${7 - i}`] });
    assert.equal(g.winner, null);
  }
  assert.ok(!g.isImpaired(empath), 'sober on night 4');
});

test('Juggler: guesses on day 1, learns the number right that night', () => {
  const g = fixedGame(['imp', 'juggler', 'chef', 'empath', 'mayor'], { script: [...allIds, 'imp'] });
  g.start();
  finish(g);
  assert.ok(g.dayActions(g.player('p2')).some((a) => a.characterId === 'juggler'), 'anyone may (pretend to) juggle');
  g.useDayAbility('p1', 'juggler', [['p0', 'imp'], ['p2', 'chef'], ['p3', 'mayor']]);
  g.endDay();
  night(g, { p0: ['p4'] });
  assert.match(results(g, 'p1'), /You juggled 2 of 3 correctly/);
});

test('Klutz: when dead, choosing an evil player makes good lose', () => {
  const g = fixedGame(['imp', 'klutz', 'chef', 'empath', 'mayor']);
  g.start();
  finish(g);
  assert.ok(!g.dayActions(g.player('p1')).some((a) => a.characterId === 'klutz'), 'not while alive');
  g.endDay();
  finish(g, { p0: ['p1'] });
  g.useDayAbility('p1', 'klutz', ['p0']);
  assert.equal(g.winner, 'evil');
});

test('Pixie: mad about the character → gains its ability when that player dies', () => {
  const g = fixedGame(['imp', 'pixie', 'slayer', 'empath', 'mayor']);
  g.rng = () => 0; // the Pixie learns the first Townsfolk: the Slayer
  g.start();
  finish(g);
  g.say('p1', "I'm the Slayer!");
  g.endDay();
  finish(g, { p0: ['p2'] });
  assert.equal(g.player('p1').character, 'slayer');
  g.useDayAbility('p1', 'slayer', ['p0']);
  assert.equal(g.winner, 'good');
});

test('Doomsayer: a player of the same alignment dies', () => {
  const g = fixedGame(['imp', 'poisoner', 'chef', 'empath', 'mayor', 'oracle'], { script: [...scripts['race-to-the-bottom'].characters, 'imp', 'poisoner', 'chef', 'oracle'] });
  g.start();
  finish(g);
  assert.ok(g.dayActions(g.player('p2')).some((a) => a.characterId === 'doomsayer'));
  g.useDayAbility('p2', 'doomsayer', null);
  const dead = g.players.filter((p) => !p.alive);
  assert.equal(dead.length, 1);
  assert.equal(dead[0].alignment, 'good');
});

test('Sage learns the Demon is one of two players; Oracle counts the evil dead; Clockmaker and Dreamer tell the truth', () => {
  const g = fixedGame(['zombuul', 'sage', 'clockmaker', 'dreamer', 'oracle', 'poisoner']);
  g.start();
  night(g, { p5: ['p5'], p3: ['p0'] });
  assert.match(results(g, 'p2'), /1 step/); // p0 and p5 sit next to each other
  assert.match(results(g, 'p3'), /P0 is the (Zombuul or the .+|.+ or the Zombuul)\./);
  ack(g);
  g.nominate('p2', 'p5');
  for (const p of g.players) g.vote(p.id, true);
  g.endDay();
  night(g, { p5: [], p3: ['p0'] });
  assert.match(results(g, 'p4'), /1 dead player\(s\) are evil/);
  ack(g);
  g.endDay();
  night(g, { p0: ['p1'] });
  assert.match(results(g, 'p1'), /The Demon is (P0 or P\d|P\d or P0)\./);
});
