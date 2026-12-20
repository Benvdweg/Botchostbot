import { numberInfo } from '../engine/helpers.js';

export default {
  name: 'Chef',
  team: 'townsfolk', // townsfolk | outsider | minion | demon
  ability: 'You start knowing how many pairs (adjacencies) of evil players there are sitting next to each other.',
  firstNight: {
    order: 45,
    resolve(ctx) {
      const n = evilAdjacencies(ctx);
      const evilCount = ctx.players().filter((p) => p.alignment === 'evil').length;
      // At least 0–1, so a drunk/poisoned Chef always has a wrong number to get.
      numberInfo(ctx, n, { min: 0, max: Math.max(1, evilCount - 1), format: (x) => `${x} pair(s) of evil players sit next to each other.` });
    },
  },
};

function evilAdjacencies(ctx) {
  const players = ctx.players(); // seat order, dead players included
  // Work out each registration once (some characters register randomly)
  const evil = players.map((p) => ctx.registersAs(p, { alignment: 'evil' }));
  let pairs = 0;
  for (let i = 0; i < players.length; i++) {
    const next = (i + 1) % players.length; // wraps around: last seat touches the first
    if (evil[i] && evil[next]) pairs++;
  }
  return pairs;
}
