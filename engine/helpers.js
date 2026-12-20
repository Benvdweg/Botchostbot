// Ready-made building blocks for common kinds of abilities.
// They already handle drunk/poisoned (false info) and evil bluffs,
// so a character file can often be a couple of lines.

const TEAM_WORDS = { townsfolk: 'Townsfolk', outsider: 'Outsiders', minion: 'Minions', demon: 'Demons' };

/**
 * "You learn 2 players, one of whom is a particular <team> character."
 * Sober: true info. Drunk/poisoned: false info — preferring an evil player's
 * registered bluff so the lie supports evil's story.
 * @param {object} ctx
 * @param {object} o
 * @param {string|null} o.team  'townsfolk' | 'outsider' | 'minion' | 'demon' | null (any)
 * @param {boolean} [o.sayNoneInPlay=true]  if nobody fits: tell "there are no X in play"
 */
export function pairInfo(ctx, { team = null, sayNoneInPlay = true } = {}) {
  const others = ctx.others();
  const say = (target, characterId) => {
    const decoy = ctx.pick(others.filter((p) => p !== target));
    const [a, b] = ctx.shuffle([target, decoy].filter(Boolean));
    ctx.tell(b ? `One of ${a.name} and ${b.name} is the ${ctx.characterName(characterId)}.` : `${a.name} is the ${ctx.characterName(characterId)}.`);
  };

  if (!ctx.falseInfo) {
    // Work out each registration once (some characters register randomly).
    const fits = others.map((p) => ({ p, r: ctx.registration(p) })).filter(({ r }) => !team || r.team === team);
    if (!fits.length) {
      if (sayNoneInPlay) ctx.tell(`There are no ${TEAM_WORDS[team] ?? 'such characters'} in play.`);
      return;
    }
    const { p: target, r } = ctx.pick(fits);
    return say(target, r.character);
  }

  // False info: back up an evil bluff if possible.
  const bluff = ctx.pick(ctx.bluffs().filter((b) => b.player !== ctx.me && (!team || ctx.character(b.character).team === team)));
  if (bluff) return say(bluff.player, bluff.character);

  // Otherwise: a character from the script that neither shown player really is.
  const characterId = ctx.pick(ctx.scriptCharacters(team).filter((id) => id !== ctx.characterId));
  if (!characterId) return;
  const wrong = others.filter((p) => ctx.trueCharacter(p) !== characterId);
  const target = ctx.pick(wrong) ?? ctx.pick(others);
  return say(target, characterId);
}

/**
 * A number, e.g. "how many evil neighbours". Impaired: a different, plausible number.
 */
export function numberInfo(ctx, trueValue, { min = 0, max = 2, format = (n) => `${n}` } = {}) {
  let value = trueValue;
  if (ctx.falseInfo) {
    const options = [];
    for (let i = min; i <= max; i++) if (i !== trueValue) options.push(i);
    value = options.length ? ctx.pick(options) : trueValue;
  }
  ctx.tell(format(value));
  return value;
}

/** Yes/no info. Impaired: the opposite (or random with opposite = false). */
export function yesNoInfo(ctx, truth, { yes = 'Yes.', no = 'No.', opposite = true } = {}) {
  let value = truth;
  if (ctx.falseInfo) value = opposite ? !truth : ctx.chance(0.5);
  ctx.tell(value ? yes : no);
  return value;
}

/**
 * The character to show for a player when the ability is impaired:
 * their backed-up bluff if they have one, otherwise a random script character.
 */
export function falseCharacterFor(ctx, player, { team = null } = {}) {
  const b = ctx.bluffOf(player);
  if (b && (!team || ctx.character(b).team === team)) return b;
  const options = ctx.scriptCharacters(team).filter((id) => id !== ctx.trueCharacter(player));
  return ctx.pick(options);
}

/** Learn a player's character (e.g. when they die). Impaired: shows their bluff, or a random character. */
export function characterInfo(ctx, player, { template = (name, ch) => `${name} is the ${ch}.` } = {}) {
  player = ctx.player(player);
  const id = ctx.falseInfo ? falseCharacterFor(ctx, player) : ctx.registration(player).character;
  ctx.tell(template(player.name, ctx.characterName(id)));
  return id;
}

// "I'm the Chef", "im the chef", "I am the Chef!" …
const claimRe = /\bI(?:'|’)?m the ([\p{L}' -]+?)(?:[.!,?]|$)|\bI am the ([\p{L}' -]+?)(?:[.!,?]|$)/iu;

/** The character a player last claimed in the table talk (e.g. "I'm the Chef"), or null. */
export function claimedCharacter(ctx, player) {
  const p = ctx.player(player);
  let claimed = null;
  for (const m of ctx.game.chat ?? []) {
    if (m.from !== p.id) continue;
    const c = m.text.match(claimRe);
    const said = (c?.[1] ?? c?.[2])?.trim().toLowerCase();
    const id = said && Object.keys(ctx.game.defs).find((k) => ctx.game.defs[k].name.toLowerCase() === said);
    if (id) claimed = id;
  }
  return claimed;
}
