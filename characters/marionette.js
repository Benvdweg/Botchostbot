export default {
  name: 'Marionette',
  team: 'minion',
  ability: 'You think you are a good character, but you are not. The Demon knows who you are. You neighbour the Demon.',
  neighboursDemon: true, // the engine seats you next to the Demon
  onSetup(ctx) {
    const options = ctx.scriptCharacters('townsfolk').filter((id) => !ctx.isInPlay(id));
    const id = ctx.pick(options);
    if (id) ctx.makeBelieve(ctx.me, id);
  },
};
