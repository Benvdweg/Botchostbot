// Simple bot players. They run on the host's phone and act through the same
// game methods as humans. At night they answer and confirm. By day they say
// their character and what they learnt in the table talk (evil bots lie, using
// their bluff), nominate, and vote.

export const BOT_NAMES = ['Alva', 'Bosse', 'Cissi', 'Dante', 'Edith', 'Frans', 'Greta', 'Hugo', 'Ines', 'Julius', 'Klara', 'Love', 'Maja', 'Nils', 'Olga'];

const pick = (arr, rnd) => arr[Math.floor(rnd() * arr.length)];
/** A fair shuffle (Fisher–Yates). */
function shuffle(arr, rnd) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function choosePlayers(game, me, prompt, rnd) {
  const n = prompt.count ?? 1;
  let options = game.players.filter((p) => (prompt.allowSelf || p.id !== me.id) && (prompt.allowDead || p.alive) && !prompt.exclude?.includes(p.id));
  // Prefer other players; evil bots prefer targeting good players.
  const others = options.filter((p) => p.id !== me.id);
  if (others.length >= n) options = others;
  const living = options.filter((p) => p.alive);
  if (living.length >= n) options = living;
  if (me.alignment === 'evil') {
    const good = options.filter((p) => p.alignment === 'good');
    if (good.length >= n) options = good;
  }
  if (game.phase === 'night' && game.teamOf(me) === 'demon') {
    // Don't waste kills: skip players who claim an unkillable character, and anyone who survived an attack.
    const claimed = claims(game);
    const survived = (me.data.botAttacks ?? []).filter((id) => game.player(id).alive);
    const tough = (p) => {
      const def = Object.values(game.defs).find((d) => d.name === claimed[p.id]);
      return !!def?.preventDeath || survived.includes(p.id);
    };
    const soft = options.filter((p) => !tough(p));
    if (soft.length >= n) options = soft;
  }
  const chosen = shuffle(options, rnd).slice(0, n).map((p) => p.id);
  if (game.phase === 'night' && game.teamOf(me) === 'demon') (me.data.botAttacks ??= []).push(...chosen);
  return chosen;
}

export function answerFor(game, me, prompt, rnd) {
  switch (prompt.type) {
    case 'choosePlayers': return choosePlayers(game, me, prompt, rnd);
    case 'chooseCharacter': return pick(prompt.options ?? game.script, rnd);
    case 'chooseOption': return pick(prompt.options, rnd);
    case 'yesNo': return rnd() < 0.5;
    default: return true;
  }
}

export function wantsToVote(game, me, nominee, rnd) {
  if (nominee.id === me.id) return false;
  const mad = (anger(game, me)[nominee.id]?.score ?? 0) >= 2;
  if (!me.alive) return mad && rnd() < 0.5; // save the ghost vote for someone worth it
  if (me.alignment === 'evil') return nominee.alignment !== 'evil' && rnd() < (mad ? 0.9 : 0.6);
  return rnd() < (mad ? 0.85 : 0.2);
}

// ---------- table talk ----------

/** Who claimed which character in the chat: playerId -> character name (as on the script). */
function claims(game) {
  return Object.fromEntries(Object.entries(game.claims()).map(([id, ch]) => [id, game.def(ch).name]));
}

const EVIL = ['minion', 'demon'];

/**
 * How angry this bot is with each player, and why: { playerId: { score, reasons[] } }.
 * Bots only nominate when they are angry enough (score >= 3).
 */
function anger(game, me) {
  const out = {};
  const add = (id, n, reason) => {
    if (id === me.id) return;
    const a = (out[id] ??= { score: 0, reasons: [] });
    a.score += n;
    a.reasons.push(reason);
  };
  const claimed = claims(game);
  const others = game.players.filter((p) => p.id !== me.id);
  const defs = Object.values(game.defs);

  if (me.alignment === 'good') {
    // Two people claiming the same character — one of them is lying.
    const mine = game.def(game.actingCharacter(me)).name;
    const byName = {};
    for (const [id, name] of Object.entries(claimed)) (byName[name] ??= []).push(id);
    for (const [name, ids] of Object.entries(byName)) {
      if (name === mine) for (const id of ids) add(id, 4, `they claim the ${name}, but that's me`);
      else if (ids.length > 1) for (const id of ids) add(id, 2, `two people claim the ${name}`);
    }
    // My own information.
    for (const m of me.inbox) {
      if (m.text.startsWith('⚠️')) continue;
      const named = others.filter((p) => m.text.includes(p.name));
      if (!named.length) continue;
      const evilChar = defs.find((d) => EVIL.includes(d.team) && m.text.includes(d.name));
      const goodChars = defs.filter((d) => !EVIL.includes(d.team) && m.text.includes(d.name));
      if (evilChar) for (const p of named) add(p.id, named.length === 1 ? 5 : 2, `my info points at them (${evilChar.name})`);
      else if (named.length === 1 && /\bevil\b/i.test(m.text) && !/\bnot evil\b/i.test(m.text)) add(named[0].id, 4, 'my info says they are evil');
      else if (goodChars.length === 1 && named.length === 2 && !named.some((p) => claimed[p.id] === goodChars[0].name)) {
        for (const p of named) if (claimed[p.id]) add(p.id, 1, `my info says one of them is the ${goodChars[0].name}`);
      }
    }
  } else {
    // Evil: angry with good players who point at my team.
    const team = game.players.filter((p) => p.alignment === 'evil');
    for (const m of game.chat ?? []) {
      const speaker = game.players.find((p) => p.id === m.from);
      if (!speaker || speaker.alignment === 'evil') continue;
      const accused = team.find((t) => m.text.includes(t.name));
      if (accused) add(speaker.id, 2, `they keep talking about ${accused.name}`);
    }
  }
  // You called me evil: either you're wrong or you're evil yourself.
  const accuse = /\b(evil|demon|minion|imp|lying|liar|lie|sus|suspicious)\b/i;
  for (const m of game.chat ?? []) {
    if (m.from !== me.id && m.text.includes(me.name) && accuse.test(m.text) && !/\bnot (evil|the demon|lying)\b/i.test(m.text)) add(m.from, 1.5, 'they accused me');
  }
  // Grudges: you nominated me.
  for (const [id, n] of Object.entries(game.data.bots?.grudges?.[me.id] ?? {})) add(id, 1.5 * n, 'they nominated me');
  // Silence is suspicious after the first day.
  if (game.dayNumber >= 2) for (const p of others) if (p.alive && !claimed[p.id]) add(p.id, 1, "they still haven't said who they are");
  return out;
}

/** What the bluffed character would have learnt last night — false, like a drunk's info. */
function fakeInfo(game, me, characterId, rnd) {
  const def = game.def(characterId);
  const ab = game.dayNumber === 1 ? def.firstNight : def.otherNights;
  if (!ab?.resolve) return [];
  const tells = [];
  const noop = () => {};
  // A sandboxed ctx: impaired (so info is false and effects do nothing), and nothing leaks into the game.
  const ctx = game.context(me, { characterId, fake: true });
  Object.assign(ctx, { tell: (t) => tells.push(t), announce: noop, ask: noop, changeCharacter: noop, setAlignment: noop, makeBelieve: noop, endGame: noop, markUsed: noop, removeStatus: noop });
  const store = ((me.data.botFakeData ??= {})[characterId] ??= {});
  Object.defineProperty(ctx, 'data', { value: store });
  Object.defineProperty(ctx, 'globalData', { value: {} });
  try {
    const prompt = typeof ab.prompt === 'function' ? ab.prompt(ctx) : ab.prompt;
    ab.resolve(ctx, prompt ? answerFor(game, me, prompt, rnd) : null);
  } catch {
    return [];
  }
  return tells;
}

/** The bot's message for today, or null if it has nothing to say. */
function talk(game, me, firstTime, rnd) {
  let characterId;
  let info;
  if (me.alignment === 'evil') {
    characterId = game.bluffs[me.id]?.character;
    if (!characterId) return null;
    info = fakeInfo(game, me, characterId, rnd);
  } else {
    characterId = game.actingCharacter(me); // a drunk bot believes its fake character
    if (['minion', 'demon'].includes(game.def(characterId).team)) return null; // a Lunatic thinks it's evil: it keeps quiet
    info = me.inbox.filter((m) => m.when === `Night ${game.dayNumber}` && !m.text.startsWith('⚠️')).map((m) => m.text);
  }
  const name = game.def(characterId).name;
  const learnt = info.length ? `${game.dayNumber === 1 ? 'I learnt' : 'Last night I learnt'}: ${info.join(' ')}` : '';
  if (firstTime) return `I'm the ${name}.${learnt ? ` ${learnt}` : ''}`;
  return learnt || null;
}

/** Does the text name this player? (whole word, any case) */
const named = (text, name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text);

/** The simple bot's answer when someone talks to it: claim, info, suspicion or a defence. */
export function replyTo(game, me, msg, rnd) {
  const t = msg.text.toLowerCase();
  const claim = talk(game, me, true, rnd); // "I'm the X. I learnt: …" (evil bots: their bluff)
  const top = Object.entries(anger(game, me)).filter(([id]) => game.player(id).alive).sort((a, b) => b[1].score - a[1].score)[0];
  const suspect = top && top[1].score >= 2 ? `${game.player(top[0]).name}. ${top[1].reasons[0][0].toUpperCase()}${top[1].reasons[0].slice(1)}.` : null;
  if (/\b(who|what) are you\b|\bclaim|\bcharacter\b|\brole\b|\bwhat do you do\b/.test(t)) return claim ?? "I'd rather not say yet.";
  if (/\b(learn|learnt|learned|info|information|see|saw|find out|found out)\b/.test(t)) return talk(game, me, false, rnd) ?? claim ?? 'Nothing useful, sorry.';
  if (/\b(suspect|suspicious|trust|think|evil|demon|minion|vote|nominate)\b/.test(t) && /\b(who|what|which|thoughts?)\b/.test(t)) {
    return suspect ? `I don't trust ${suspect}` : "Nobody stands out to me yet. Who has a clashing claim?";
  }
  if (/\b(evil|demon|minion|imp|lying|liar|lie|sus)\b/.test(t)) {
    return `${msg.name}, I'm not evil.${claim ? ` ${claim}` : ''}${suspect ? ` If anyone's lying, it's ${suspect.split('.')[0]}.` : ''}`;
  }
  if (t.includes('?')) return claim ?? `Good question, ${msg.name}. What do you think?`;
  return null; // nothing to add
}

/** The angriest bot that may still nominate, and its target — or null if nobody is angry enough. */
function angriest(game, bots) {
  const d = game.day;
  let best = null;
  for (const me of bots) {
    if (!me.alive || d.nominators.includes(me.id)) continue;
    for (const [id, a] of Object.entries(anger(game, me))) {
      const t = game.player(id);
      if (!t.alive || d.nominees.includes(id)) continue;
      if (me.alignment === 'evil' && t.alignment === 'evil') continue; // never your own team
      if (a.score >= 3 && (!best || a.score > best.score)) best = { me, target: t, score: a.score, reason: [...a.reasons].sort()[0] };
    }
  }
  return best;
}

/** Characters an evil bot can safely claim: the Demon's bluffs if there are any, else any good character nobody evil claims yet. */
export function bluffOptions(game) {
  const taken = Object.values(game.bluffs).map((b) => b.character);
  const good = game.script.filter((c) => ['townsfolk', 'outsider'].includes(game.def(c).team));
  const options = (game.demonBluffs.length ? game.demonBluffs : good).filter((c) => !taken.includes(c));
  return options.length ? options : good.filter((c) => !taken.includes(c));
}

/**
 * Let the bots do whatever they are waiting to do.
 * Returns { acted, wakeIn }: wakeIn = ms until a bot wants to act again although nothing changed.
 */
export function botStep(game, botIds, rnd = Math.random, now = Date.now()) {
  let acted = false;
  const act = (fn) => {
    try { fn(); acted = true; } catch (e) { console.warn('bot:', e.message); }
  };
  const bots = botIds.map((id) => game.players.find((p) => p.id === id)).filter(Boolean);
  const mem = (game.data.bots ??= { spoke: {}, nominations: {}, nextNominationAt: 0 });

  for (const me of bots) {
    if (game.winner) break;
    const id = me.id;
    if (game.phase === 'night') {
      const n = game.night;
      if (['reveal', 'results'].includes(n.stage) && !n.acks[id]) act(() => game.ack(id));
      else if (n.stage === 'choices' && n.prompts[id] && n.answers[id] === undefined) act(() => game.answer(id, answerFor(game, me, n.prompts[id], rnd)));
    } else if (game.phase === 'day') {
      if (me.alignment === 'evil' && !game.bluffs[id]) {
        const options = bluffOptions(game);
        if (options.length) act(() => game.setBluff(id, pick(options, rnd), true));
      }
      const v = game.day?.vote;
      if (v && v.nominee === id) {
        // Remember who nominated me.
        const key = `${game.dayNumber}:${v.nominator}`;
        if (!(mem.grudgeSeen ??= []).includes(`${id}:${key}`)) {
          mem.grudgeSeen.push(`${id}:${key}`);
          const g = ((mem.grudges ??= {})[id] ??= {});
          g[v.nominator] = (g[v.nominator] ?? 0) + 1;
        }
      }
      if (v && v.votes[id] === undefined && game.canSubmitVote(me)) {
        act(() => game.vote(id, wantsToVote(game, me, game.player(v.nominee), rnd)));
      }
    }
  }
  if (acted || game.phase !== 'day' || game.winner) return { acted, wakeIn: null };

  const d = game.day;
  // Answer people first, also during a vote: when someone (not a bot) names a bot, that bot replies.
  const fresh = (game.chat ?? []).filter((m) => m.when === `Day ${game.dayNumber}`).slice(mem.heard?.[game.dayNumber] ?? 0);
  for (const msg of fresh) {
    (mem.heard ??= {})[game.dayNumber] = (mem.heard[game.dayNumber] ?? 0) + 1;
    if (botIds.includes(msg.from)) continue;
    const toAll = /\b(everyone|everybody|anyone|anybody|all of you|you all|y'?all|guys)\b/i.test(msg.text);
    const replies = bots.filter((b) => b.id !== msg.from && (named(msg.text, b.name) || toAll)).map((b) => [b, replyTo(game, b, msg, rnd)]).filter(([, text]) => text);
    for (const [b, text] of replies) game.say(b.id, text);
    if (replies.length) return { acted: true, wakeIn: null };
  }

  if (d.vote) return { acted: false, wakeIn: null }; // during a vote bots only answer, they don't start talking

  // Talk: one bot at a time, so it reads like a conversation.
  const key = `day${game.dayNumber}`;
  const spoke = (mem.spoke[key] ??= []);
  const speaker = bots.find((b) => b.alive && !spoke.includes(b.id));
  if (speaker) {
    spoke.push(speaker.id);
    const firstTime = !Object.entries(mem.spoke).some(([k, ids]) => k !== key && ids.includes(speaker.id));
    const text = talk(game, speaker, firstTime, rnd);
    if (text) game.say(speaker.id, text);
    mem.nextNominationAt = now + 8000; // give humans time to talk before nominating
    return { acted: true, wakeIn: null };
  }

  // Nominate — only when a bot is angry with someone, at most twice a day, with pauses in between.
  const done = mem.nominations[key] ?? 0;
  if (done >= 2) return { acted: false, wakeIn: null };
  const angry = angriest(game, bots);
  if (!angry) return { acted: false, wakeIn: null };
  if (now < mem.nextNominationAt) return { acted: false, wakeIn: mem.nextNominationAt - now + 50 };
  const { me: nominator, target, reason } = angry;
  mem.nextNominationAt = now + 12000;
  act(() => {
    game.nominate(nominator.id, target.id); // throws (and says nothing) if not allowed
    mem.nominations[key] = done + 1; // only count nominations that happened
    if (game.phase === 'day') game.say(nominator.id, `I nominate ${target.name} — ${reason}.`);
  });
  return { acted, wakeIn: null };
}
