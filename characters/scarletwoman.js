export default {
  name: 'Scarlet Woman',
  team: 'minion',
  ability: 'If there are at least 5 players alive and the Demon dies, you become the Demon.',
  onOtherDeath(ctx, { player }) {
    if (ctx.impaired || !ctx.me.alive || ctx.teamOf(player) !== 'demon') return;
    if (ctx.alivePlayers().length + 1 < 5) return; // count the Demon who just died
    if (ctx.alivePlayers().some((p) => ctx.teamOf(p) === 'demon')) return; // someone already took over
    ctx.changeCharacter(ctx.me, ctx.trueCharacter(player));
  },
};
