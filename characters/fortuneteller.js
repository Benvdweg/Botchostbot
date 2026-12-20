import { yesNoInfo } from '../engine/helpers.js';

const ability = {
  order: 50,
  prompt: {
    type: 'choosePlayers',
    count: 2,
    allowSelf: true,
    allowDead: false,
    text: 'Choose 2 players: learn whether either is the Demon.',
  },
  resolve(ctx, targetIds) {
    const demonSeen = targetIds.some((id) => ctx.registersAs(id, { team: 'demon' }));
    yesNoInfo(ctx, demonSeen, {
      yes: 'At least one of them is the Demon.',
      no: 'Neither of them is the Demon.',
    });
  },
};

export default {
  name: 'Fortune Teller',
  team: 'townsfolk',
  ability: 'Each night, choose 2 players: you learn if either is the Demon. One good player registers as the Demon to you.',
  firstNight: ability,
  otherNights: ability,
  onSetup(ctx) {
    const redHerring = ctx.pick(ctx.players().filter((p) => ctx.alignmentOf(p) === 'good'));
    if (redHerring) {
      ctx.data.redHerring = redHerring.id;
      ctx.secret(`${ctx.name(redHerring)} is the Fortune Teller's red herring.`);
    }
  },
  // The red herring registers as the Demon to this Fortune Teller only.
  seesAs(ctx, player) {
    if (ctx.impaired || player.id !== ctx.data.redHerring) return;
    const demon = ctx.scriptCharacters('demon')[0];
    if (demon) return { character: demon, alignment: 'evil' };
  },
};
