import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../engine/game.js';
import { loadCharacters } from '../tools/load-characters.js';
import { fileURLToPath } from 'node:url';
import imp from '../characters/imp.js';

// Tests use their own copies of the example characters, so editing characters/ never breaks them.
const FIXTURES = fileURLToPath(new URL('./fixtures/characters', import.meta.url));
import { pairInfo } from '../engine/helpers.js';

const examples = await loadCharacters(FIXTURES);

// Deterministic random numbers.
function seeded(seed = 1) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}
const names = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));

/** Make a game with fixed characters instead of random ones. */
function fixedGame(chars, extra = {}, defs = examples) {
  const g = new Game({ players: names(chars.length), characters: defs, rng: seeded(7), ...extra });
  g.assignCharacters = function () {
    this.players.forEach((p, i) => {
      p.character = chars[i];
      p.alignment = ['minion', 'demon'].includes(defs[chars[i]].team) ? 'evil' : 'good';
    });
    for (const p of this.players) this.def(p.character).onSetup?.(makeCtxFor(this, p));
  };
  return g;
}
import { makeContext as makeCtxFor } from '../engine/context.js';

/** Everyone answers their prompt (dummies pick themselves) using `choices[playerId]`. */
/** Answer prompts one by one (in night order) until the night's choices are done,
 *  or until someone listed in stopAt is asked. */
function playChoices(g, choices = {}, { stopAt = [] } = {}) {
  let first = true;
  while (g.phase === 'night' && g.night.stage === 'choices') {
    const [id, pr] = Object.entries(g.night.prompts)[0] ?? [];
    if (!id) return;
    if (!first && stopAt.includes(id)) return;
    first = false;
    const p = g.player(id);
    let c = choices[id];
    if (c === undefined) c = pr.type === 'choosePlayers' ? [pr.allowSelf ? p.id : g.players.find((x) => x !== p && (pr.allowDead || x.alive)).id] : true;
    g.answer(id, c);
  }
}
const ackAll = (g) => { for (const p of g.players) if (g.phase === 'night') g.ack(p.id); };

test('random setup fills teams from the script', () => {
  for (let n = 5; n <= 8; n++) {
    const g = new Game({ players: names(n), characters: examples, rng: seeded(n) });
    g.start();
    const teams = g.players.map((p) => g.teamOf(p));
    assert.equal(teams.filter((t) => t === 'demon').length, 1);
    assert.ok(teams.filter((t) => t === 'minion').length >= 1);
    assert.equal(g.phase, 'night');
    assert.equal(g.night.stage, 'reveal');
    assert.ok(g.demonBluffs.length <= 3);
  }
});

test('a full night: poison stops a protect, demon kills', () => {
  // p0 Shade, p1 Venomist, p2 Guard, p3 Witness, p4 Villager
  const g = fixedGame(['shade', 'venomist', 'guard', 'witness', 'villager']);
  g.start();
  ackAll(g);
  assert.equal(g.night.stage, 'choices');
  assert.equal(g.night.prompts.p0, undefined, 'demon does not act night 1');
  assert.ok(g.night.prompts.p1, 'venomist is asked');
  playChoices(g, { p1: ['p4'] });
  assert.equal(g.night.stage, 'results');
  assert.match(g.night.messages.p0.join(' '), /minions: P1/);
  assert.match(g.night.messages.p1.join(' '), /demon: P0/);
  assert.match(g.night.messages.p3.join(' '), /One of .* is the /);
  ackAll(g);
  assert.equal(g.phase, 'day');
  assert.ok(g.hasStatus(g.player('p4'), 'poisoned'));
  g.endDay();
  assert.equal(g.phase, 'night');
  assert.ok(!g.hasStatus(g.player('p4'), 'poisoned'), 'poison wears off at dusk');

  // Night 2: Venomist poisons the Guard, Guard protects P3, Shade attacks P3 -> P3 dies (guard poisoned)
  playChoices(g, { p1: ['p2'], p2: ['p3'], p0: ['p3'] });
  ackAll(g);
  assert.equal(g.player('p3').alive, false);
  assert.match(g.publicLog.at(-1).text, /P3 died/);
});

test('protection works when not poisoned', () => {
  const g = fixedGame(['shade', 'venomist', 'guard', 'witness', 'villager']);
  g.start();
  ackAll(g); playChoices(g, { p1: ['p1'] }); ackAll(g);
  g.endDay();
  playChoices(g, { p1: ['p1'], p2: ['p3'], p0: ['p3'] });
  ackAll(g);
  assert.equal(g.player('p3').alive, true);
  assert.match(g.publicLog.at(-1).text, /Nobody died/);
});

test('voting: threshold, ties, ghost votes, execution of demon wins', () => {
  const g = fixedGame(['shade', 'venomist', 'guard', 'witness', 'villager']);
  g.start(); ackAll(g); playChoices(g); ackAll(g);
  assert.equal(g.day.vote, null);
  g.nominate('p2', 'p4');
  for (const id of ['p0', 'p1', 'p2']) g.vote(id, true);
  g.vote('p3', false); g.vote('p4', false); // auto-closes when everyone voted
  assert.equal(g.day.block, 'p4');
  g.nominate('p3', 'p1');
  for (const id of ['p2', 'p3', 'p4']) g.vote(id, true);
  g.vote('p0', false); g.vote('p1', false);
  assert.equal(g.day.block, null, 'tie clears the block');
  assert.throws(() => g.nominate('p2', 'p0'), /already nominated/);
  g.nominate('p4', 'p0');
  for (const id of ['p2', 'p3', 'p4', 'p1']) g.vote(id, true);
  g.vote('p0', false);
  assert.equal(g.day.block, 'p0');
  g.endDay();
  assert.equal(g.winner, 'good');
  assert.equal(g.phase, 'ended');
});

test('Slayer: real use kills the demon, bluffing does nothing, one use only', () => {
  const g = fixedGame(['shade', 'venomist', 'slayer', 'witness', 'villager'], { script: Object.keys(examples) });
  g.start(); ackAll(g); playChoices(g); ackAll(g);
  // Venomist bluffs as Slayer
  assert.ok(g.dayActions(g.player('p1')).some((a) => a.characterId === 'slayer'));
  g.useDayAbility('p1', 'slayer', ['p0']);
  assert.equal(g.player('p0').alive, true);
  assert.match(g.publicLog.at(-1).text, /Nothing happens/);
  g.useDayAbility('p2', 'slayer', ['p0']);
  assert.equal(g.player('p0').alive, false);
  assert.equal(g.winner, 'good');
});

test('drunk false info backs up an evil bluff', () => {
  // Custom test characters: a drunk-style outsider and a pair-info townsfolk looking for minions.
  const defs = {
    ...examples,
    seer: { id: 'seer', name: 'Seer', team: 'townsfolk', firstNight: { order: 40, resolve: (ctx) => pairInfo(ctx, { team: 'townsfolk' }) } },
    sleepwalker: {
      id: 'sleepwalker', name: 'Sleepwalker', team: 'outsider',
      onSetup(ctx) { ctx.makeBelieve(ctx.me, 'seer'); },
    },
  };
  const g = fixedGame(['shade', 'venomist', 'sleepwalker', 'villager', 'villager'], { characters: defs, script: Object.keys(defs) }, defs);
  g.start();
  const drunk = g.player('p2');
  assert.equal(g.viewFor('p2').you.character.name, 'Seer', 'drunk sees the believed character');
  g.setBluff('p1', 'slayer', true);
  ackAll(g); playChoices(g);
  assert.match(g.night.messages.p2.join(' '), /P1 .*Slayer|Slayer/);
  assert.match(g.night.messages.p2.join(' '), /P1/);
  assert.match(g.night.messages.p2.join(' '), /is the Slayer/);
});

test('death trigger can ask an extra question at night', () => {
  const defs = {
    ...examples,
    raven: {
      id: 'raven', name: 'Raven', team: 'townsfolk',
      onDeath(ctx, { cause }) {
        if (ctx.phase !== 'night') return;
        ctx.ask({ type: 'choosePlayers', count: 1, allowSelf: true, allowDead: true, text: 'Pick someone' }, (c, [id]) => c.tell(`${c.name(id)} is the ${c.characterName(c.trueCharacter(id))}.`));
      },
    },
  };
  const g = fixedGame(['shade', 'venomist', 'raven', 'villager', 'villager'], { characters: defs }, defs);
  g.start(); ackAll(g); playChoices(g); ackAll(g); g.endDay();
  playChoices(g, { p0: ['p2'], p1: ['p1'] }, { stopAt: ['p2'] });
  assert.equal(g.night.stage, 'choices', 'an extra question right after the death');
  assert.ok(g.night.prompts.p2);
  assert.equal(g.night.prompts.p3, undefined);
  playChoices(g, { p2: ['p0'] });
  assert.equal(g.night.stage, 'results');
  assert.match(g.night.messages.p2.join(' '), /P0 is the Shade/);
});

test('views never leak other characters', () => {
  const g = fixedGame(['shade', 'venomist', 'guard', 'witness', 'villager']);
  g.start();
  const json = JSON.stringify(g.viewFor('p4'));
  assert.ok(!json.includes('"shade"') || !json.includes('p0","name":"P0","seat":0,"character'));
  for (const p of g.viewFor('p4').players) assert.equal(p.character, undefined);
  assert.equal(g.viewFor('p4').you.bluff, undefined);
});

test('Imp: killing itself turns a living Minion into the Imp', () => {
  const defs = {
    ...examples,
    imp: { ...imp, id: 'imp' },
  };
  const g = fixedGame(['imp', 'venomist', 'guard', 'villager', 'villager'], { characters: defs }, defs);
  g.start();
  ackAll(g);
  assert.equal(g.night.prompts.p0, undefined, 'Imp does not act on the first night');
  playChoices(g, { p1: ['p1'] });
  ackAll(g);
  g.endDay();
  playChoices(g, { p0: ['p0'], p1: ['p1'], p2: ['p2'] });
  assert.equal(g.winner, null);
  assert.equal(g.player('p0').alive, false);
  assert.equal(g.player('p1').character, 'imp');
  assert.match(g.night.messages.p1.join(' '), /You are now the Imp/);
});

test('the night runs in order: a player killed before their turn is not asked', () => {
  // Lookout (order 45) acts after the Shade (order 20).
  const g = fixedGame(['shade', 'venomist', 'lookout', 'villager', 'villager']);
  g.start(); ackAll(g); playChoices(g, { p1: ['p1'], p2: ['p0'] }); ackAll(g); g.endDay();
  const asked = [];
  while (g.night.stage === 'choices') {
    const [id] = Object.keys(g.night.prompts);
    asked.push(id);
    assert.equal(g.viewFor('p3').night.waitingFor, undefined, 'no waiting count at night');
    g.answer(id, id === 'p0' ? ['p2'] : id === 'p1' ? ['p1'] : ['p0']);
  }
  assert.deepEqual(asked, ['p1', 'p0'], 'Venomist, then Shade; the dead Lookout is skipped');
  assert.equal(g.player('p2').alive, false);
});

test('a player nominates at most once a day, and is nominated at most once a day', () => {
  const g = fixedGame(['shade', 'venomist', 'guard', 'witness', 'villager']);
  g.start(); ackAll(g); playChoices(g); ackAll(g);
  g.nominate('p2', 'p3');
  g.closeVote();
  assert.throws(() => g.nominate('p2', 'p4'), /already nominated today/);
  assert.throws(() => g.nominate('p4', 'p3'), /already been nominated today/);
  g.nominate('p4', 'p2'); // the nominator may still be nominated
  g.closeVote();
  g.endDay();
  playChoices(g, { p0: ['p4'], p1: ['p1'], p2: ['p3'] }); ackAll(g);
  assert.equal(g.phase, 'day');
  assert.doesNotThrow(() => g.nominate('p2', 'p3'), 'new day, new nominations');
});

test('day timer: time per day, shown in the view, time can be added, time up ends the day', () => {
  const g = fixedGame(['shade', 'venomist', 'guard', 'witness', 'villager'], { options: { dayMinutes: 5 } });
  g.start(); ackAll(g); playChoices(g); ackAll(g);
  assert.equal(g.phase, 'day');
  const left = g.viewFor('p2').day.timeLeft;
  assert.ok(left > 4.9 * 60_000 && left <= 5 * 60_000, `time left ${left}`);
  g.addDayTime(60_000);
  assert.ok(g.dayTimeLeft() > 5.9 * 60_000);
  assert.equal(g.dayTimeLeft(g.day.endsAt + 1), 0);
  g.timeUp();
  assert.equal(g.phase, 'night');
  assert.ok(g.publicLog.some((l) => l.text === "Time's up!"));
  assert.equal(g.dayTimeLeft(), null, 'no timer at night');

  const free = fixedGame(['shade', 'venomist', 'guard', 'witness', 'villager']);
  free.start(); ackAll(free); playChoices(free); ackAll(free);
  assert.equal(free.viewFor('p2').day.timeLeft, null, 'no time limit by default');
  assert.throws(() => free.addDayTime(60_000), /no time limit/);
});

test('claims are found anywhere in a message, not only when the sentence ends after the name', async () => {
  const { claimedIn } = await import('../engine/game.js');
  const names = ['Chef', 'Fortune Teller', 'Lookout', 'Soldier', 'Imp'];
  const cases = {
    "I'm the Lookout and I noticed Clara isn't a Minion": 'Lookout',
    'im the chef': 'Chef',
    'I am a Soldier!': 'Soldier',
    "I'm the Fortune Teller, I got a yes on Ben": 'Fortune Teller',
    "I'm the Imperial guard": null,
    "I'm not sure yet": null,
    "I'm thinking. I am the soldier": 'Soldier',
  };
  for (const [text, want] of Object.entries(cases)) assert.equal(claimedIn(text, names), want, text);
});
