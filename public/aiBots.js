// AI bots: the same seats as the simple bots (bots.js), but a language model makes their choices and does their talking.
// Each bot only sees its own seat's view of the game (game.viewFor), the same as a human in that seat.
// Whenever the model fails (no answer, nonsense, too slow), the simple bot's choice is used instead,
// so a weak or broken model can never stall the game.
import { answerFor, wantsToVote, bluffOptions } from './bots.js';

const STYLES = ['blunt and short', 'careful and polite', 'chatty and a bit dramatic', 'suspicious of everyone', 'dry and joking', 'calm and logical', 'nervous', 'confident and bossy'];
const MAX_TALK = 3; // messages per day a bot starts on its own (or says to another bot)
const MAX_REPLIES = 25; // answers per day to people talking to it
const PAUSE = 3000; // ms between bot messages, so humans can get a word in
const TIMEOUT = 45_000; // give up on the model and use the simple bot's choice

const RULES = `Rules of Blood on the Clocktower, in short:
- Every player has a secret character. Most are good (Townsfolk, Outsiders); a few are evil (Minions and one Demon).
- Each night the Demon kills someone, and some characters secretly act or learn information.
- Each day everyone talks. Each living player may nominate one player per day, and each player can be nominated once per day.
- After a nomination everyone votes. If the votes reach the needed number, and more than any other nominee that day, that player is executed at the end of the day.
- Dead players can still talk, and have one ghost vote for the rest of the game.
- A player who dies at night was almost always killed by the Demon, so they were almost certainly good and their claim is probably true. The Demon is never among the dead: if the Demon died, good would have won.
- Good wins when the Demon dies. Evil wins when only two players are left alive.
- Evil players lie and pretend to be good characters. Drunk or poisoned players may get false information.`;

/** The model's JSON answer, or null if it wrote something unreadable. */
export function parseReply(text) {
  const a = String(text ?? '').indexOf('{');
  const b = String(text ?? '').lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch { return null; }
}

const clean = (s) => String(s ?? '').trim().toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9' -]/g, '');
/** Find the item whose name matches what the model wrote. */
const byName = (items, name) => items.find((x) => clean(x.name) === clean(name)) ?? null;
const mentions = (text, name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text);

/**
 * The character someone claims in a chat message: "I'm the Chef", "im the chef and I got a 1", "I am a Soldier".
 * (The same function as claimedIn in engine/game.js, which this file can't import: keep them in step.)
 */
function claimedIn(text, names) {
  const intro = /\bI(?:'|’)?m (?:the |a |an )?|\bI am (?:the |a |an )?/giu;
  const lower = text.toLowerCase();
  const sorted = [...names].sort((a, b) => b.length - a.length); // the longest name that fits wins
  for (let m; (m = intro.exec(text));) {
    const at = m.index + m[0].length;
    const name = sorted.find((n) => lower.startsWith(n.toLowerCase(), at) && !/\p{L}/u.test(text[at + n.length] ?? ''));
    if (name) return name;
  }
  return null;
}
// A message that passes on information about someone ("I learnt", "one of", "is the", "is evil" …).
const INFO_RE = /\b(learn|learnt|learned|saw|see|found|showed?|shown|one of|is the|is a|is an|is not|isn't|registers?|pinged?|evil|good|demon|minion)\b/i;
/** The plan this bot made this morning (see AiBots.plan), or null. Kept in game.data so a saved game keeps it. */
const planFor = (game, id) => { const p = game.data.aiPlans?.[id]; return p && p.day === game.dayNumber ? p : null; };
const quote = (text, max = 140) => `"${text.length > max ? `${text.slice(0, max - 1)}…` : text}"`;

/**
 * Everything public a careful player would keep track of, worked out from one seat's view (so it holds no
 * secrets): who claims what (and who changed their claim), who passed on what information, deaths,
 * nominations and votes, and the clashes between claims. Small models can't reliably dig this out of the chat.
 */
export function factSheet(v) {
  const byId = Object.fromEntries(v.players.map((p) => [p.id, p]));
  const byPlayerName = Object.fromEntries(v.players.map((p) => [p.name, p]));
  const scriptNames = v.script.map((c) => c.name);
  const day = (when) => when.replace(/^Day /, 'day ').replace(/^Night /, 'night ');

  // Claims and information, from the chat.
  const claims = {}; // id → [{ name, when }] in order
  const info = {}; // id → messages that pass on information about others
  const claimMsg = {}; // id → the message with their latest claim (it usually holds their information too)
  for (const m of v.chat) {
    if (!byId[m.from]) continue;
    const name = claimedIn(m.text, scriptNames);
    const list = (claims[m.from] ??= []);
    if (name && list.at(-1)?.name !== name) { list.push({ name, when: m.when }); claimMsg[m.from] = m; }
    const aboutOthers = v.players.some((p) => p.id !== m.from && mentions(m.text, p.name));
    if (aboutOthers && INFO_RE.test(m.text)) (info[m.from] ??= []).push(m);
  }

  // Deaths, nominations and votes, from the public log.
  const death = {};
  const nominations = [];
  const votedFor = {}; // id → ['Bot0 (day 1)', …]
  let open = null;
  for (const l of v.publicLog) {
    let x;
    if ((x = l.text.match(/^(.+) died in the night\.$/)) && byPlayerName[x[1]]) death[byPlayerName[x[1]].id] = `killed during ${day(l.when).replace('day', 'night')}`; // announced at dawn of day N: night N
    else if ((x = l.text.match(/^(.+) is executed\.$/)) && byPlayerName[x[1]]) death[byPlayerName[x[1]].id] = `executed on ${day(l.when)}`;
    else if ((x = l.text.match(/^(.+) dies\.$/)) && byPlayerName[x[1]]) death[byPlayerName[x[1]].id] ??= `died on ${day(l.when)}`;
    else if ((x = l.text.match(/^(.+) nominates (.+)\.$/))) nominations.push((open = { when: l.when, by: x[1], of: x[2], text: `${x[1]} nominated ${x[2]}` }));
    else if ((x = l.text.match(/^(\d+) vote\(s\) to execute (.+?)(?: \((.+)\))?\. Needed: (\d+)\.$/)) && open) {
      open.text += `: ${x[1]} of ${x[4]} needed votes${x[3] ? ` (${x[3]})` : ''}`;
      for (const n of x[3]?.split(', ') ?? []) if (byPlayerName[n]) (votedFor[byPlayerName[n].id] ??= []).push(`${x[2]} (${day(l.when)})`);
    } else if (/is about to be executed\.$/.test(l.text) && open) open.text += ', enough to be executed';
    else if (/^Tie/.test(l.text) && open) open.text += ', a tie so nobody is up for execution';
  }

  const lines = ['Fact sheet (what everyone at the table can know):'];
  for (const p of v.players) {
    const bits = [p.alive ? 'alive' : `dead, ${death[p.id] ?? 'died'}${p.ghostVote ? ', ghost vote left' : ', ghost vote used'}`];
    const said = claims[p.id] ?? [];
    if (said.length) bits.push(`claims the ${said.at(-1).name}${said.length > 1 ? ` (changed claim: first ${said.slice(0, -1).map((s) => `the ${s.name}`).join(', then ')})` : ''}`);
    else bits.push('has not said what character they are');
    const told = [claimMsg[p.id], ...(info[p.id] ?? []).filter((m) => m !== claimMsg[p.id]).slice(-1)].filter(Boolean);
    for (const m of told) bits.push(`said on ${day(m.when)}: ${quote(m.text)}`);
    if (votedFor[p.id]?.length) bits.push(`voted to execute ${votedFor[p.id].slice(-4).join(', ')}`);
    lines.push(`- ${p.name}${p.id === v.you.id ? ' (you)' : ''}: ${bits.join('. ')}.`);
  }

  const holders = {};
  for (const [id, said] of Object.entries(claims)) if (said.length) (holders[said.at(-1).name] ??= []).push(byId[id].name);
  const clashes = Object.entries(holders).filter(([, who]) => who.length > 1);
  for (const [character, who] of clashes) {
    lines.push(`Clash: ${who.join(' and ')} ${who.length === 2 ? 'both' : 'all'} claim the ${character}. At most one of them is telling the truth (the others lie, or are drunk or mad).`);
  }
  if (nominations.length) {
    const recent = nominations.filter((n) => n.when === nominations.at(-1).when || n.when === `Day ${v.dayNumber - 1}`);
    lines.push('Nominations:', ...recent.map((n) => `- ${day(n.when)}: ${n.text}.`));
  }
  const alive = v.players.filter((p) => p.alive).length;
  lines.push(`${alive} of ${v.players.length} players are alive.${alive <= 4 ? ` Evil wins when only 2 are left, so ${alive === 3 ? 'today\'s execution decides the game' : 'executing the wrong player now is dangerous'}.` : ''}`);
  return lines.join('\n');
}

export class AiBots {
  /** brain: { ready, chat(messages, { maxTokens, still }) → Promise<string> } (see brain.js) */
  constructor(brain, rnd = Math.random) {
    this.brain = brain;
    this.rnd = rnd;
    this.busy = new Set(); // decisions the model is working on
    this.done = new Set(); // decisions already made
    this.days = {}; // talk bookkeeping per day
    this.talking = false;
  }

  /**
   * Like botStep in bots.js: does what needs no thinking right away, and asks the model for the rest.
   * onDone(changed) is called whenever a model answer comes back (changed: it altered the game).
   * Returns { acted, wakeIn } like botStep.
   */
  step(game, botIds, onDone, now = Date.now()) {
    if (game !== this.game) {
      // A new game in the room (seat ids and day numbers repeat): forget everything from the last one.
      // Answers still on their way for the old game are dropped by their still() checks.
      this.game = game;
      this.busy = new Set();
      this.done = new Set();
      this.days = {};
      this.talking = false;
    }
    let acted = false;
    let needsBluff = false;
    const bots = botIds.map((id) => game.players.find((p) => p.id === id)).filter(Boolean);
    for (const me of bots) {
      if (game.winner) break;
      const id = me.id;
      if (game.phase === 'night') {
        const n = game.night;
        if (['reveal', 'results'].includes(n.stage) && !n.acks[id]) {
          try { game.ack(id); acted = true; } catch (e) { console.warn('AI bot:', e.message); }
        } else if (n.stage === 'choices' && n.prompts[id] && n.answers[id] === undefined) this.nightChoice(game, me, onDone);
      } else if (game.phase === 'day') {
        // Evil bots pick their cover story one at a time (so two never pick the same) and before anyone talks.
        if (me.alignment === 'evil' && !game.bluffs[id]) { if (!needsBluff) this.chooseBluff(game, me, onDone); needsBluff = true; }
        const v = game.day?.vote;
        if (v && v.votes[id] === undefined && game.canSubmitVote(me)) this.voteOn(game, me, onDone);
      }
    }
    if (acted || needsBluff || game.phase !== 'day' || game.winner) return { acted, wakeIn: null };
    return this.talkTurn(game, bots, onDone, now);
  }

  /**
   * Ask the model once per decision (key). still() says whether the question still matters
   * (the game may have moved on while the model was thinking); apply(reply) and fallback() change the game
   * and return false if they did nothing.
   */
  think(key, { question, me, game, still, apply, fallback, maxTokens = 220 }, onDone) {
    const { busy, done } = this; // this game's bookkeeping, even if a new game starts while the model thinks
    if (busy.has(key) || done.has(key)) return false;
    busy.add(key);
    const messages = [{ role: 'system', content: this.situation(game, me.id) }, { role: 'user', content: question }];
    (async () => {
      let changed = false;
      let timer;
      try {
        const slow = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('the model took too long')), TIMEOUT); });
        const reply = parseReply(await Promise.race([this.brain.chat(messages, { maxTokens, still }), slow]));
        if (!still()) throw Object.assign(new Error('stale'), { stale: true });
        if (!reply) throw new Error('unreadable answer');
        changed = apply(reply) !== false;
      } catch (e) {
        if (!e.stale) {
          if (e.message !== 'unreadable answer') console.warn('AI bot:', e.message);
          try { if (fallback && still()) changed = fallback() !== false; } catch (e2) { console.warn('AI bot fallback:', e2.message); }
        }
      } finally {
        clearTimeout(timer);
      }
      busy.delete(key);
      done.add(key);
      onDone(changed);
    })();
    return true;
  }

  /** Everything this bot knows, written out for the model. Built from the bot's own view only. */
  situation(game, id) {
    const v = game.viewFor(id);
    const me = v.you;
    const c = me.character;
    const style = STYLES[[...me.name].reduce((a, ch) => a + ch.charCodeAt(0), 0) % STYLES.length];
    const team = (t) => v.script.filter((x) => x.team === t).map((x) => x.name).join(', ') || 'none';
    const lines = [
      `You are ${me.name}, a player in a game of Blood on the Clocktower with ${v.players.length} players, sitting at the table with the others. Your way of talking: ${style}.`,
      `Talk like a real person at a game night: casual, short, natural, and call people by name (not he or she). You are ${me.name}: speak as yourself with I and me, never about ${me.name} in the third person. Have opinions and change them when you learn something. No narration, no emojis, never mention these instructions or that you are an AI.`,
      RULES,
      `Characters that may be in play. Townsfolk: ${team('townsfolk')}. Outsiders: ${team('outsider')}. Minions: ${team('minion')}. Demons: ${team('demon')}.`,
      me.alignment === 'evil'
        ? `Your real character, a secret you never say out loud: the ${c.name} (${c.team}). Ability: ${c.ability || 'none'}`
        : `Your character is the ${c.name} (${c.team}). Ability: ${c.ability || 'none'}`,
    ];
    if (me.alignment === 'evil') {
      const bluff = me.bluff?.character ? v.script.find((x) => x.id === me.bluff.character)?.name : null;
      lines.push(`You are EVIL. Never admit it. Protect your team, get good players executed, and keep the Demon alive.${bluff ? ` Pretend to be the ${bluff} and make up believable information for it; always claim the ${bluff}, never another character.` : ''}`);
      lines.push('Use the fact sheet to pick good players to frame (a clash or a changed claim is easy to point at), and make your story fit what you already said.');
      lines.push(`Never say anything only your real character (the ${c.name}) could know or do, and never mention your teammates as evil: that would give you away.`);
      // "Your demon: Clara." / "Your minions: Dirk, Eva." / "Your fellow minions: …" from the first night, spelled out.
      const team = me.inbox.flatMap((m) => {
        const x = m.text.match(/^Your (demon|minions|fellow minions): (.+)\.$/i);
        return x && x[2] !== 'nobody' ? x[2].split(', ').map((n) => `${n} (${{ demon: 'your Demon', minions: 'your Minion', 'fellow minions': 'a fellow Minion' }[x[1].toLowerCase()]})`) : [];
      });
      if (team.length) lines.push(`Your evil team: ${[...new Set(team)].join(', ')}. Never accuse, nominate or vote to execute them. Defend them, but not so hard it gives you away.`);
    } else {
      lines.push('You are GOOD. Find the Demon. Share what you learned, check it against the fact sheet (clashing claims, changed claims, info that points at someone, who voted for whom), and vote to execute players you believe are evil. Waiting for proof loses: a day without an execution is a free night for the Demon, so most days the town should execute its best suspect, even without certainty.');
    }
    lines.push(`Seats, clockwise: ${v.players.map((p) => p.name).join(', ')}.`, factSheet(v));
    if (!v.players.find((p) => p.id === id)?.alive) lines.push('You are dead. You can still talk and help your team with what you know, and you have one ghost vote. Don\'t talk as if you are still in danger.');
    const plan = planFor(game, id);
    if (plan) {
      lines.push(`Your plan for today, thought through in private this morning: ${plan.thoughts}`
        + `${plan.suspect ? ` Main suspect: ${plan.suspect}.` : ''}${plan.share ? ` You planned to tell the table: ${plan.share}` : ''}`);
    }
    const notes = game.data.aiNotes?.[id];
    if (notes && notes !== plan?.thoughts) lines.push(`Your private notes from earlier: ${notes}`);
    if (me.inbox.length) lines.push('What you learned in secret:', ...me.inbox.slice(-12).map((m) => `- ${m.when}: ${m.text}`));
    if (v.publicLog.length) lines.push('What happened in public:', ...v.publicLog.slice(-8).map((l) => `- ${l.when}: ${l.text}`));
    if (v.chat.length) lines.push('Table talk, latest last:', ...v.chat.slice(-20).map((m) => `${m.name}: ${m.text}`));
    if (v.day) {
      const names = (ids) => ids.map((pid) => v.players.find((p) => p.id === pid)?.name).filter(Boolean).join(', ') || 'nobody';
      lines.push(`It is day ${v.dayNumber}. Nominated today: ${names(v.day.nominees)}. Has nominated today: ${names(v.day.nominators)}. ${v.day.block ? `${names([v.day.block])} is about to be executed (${v.day.blockVotes} votes).` : 'Nobody is about to be executed.'} Votes needed: ${v.day.threshold}.`);
    } else lines.push(`It is night ${v.nightNumber}.`);
    lines.push('Always answer with one JSON object and nothing else.');
    return lines.join('\n');
  }

  nightChoice(game, me, onDone) {
    const id = me.id;
    const prompt = game.night.prompts[id];
    const still = () => game.phase === 'night' && game.night?.prompts[id] === prompt && game.night.answers[id] === undefined;
    const fallback = () => game.answer(id, answerFor(game, me, prompt, this.rnd));
    const ask = (question, parse) => this.think(`n${game.nightNumber}:${id}:${prompt.text}:${prompt.type}`, {
      game, me, still, fallback, question: `It is night and you wake. ${prompt.text ?? 'Make your choice.'}\n${question}`,
      apply: (r) => { const choice = parse(r); if (choice === undefined) throw new Error('invalid choice'); game.answer(id, choice); },
    }, onDone);

    if (prompt.type === 'choosePlayers') {
      const n = prompt.count ?? 1;
      const options = game.players.filter((p) => (prompt.allowSelf || p.id !== id) && (prompt.allowDead || p.alive) && !prompt.exclude?.includes(p.id));
      ask(`Choose ${n} player${n > 1 ? 's' : ''} from: ${options.map((p) => p.name).join(', ')}.\nReply as {"players": [${Array(n).fill('"Name"').join(', ')}]}`, (r) => {
        const picked = [...new Set((r.players ?? [r.player]).map((x) => byName(options, x)?.id).filter(Boolean))];
        return picked.length === n ? picked : undefined;
      });
    } else if (prompt.type === 'chooseCharacter') {
      const options = (prompt.options ?? game.script).map((cid) => ({ id: cid, name: game.def(cid).name }));
      ask(`Choose a character from: ${options.map((o) => o.name).join(', ')}.\nReply as {"character": "Name"}`, (r) => byName(options, r.character)?.id);
    } else if (prompt.type === 'chooseOption') {
      const options = (prompt.options ?? []).map((o) => ({ id: o, name: String(o) }));
      ask(`Choose one of: ${options.map((o) => o.name).join(' | ')}.\nReply as {"option": "..."}`, (r) => byName(options, r.option)?.id);
    } else if (prompt.type === 'yesNo') {
      ask('Reply as {"yes": true} or {"yes": false}', (r) => (typeof r.yes === 'boolean' ? r.yes : undefined));
    } else {
      // Rare question types: the simple bot answers.
      try { fallback(); onDone(true); } catch (e) { console.warn('AI bot:', e.message); }
    }
  }

  chooseBluff(game, me, onDone) {
    const options = bluffOptions(game).map((cid) => ({ id: cid, name: game.def(cid).name }));
    if (!options.length) return;
    const still = () => game.phase === 'day' && !game.bluffs[me.id];
    this.think(`bluff:${me.id}`, {
      game, me, still,
      question: `Choose the good character you will pretend to be. Safe choices: ${options.map((o) => o.name).join(', ')}.\nReply as {"character": "Name"}`,
      apply: (r) => {
        const free = bluffOptions(game); // a teammate may have taken one meanwhile
        const pick = byName(options, r.character);
        game.setBluff(me.id, pick && free.includes(pick.id) ? pick.id : free[0] ?? options[0].id, true);
      },
      fallback: () => game.setBluff(me.id, options[Math.floor(this.rnd() * options.length)].id, true),
      maxTokens: 60,
    }, onDone);
  }

  voteOn(game, me, onDone) {
    const v = game.day.vote;
    const nominee = game.player(v.nominee);
    const nominator = game.player(v.nominator);
    const still = () => game.day?.vote === v && v.votes[me.id] === undefined && game.canSubmitVote(me);
    const plan = planFor(game, me.id);
    const defending = nominee.id === me.id;
    this.think(`vote:${game.dayNumber}:${v.nominator}:${v.nominee}:${me.id}`, {
      game, me, still,
      question: `${nominator.name} nominated ${nominee.name}${nominee.id === me.id ? ' (you!)' : ''}. Do you vote to execute ${nominee.name}?${me.alive ? '' : ' You are dead: this would use your only ghost vote.'}`
        + ` ${game.day.block ? `${game.player(game.day.block).name} is about to be executed with ${game.day.blockVotes} votes; ${nominee.name} needs more than that to take their place.` : `Nobody is about to be executed yet; ${nominee.name} needs ${game.threshold()} votes.`}`
        + (me.alignment === 'good' ? ` A day without an execution gives the Demon a free kill, so vote yes if ${nominee.name} is one of your top suspects, even without proof.` : ` As evil: save your teammates, help execute good players, and don't stand out.`)
        + (plan?.suspect ? `\nThis morning your main suspect was ${plan.suspect}${plan.nominate && plan.nominate !== plan.suspect && !/^none$/i.test(plan.nominate) ? `, and you wanted to nominate ${plan.nominate}` : ''}.` : '')
        // Only the nominee speaks during the vote: everyone else saying "I need more evidence" makes the whole table copy it.
        + (defending ? '\nReply as {"vote": true or false, "say": "your short defence"}' : '\nReply as {"vote": true or false}'),
      apply: (r) => {
        if (typeof r.vote !== 'boolean') throw new Error('invalid vote');
        if (defending && typeof r.say === 'string' && r.say.trim()) game.say(me.id, r.say.trim());
        game.vote(me.id, r.vote);
      },
      fallback: () => game.vote(me.id, wantsToVote(game, me, nominee, this.rnd)),
      maxTokens: 120,
    }, onDone);
  }

  /**
   * Table talk. First, answer what people said: whoever is named replies, a question to the table gets an
   * answer, and other remarks often get a reaction. Otherwise bots talk on their own a few times a day.
   * One bot speaks at a time, so it reads like a conversation.
   */
  talkTurn(game, bots, onDone, now) {
    if (this.talking) return { acted: false, wakeIn: null };
    const day = game.dayNumber;
    const mem = (this.days[day] ??= { said: {}, replies: {}, nominations: 0, nextAt: 0, handled: 0, plans: {} });
    const today = (game.chat ?? []).filter((m) => m.when === `Day ${day}`);
    // Every bot thinks the day through in private before it first speaks (see plan()).
    const unplanned = (b) => !planFor(game, b.id) && !this.done.has(`plan:${day}:${b.id}`);
    // A good bot's first message (its claim and what it learned) needs no thinking, so the day starts fast;
    // evil bots plan their story first, and everyone plans before saying anything more.
    const mustPlan = (b) => unplanned(b) && (b.alignment === 'evil' || today.some((m) => m.from === b.id));

    if (mem.pendingReply || (mem.pendingReply = this.nextReply(bots, today, mem))) {
      const reply = mem.pendingReply;
      if (mustPlan(reply.me)) return this.plan(game, reply.me, onDone);
      mem.pendingReply = null;
      return this.speak(game, reply.me, bots, mem, onDone, reply);
    }
    if (game.day.vote) return { acted: false, wakeIn: null }; // during a vote bots only answer, they don't start talking

    // Once everyone has spoken, make sure the day gets a nomination: the bot that planned to nominate the
    // player most bots suspect goes ahead (bots that talk a lot never get round to it otherwise).
    const spoke = (b) => today.some((m) => m.from === b.id);
    if (!mem.nominations && bots.every(spoke) && now >= mem.nextAt) {
      const nominator = this.plannedNominator(game, bots);
      if (nominator && !mem.forcedTried) { mem.forcedTried = true; return this.speak(game, nominator.me, bots, mem, onDone, null, nominator.target); }
    }

    const last = today.at(-1);
    const candidates = bots.filter((b) => (mem.said[b.id] ?? 0) < MAX_TALK && last?.from !== b.id);
    const idle = () => {
      const next = bots.find(unplanned); // nothing to say right now: use the time to think
      return next && !this.busy.size ? this.plan(game, next, onDone) : null;
    };
    if (!candidates.length) return idle() ?? { acted: false, wakeIn: null };
    if (now < mem.nextAt) return idle() ?? { acted: false, wakeIn: mem.nextAt - now + 50 };
    const least = Math.min(...candidates.map((b) => mem.said[b.id] ?? 0));
    const quiet = candidates.filter((b) => (mem.said[b.id] ?? 0) === least);
    const ready = quiet.filter((b) => !mustPlan(b)); // someone who can talk right away goes first: no silent wait
    const pool = ready.length ? ready : quiet;
    const me = pool[Math.floor(this.rnd() * pool.length)];
    if (mustPlan(me)) return this.plan(game, me, onDone);
    return this.speak(game, me, bots, mem, onDone, null);
  }

  /** The bot that should make today's planned nomination: { me, target }, or null. */
  plannedNominator(game, bots) {
    const d = game.day;
    const open = (id) => { const p = game.player(id); return p?.alive && !d.nominees.includes(id); };
    const named = (plan, field) => plan && byName(game.players, plan[field]);
    const count = {};
    for (const b of bots) {
      const s = named(planFor(game, b.id), 'nominate') ?? named(planFor(game, b.id), 'suspect');
      if (s && s.id !== b.id && open(s.id)) count[s.id] = (count[s.id] ?? 0) + 1;
    }
    const ranked = Object.keys(count).sort((a, b) => count[b] - count[a]);
    for (const target of ranked) {
      const me = bots.find((b) => b.alive && b.id !== target && !d.nominators.includes(b.id)
        && [named(planFor(game, b.id), 'nominate')?.id, named(planFor(game, b.id), 'suspect')?.id].includes(target));
      if (me) return { me, target: game.player(target) };
    }
    return null;
  }

  /**
   * The bot's private morning think: what it learned, what the fact sheet says, who it suspects, what it will
   * tell the table and who it will nominate. Small models reason much better in one go like this than bit by
   * bit while chatting; their chat then builds on the plan (it's in situation()).
   */
  plan(game, me, onDone) {
    const day = game.dayNumber;
    const v = game.viewFor(me.id);
    const evil = v.you.alignment === 'evil';
    const cover = evil && v.you.bluff?.character ? game.def(v.you.bluff.character).name : null;
    const others = game.players.filter((p) => p.alive && p.id !== me.id).map((p) => p.name).join(', ');
    const steps = evil
      ? [
        `You are evil. Which good player is easiest to frame, and why (a clash, a changed claim, a quiet player)? Never point at your own teammates.`,
        `What will you say as the ${cover ?? 'good character you pretend to be'}: made-up information that fits what you said before and helps your frame?`,
        'Who do you want executed today?',
      ]
      : [
        'What did you learn, and what does it tell you? (Your information can be false if you were drunk or poisoned.)',
        'Go through the fact sheet: clashing or changed claims, information that points at someone, who has not claimed, how people voted.',
        'Who is most likely the Demon or a Minion, and why? Who do you trust?',
      ];
    this.talking = true;
    const started = this.think(`plan:${day}:${me.id}`, {
      game, me,
      still: () => game.phase === 'day' && game.dayNumber === day,
      question: `It is the start of day ${day}. Before you say anything, think it through in private:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`
        + `\nThen decide what you will tell the table today and who you want to nominate for execution (alive players: ${others}).`
        + '\nReply as {"thoughts": "your reasoning in 3 to 5 sentences", "suspect": "Name", "share": "what you will tell the table: your character and your information", "nominate": "Name or none"}',
      apply: (r) => {
        const text = (x, n) => (typeof x === 'string' ? x.trim().slice(0, n) : '');
        (game.data.aiPlans ??= {})[me.id] = { day, thoughts: text(r.thoughts, 700), suspect: text(r.suspect, 40), share: text(r.share, 300), nominate: text(r.nominate, 40) };
        if (text(r.thoughts, 1)) (game.data.aiNotes ??= {})[me.id] = text(r.thoughts, 500);
        return false; // nothing anyone can see changed
      },
      maxTokens: 450,
    }, (changed) => {
      if (this.game === game) this.talking = false;
      onDone(changed);
    });
    if (!started) this.talking = false;
    return { acted: false, wakeIn: null };
  }

  /** The next bot that should answer something said at the table: { me, msg, named } or null. */
  nextReply(bots, today, mem) {
    const isBot = (id) => bots.some((b) => b.id === id);
    const done = (mem.done ??= {});
    for (;;) {
      const open = [];
      for (let j = mem.handled; j < today.length; j++) if (!done[j]) open.push(j);
      if (!open.length) return null;
      const i = open.find((j) => !isBot(today[j].from)) ?? open[0]; // people jump the queue ahead of bot chatter
      const msg = today[i];
      if (!mem.plans[i]) {
        const named = bots.filter((b) => b.id !== msg.from && mentions(msg.text, b.name));
        let plan;
        if (isBot(msg.from)) {
          // Bots answer each other only when named, and only out of their own talk budget (no endless loops).
          plan = named.filter((b) => (mem.said[b.id] ?? 0) < MAX_TALK).slice(0, 1);
        } else if (named.length) {
          plan = named; // you talked to them: each one answers
        } else {
          const others = bots.filter((b) => b.id !== msg.from);
          const toAll = /\b(everyone|everybody|anyone|anybody|all of you|you all|y'?all|guys|people|bots)\b/i.test(msg.text);
          const question = msg.text.includes('?');
          const shuffled = [...others].sort(() => this.rnd() - 0.5);
          plan = toAll ? shuffled : question ? shuffled.slice(0, 1 + (this.rnd() < 0.5 ? 1 : 0)) : this.rnd() < 0.6 ? shuffled.slice(0, 1) : [];
        }
        mem.plans[i] = plan.filter((b) => (mem.replies[b.id] ?? 0) < MAX_REPLIES).map((b) => ({ id: b.id, named: named.includes(b) }));
      }
      const next = mem.plans[i].shift();
      if (next) {
        if (isBot(msg.from)) mem.said[next.id] = (mem.said[next.id] ?? 0) + 1;
        return { me: bots.find((b) => b.id === next.id), msg, named: next.named };
      }
      done[i] = true;
      while (done[mem.handled]) mem.handled++;
    }
  }

  /** Ask the model what this bot says now (an answer to `reply.msg`, or talking on its own), and maybe nominate. */
  speak(game, me, bots, mem, onDone, reply, planned = null) {
    const day = game.dayNumber;
    const d = game.day;
    const first = !(game.chat ?? []).some((m) => m.from === me.id);
    if (reply) mem.replies[me.id] = (mem.replies[me.id] ?? 0) + 1;
    else mem.said[me.id] = (mem.said[me.id] ?? 0) + 1;
    const everyoneSpoke = bots.every((b) => (game.chat ?? []).some((m) => m.from === b.id && m.when === `Day ${day}`) || b.id === me.id);
    const canNominate = !d.vote && me.alive && !d.nominators.includes(me.id) && mem.nominations < 2 && (everyoneSpoke || !!planned);
    const targets = game.players.filter((p) => p.alive && p.id !== me.id && !d.nominees.includes(p.id));
    // An answer still makes sense all day, even if a vote started meanwhile; talking on your own waits until the vote is over.
    const still = () => game.phase === 'day' && game.dayNumber === day && (reply || !game.day.vote);
    const you = game.viewFor(me.id).you;
    const cover = you.alignment === 'evil' && you.bluff?.character ? game.def(you.bluff.character).name : null;
    const plan = planFor(game, me.id);
    const learnt = you.alignment === 'good' ? you.inbox.filter((m) => m.when === `Night ${day}`).map((m) => m.text) : [];
    const claimHint = first
      ? ` You haven't said who you are yet: say "I'm the ${cover ?? '<character>'}"`
        + (learnt.length ? ` and tell them exactly what you learned last night: ${learnt.join(' ')}` : plan?.share ? `, and what you planned to tell them: ${plan.share}` : ' and what you learned.')
      : '';
    const coverHint = cover ? ` (You claim to be the ${cover}. Stick to that.)` : '';
    const task = planned
      ? `Nominate ${planned.name} for execution now, as you planned this morning, and tell the table why in one or two sentences.`
      : reply
      ? `${reply.msg.name} just said: "${reply.msg.text}"${reply.named ? ' (talking to you)' : ''}. Answer that directly, the way a real player at the table would: answer their question, defend yourself if accused, push back, agree, or ask them something back.${claimHint}`
      : `Say something to the table.${claimHint || ' Move the game forward: share what you know, question someone by name, accuse or defend someone.'}`;
    const key = `talk:${day}:${me.id}:${mem.said[me.id] ?? 0}:${mem.replies[me.id] ?? 0}`;
    this.talking = true;
    const started = this.think(key, {
      game, me, still,
      question: `${task} Keep it to one to three short sentences. Don't repeat yourself.${coverHint}`
        + (canNominate && targets.length && !planned ? `\nYou may also nominate one player for execution, if you are suspicious enough of them: ${targets.map((p) => p.name).join(', ')}.` : '')
        + `\nReply as {"say": "your message", "notes": "your private thoughts now: who you suspect or trust and why"${canNominate ? ', "nominate": "Name or none"' : ''}}`,
      apply: (r) => {
        let changed = false;
        if (typeof r.notes === 'string' && r.notes.trim()) ((game.data.aiNotes ??= {})[me.id] = r.notes.trim().slice(0, 500));
        if (typeof r.say === 'string' && r.say.trim()) { game.say(me.id, r.say.trim().replace(/^["']|["']$/g, '')); changed = true; }
        // A planned nomination happens even if the model forgets to fill in "nominate": a day needs one.
        const target = canNominate && (byName(targets, r.nominate) ?? (planned && targets.includes(planned) ? planned : null));
        if (target && !game.day.vote) { game.nominate(me.id, target.id); mem.nominations++; changed = true; }
        return changed;
      },
    }, (changed) => {
      if (this.game === game) this.talking = false; // an old game's answer doesn't unlock the new game's talk
      mem.nextAt = Date.now() + (reply ? 800 : PAUSE); // answers come quickly; own talk leaves room for humans
      onDone(changed);
    });
    if (!started) this.talking = false;
    return { acted: false, wakeIn: null };
  }
}
