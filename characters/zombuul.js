export default {
  name: 'Zombuul',
  team: 'demon',
  ability: 'Each night*, if no-one died today, choose a player: they die. The 1st time you die, you live but register as dead.',
  otherNights: {
    order: 20,
    whileDead: true, // still acts while it only looks dead
    condition: (ctx) => (ctx.me.alive || !!ctx.me.undead) && !ctx.someoneDiedToday,
    prompt: { type: 'choosePlayers', count: 1, allowSelf: false, allowDead: false, text: 'Nobody died today: choose a player to kill.' },
    resolve(ctx, [id]) {
      ctx.kill(id, { cause: 'demon' });
    },
  },
  preventDeath(ctx) {
    if (ctx.impaired || ctx.data.usedLife) return false;
    ctx.data.usedLife = true;
    return 'fake'; // looks dead to everyone, but lives on
  },
};
