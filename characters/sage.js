export default {
  name: 'Sage',
  team: 'townsfolk',
  ability: 'If the Demon kills you, you learn that it is 1 of 2 players.',
  onDeath(ctx, { cause, by }) {
    if (cause !== 'demon' || !by) return;
    const others = ctx.others();
    const demon = ctx.player(by);
    const two = ctx.falseInfo
      ? ctx.shuffle(others.filter((p) => p !== demon)).slice(0, 2)
      : ctx.shuffle([demon, ctx.pick(others.filter((p) => p !== demon))].filter(Boolean));
    ctx.tell(`The Demon is ${two.map((p) => p.name).join(' or ')}.`);
  },
};
