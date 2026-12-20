import { pairInfo } from '../engine/helpers.js';

export default {
  name: 'Librarian',
  team: 'townsfolk',
  ability: 'You start knowing 2 players, one of whom is a particular outsider.',
  firstNight: {
    order: 40,
    resolve: (ctx) => pairInfo(ctx, { team: 'outsider' }),
  },
};
