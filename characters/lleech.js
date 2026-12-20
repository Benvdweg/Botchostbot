export default {
  name: 'Lleech',
  team: 'demon',
  ability: 'Each night*, choose a player: they die. You start by choosing a player: they are poisoned. You die if & only if they are dead.',
  firstNight: {
    order: 25,
    prompt: { type: 'choosePlayers', count: 1, allowSelf: false, allowDead: false, text: 'Choose your host: they are poisoned. You die if and only if they are dead.' },
    resolve(ctx, [id]) {
      ctx.data.host = id;
      ctx.addStatus(id, 'poisoned', { expires: 'never', endsOnSourceDeath: true });
    },
  },
  otherNights: {
    order: 20,
    prompt: { type: 'choosePlayers', count: 1, allowSelf: true, allowDead: false, text: 'Choose a player to kill.' },
    resolve(ctx, [id]) {
      ctx.kill(id, { cause: 'demon' });
    },
  },
  preventDeath(ctx) {
    const host = ctx.data.host;
    return !ctx.impaired && !!host && ctx.isAlive(host);
  },
  onOtherDeath(ctx, { player }) {
    if (ctx.trueCharacter(ctx.me) !== ctx.characterId) return; // a Lunatic only thinks it's the Lleech
    if (player.id === ctx.data.host && ctx.me.alive) ctx.kill(ctx.me, { cause: 'ability', force: true });
  },
};
