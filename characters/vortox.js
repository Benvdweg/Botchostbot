export default {
  name: 'Vortox',
  team: 'demon',
  ability: 'Each night*, choose a player: they die. Townsfolk abilities yield false info. Each day, if no-one is executed, evil wins.',
  otherNights: {
    order: 20,
    prompt: { type: 'choosePlayers', count: 1, allowSelf: true, allowDead: false, text: 'Choose a player to kill.' },
    resolve(ctx, [id]) {
      ctx.kill(id, { cause: 'demon' });
    },
  },
  forcesFalseInfo(ctx, player) {
    return !ctx.impaired && ctx.me.alive && ctx.teamOf(player) === 'townsfolk';
  },
  checkWin(ctx) {
    if (!ctx.impaired && ctx.me.alive && ctx.dayEndedWithoutExecution) return { winner: 'evil', reason: 'Nobody was executed while the Vortox lives.' };
  },
};
