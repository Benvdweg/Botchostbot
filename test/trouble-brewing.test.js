import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Game } from '../engine/game.js';
import { makeContext } from '../engine/context.js';
import { loadCharacters } from '../tools/load-characters.js';

const characters = await loadCharacters();
const script = JSON.parse(await readFile(new URL('../scripts/trouble-brewing.json', import.meta.url), 'utf8'));

function seeded(seed = 1) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

function fixedGame(characterIds) {
  const game = new Game({
    players: characterIds.map((_, i) => ({ id: `p${i}`, name: `P${i}` })),
    characters,
    script: script.characters,
    rng: seeded(7),
  });
  game.assignCharacters = function () {
    this.players.forEach((p, i) => {
      p.character = characterIds[i];
      p.alignment = ['minion', 'demon'].includes(characters[characterIds[i]].team) ? 'evil' : 'good';
    });
    for (const p of this.players) characters[p.character].onSetup?.(makeContext(this, p));
  };
  return game;
}

function ackStage(game) {
  const stage = game.night?.stage;
  if (!['reveal', 'results'].includes(stage)) return;
  for (const p of game.players) {
    if (game.phase === 'night' && game.night?.stage === stage) game.ack(p.id);
  }
}

function answerPrompts(game, choices = {}) {
  while (game.night?.stage === 'choices') {
    const prompts = game.night.prompts;
    let answered = false;
    for (const [playerId, prompt] of Object.entries(prompts)) {
      if (game.night?.stage !== 'choices') break;
      if (game.night.answers[playerId] !== undefined) continue;
      let choice = choices[playerId];
      if (choice === undefined && prompt.type === 'choosePlayers') {
        const owner = game.player(playerId);
        choice = game.players
          .filter((p) => (prompt.allowSelf || p !== owner) && (prompt.allowDead || p.alive))
          .slice(0, prompt.count ?? 1)
          .map((p) => p.id);
      }
      if (choice === undefined) choice = true;
      game.answer(playerId, choice);
      answered = true;
    }
    if (!answered) break;
  }
}

function resolveNight(game, choices = {}) {
  if (game.night.stage === 'reveal') ackStage(game);
  answerPrompts(game, choices);
}

function finishNight(game, choices = {}) {
  resolveNight(game, choices);
  if (game.night?.stage === 'results') ackStage(game);
}

test('Trouble Brewing script contains all 22 canonical characters', () => {
  assert.equal(script.name, 'Trouble Brewing');
  assert.equal(script.characters.length, 22);
  for (const id of script.characters) assert.ok(characters[id], `${id} is available`);
  assert.deepEqual(
    Object.fromEntries(['townsfolk', 'outsider', 'minion', 'demon'].map((team) => [
      team,
      script.characters.filter((id) => characters[id].team === team).length,
    ])),
    { townsfolk: 13, outsider: 4, minion: 4, demon: 1 },
  );
});

test('Trouble Brewing can deal teams for every supported player count', () => {
  for (let count = 5; count <= 15; count++) {
    const game = new Game({
      players: Array.from({ length: count }, (_, i) => ({ id: `p${i}`, name: `P${i}` })),
      characters,
      script: script.characters,
      rng: seeded(count),
    });
    game.start();
    assert.equal(game.players.filter((p) => game.teamOf(p) === 'demon').length, 1);
    assert.ok(game.players.some((p) => game.teamOf(p) === 'minion'));
  }
});

test('Butler can vote only after their chosen Master votes', () => {
  const game = fixedGame(['imp', 'butler', 'villager', 'villager', 'villager']);
  game.start();
  finishNight(game, { p1: ['p2'] });
  game.nominate('p2', 'p3');
  assert.equal(game.viewFor('p1').day.vote.canVote, false);
  assert.equal(game.viewFor('p1').day.vote.waitingForMasterVote, true);
  assert.throws(() => game.vote('p1', true), /Master votes/);
  game.vote('p2', false);
  assert.equal(game.viewFor('p1').day.vote.canVote, true);
  game.vote('p1', true);
});

test("Virgin execution is today's execution and ends the day", () => {
  const game = fixedGame(['villager', 'virgin', 'imp', 'villager', 'villager']);
  game.start();
  finishNight(game);
  game.nominate('p0', 'p1');

  assert.equal(game.player('p0').alive, false);
  assert.equal(game.data.lastExecutedId, 'p0');
  assert.ok(game.publicLog.some((entry) => entry.text === 'The day ends.'));
  assert.equal(game.phase, 'night');
  assert.equal(game.day, null);
  assert.ok(!game.publicLog.some((entry) => entry.text === 'Nobody is executed today.'));
});

test('Undertaker learns the executed character on the following night', () => {
  const game = fixedGame(['imp', 'undertaker', 'villager', 'villager', 'villager']);
  game.start();
  finishNight(game);
  game.nominate('p0', 'p2');
  for (const p of game.players) game.vote(p.id, true);
  game.endDay();

  resolveNight(game, { p0: ['p3'] });
  assert.match(game.night.messages.p1.join(' '), /P2 is the Villager/);
  ackStage(game);
  assert.equal(game.data.lastExecutedId, null);
});

test('Mayor wins when three players remain and the day ends without execution', () => {
  const game = fixedGame(['imp', 'mayor', 'villager', 'villager', 'villager']);
  game.start();
  finishNight(game);
  game.endDay();
  finishNight(game, { p0: ['p4'] });
  game.endDay();
  finishNight(game, { p0: ['p3'] });

  assert.equal(game.alive().length, 3);
  game.endDay();
  assert.equal(game.winner, 'good');
});

test('Scarlet Woman becomes the Demon when the Imp dies with five alive', () => {
  const game = fixedGame(['imp', 'scarletwoman', 'villager', 'villager', 'villager']);
  game.start();
  finishNight(game);
  game.kill(game.player('p0'), { cause: 'execution' });
  assert.equal(game.player('p1').character, 'imp');
  assert.equal(game.winner, null);
});

test('Imp self-kill passes to the Scarlet Woman before other Minions', () => {
  const game = fixedGame(['imp', 'baron', 'scarletwoman', 'villager', 'villager']);
  game.start();
  finishNight(game);
  game.kill(game.player('p0'), { cause: 'demon', by: 'p0' });
  assert.equal(game.player('p1').character, 'baron');
  assert.equal(game.player('p2').character, 'imp');
});

test('Fortune Teller red herring registers as the Demon to that Fortune Teller', () => {
  const game = fixedGame(['imp', 'fortuneteller', 'villager', 'villager', 'villager']);
  game.start();
  const redHerringId = game.data.fortuneTellerRedHerring.p1;
  const redHerring = game.player(redHerringId);
  assert.equal(game.registration(redHerring, game.player('p1')).team, 'demon');
  assert.equal(game.registration(redHerring, game.player('p0')).team, game.teamOf(redHerring));
  game.addStatus(game.player('p1'), 'poisoned', { expires: 'never' });
  assert.equal(game.registration(redHerring, game.player('p1')).team, game.teamOf(redHerring));
});

test('Spy sees the Grimoire on the first night', () => {
  const game = fixedGame(['imp', 'spy', 'villager', 'villager', 'villager']);
  game.start();
  resolveNight(game);
  assert.match(game.night.messages.p1.join(' '), /Grimoire:.*Imp.*Spy/);
});
