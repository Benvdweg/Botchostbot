// The game room. It runs ONLY on the host's phone, which acts as the server:
// other phones send it messages, and it sends each phone its own view of the game.
import { Game, GameError } from './engine/game.js';
import { botStep, BOT_NAMES } from './bots.js';
import { AiBots } from './aiBots.js';
import { Brain } from './brain.js';

const SAVE_KEY = 'botc-host-room';
const store = () => (new URLSearchParams(location.search).has('local') ? sessionStorage : localStorage);

function randomId(bytes = 8) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export class Room {
  constructor(code, characters, scripts) {
    this.code = code;
    this.characters = characters;
    this.scripts = scripts;
    this.players = []; // { id, name, token }
    this.hostId = null;
    this.game = null;
    this.conns = new Map(); // playerId -> Set<conn>
    this.botTimer = null;
    this.dayTimer = null;
    this.dayMinutes = 0; // length of each day chosen in the lobby; 0 = no time limit
    this.aiConfig = null; // AI bots: { mode: 'browser', model } | { mode: 'local', url, model } | null for simple bots
    this.ai = null; // AiBots, while an AI model is chosen
  }

  /** Switch the bots to an AI model (or back to simple bots with null). Loading runs in the background. */
  setAi(config) {
    this.ai?.brain.unload();
    this.ai = null;
    this.aiConfig = config?.mode ? config : null;
    if (!this.aiConfig) return;
    let lastShown = 0;
    const brain = new Brain(this.aiConfig, (st) => {
      // Download progress comes many times a second: show it at most twice a second.
      if (st.state === 'loading' && Date.now() - lastShown < 500) return;
      lastShown = Date.now();
      this.broadcast();
    });
    this.ai = new AiBots(brain);
    brain.load();
  }

  // ---------- saving (so the host can reload the page) ----------

  save() {
    try {
      store().setItem(SAVE_KEY, JSON.stringify({ code: this.code, players: this.players, hostId: this.hostId, dayMinutes: this.dayMinutes, aiConfig: this.aiConfig, game: this.game?.toJSON() ?? null }));
    } catch {}
  }
  static load(characters, scripts) {
    try {
      const d = JSON.parse(store().getItem(SAVE_KEY));
      if (!d) return null;
      const r = new Room(d.code, characters, scripts);
      r.players = d.players;
      r.hostId = d.hostId;
      r.dayMinutes = d.dayMinutes ?? 0;
      r.game = d.game ? Game.fromJSON(d.game, characters) : null;
      if (d.aiConfig) r.setAi(d.aiConfig);
      return r;
    } catch (e) {
      console.error('Could not restore room', e);
      return null;
    }
  }
  static clear() {
    try { store().removeItem(SAVE_KEY); } catch {}
  }

  // ---------- connections ----------

  /** conn: { send(obj), onMessage(fn), onClose(fn) } */
  addConnection(conn) {
    const session = {};
    conn.onMessage((msg) => {
      try {
        this.handle(conn, session, msg);
      } catch (e) {
        if (!(e instanceof GameError)) console.error(e);
        conn.send({ t: 'error', message: e.message });
        this.broadcast();
      }
    });
    conn.onClose(() => {
      if (session.playerId) this.conns.get(session.playerId)?.delete(conn);
      this.broadcast();
    });
  }

  attach(pid, conn) {
    for (const [, set] of this.conns) set.delete(conn);
    if (!this.conns.has(pid)) this.conns.set(pid, new Set());
    this.conns.get(pid).add(conn);
  }

  view(playerId) {
    const base = {
      room: this.code,
      you: playerId,
      isHost: playerId === this.hostId,
      host: this.hostId,
      lobby: this.players.map((p) => ({ id: p.id, name: p.name, bot: !!p.bot, online: !!p.bot || (this.conns.get(p.id)?.size ?? 0) > 0 })),
      // Which model plays the bots, and whether it's ready: only the host sees this.
      ai: playerId === this.hostId && this.aiConfig ? { ...this.aiConfig, status: this.ai?.brain.status } : null,
    };
    if (!this.game) {
      return {
        ...base,
        phase: 'lobby',
        dayMinutes: this.dayMinutes,
        characters: Object.values(this.characters).map((c) => ({ id: c.id, name: c.name, team: c.team, ability: c.ability ?? '' })),
        scripts: this.scripts,
      };
    }
    return { ...base, ...this.game.viewFor(playerId, { storyteller: playerId === this.hostId }) };
  }

  broadcast() {
    this.save();
    this.scheduleBots();
    this.scheduleDayEnd();
    for (const [pid, set] of this.conns) {
      if (!this.players.some((p) => p.id === pid)) continue;
      const view = this.view(pid);
      for (const c of set) c.send({ t: 'state', view });
    }
  }

  /** End the day automatically when its time runs out. */
  scheduleDayEnd() {
    clearTimeout(this.dayTimer);
    this.dayTimer = null;
    const left = this.game?.dayTimeLeft();
    if (left == null) return;
    this.dayTimer = setTimeout(() => {
      this.dayTimer = null;
      if (this.game?.dayTimeLeft() !== 0) return this.scheduleDayEnd(); // time was added
      try { this.game.timeUp(); } catch (e) { console.error(e); }
      this.broadcast();
    }, left + 50);
  }

  /** Bots act a moment after anything changes, so they feel like players. */
  scheduleBots() {
    if (!this.game || this.botTimer) return;
    const bots = this.players.filter((p) => p.bot).map((p) => p.id);
    if (!bots.length) return;
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      if (!this.game) return;
      // An AI model plays the bots once it's ready; until then (or without one) the simple bots do.
      const r = this.ai?.brain.ready
        ? this.ai.step(this.game, bots, (changed) => (changed ? this.broadcast() : this.scheduleBots()))
        : botStep(this.game, bots);
      if (r.acted) this.broadcast();
      else if (r.wakeIn) this.botTimer = setTimeout(() => { this.botTimer = null; this.scheduleBots(); }, r.wakeIn);
    }, this.game.phase === 'day' ? 1500 + Math.random() * 2000 : 400 + Math.random() * 800); // slower by day, like talking
  }

  addBot() {
    if (this.game) throw new GameError('The game has already started.');
    const taken = new Set(this.players.map((p) => p.name.toLowerCase()));
    const name = BOT_NAMES.find((n) => !taken.has(n.toLowerCase())); // shown with a bot marker by the UI
    if (!name) throw new GameError('No more bot names.');
    this.players.push({ id: randomId(6), name, token: randomId(16), bot: true });
  }

  /**
   * A bot takes over a player's seat mid-game (they left, or their phone died),
   * so the game doesn't wait for them forever.
   */
  botTakeOver(playerId, message) {
    const p = this.players.find((x) => x.id === playerId);
    if (!p) throw new GameError('Unknown player.');
    if (p.id === this.hostId) throw new GameError('The host cannot be replaced by a bot.');
    if (p.bot) return;
    p.bot = true;
    p.token = randomId(16); // their old phone can no longer rejoin as this player
    for (const c of this.conns.get(p.id) ?? []) c.send({ t: 'forget', message });
    this.conns.delete(p.id);
    if (this.game) {
      this.game.announce(`A bot takes over for ${p.name}.`);
      this.game.secret(`A bot now plays ${this.game.who(this.game.player(p.id))}.`);
    }
  }

  addPlayer(name) {
    name = String(name ?? '').trim().slice(0, 20);
    if (!name) throw new GameError('Enter a name.');
    if (this.game) throw new GameError('The game has already started.');
    if (this.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new GameError('That name is taken.');
    const p = { id: randomId(6), name, token: randomId(16) };
    this.players.push(p);
    this.hostId ??= p.id;
    return p;
  }

  // ---------- messages ----------

  handle(conn, session, msg) {
    if (msg.t === 'join') {
      const p = this.addPlayer(msg.name);
      session.playerId = p.id;
      this.attach(p.id, conn);
      conn.send({ t: 'joined', room: this.code, playerId: p.id, token: p.token });
      return this.broadcast();
    }
    if (msg.t === 'rejoin') {
      const p = this.players.find((x) => x.id === msg.playerId && x.token === msg.token);
      if (!p) return conn.send({ t: 'forget', message: 'That game is over or you were removed.' });
      session.playerId = p.id;
      this.attach(p.id, conn);
      return this.broadcast();
    }

    const playerId = session.playerId;
    if (!playerId) throw new GameError('Join the room first.');
    const isHost = playerId === this.hostId;
    const hostOnly = () => { if (!isHost) throw new GameError('Only the host can do that.'); };
    const g = this.game;
    const needGame = () => { if (!g) throw new GameError('The game has not started.'); };

    switch (msg.t) {
      case 'move': {
        hostOnly();
        if (g) throw new GameError('Seats are fixed once the game starts.');
        const i = this.players.findIndex((p) => p.id === msg.playerId);
        const j = i + (msg.dir < 0 ? -1 : 1);
        if (i < 0 || j < 0 || j >= this.players.length) return;
        [this.players[i], this.players[j]] = [this.players[j], this.players[i]];
        break;
      }
      case 'kick': {
        hostOnly();
        if (g) throw new GameError('Cannot remove players during a game.');
        if (msg.playerId === this.hostId) throw new GameError('The host cannot be removed.');
        this.players = this.players.filter((p) => p.id !== msg.playerId);
        for (const c of this.conns.get(msg.playerId) ?? []) c.send({ t: 'forget', message: 'The host removed you.' });
        this.conns.delete(msg.playerId);
        break;
      }
      case 'leave': {
        if (isHost) throw new GameError('The host cannot leave — end the game instead.');
        if (g) { this.botTakeOver(playerId); break; }
        this.players = this.players.filter((p) => p.id !== playerId);
        this.conns.delete(playerId);
        conn.send({ t: 'forget' });
        break;
      }
      case 'start': {
        hostOnly();
        if (g) throw new GameError('Already started.');
        const script = (msg.script ?? []).filter((id) => this.characters[id]);
        if (!script.length) throw new GameError('Pick some characters.');
        const game = new Game({ players: this.players, characters: this.characters, script, options: { dayMinutes: this.dayMinutes } });
        game.start(); // throws if the script cannot fill the teams
        this.game = game;
        break;
      }
      case 'addBot': hostOnly(); this.addBot(); break;
      case 'ai': {
        hostOnly();
        const mode = ['browser', 'local'].includes(msg.mode) ? msg.mode : null;
        const model = String(msg.model ?? '').trim().slice(0, 120);
        const url = String(msg.url ?? '').trim().slice(0, 200);
        if (mode === 'local' && !/^https?:\/\//.test(url)) throw new GameError('The model app address must start with http:// or https://');
        if (mode && !model) throw new GameError('Choose a model.');
        this.setAi(mode ? { mode, model, ...(mode === 'local' ? { url } : {}) } : null);
        break;
      }
      case 'botTakeOver': hostOnly(); needGame(); this.botTakeOver(msg.playerId, 'The host let a bot take over your seat.'); break;
      case 'dayMinutes': {
        hostOnly();
        if (g) throw new GameError('The game has already started.');
        const m = Number(msg.minutes);
        this.dayMinutes = Number.isFinite(m) ? Math.min(60, Math.max(0, m)) : 0;
        break;
      }
      case 'addTime': hostOnly(); needGame(); g.addDayTime(Number(msg.minutes) * 60_000 || 60_000); break;
      case 'newGame': hostOnly(); this.game = null; break;
      case 'ack': needGame(); g.ack(playerId); break;
      case 'answer': needGame(); g.answer(playerId, msg.choice); break;
      case 'nominate': needGame(); g.nominate(playerId, msg.target); break;
      case 'vote': needGame(); g.vote(playerId, !!msg.yes); break;
      case 'closeVote': hostOnly(); needGame(); g.closeVote(); break;
      case 'endDay': hostOnly(); needGame(); g.endDay(); break;
      case 'dayAbility': needGame(); g.useDayAbility(playerId, msg.character, msg.choice); break;
      case 'say': needGame(); g.say(playerId, msg.text); break;
      case 'bluff': needGame(); g.setBluff(playerId, msg.character || null, msg.backup !== false); break;
      default: throw new GameError(`Unknown message ${msg.t}`);
    }
    this.broadcast();
  }

  /** A connection for the host's own screen (no network). */
  localConnection(deliver) {
    let onMsg = () => {};
    const conn = {
      send: (obj) => queueMicrotask(() => deliver(structuredClone(obj))),
      onMessage: (fn) => { onMsg = fn; },
      onClose: () => {},
      fromUI: (obj) => onMsg(structuredClone(obj)),
    };
    this.addConnection(conn);
    return conn;
  }
}
