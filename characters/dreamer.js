const ability = {
  order: 50,
  prompt: { type: 'choosePlayers', count: 1, allowSelf: false, allowDead: false, text: 'Choose a player: learn 1 good and 1 evil character, 1 of which is theirs.' },
  resolve(ctx, [id]) {
    const truth = ctx.registration(id).character;
    const good = ctx.scriptCharacters().filter((c) => ['townsfolk', 'outsider'].includes(ctx.character(c).team) && c !== truth);
    const evil = ctx.scriptCharacters().filter((c) => ['minion', 'demon'].includes(ctx.character(c).team) && c !== truth);
    const truthIsGood = ['townsfolk', 'outsider'].includes(ctx.character(truth).team);
    let g = ctx.pick(good);
    let e = ctx.pick(evil);
    if (!ctx.falseInfo) { if (truthIsGood) g = truth; else e = truth; }
    const shown = ctx.shuffle([g, e].filter(Boolean)).map((c) => ctx.characterName(c));
    ctx.tell(`${ctx.name(id)} is the ${shown.join(' or the ')}.`);
  },
};

export default {
  name: 'Dreamer',
  team: 'townsfolk',
  ability: 'Each night, choose a player (not yourself): you learn 1 good and 1 evil character, 1 of which is correct.',
  firstNight: ability,
  otherNights: ability,
};
