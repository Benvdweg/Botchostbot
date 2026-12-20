export default {
  name: 'Slayer',
  team: 'townsfolk',
  ability: 'Once per game, during the day, publicly choose a player: if they are the Demon, they die.',
  day: {
    uses: 1,
    bluffable: true, // anyone can publicly *claim* to use this — only the real one works
    label: 'Shoot a player (Slayer)',
    prompt: { type: 'choosePlayers', count: 1, allowSelf: false, allowDead: false, text: 'Who do you shoot?' },
    resolve(ctx, [targetId]) {
      const target = ctx.player(targetId);
      ctx.announce(`${ctx.me.name} claims to be the Slayer and shoots ${target.name}!`);
      // ctx.impaired is true if poisoned, drunk, or just bluffing — then nothing happens.
      if (!ctx.impaired && ctx.registersAs(target, { team: 'demon' })) ctx.kill(target);
      else ctx.announce('Nothing happens.');
    },
  },
};
