import { numberInfo } from '../engine/helpers.js';

export default {
  name: 'Juggler',
  team: 'townsfolk',
  ability: 'On your 1st day, publicly guess up to 5 players\' characters. That night, you learn how many you got correct.',
  day: {
    uses: 1,
    bluffable: true, // anyone can juggle in public; only the real Juggler learns anything
    label: 'Juggle: guess characters (Juggler)',
    condition: (ctx) => ctx.dayNumber === 1,
    prompt: { type: 'guessCharacters', max: 5, text: 'Guess up to 5 players\' characters.' },
    resolve(ctx, guesses) {
      ctx.announce(`${ctx.me.name} juggles: ${guesses.map(([id, ch]) => `${ctx.name(id)} is the ${ctx.characterName(ch)}`).join(', ')}.`);
      if (!ctx.fake) ctx.data.guesses = guesses;
    },
  },
  otherNights: {
    order: 50,
    condition: (ctx) => ctx.nightNumber === 2 && !!ctx.data.guesses,
    resolve(ctx) {
      const guesses = ctx.data.guesses;
      const right = guesses.filter(([id, ch]) => ctx.registration(id).character === ch).length;
      numberInfo(ctx, right, { min: 0, max: guesses.length, format: (n) => `You juggled ${n} of ${guesses.length} correctly.` });
    },
  },
};
