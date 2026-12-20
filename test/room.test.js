// Tests for the room (public/room.js): messages, permissions, bots taking over, the day timer, saving.
// room.js imports the engine the way the built site is laid out, so build the site and load it from there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { build } from '../tools/build.js';
import { loadCharacters } from '../tools/load-characters.js';

const memory = new Map();
globalThis.location = { search: '' };
globalThis.localStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };

await build();
const { Room } = await import(pathToFileURL(fileURLToPath(new URL('../_site/room.js', import.meta.url))).href);
const characters = await loadCharacters();
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** A fake phone connected to the room. */
function phone(room) {
  let deliver;
  const inbox = [];
  room.addConnection({ send: (m) => inbox.push(m), onMessage: (fn) => (deliver = fn), onClose: () => {} });
  return {
    inbox,
    send: (m) => deliver(m),
    view: () => inbox.filter((m) => m.t === 'state').at(-1)?.view,
    errors: () => inbox.filter((m) => m.t === 'error').map((m) => m.message),
    forgot: () => inbox.find((m) => m.t === 'forget'),
  };
}

function table(names = ['Host', 'Ann', 'Bob', 'Cid', 'Dee']) {
  const room = new Room('TEST', characters, []);
  const phones = names.map((name) => { const p = phone(room); p.send({ t: 'join', name }); return p; });
  return { room, phones, host: phones[0] };
}

/** Everyone taps through night 1 (Imp, Scarlet Woman, Villagers: nobody has to choose). */
function playNight1(room, phones) {
  for (const p of phones) if (room.game.phase === 'night') p.send({ t: 'ack' });
  for (const p of phones) if (room.game.phase === 'night') p.send({ t: 'ack' });
}

test('the first player is the host; only the host may start, and seats are fixed after the start', () => {
  const { room, phones, host } = table();
  assert.equal(host.view().isHost, true);
  phones[1].send({ t: 'start', script: ['imp', 'scarletwoman', 'villager'] });
  assert.match(phones[1].errors().at(-1), /Only the host/);
  host.send({ t: 'start', script: ['imp', 'scarletwoman', 'villager'] });
  assert.equal(room.game.phase, 'night');
  host.send({ t: 'kick', playerId: room.players[1].id });
  assert.match(host.errors().at(-1), /Cannot remove players/);
});

test('leaving the lobby removes the player and tells their phone', () => {
  const { room, phones } = table();
  phones[2].send({ t: 'leave' });
  assert.ok(phones[2].forgot());
  assert.deepEqual(room.players.map((p) => p.name), ['Host', 'Ann', 'Cid', 'Dee']);
});

test('a player leaving mid-game, or replaced by the host, becomes a bot and the night goes on', async () => {
  const { room, phones, host } = table();
  host.send({ t: 'start', script: ['imp', 'scarletwoman', 'villager'] });
  phones[1].send({ t: 'leave' });
  assert.ok(phones[1].forgot(), 'their phone is signed out');
  phones[2].send({ t: 'botTakeOver', playerId: room.players[3].id });
  assert.match(phones[2].errors().at(-1), /Only the host/);
  host.send({ t: 'botTakeOver', playerId: room.players[2].id });
  assert.match(phones[2].forgot().message, /bot/);
  assert.deepEqual(room.players.map((p) => !!p.bot), [false, true, true, false, false]);
  for (const p of [host, phones[3], phones[4]]) p.send({ t: 'ack' });
  // Bots tap "I'm ready" a moment later.
  for (let i = 0; i < 50 && room.game.night?.stage === 'reveal'; i++) await tick(100);
  assert.notEqual(room.game.night?.stage, 'reveal', 'the night did not wait for the players who left');
  clearTimeout(room.botTimer);
});

test('the host sets the time per day; when it runs out the day ends', async () => {
  const { room, phones, host } = table();
  phones[1].send({ t: 'dayMinutes', minutes: 5 });
  assert.match(phones[1].errors().at(-1), /Only the host/);
  host.send({ t: 'dayMinutes', minutes: 0.002 }); // 120 ms, to keep the test quick
  assert.equal(phones[1].view().dayMinutes, 0.002);
  host.send({ t: 'start', script: ['imp', 'scarletwoman', 'villager'] });
  playNight1(room, phones);
  assert.equal(room.game.phase, 'day');
  assert.ok(phones[1].view().day.timeLeft > 0);
  await tick(400);
  assert.equal(room.game.phase, 'night');
  assert.ok(room.game.publicLog.some((l) => l.text === "Time's up!"));
});

test('secrets: only the host gets the Storyteller log during the game; nobody sees others\' characters', () => {
  const { room, phones, host } = table();
  host.send({ t: 'start', script: ['imp', 'scarletwoman', 'villager'] });
  assert.ok(host.view().storytellerLog);
  assert.equal(phones[1].view().storytellerLog, undefined);
  const v = phones[1].view();
  assert.ok(v.players.every((p) => p.character === undefined));
  assert.equal(JSON.stringify(v).includes(room.players[2].token), false, 'no tokens');
});

test('the host can reload: the room, its settings and the game are saved and restored', () => {
  const { room, phones, host } = table();
  host.send({ t: 'dayMinutes', minutes: 8 });
  host.send({ t: 'start', script: ['imp', 'scarletwoman', 'villager'] });
  playNight1(room, phones);
  const loaded = Room.load(characters, []);
  assert.equal(loaded.code, 'TEST');
  assert.equal(loaded.dayMinutes, 8);
  assert.equal(loaded.game.phase, 'day');
  assert.deepEqual(loaded.players.map((p) => p.name), room.players.map((p) => p.name));
  clearTimeout(room.dayTimer);
  clearTimeout(loaded.dayTimer);
});
