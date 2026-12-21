// The game engine. It plays the role of the Storyteller.
// It knows nothing about specific characters: every character is a plain
// object (see docs/CHARACTERS.md) whose hooks the engine calls.

import { countsFor, TEAMS, alignmentOfTeam } from './teams.js';
import { makeContext } from './context.js';
import { GameError } from './errors.js';

export { GameError };

/**
 * The character someone claims in a chat message: "I'm the Chef", "im the chef and I got a 1", "I am a Soldier".
 * names: the character names that count. Returns the name as written in names, or null.
 * (The same function is in public/aiBots.js, which can't import this file: keep them in step.)
 */
export function claimedIn(text, names) {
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

export class Game {
  /**
   * @param {object} o
   * @param {{id:string,name:string}[]} o.players  in seating order
   * @param {Record<string, object>} o.characters  all character definitions by id
   * @param {string[]} [o.script]  ids of the characters that may appear
   * @param {() => number} [o.rng]
   * @param {object} [o.options]  demonBluffCount; dayMinutes (length of each day, 0 = no time limit)
   */
  constructor({ players, characters, script, rng = Math.random, options = {} }) {
    this.rng = rng;
    this.defs = characters;
    const ids = (script ?? Object.keys(characters)).filter((id) => characters[id]);
    // Fabled are not dealt to anyone: they are rules for the whole game (e.g. the Sentinel, the Doomsayer).
    this.script = ids.filter((id) => characters[id].team !== 'fabled');
    this.fabled = ids.filter((id) => characters[id].team === 'fabled');
    this.options = { demonBluffCount: 3, ...options };
    this.players = players.map((p, i) => ({
      id: p.id,
      name: p.name,
      seat: i,
      character: null, // real character id
      believes: null, // character id the player thinks they are (drunk-style), or null
      alignment: null, // 'good' | 'evil'
      alive: true,
      ghostVote: true,
      statuses: [], // { kind, source, expires: 'dawn'|'dusk'|'never', endsOnSourceDeath }
      used: {}, // ability usage counters
      data: {}, // free storage for character code
      inbox: [], // private messages { when, text }
    }));
    this.phase = 'setup';
    this.nightNumber = 0;
    this.dayNumber = 0;
    this.publicLog = [];
    this.bluffs = {}; // playerId -> { character, backup }
    this.demonBluffs = [];
    this.night = null;
    this.day = null;
    this.winner = null;
    this.data = {}; // free global storage for character code
    this.chat = []; // table talk: { when, from, name, text }
    this.storytellerLog = []; // everything that happens, secrets included: { when, text }
  }

  // ---------- lookups ----------

  player(id) {
    const p = this.players.find((x) => x.id === id);
    if (!p) throw new GameError(`Unknown player ${id}`);
    return p;
  }
  def(id) {
    const d = this.defs[id];
    if (!d) throw new GameError(`Unknown character ${id}`);
    return d;
  }
  /** The character a player thinks they are, and whose ability they use (the believed one for drunk-style players). */
  actingCharacter(p) {
    return p.believes ?? p.character;
  }
  teamOf(p) {
    return this.def(p.character).team;
  }
  alive() {
    return this.players.filter((p) => p.alive);
  }
  random() {
    return this.rng();
  }
  pick(arr) {
    if (!arr.length) return undefined;
    return arr[Math.floor(this.rng() * arr.length)];
  }
  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  when() {
    return this.phase === 'night' ? `Night ${this.nightNumber}` : `Day ${this.dayNumber}`;
  }

  // ---------- statuses ----------

  statusActive(s) {
    if (s.endsOnSourceDeath && s.source) {
      const src = this.players.find((p) => p.id === s.source);
      if (src && !src.alive) return false;
    }
    return true;
  }
  hasStatus(p, kind) {
    return p.statuses.some((s) => s.kind === kind && this.statusActive(s));
  }
  addStatus(p, kind, opts = {}) {
    const src = opts.source ? this.players.find((x) => x.id === opts.source) : null;
    this.secret(`${src ? `${this.who(src)} → ` : ''}${this.who(p)} is ${kind}${opts.expires && opts.expires !== 'never' ? ` (until ${typeof opts.expires === 'number' ? `night ${opts.expires}` : opts.expires})` : ''}.`);
    p.statuses.push({ kind, source: opts.source ?? null, expires: opts.expires ?? 'never', endsOnSourceDeath: !!opts.endsOnSourceDeath });
  }
  removeStatus(p, kind, source) {
    p.statuses = p.statuses.filter((s) => !(s.kind === kind && (source === undefined || s.source === source)));
  }
  expireStatuses(moment) {
    for (const p of this.players) p.statuses = p.statuses.filter((s) => s.expires !== moment);
  }
  /** Drunk, poisoned, or a drunk-style player. Impaired abilities have no effect / give false info. */
  isImpaired(p) {
    if (p.believes) return true;
    return this.hasStatus(p, 'drunk') || this.hasStatus(p, 'poisoned');
  }

  /** Someone else's ability makes this player's information false (e.g. the Vortox for Townsfolk). */
  forcedFalseInfo(p) {
    return this.players.some((x) => x !== p && this.def(x.character).forcesFalseInfo?.(makeContext(this, x), p));
  }

  /** How a player registers to abilities: { character, team, alignment }. */
  registration(p, viewer = null) {
    const base = { character: p.character, team: this.teamOf(p), alignment: p.alignment };
    const hook = this.def(p.character).registration;
    const over = hook?.(makeContext(this, p), { viewer }) ?? {};
    const r = { ...base, ...over };
    if (over.character && !over.team) r.team = this.def(over.character).team;
    if (r.team !== base.team && !over.alignment) r.alignment = alignmentOfTeam(r.team);
    // The viewer's own ability may see someone differently (e.g. the Fortune Teller's red herring).
    const seesAs = viewer && this.def(this.actingCharacter(viewer)).seesAs;
    const seen = seesAs?.(makeContext(this, viewer), p, r);
    if (seen) {
      const s = { ...r, ...seen };
      if (seen.character && !seen.team) s.team = this.def(seen.character).team;
      if (s.team !== r.team && !seen.alignment) s.alignment = alignmentOfTeam(s.team);
      return s;
    }
    return r;
  }

  // ---------- messages ----------

  announce(text) {
    this.publicLog.push({ when: this.when(), text });
  }
  /** The Storyteller's log: everything, secrets included. Shown to the host on request, and to all at the end. */
  secret(text) {
    (this.storytellerLog ??= []).push({ when: this.phase === 'setup' ? 'Setup' : this.when(), text });
  }
  /** "Anna (Imp)" — a player with their real character (and what they think they are). */
  who(p) {
    if (!p) return '?';
    const ch = p.character ? this.def(p.character).name : '?';
    return `${p.name} (${p.believes ? `${ch}, thinks ${this.def(p.believes).name}` : ch})`;
  }
  describeChoice(prompt, choice) {
    if (choice == null) return 'nothing';
    if (prompt?.type === 'choosePlayers') return choice.map((id) => this.player(id).name).join(' and ');
    if (prompt?.type === 'chooseCharacter') return this.def(choice).name;
    if (prompt?.type === 'guessCharacters') return choice.map(([id, ch]) => `${this.player(id).name} = ${this.def(ch).name}`).join(', ');
    if (prompt?.type === 'yesNo') return choice ? 'yes' : 'no';
    return String(choice);
  }

  tell(p, text) {
    this.secret(`→ ${p.name} learns: ${text}`);
    const msg = { when: this.when(), text };
    p.inbox.push(msg);
    if (this.phase === 'night' && this.night) (this.night.messages[p.id] ??= []).push(text);
  }

  // ---------- setup ----------

  start() {
    if (this.phase !== 'setup') throw new GameError('Game already started');
    this.assignCharacters();
    this.startNight();
  }

  assignCharacters() {
    const base = countsFor(this.players.length);
    const chosen = { townsfolk: [], outsider: [], minion: [], demon: [] };
    const all = () => TEAMS.flatMap((t) => chosen[t]);
    const draw = (team) => {
      const options = this.script.filter((id) => this.def(id).team === team && (this.def(id).unique === false || !all().includes(id)));
      if (!options.length) throw new GameError(`Not enough ${team} characters in the script for ${this.players.length} players.`);
      chosen[team].push(this.pick(options));
    };
    for (let i = 0; i < base.demon; i++) draw('demon');
    for (let i = 0; i < base.minion; i++) draw('minion');

    // Let characters change the team counts (e.g. "+2 Outsiders"), then fill up good teams.
    // A random number per key that stays the same while the counts are worked out (e.g. the Sentinel).
    const rolls = {};
    const roll = (key) => (rolls[key] ??= this.rng());
    for (let iter = 0; iter < 10; iter++) {
      const target = { ...base };
      for (const id of [...all(), ...(this.fabled ?? [])]) this.def(id).modifyCounts?.(target, { playerCount: this.players.length, roll });
      let changed = false;
      for (const team of ['outsider', 'townsfolk']) {
        target[team] = Math.max(0, target[team]);
        while (chosen[team].length < target[team]) { draw(team); changed = true; }
        while (chosen[team].length > target[team]) {
          const removable = chosen[team].filter((id) => !this.def(id).modifyCounts);
          const victim = this.pick(removable.length ? removable : chosen[team]);
          chosen[team].splice(chosen[team].indexOf(victim), 1);
          changed = true;
        }
      }
      if (!changed) break;
    }

    const ids = this.shuffle(all());
    if (ids.length !== this.players.length) throw new GameError('Team counts do not add up to the number of players.');
    this.players.forEach((p, i) => {
      p.character = ids[i];
      p.alignment = alignmentOfTeam(this.def(ids[i]).team);
    });
    this.placeNextToDemon();
    for (const p of this.players) this.def(p.character).onSetup?.(makeContext(this, p));
    for (const p of this.players) this.secret(`${this.who(p)} — ${p.alignment}`);

    const inPlay = new Set(this.players.flatMap((p) => [p.character, p.believes].filter(Boolean)));
    const notInPlay = this.script.filter((id) => ['townsfolk', 'outsider'].includes(this.def(id).team) && !inPlay.has(id));
    this.demonBluffs = this.shuffle(notInPlay).slice(0, this.options.demonBluffCount);
    if (this.demonBluffs.length) this.secret(`Demon bluffs: ${this.demonBluffs.map((id) => this.def(id).name).join(', ')}`);
  }

  /** Characters with `neighboursDemon: true` (e.g. the Marionette) swap seats' characters to sit next to the Demon. */
  placeNextToDemon() {
    const n = this.players.length;
    const at = (i) => this.players[(i + n) % n];
    for (const p of this.players) {
      if (!this.def(p.character).neighboursDemon) continue;
      const demonIdx = this.players.findIndex((x) => this.teamOf(x) === 'demon');
      if (demonIdx < 0) continue;
      const nextTo = [at(demonIdx - 1), at(demonIdx + 1)];
      if (nextTo.includes(p)) continue;
      const swap = this.pick(nextTo.filter((x) => x.alignment === 'good')) ?? this.pick(nextTo.filter((x) => this.teamOf(x) !== 'demon'));
      if (!swap) continue;
      [p.character, swap.character] = [swap.character, p.character];
      [p.alignment, swap.alignment] = [swap.alignment, p.alignment];
    }
  }

  // ---------- night ----------

  nightAbility(def) {
    return this.nightNumber === 1 ? def.firstNight : def.otherNights;
  }

  startNight() {
    this.phase = 'night';
    this.nightNumber += 1;
    this.day = null;
    this.expireStatuses('dusk');
    // expires: a number = removed when that night starts (e.g. "drunk for 3 nights & 3 days").
    for (const p of this.players) p.statuses = p.statuses.filter((s) => !(typeof s.expires === 'number' && s.expires <= this.nightNumber));
    this.night = { number: this.nightNumber, stage: null, queue: [], cursor: 0, current: null, prompts: {}, answers: {}, acks: {}, deaths: [], messages: {}, followups: [] };
    this.announce(`Night ${this.nightNumber} falls.`);
    if (this.nightNumber === 1) {
      this.night.stage = 'reveal';
    } else {
      this.beginChoices();
    }
  }

  /** The night proper: characters act one at a time, in night order. */
  beginChoices() {
    const n = this.night;
    n.stage = 'choices';
    if (this.nightNumber === 1) this.giveEvilInfo();
    n.queue = [];
    for (const p of this.players) {
      const def = this.def(this.actingCharacter(p));
      if (this.nightAbility(def)) n.queue.push({ playerId: p.id, characterId: def.id, order: this.nightAbility(def).order ?? 50 });
    }
    n.queue.sort((a, b) => a.order - b.order);
    n.cursor = 0;
    this.advanceNight();
  }

  /** Run abilities in order until someone has to choose something (or the night is over). */
  advanceNight() {
    const n = this.night;
    n.prompts = {};
    n.answers = {};
    n.current = null;
    while (!this.winner) {
      // Extra questions (ctx.ask) come right after the ability that caused them.
      if (n.followups.length) {
        const f = n.followups.shift();
        n.current = f;
        n.prompts = { [f.playerId]: f.prompt };
        return;
      }
      if (n.cursor >= n.queue.length) break;
      const a = n.queue[n.cursor];
      const p = this.player(a.playerId);
      const ab = this.nightAbility(this.def(a.characterId));
      // Skip players who died earlier tonight, or whose character changed.
      if (!ab || (!p.alive && !ab.whileDead) || this.actingCharacter(p) !== a.characterId) { n.cursor++; continue; }
      if (this.hasStatus(p, 'asleep')) { this.secret(`${this.who(p)} does not wake tonight.`); n.cursor++; continue; }
      const ctx = makeContext(this, p, { characterId: a.characterId });
      if (ab.condition && !ab.condition(ctx)) { n.cursor++; continue; }
      const prompt = typeof ab.prompt === 'function' ? ab.prompt(ctx) : ab.prompt;
      if (prompt) {
        n.current = a;
        n.prompts = { [p.id]: prompt };
        return;
      }
      n.cursor++;
      this.runSafely(p, () => ab.resolve?.(ctx, null));
      this.afterBelievedAbility(p, a.characterId, null, null);
    }
    if (this.winner) return;
    n.stage = 'results';
    n.acks = {};
  }

  validateChoice(p, prompt, choice) {
    if (prompt.type === 'choosePlayers') {
      if (!Array.isArray(choice) || choice.length !== (prompt.count ?? 1)) throw new GameError(`Choose exactly ${prompt.count ?? 1} player(s).`);
      if (new Set(choice).size !== choice.length) throw new GameError('Choose different players.');
      for (const id of choice) {
        const t = this.player(id);
        if (!prompt.allowSelf && t.id === p.id) throw new GameError('You may not choose yourself.');
        if (!prompt.allowDead && !t.alive) throw new GameError('You must choose a living player.');
        if (prompt.exclude?.includes(t.id)) throw new GameError(`You may not choose ${t.name}.`);
      }
    } else if (prompt.type === 'guessCharacters') {
      const max = prompt.max ?? 5;
      if (!Array.isArray(choice) || !choice.length || choice.length > max) throw new GameError(`Guess 1 to ${max} players.`);
      const ids = choice.map((g) => g?.[0]);
      if (new Set(ids).size !== ids.length) throw new GameError('Guess each player only once.');
      for (const [id, ch] of choice) {
        this.player(id);
        if (!this.script.includes(ch)) throw new GameError('Invalid character.');
      }
    } else if (prompt.type === 'chooseCharacter') {
      if (!(prompt.options ?? this.script).includes(choice)) throw new GameError('Invalid character.');
    } else if (prompt.type === 'yesNo') {
      if (typeof choice !== 'boolean') throw new GameError('Answer yes or no.');
    } else if (prompt.type === 'chooseOption') {
      if (!(prompt.options ?? []).includes(choice)) throw new GameError('Invalid option.');
    }
  }

  answer(playerId, choice) {
    const n = this.night;
    if (this.phase !== 'night' || n.stage !== 'choices') throw new GameError('Nothing to answer right now.');
    const p = this.player(playerId);
    const prompt = n.prompts[p.id];
    if (!prompt) throw new GameError('It is not your turn.');
    this.validateChoice(p, prompt, choice);
    n.answers[p.id] = choice;
    this.secret(`${this.who(p)} chooses ${this.describeChoice(prompt, choice)}${this.isImpaired(p) ? ' — but is drunk/poisoned' : ''}.`);
    const cur = n.current;
    if (cur.followup) {
      // an extra question from ctx.ask: a named handler in the character's `answers`, or a function
      const fn = typeof cur.resolve === 'string' ? this.def(cur.characterId).answers?.[cur.resolve] : cur.resolve;
      this.runSafely(p, () => {
        if (!fn) throw new Error(`no answer handler "${cur.resolve}"`);
        fn(makeContext(this, p, { characterId: cur.characterId }), choice);
      });
    } else {
      n.cursor++;
      const ab = this.nightAbility(this.def(cur.characterId));
      this.runSafely(p, () => ab.resolve?.(makeContext(this, p, { characterId: cur.characterId }), choice));
      this.afterBelievedAbility(p, cur.characterId, prompt, choice);
    }
    this.advanceNight();
  }

  ack(playerId) {
    const n = this.night;
    if (this.phase !== 'night' || !['reveal', 'results'].includes(n.stage)) throw new GameError('Nothing to confirm right now.');
    n.acks[this.player(playerId).id] = true;
    if (!this.players.every((x) => n.acks[x.id])) return;
    n.acks = {};
    if (n.stage === 'reveal') this.beginChoices();
    else this.dawn();
  }

  /** A player who only thinks they are a character (Drunk, Lunatic…) used its ability: their real character may react. */
  afterBelievedAbility(p, characterId, prompt, choice) {
    if (!p.believes || p.believes !== characterId) return;
    const real = this.def(p.character);
    if (real.afterBelievedAbility) this.runSafely(p, () => real.afterBelievedAbility(makeContext(this, p, { characterId: real.id }), { characterId, prompt, choice }));
  }

  runSafely(p, fn) {
    try {
      fn();
    } catch (e) {
      if (e instanceof GameError) throw e;
      console.error(e);
      this.tell(p, `⚠️ Character error (${this.actingCharacter(p)}): ${e.message}`);
    }
  }

  giveEvilInfo() {
    const demons = this.players.filter((p) => this.teamOf(p) === 'demon');
    const minions = this.players.filter((p) => this.teamOf(p) === 'minion');
    // Minions who think they are good (Marionette) are not woken; the Demon is told about them.
    const awake = minions.filter((m) => !m.believes);
    // Good players who think they are the Demon (Lunatic).
    const fakeDemons = this.players.filter((p) => p.believes && this.def(p.believes).team === 'demon' && this.teamOf(p) !== 'demon');
    const names = (ps) => ps.map((p) => p.name).join(', ') || 'nobody';
    const bluffText = (ids) => `These good characters are not in play (safe to bluff): ${ids.map((id) => this.def(id).name).join(', ')}.`;
    for (const d of demons) {
      this.tell(d, `Your minions: ${names(minions)}.`);
      for (const m of minions.filter((x) => x.believes)) this.tell(d, `${m.name} is your ${this.def(m.character).name} — they think they are the ${this.def(m.believes).name}.`);
      for (const f of fakeDemons) this.tell(d, `${f.name} is the ${this.def(f.character).name} — they think they are the Demon.`);
      if (this.demonBluffs.length) this.tell(d, bluffText(this.demonBluffs));
    }
    for (const m of awake) {
      this.tell(m, `Your demon: ${names(demons)}.`);
      const others = awake.filter((x) => x !== m);
      if (others.length) this.tell(m, `Your fellow minions: ${names(others)}.`);
    }
    // A fake Demon gets believable (but made-up) Demon info.
    for (const f of fakeDemons) {
      const fakeMinions = this.shuffle(this.players.filter((x) => x !== f)).slice(0, minions.length);
      this.tell(f, `Your minions: ${names(fakeMinions)}.`);
      const good = this.shuffle(this.script.filter((id) => ['townsfolk', 'outsider'].includes(this.def(id).team) && id !== f.character)).slice(0, this.options.demonBluffCount);
      if (good.length) this.tell(f, bluffText(good));
    }
  }

  dawn() {
    const deaths = this.night.deaths;
    this.expireStatuses('dawn');
    this.data.lastExecutedId = null;
    this.data.someoneDiedToday = false;
    this.phase = 'day';
    this.dayNumber = this.nightNumber;
    this.announce(`Day ${this.dayNumber} begins.`);
    if (deaths.length) for (const id of deaths) this.announce(`${this.player(id).name} died in the night.`);
    else this.announce('Nobody died in the night.');
    this.night = null;
    this.day = {
      nominators: [],
      nominees: [],
      vote: null,
      block: null,
      blockVotes: 0,
      executionOccurred: false,
      endedWithoutExecution: false,
      // When the day's time runs out (ms since epoch), or null for no time limit.
      endsAt: this.options.dayMinutes > 0 ? Date.now() + this.options.dayMinutes * 60_000 : null,
    };
    this.checkWin();
  }

  // ---------- death ----------

  /** Returns true if the player died. */
  /** Alive, or only looks dead (e.g. a Zombuul after its first death). */
  reallyAlive(p) {
    return p.alive || !!p.undead;
  }

  /** The player looks dead to everyone (public death, no vote except the ghost vote). */
  recordDeath(target, cause) {
    target.alive = false;
    if (this.phase === 'day') this.data.someoneDiedToday = true;
    if (this.phase === 'night') this.night.deaths.push(target.id);
    else if (cause !== 'execution') this.announce(`${target.name} dies.`);
  }

  kill(target, { cause = 'ability', by = null } = {}) {
    const attacker = by ? `${this.who(this.player(by))} → ` : '';
    if (!this.reallyAlive(target) && !this.winner) this.secret(`${attacker}${this.who(target)} is already dead — nothing happens.`);
    if (!this.reallyAlive(target) || this.winner) return false;
    if (cause === 'demon' && this.hasStatus(target, 'protected')) {
      this.secret(`${attacker}${this.who(target)} is attacked by the Demon but is protected.`);
      return false;
    }
    if (cause === 'execution' && this.hasStatus(target, 'safe-from-execution')) {
      this.secret(`${this.who(target)} is executed but is safe from execution.`);
      this.announce(`${target.name} does not die.`);
      return false;
    }
    if (cause === 'execution') {
      this.data.lastExecutedId = target.id;
      if (this.phase === 'day' && this.day) this.day.executionOccurred = true;
    }
    const def = this.def(target.character);
    const prevent = def.preventDeath?.(makeContext(this, target), { cause, by });
    if (prevent === 'fake') {
      // Looks dead, but isn't (Zombuul): no death abilities trigger, and the game goes on.
      this.secret(`${attacker}${this.who(target)} seems to die (${cause}) — but is still alive.`);
      if (target.alive) { target.undead = true; this.recordDeath(target, cause); }
      this.checkWin();
      return true;
    }
    if (prevent) {
      this.secret(`${attacker}${this.who(target)} would die (${cause}) but survives thanks to their ability.`);
      return false;
    }
    this.secret(`${attacker}${this.who(target)} dies (${cause}).`);
    const looked = target.alive;
    target.undead = false;
    if (looked) this.recordDeath(target, cause);
    // Others react first (e.g. a Scarlet Woman taking over), then the dying player's own ability.
    for (const other of this.players) {
      if (other === target) continue;
      const d = this.def(this.actingCharacter(other));
      if (d.onOtherDeath) this.runSafely(other, () => d.onOtherDeath(makeContext(this, other, { characterId: d.id }), { player: target, cause, by }));
    }
    const acting = this.def(this.actingCharacter(target));
    this.runSafely(target, () => acting.onDeath?.(makeContext(this, target, { characterId: acting.id }), { cause, by }));
    this.checkWin();
    return true;
  }

  checkWin() {
    if (this.winner) return;
    for (const p of this.players) {
      const r = this.def(p.character).checkWin?.(makeContext(this, p));
      if (r) return this.endGame(r.winner, r.reason);
    }
    const demonAlive = this.players.some((p) => this.reallyAlive(p) && this.teamOf(p) === 'demon');
    if (!demonAlive) return this.endGame('good', 'The Demon is dead.');
    if (this.players.filter((p) => this.reallyAlive(p)).length <= 2) return this.endGame('evil', 'Only two players are left alive.');
  }

  endGame(winner, reason) {
    if (this.winner) return;
    this.winner = winner;
    this.secret(`Game over: ${winner} wins. ${reason ?? ''}`.trim());
    this.phase = 'ended';
    this.announce(`${winner === 'good' ? 'Good' : 'Evil'} wins! ${reason ?? ''}`.trim());
  }

  // ---------- day ----------

  requireDay() {
    if (this.phase !== 'day') throw new GameError('It is not day.');
  }
  threshold() {
    return Math.ceil(this.alive().length / 2);
  }

  nominate(nominatorId, nomineeId) {
    this.requireDay();
    const d = this.day;
    if (d.vote) throw new GameError('A vote is already in progress.');
    const a = this.player(nominatorId);
    const b = this.player(nomineeId);
    if (!a.alive) throw new GameError('Dead players cannot nominate.');
    if (d.nominators.includes(a.id)) throw new GameError('You have already nominated today.');
    if (d.nominees.includes(b.id)) throw new GameError(`${b.name} has already been nominated today.`);
    d.nominators.push(a.id);
    d.nominees.push(b.id);
    this.announce(`${a.name} nominates ${b.name}.`);
    const def = this.def(this.actingCharacter(b));
    const executedBefore = d.executionOccurred;
    let open = true;
    this.runSafely(b, () => {
      if (def.onNominated?.(makeContext(this, b, { characterId: def.id }), { nominator: a }) === false) open = false;
    });
    if (this.winner || this.phase !== 'day') return;
    // An execution during the nomination (e.g. the Virgin's) is today's execution: the day ends.
    if (!executedBefore && d.executionOccurred) {
      this.announce('The day ends.');
      return this.startNight();
    }
    if (open) d.vote = { nominator: a.id, nominee: b.id, votes: {} };
  }

  canVote(p) {
    return p.alive || p.ghostVote;
  }

  /** Why this player may not vote right now (e.g. a Butler waiting for their Master), or null. */
  voteBlockedBy(p) {
    if (!this.canVote(p)) return 'You have no vote left.';
    const hook = this.def(this.actingCharacter(p)).mayVote;
    const r = hook?.(makeContext(this, p));
    return r === undefined || r === true ? null : (typeof r === 'string' ? r : 'You may not vote now.');
  }

  canSubmitVote(p) {
    return !this.voteBlockedBy(p);
  }

  vote(playerId, yes) {
    this.requireDay();
    const v = this.day.vote;
    if (!v) throw new GameError('There is no vote right now.');
    const p = this.player(playerId);
    const blocked = this.voteBlockedBy(p);
    if (blocked) throw new GameError(blocked);
    v.votes[p.id] = !!yes;
    if (this.players.filter((x) => this.canVote(x)).every((x) => v.votes[x.id] !== undefined)) this.closeVote();
  }

  closeVote() {
    this.requireDay();
    const d = this.day;
    const v = d.vote;
    if (!v) throw new GameError('There is no vote right now.');
    d.vote = null;
    const yes = this.players.filter((p) => v.votes[p.id] === true && this.canVote(p));
    for (const p of yes) if (!p.alive) p.ghostVote = false;
    const nominee = this.player(v.nominee);
    const count = yes.length;
    const need = this.threshold();
    this.announce(`${count} vote(s) to execute ${nominee.name}${count ? ` (${yes.map((p) => p.name).join(', ')})` : ''}. Needed: ${need}.`);
    if (count < need) return;
    if (count > d.blockVotes) {
      d.block = nominee.id;
      d.blockVotes = count;
      this.announce(`${nominee.name} is about to be executed.`);
    } else if (count === d.blockVotes) {
      d.block = null;
      this.announce('Tie — nobody is about to be executed.');
    }
  }

  endDay() {
    this.requireDay();
    if (this.day.vote) this.closeVote();
    const blockId = this.day.block;
    if (blockId) {
      const p = this.player(blockId);
      this.day.executionOccurred = true;
      this.data.lastExecutedId = p.id;
      this.announce(`${p.name} is executed.`);
      const def = this.def(this.actingCharacter(p));
      let handled = false;
      this.runSafely(p, () => {
        if (def.onExecuted?.(makeContext(this, p, { characterId: def.id })) === false) handled = true;
      });
      if (!handled && this.reallyAlive(p)) this.kill(p, { cause: 'execution' });
      else if (!handled) this.announce(`${p.name} was already dead.`);
    } else {
      if (!this.day.executionOccurred) this.announce('Nobody is executed today.');
      this.day.endedWithoutExecution = !this.day.executionOccurred;
    }
    if (!this.winner) this.checkWin();
    if (!this.winner) this.startNight();
  }

  /** Milliseconds left in the day, or null when there is no time limit. */
  dayTimeLeft(now = Date.now()) {
    if (this.phase !== 'day' || !this.day?.endsAt) return null;
    return Math.max(0, this.day.endsAt - now);
  }

  /** Give the day more (or less) time. */
  addDayTime(ms) {
    this.requireDay();
    if (!this.day.endsAt) throw new GameError('This day has no time limit.');
    this.day.endsAt = Math.max(Date.now(), this.day.endsAt + ms);
  }

  /** The day's time has run out: the day ends as if the host ended it. */
  timeUp() {
    this.requireDay();
    this.announce("Time's up!");
    this.endDay();
  }

  /** Day abilities that this player can use or claim to use right now. */
  dayActions(p) {
    if (this.phase !== 'day') return [];
    const out = [];
    const own = this.actingCharacter(p);
    for (const id of [...this.script, ...(this.fabled ?? [])]) {
      const def = this.def(id);
      const ab = def.day;
      if (!ab) continue;
      const fabled = def.team === 'fabled'; // everyone may use a Fabled's day ability
      if (id !== own && !fabled && !ab.bluffable) continue;
      if (!p.alive && !ab.whileDead) continue;
      const key = `day:${id}`;
      if ((p.used[key] ?? 0) >= (ab.uses ?? Infinity)) continue;
      if (ab.condition && !ab.condition(makeContext(this, p, { characterId: id, fake: id !== own && !fabled }))) continue;
      out.push({ characterId: id, characterName: def.name, label: ab.label ?? `Use ${def.name} ability`, prompt: ab.prompt ?? null });
    }
    return out;
  }

  useDayAbility(playerId, characterId, choice) {
    this.requireDay();
    const p = this.player(playerId);
    const action = this.dayActions(p).find((a) => a.characterId === characterId);
    if (!action) throw new GameError('You cannot use that ability now.');
    const def = this.def(characterId);
    if (def.day.prompt) this.validateChoice(p, def.day.prompt, choice);
    const fake = this.actingCharacter(p) !== characterId && def.team !== 'fabled';
    this.secret(`${this.who(p)} ${fake ? 'BLUFFS using' : 'uses'} the ${def.name} ability${def.day.prompt ? ` on ${this.describeChoice(def.day.prompt, choice)}` : ''}${!fake && this.isImpaired(p) ? ' — but is drunk/poisoned' : ''}.`);
    p.used[`day:${characterId}`] = (p.used[`day:${characterId}`] ?? 0) + 1;
    this.runSafely(p, () => def.day.resolve(makeContext(this, p, { characterId, fake }), choice ?? null));
  }

  /** A fresh ctx for a player, as character hooks get (used by bots). */
  context(p, opts = {}) {
    return makeContext(this, p, opts);
  }

  // ---------- table talk ----------

  say(playerId, text) {
    if (this.phase === 'night') throw new GameError('No talking at night.');
    const p = this.player(playerId);
    text = String(text ?? '').trim().slice(0, 300);
    if (!text) return;
    (this.chat ??= []).push({ when: this.when(), from: p.id, name: p.name, text });
    if (this.chat.length > 300) this.chat.splice(0, this.chat.length - 300);
  }

  /** Who claimed which character in the table talk ("I'm the Chef"): { playerId: characterId }, the last claim counts. */
  claims() {
    const out = {};
    const ids = Object.fromEntries(Object.keys(this.defs).map((k) => [this.defs[k].name, k]));
    for (const m of this.chat ?? []) {
      const name = claimedIn(m.text, Object.keys(ids));
      if (name) out[m.from] = ids[name];
    }
    return out;
  }

  // ---------- bluffs ----------

  setBluff(playerId, character, backup = true) {
    const p = this.player(playerId);
    if (p.alignment !== 'evil') throw new GameError('Only evil players register bluffs.');
    if (character && !this.script.includes(character)) throw new GameError('That character is not in the script.');
    if (!character) delete this.bluffs[p.id];
    else this.bluffs[p.id] = { character, backup: !!backup };
    this.secret(character ? `${this.who(p)} bluffs as the ${this.def(character).name}${backup ? ' (backed up)' : ''}.` : `${this.who(p)} drops their bluff.`);
  }

  // ---------- saving ----------

  /** Plain data, so the host's phone can save the game and resume after a reload. */
  toJSON() {
    const { defs, rng, ...all } = this;
    const rest = Object.fromEntries(Object.entries(all).filter(([, v]) => typeof v !== 'function'));
    // Extra questions (ctx.ask) with a named handler can be saved; ones with a function cannot: drop those.
    const saveable = (f) => typeof f.resolve !== 'function';
    const night = rest.night && { ...rest.night, followups: rest.night.followups.filter(saveable) };
    if (night?.current && !saveable(night.current)) { night.current = null; night.prompts = {}; night.lost = true; }
    return structuredClone({ ...rest, night });
  }

  static fromJSON(data, characters, rng = Math.random) {
    const g = new Game({ players: [], characters, script: data.script, rng });
    Object.assign(g, structuredClone(data));
    // Saved in the middle of an extra question: carry on with the night.
    if (g.night?.lost && g.night.stage === 'choices') { delete g.night.lost; g.advanceNight(); }
    return g;
  }

  // ---------- views ----------

  charInfo(id) {
    if (!id) return null;
    const d = this.def(id);
    return { id, name: d.name, team: d.team, ability: d.ability ?? '' };
  }

  viewFor(playerId, opts = {}) {
    const p = this.player(playerId);
    const n = this.night;
    const view = {
      phase: this.phase,
      nightNumber: this.nightNumber,
      dayNumber: this.dayNumber,
      players: this.players.map((x) => ({ id: x.id, name: x.name, seat: x.seat, alive: x.alive, ghostVote: x.ghostVote })),
      publicLog: this.publicLog,
      chat: this.chat ?? [],
      // The full Storyteller log: for everyone once the game is over, otherwise only on the host's request.
      storytellerLog: this.phase === 'ended' || opts.storyteller ? this.storytellerLog ?? [] : undefined,
      script: this.script.map((id) => this.charInfo(id)),
      fabled: (this.fabled ?? []).map((id) => this.charInfo(id)),
      you: {
        id: p.id,
        name: p.name,
        character: this.charInfo(this.actingCharacter(p)),
        alignment: p.believes ? alignmentOfTeam(this.def(p.believes).team) : p.alignment,
        alive: p.alive,
        ghostVote: p.ghostVote,
        inbox: p.inbox,
        bluff: p.alignment === 'evil' ? this.bluffs[p.id] ?? null : undefined,
      },
      winner: this.winner,
    };
    if (n) {
      view.night = {
        stage: n.stage,
        prompt: n.stage === 'choices' ? n.prompts[p.id] ?? null : null,
        answered: n.stage === 'choices' ? !n.prompts[p.id] : !!n.acks[p.id],
        // No count while choosing: it would reveal who is acting.
        results: n.stage === 'results' ? n.messages[p.id] ?? [] : null,
      };
    }
    if (this.day) {
      const d = this.day;
      view.day = {
        nominators: d.nominators,
        nominees: d.nominees,
        block: d.block,
        blockVotes: d.blockVotes,
        threshold: this.threshold(),
        timeLeft: this.dayTimeLeft(), // ms; the phone counts down from when it receives this
        timeTotal: this.day.endsAt ? this.options.dayMinutes * 60_000 : null, // the day's length, for the countdown ring
        vote: d.vote && {
          nominator: d.vote.nominator,
          nominee: d.vote.nominee,
          voted: Object.keys(d.vote.votes),
          yourVote: d.vote.votes[p.id] ?? null,
          canVote: this.canSubmitVote(p),
          blockedReason: this.voteBlockedBy(p), // why you can't vote now, or null
        },
        actions: this.dayActions(p),
      };
    }
    if (this.phase === 'ended') {
      view.grimoire = this.players.map((x) => ({
        name: x.name,
        character: this.def(x.character).name,
        believes: x.believes ? this.def(x.believes).name : null,
        alignment: x.alignment,
        alive: x.alive,
      }));
    }
    return view;
  }
}
