export default {
  name: 'Exorcist',
  team: 'townsfolk',
  ability: 'Each night*, choose a player (different to last night): the Demon, if chosen, learns who you are then doesn\'t wake tonight.',
  otherNights: {
    order: 15, // before the Demon acts
    prompt: (ctx) => ({
      type: 'choosePlayers', count: 1, allowSelf: false, allowDead: false,
      exclude: ctx.data.lastChoice ? [ctx.data.lastChoice] : [],
      text: 'Choose a player (not the same as last night).',
    }),
    resolve(ctx, [id]) {
      ctx.data.lastChoice = id;
      if (ctx.impaired || !ctx.registersAs(id, { team: 'demon' })) return;
      ctx.tell(`The Exorcist chose you: it is ${ctx.me.name}. You do not wake tonight.`, id);
      ctx.addStatus(id, 'asleep', { expires: 'dawn' });
    },
  },
};
