import { numberInfo } from '../engine/helpers.js';

export default {
  name: 'Clockmaker',
  team: 'townsfolk',
  ability: 'You start knowing how many steps from the Demon to its nearest Minion.',
  firstNight: {
    order: 45,
    resolve(ctx) {
      const players = ctx.players(); // seat order, dead included
      const n = players.length;
      const demons = players.map((p, i) => [p, i]).filter(([p]) => ctx.registersAs(p, { team: 'demon' }));
      const minions = players.map((p, i) => [p, i]).filter(([p]) => ctx.registersAs(p, { team: 'minion' }));
      let steps = 0;
      for (const [, d] of demons) for (const [, m] of minions) {
        const dist = Math.min((d - m + n) % n, (m - d + n) % n);
        if (!steps || dist < steps) steps = dist;
      }
      numberInfo(ctx, steps, { min: 1, max: Math.max(2, Math.floor(n / 2)), format: (x) => `The Demon is ${x} step(s) from its nearest Minion.` });
    },
  },
};
