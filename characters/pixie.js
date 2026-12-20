import { claimedCharacter } from '../engine/helpers.js';

export default {
  name: 'Pixie',
  team: 'townsfolk',
  ability: 'You start knowing 1 in-play Townsfolk. If you were mad that you were this character, you gain their ability when they die.',
  // "Mad" = you claimed to be that character in the table talk ("I'm the Chef").
  firstNight: {
    order: 40,
    resolve(ctx) {
      const inPlay = ctx.others().map((p) => ctx.registration(p)).filter((r) => r.team === 'townsfolk').map((r) => r.character);
      const id = ctx.falseInfo
        ? ctx.pick(ctx.scriptCharacters('townsfolk').filter((c) => c !== 'pixie'))
        : ctx.pick(inPlay);
      if (!id) return ctx.tell('There are no other Townsfolk in play.');
      ctx.data.pixieCharacter = id;
      ctx.tell(`The ${ctx.characterName(id)} is in play. Claim to be the ${ctx.characterName(id)} in the table talk ("I'm the ${ctx.characterName(id)}") to gain their ability when they die.`);
    },
  },
  onOtherDeath(ctx, { player }) {
    const id = ctx.data.pixieCharacter;
    if (!id || ctx.impaired || !ctx.me.alive || ctx.trueCharacter(player) !== id) return;
    if (claimedCharacter(ctx, ctx.me) !== id) {
      ctx.secret(`${ctx.me.name} (Pixie) was not mad about being the ${ctx.characterName(id)}: no new ability.`);
      return;
    }
    ctx.changeCharacter(ctx.me, id, { tell: false });
    ctx.tell(`The ${ctx.characterName(id)} died: you now have their ability.`);
  },
};
