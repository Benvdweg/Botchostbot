export default {
  name: 'Klutz',
  team: 'outsider',
  ability: 'When you learn that you died, publicly choose 1 alive player: if they are evil, your team loses.',
  day: {
    uses: 1,
    whileDead: true,
    condition: (ctx) => !ctx.me.alive,
    label: 'Klutz: choose a player (you died)',
    prompt: { type: 'choosePlayers', count: 1, allowSelf: false, allowDead: false, text: 'You died. Choose an alive player: if they are evil, your team loses.' },
    resolve(ctx, [id]) {
      ctx.announce(`${ctx.me.name}, the Klutz, chooses ${ctx.name(id)}.`);
      if (!ctx.impaired && ctx.registersAs(id, { alignment: 'evil' })) ctx.endGame('evil', `The Klutz chose an evil player (${ctx.name(id)}).`);
      else ctx.announce('Phew — nothing happens.');
    },
  },
};
