// The `ctx` object every character hook receives.
// This is the whole API a character can use — see docs/CHARACTERS.md.

export function makeContext(game, me, { characterId = null, fake = false } = {}) {
  const impaired = fake || game.isImpaired(me);
  const resolve = (p) => (typeof p === 'string' ? game.player(p) : p);

  const ctx = {
    game,
    me,
    /** The character whose ability is running. */
    characterId: characterId ?? game.actingCharacter(me),
    /** True if this ability is drunk/poisoned (or a drunk-style player): it should have no effect, and give false info. */
    impaired,
    /** True if an evil (or anyone) is only pretending to use this day ability. */
    fake,
    /** True if this ability's information must be false: impaired, or made false by another ability (e.g. the Vortox). */
    get falseInfo() { return impaired || game.forcedFalseInfo(me); },
    /** Did anyone die during the day (at night: the day before)? */
    get someoneDiedToday() { return !!game.data.someoneDiedToday; },
    get phase() { return game.phase; },
    get nightNumber() { return game.nightNumber; },
    get dayNumber() { return game.dayNumber; },
    get isFirstNight() { return game.phase === 'night' && game.nightNumber === 1; },
    /** How a player voted in the current vote: true, false, or undefined (not yet / no vote). */
    voteOf: (p) => game.day?.vote?.votes[resolve(p).id],
    get dayEndedWithoutExecution() { return game.phase === 'day' && !!game.day?.endedWithoutExecution; },

    // --- players ---
    player: resolve,
    players: () => game.players,
    alivePlayers: () => game.alive(),
    others: () => game.players.filter((p) => p !== me),
    /** Living neighbours to the left and right (skipping dead players). */
    neighbours(p = me, { skipDead = true } = {}) {
      p = resolve(p);
      const ring = game.players.filter((x) => x === p || !skipDead || x.alive);
      const i = ring.indexOf(p);
      if (ring.length < 2) return [];
      const left = ring[(i - 1 + ring.length) % ring.length];
      const right = ring[(i + 1) % ring.length];
      return left === right ? [left] : [left, right];
    },
    name: (p) => resolve(p).name,

    // --- characters ---
    character: (id) => game.def(id),
    characterName: (id) => game.def(id).name,
    /** Real character id of a player (the truth — use registration() for what abilities see). */
    trueCharacter: (p) => resolve(p).character,
    teamOf: (p) => game.teamOf(resolve(p)),
    alignmentOf: (p) => resolve(p).alignment,
    scriptCharacters: (team) => game.script.filter((id) => !team || game.def(id).team === team),
    charactersInPlay: () => game.players.map((p) => p.character),
    isInPlay: (id) => game.players.some((p) => p.character === id),
    /** What abilities "see": { character, team, alignment } (respects characters that register falsely). */
    registration: (p) => game.registration(resolve(p), me),
    registersAs(p, { character, team, alignment } = {}) {
      const r = game.registration(resolve(p), me);
      return (!character || r.character === character) && (!team || r.team === team) && (!alignment || r.alignment === alignment);
    },

    // --- randomness ---
    random: () => game.random(),
    pick: (arr) => game.pick(arr),
    shuffle: (arr) => game.shuffle(arr),
    chance: (p) => game.random() < p,

    // --- status effects ---
    hasStatus: (p, kind) => game.hasStatus(resolve(p), kind),
    isImpaired: (p) => game.isImpaired(resolve(p)),
    isDrunkOrPoisoned: (p) => game.isImpaired(resolve(p)),
    /** Add any status. expires: 'dawn' | 'dusk' | 'never'. Ignored if this ability is impaired (unless force). */
    addStatus(p, kind, { expires = 'never', endsOnSourceDeath = false, force = false } = {}) {
      if (impaired && !force) {
        if (!fake) game.secret(`${game.who(me)} tries to make ${resolve(p).name} ${kind} — no effect (drunk/poisoned).`);
        return false;
      }
      game.addStatus(resolve(p), kind, { source: me.id, expires, endsOnSourceDeath });
      return true;
    },
    removeStatus: (p, kind, { anySource = true } = {}) => game.removeStatus(resolve(p), kind, anySource ? undefined : me.id),
    /** Poisoned tonight and tomorrow (until next dusk); ends early if the poisoner dies. */
    poison: (p, opts = {}) => ctx.addStatus(p, 'poisoned', { expires: 'dusk', endsOnSourceDeath: true, ...opts }),
    makeDrunk: (p, opts = {}) => ctx.addStatus(p, 'drunk', { expires: 'dusk', ...opts }),
    /** Safe from the Demon until dawn. */
    protect: (p, opts = {}) => ctx.addStatus(p, 'protected', { expires: 'dawn', ...opts }),

    // --- life and death ---
    /** cause: 'demon' | 'execution' | 'ability' | any string. Ignored if impaired (unless force). */
    kill(p, { cause = 'ability', force = false } = {}) {
      if (impaired && !force) {
        if (!fake) game.secret(`${game.who(me)} tries to kill ${resolve(p).name} — no effect (drunk/poisoned).`);
        return false;
      }
      return game.kill(resolve(p), { cause, by: me.id });
    },
    isAlive: (p) => resolve(p).alive,
    /** Change a player's character (e.g. a minion becoming the Demon). Optionally tells them. */
    changeCharacter(p, id, { tell = true } = {}) {
      p = resolve(p);
      game.secret(`${game.who(p)} becomes the ${game.def(id).name}.`);
      p.character = id;
      p.believes = null;
      if (tell) game.tell(p, `You are now the ${game.def(id).name}.`);
    },
    setAlignment(p, alignment, { tell = true } = {}) {
      p = resolve(p);
      game.secret(`${game.who(p)} turns ${alignment}.`);
      p.alignment = alignment;
      if (tell) game.tell(p, `You are now ${alignment}.`);
    },
    /** Drunk-style: player thinks they are `id`, their ability always malfunctions. Use in onSetup. */
    makeBelieve(p, id) {
      resolve(p).believes = id;
    },
    endGame: (winner, reason) => game.endGame(winner, reason),

    // --- talking ---
    /** Private info to this player (or another). Shown at the end of the night, and saved in their notes. */
    tell(text, to = me) { game.tell(resolve(to), text); },
    /** A note only in the Storyteller log (for explaining what your character did). */
    secret: (text) => { if (!fake) game.secret(text); },
    /** Public message on everyone's phone. */
    announce: (text) => game.announce(text),

    // --- bookkeeping ---
    /** Free storage for this player's character. */
    get data() { return me.data; },
    /** Free storage shared by all characters. */
    get globalData() { return game.data; },
    uses: (key = ctx.characterId) => me.used[key] ?? 0,
    markUsed(key = ctx.characterId) { me.used[key] = (me.used[key] ?? 0) + 1; },

    /** At night: ask this player (usually me) an extra question this night, e.g. when they die. */
    /** handler: the name of a function in this character's `answers` (survives a host reload), or a function (does not). */
    ask(prompt, handler, p = me) {
      if (game.phase !== 'night') throw new Error('ctx.ask can only be used at night');
      game.night.followups.push({ followup: true, playerId: resolve(p).id, characterId: ctx.characterId, prompt, resolve: handler });
    },

    // --- bluffs (for false info) ---
    /** The character an evil player says they are, if they want the Storyteller to back it up. */
    bluffOf(p) {
      const b = game.bluffs[resolve(p).id];
      return b && b.backup ? b.character : null;
    },
    /** All backed-up bluffs: [{ player, character }]. */
    bluffs: () => Object.entries(game.bluffs).filter(([, b]) => b.backup).map(([id, b]) => ({ player: game.player(id), character: b.character })),
    demonBluffs: () => game.demonBluffs,
  };
  return ctx;
}
