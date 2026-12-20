const ability = {
  order: 40,
  prompt: {
    type: 'choosePlayers',
    count: 1,
    allowSelf: false,
    allowDead: false,
    text: 'Choose a player to be your Master.',
  },
  resolve(ctx, [masterId]) {
    ctx.data.master = masterId;
  },
};

export default {
  name: 'Butler',
  team: 'outsider',
  ability: 'Each night, choose a player (not yourself): you may only vote if they vote.',
  firstNight: ability,
  otherNights: ability,
  // Dead Butlers (ghost vote) and drunk/poisoned Butlers vote freely.
  mayVote(ctx) {
    if (!ctx.me.alive || ctx.impaired) return true;
    if (ctx.data.master && ctx.voteOf(ctx.data.master) !== undefined) return true;
    return 'You may only vote after your Master votes.';
  },
};
