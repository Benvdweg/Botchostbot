export default {
  name: 'Lunatic',
  team: 'outsider',
  ability: 'You think you are a Demon, but you are not. The Demon knows who you are & who you choose at night.',
  onSetup(ctx) {
    const inPlay = ctx.charactersInPlay().filter((id) => ctx.character(id).team === 'demon');
    const id = ctx.pick(inPlay) ?? ctx.pick(ctx.scriptCharacters('demon'));
    if (id) ctx.makeBelieve(ctx.me, id);
  },
  // The Lunatic "uses" the Demon ability (with no effect): the real Demon learns who was chosen.
  afterBelievedAbility(ctx, { choice, prompt }) {
    if (choice == null) return;
    const what = prompt?.type === 'choosePlayers' ? choice.map((id) => ctx.name(id)).join(' and ') : String(choice);
    for (const d of ctx.players().filter((p) => ctx.teamOf(p) === 'demon')) ctx.tell(`The Lunatic (${ctx.me.name}) chose ${what}.`, d);
  },
};
