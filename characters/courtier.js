const ability = {
  order: 2, // before poisoners and everyone else
  prompt: (ctx) => (ctx.uses() ? null : { type: 'yesNo', text: 'Use your once-per-game ability tonight (make a character drunk for 3 nights & 3 days)?' }),
  resolve(ctx, yes) {
    if (!yes) return;
    ctx.markUsed();
    ctx.ask({ type: 'chooseCharacter', text: 'Choose a character: they are drunk for 3 nights & 3 days.' }, (c, id) => {
      const targets = c.players().filter((p) => c.trueCharacter(p) === id);
      if (!targets.length) c.secret(`Nobody is the ${c.characterName(id)}.`);
      for (const p of targets) c.makeDrunk(p, { expires: c.nightNumber + 3 });
    });
  },
};

export default {
  name: 'Courtier',
  team: 'townsfolk',
  ability: 'Once per game, at night, choose a character: they are drunk for 3 nights & 3 days.',
  firstNight: ability,
  otherNights: ability,
};
