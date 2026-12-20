import { characterInfo } from '../engine/helpers.js';

export default {
  name: 'Ravenkeeper',
  team: 'townsfolk',
  ability: 'If you die at night, you are woken to choose a player: you learn their character.',
  onDeath(ctx) {
    if (ctx.phase !== 'night') return;
    ctx.ask(
      {
        type: 'choosePlayers',
        count: 1,
        allowSelf: true,
        allowDead: true,
        text: 'Choose a player: learn their character.',
      },
      'learn',
    );
  },
  answers: {
    learn: (ctx, [id]) => characterInfo(ctx, id),
  },
};
