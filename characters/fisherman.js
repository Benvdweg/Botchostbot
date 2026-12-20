export default {
  name: 'Fisherman',
  team: 'townsfolk',
  ability: 'Once per game, during the day, visit the Storyteller for some advice to help your team win.',
  day: {
    uses: 1,
    label: 'Ask the Storyteller for advice (Fisherman)',
    resolve(ctx) {
      // The advice: three living players, one of whom is the Demon. (False info: none of them is.)
      const alive = ctx.alivePlayers().filter((p) => p !== ctx.me);
      const isDemon = (p) => ctx.registersAs(p, { team: 'demon' });
      const demon = ctx.pick(alive.filter(isDemon));
      let three;
      if (!ctx.falseInfo && demon) three = [demon, ...ctx.shuffle(alive.filter((p) => p !== demon)).slice(0, 2)];
      else three = ctx.shuffle(alive.filter((p) => !isDemon(p))).slice(0, 3);
      three = ctx.shuffle(three);
      ctx.tell(three.length ? `Advice: the Demon is one of ${three.map((p) => p.name).join(', ')}.` : 'Advice: trust your gut.');
      ctx.announce(`${ctx.me.name} visits the Storyteller for advice.`);
    },
  },
};
