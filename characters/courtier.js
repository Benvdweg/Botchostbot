const ability = {
  order: 2, // before poisoners and everyone else
  prompt: (ctx) => (ctx.uses() ? null : { type: 'yesNo', text: 'Use your once-per-game ability tonight (make a character drunk for 3 nights & 3 days)?' }),
  resolve(ctx, yes) {
    if (!yes) return;
    ctx.markUsed();
    ctx.ask({ type: 'chooseCharacter', text: 'Choose a character: they are drunk for 3 nights & 3 days.' }, 'drunk');
  },
};

const answers = {
  drunk(ctx, id) {
    const targets = ctx.players().filter((p) => ctx.trueCharacter(p) === id);
    if (!targets.length) ctx.secret(`Nobody is the ${ctx.characterName(id)}.`);
    for (const p of targets) ctx.makeDrunk(p, { expires: ctx.nightNumber + 3 });
  },
};

export default {
  name: 'Courtier',
  team: 'townsfolk',
  ability: 'Once per game, at night, choose a character: they are drunk for 3 nights & 3 days.',
  firstNight: ability,
  otherNights: ability,
  answers,
};
