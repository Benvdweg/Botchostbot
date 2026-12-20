import { numberInfo } from '../engine/helpers.js';

export default {
  name: 'Oracle',
  team: 'townsfolk',
  ability: 'Each night*, you learn how many dead players are evil.',
  otherNights: {
    order: 50,
    resolve(ctx) {
      const dead = ctx.players().filter((p) => !p.alive);
      const evil = dead.filter((p) => ctx.registersAs(p, { alignment: 'evil' })).length;
      numberInfo(ctx, evil, { min: 0, max: Math.max(1, dead.length), format: (n) => `${n} dead player(s) are evil.` });
    },
  },
};
