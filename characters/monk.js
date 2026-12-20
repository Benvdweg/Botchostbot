export default {
  name: 'Monk',
  team: 'townsfolk',
  ability: 'Each night except the first, choose a player (not yourself): they are safe from the Demon tonight.',
  otherNights: {
    order: 10, // before the Demon
    prompt: { type: 'choosePlayers', count: 1, allowSelf: false, allowDead: false, text: 'Choose another player to protect tonight.' },
    resolve(ctx, [targetId]) {
      ctx.protect(targetId); // does nothing automatically if drunk/poisoned
    },
  },
};
