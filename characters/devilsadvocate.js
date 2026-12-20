const ability = {
  order: 15,
  prompt: (ctx) => ({
    type: 'choosePlayers', count: 1, allowSelf: true, allowDead: false,
    exclude: ctx.data.lastChoice ? [ctx.data.lastChoice] : [],
    text: 'Choose a living player (not the same as last night): if executed tomorrow, they don\'t die.',
  }),
  resolve(ctx, [id]) {
    ctx.data.lastChoice = id;
    ctx.addStatus(id, 'safe-from-execution', { expires: 'dusk', endsOnSourceDeath: true });
  },
};

export default {
  name: "Devil's Advocate",
  team: 'minion',
  ability: 'Each night, choose a living player (different to last night): if executed tomorrow, they don\'t die.',
  firstNight: ability,
  otherNights: ability,
};
