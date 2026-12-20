export default {
  name: 'Doomsayer',
  team: 'fabled',
  ability: 'If 4 or more players live, each living player may publicly choose (once per game) that a player of their own type dies.',
  day: {
    uses: 1,
    label: 'Call on the Doomsayer (a player of your alignment dies)',
    condition: (ctx) => ctx.alivePlayers().length >= 4,
    resolve(ctx) {
      ctx.announce(`${ctx.me.name} calls on the Doomsayer…`);
      // The Storyteller picks: here, a random living player of the same alignment (maybe themselves).
      const victim = ctx.pick(ctx.alivePlayers().filter((p) => ctx.alignmentOf(p) === ctx.alignmentOf(ctx.me)));
      if (victim) ctx.kill(victim, { cause: 'doomsayer', force: true });
    },
  },
};
