// EXAMPLE character — replace or delete freely.
export default {
  name: 'Imp',
  team: 'demon',
  ability: 'Each night* choose a player: they die. If you kill yourself, a Minion becomes the Imp.',
  otherNights: {
    order: 20,
    prompt: { type: 'choosePlayers', count: 1, allowSelf: true, allowDead: false, text: 'Choose a player to kill.' },
    resolve(ctx, [targetId]) {
      ctx.kill(targetId, { cause: 'demon' });
    },
  },
  // Killing yourself passes the role to a living Minion.
  // (A Scarlet Woman takes over by herself — see scarletwoman.js — and that happens first.)
  onDeath(ctx, { cause, by }) {
    if (cause !== 'demon' || by !== ctx.me.id || ctx.impaired) return;
    if (ctx.alivePlayers().some((p) => ctx.teamOf(p) === 'demon')) return; // someone already took over
    const heir = ctx.pick(ctx.alivePlayers().filter((p) => ctx.teamOf(p) === 'minion'));
    if (heir) ctx.changeCharacter(heir, ctx.characterId);
  },
};
