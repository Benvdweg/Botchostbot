import { pairInfo } from '../engine/helpers.js';

export default {
  name: 'Washerwoman',
  team: 'townsfolk',
  ability: 'On your first night, you learn 2 players, one of whom is a particular townsfolk.',
  firstNight: {
    order: 40,
    resolve: (ctx) => pairInfo(ctx, { team: 'townsfolk' }),
  },
};
