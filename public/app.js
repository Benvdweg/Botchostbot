// The phone app. Renders whatever state the server sends.
const app = document.getElementById('app');
const toastEl = document.getElementById('toast');

import { Room } from './room.js';
import { startHost, joinHost, isLocal } from './net.js';
import { loadAll } from './loader.js';
import { icon, roman, skyline } from './icons.js';
import { BROWSER_MODELS, LOCAL_DEFAULTS } from './brain.js';
import { VERSION } from './version.js';

let view = null;
let conn = null; // host: local connection to its own Room; others: connection to the host's phone
let room = null; // only on the host's phone
let hostHandle = null;
let status = '';
let reconnectTimer = null;
let dayDeadline = null; // local Date.now() when the day's time runs out, or null
const ui = {
  selected: [], // players chosen in the current prompt
  guesses: [], // guessCharacters prompt: [playerId, characterId] rows
  mode: null, // null | 'nominate' | { ability: characterId }
  showCharacter: false,
  script: null, // lobby: selected character ids
  lastPromptKey: null,
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// In ?local test mode each tab is its own player, so use per-tab storage.
const store = () => (isLocal ? sessionStorage : localStorage);
const saved = () => { try { return JSON.parse(store().getItem('botc-session')); } catch { return null; } };
const save = (s) => { try { s ? store().setItem('botc-session', JSON.stringify(s)) : store().removeItem('botc-session'); } catch {} };

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (toastEl.hidden = true), 3500);
}

function setStatus(st) {
  status = st;
  const el = document.getElementById('status');
  if (el) el.outerHTML = statusBar();
}

function onServer(msg) {
  if (msg.t === 'joined') save({ ...saved(), room: msg.room, playerId: msg.playerId, token: msg.token });
  else if (msg.t === 'forget') leave(msg.message);
  else if (msg.t === 'error') toast(msg.message);
  else if (msg.t === 'state') {
    view = msg.view;
    // The host sends time left (not a clock time), so phones with a wrong clock still count down right.
    dayDeadline = view.day?.timeLeft != null ? Date.now() + view.day.timeLeft : null;
    render();
  }
}

function send(msg) {
  if (!conn) return toast('Not connected — reconnecting…');
  if (conn.fromUI) conn.fromUI(msg);
  else conn.send(msg);
}

function newCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return Array.from({ length: 4 }, () => letters[Math.floor(Math.random() * letters.length)]).join('');
}

let wakeLock = null;
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch {}
}
document.addEventListener('visibilitychange', () => { if (room && document.visibilityState === 'visible') keepAwake(); });

/** This phone becomes the host (the game server). */
async function createGame(name) {
  if (!String(name ?? '').trim()) return toast('Enter a name.');
  setStatus('starting');
  const { characters, scripts } = await loadAll();
  for (let i = 0; i < 5; i++) {
    room = new Room(newCode(), characters, scripts);
    try {
      hostHandle = await startHost(room.code, (c) => room.addConnection(c), setStatus);
      break;
    } catch (e) {
      if (e.message !== 'taken') { setStatus(''); room = null; return toast(`Could not go online: ${e.message}`); }
    }
  }
  save({ room: room.code, host: true });
  conn = room.localConnection(onServer);
  send({ t: 'join', name });
  keepAwake();
}

/** The host reloaded the page: restore the saved room and go back online. */
async function resumeHost(s) {
  const { characters, scripts } = await loadAll();
  room = Room.load(characters, scripts);
  if (!room || room.code !== s.room) { room = null; Room.clear(); save(null); return render(); }
  conn = room.localConnection(onServer);
  send({ t: 'rejoin', playerId: s.playerId, token: s.token });
  setStatus('reconnecting');
  startHost(room.code, (c) => room.addConnection(c), setStatus, { fresh: false }).then((h) => (hostHandle = h));
  keepAwake();
}

/** Connect to the host's phone. */
async function connectTo(code, firstMsg, { quiet = false } = {}) {
  clearTimeout(reconnectTimer);
  setStatus('connecting');
  try {
    const c = await joinHost(code);
    conn = c;
    c.onMessage(onServer);
    c.onClose(() => {
      if (conn !== c) return;
      conn = null;
      setStatus('reconnecting');
      scheduleReconnect();
    });
    setStatus('online');
    c.send(firstMsg);
  } catch (e) {
    if (quiet) { setStatus('reconnecting'); scheduleReconnect(); }
    else { setStatus(''); toast(e.message); }
  }
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  const s = saved();
  if (!s || s.host || !s.playerId) return;
  reconnectTimer = setTimeout(() => connectTo(s.room, { t: 'rejoin', playerId: s.playerId, token: s.token }, { quiet: true }), 1000);
}

function leave(message) {
  if (message) alert(message);
  if (room) { Room.clear(); hostHandle?.close(); }
  save(null);
  location.reload();
}

/** Shown in the top bar only while the connection isn't right. */
function statusBar() {
  const text = status === 'online' ? '' : room ? 'Going online' : status === 'connecting' ? 'Connecting' : status === 'reconnecting' ? 'Reconnecting' : '';
  return `<span id="status" class="status warn" ${text ? '' : 'hidden'}>${icon('warn')}${esc(text)}</span>`;
}

// ---------- helpers ----------

const player = (id) => view.players?.find((p) => p.id === id) ?? view.lobby?.find((p) => p.id === id);
const pname = (id) => esc(player(id)?.name ?? '?');
const isBot = (id) => !!view.lobby?.find((p) => p.id === id)?.bot;
const teamLabel = { townsfolk: 'Townsfolk', outsider: 'Outsider', minion: 'Minion', demon: 'Demon', fabled: 'Fabled' };
const initials = (name) => String(name ?? '?').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

/** A heading with a small ornament underneath. */
/** Roman numerals at the end of a gothic heading are set in the plain serif: in blackletter "I" looks like "J" or "D". */
const numerals = (html) => html.replace(/ ([IVXLC]+)$/, ' <span class="num">$1</span>');

const title = (text, { iconName = null, sub = '' } = {}) => `<header class="title">
    ${iconName ? icon(iconName, 'title-icon') : ''}<h1>${numerals(text)}</h1>${sub ? `<p class="title-sub">${sub}</p>` : ''}
    <div class="rule" aria-hidden="true"><span></span></div>
  </header>`;

/** A character as a round token, like the ones on a real Grimoire. */
function token(c, { size = '' } = {}) {
  return `<div class="token team-${c.team} ${size}" aria-hidden="true"><span class="token-letter">${esc(initials(c.name))}</span></div>`;
}

function characterCard(c, alignment) {
  if (!c) return '';
  return `<div class="char-card">
    ${token(c, { size: 'token-big' })}
    <div class="char-name team-${c.team}">${esc(c.name)}</div>
    <div class="char-tags"><span class="tag">${teamLabel[c.team]}</span><span class="tag ${alignment}">${alignment === 'evil' ? 'Evil' : 'Good'}</span></div>
    <p class="parchment ability">${esc(c.ability)}</p>
  </div>`;
}

/**
 * The players around the table, in seat order (clockwise, seat 1 at the top).
 * pick: a prompt → seats become buttons to choose from.
 * center: HTML shown in the middle of the circle.
 */
function seatCircle({ pick = null, center = '' } = {}) {
  const me = view.you.id;
  const n = view.players.length;
  const d = view.day;
  const size = Math.min(19, 175 / n); // token width in % of the circle
  const seats = view.players.map((p, i) => {
    const angle = (i / n) * 2 * Math.PI - Math.PI / 2;
    const pos = `left:${50 + 39 * Math.cos(angle)}%;top:${50 + 39 * Math.sin(angle)}%`;
    const classes = ['seat', p.alive ? '' : 'dead', p.id === me ? 'me' : ''];
    const marks = [];
    if (!p.alive) marks.push(p.ghostVote ? `<span class="mark ghost" title="Ghost vote left">${icon('ghost')}</span>` : `<span class="mark spent" title="No vote left">${icon('skull')}</span>`);
    if (d?.block === p.id) { classes.push('block'); marks.push(`<span class="mark block" title="About to be executed">${icon('scales')}</span>`); }
    if (d?.vote?.nominee === p.id) classes.push('nominee');
    if (d?.vote && d.vote.voted.includes(p.id)) marks.push(`<span class="mark voted" title="Voted">${icon('hand')}</span>`);
    if (isBot(p.id)) marks.push(`<span class="mark bot" title="Bot">${icon('automaton')}</span>`);
    const inner = `<span class="seat-disc"><span class="seat-initials">${esc(initials(p.name))}</span></span><span class="seat-name">${esc(p.name)}</span>${marks.length ? `<span class="marks">${marks.join('')}</span>` : ''}`;
    if (pick) {
      const disabled = (!pick.allowSelf && p.id === me) || (!pick.allowDead && !p.alive) || pick.exclude?.includes(p.id);
      if (ui.selected.includes(p.id)) classes.push('selected');
      return `<button data-pick="${p.id}" class="${classes.join(' ')}" style="${pos}" ${disabled ? 'disabled' : ''} aria-label="${esc(p.name)}">${inner}</button>`;
    }
    return `<div class="${classes.join(' ')}" style="${pos}">${inner}</div>`;
  }).join('');
  return `<div class="circle" style="--seat:${size}cqw"><div class="clockface" aria-hidden="true"></div>${seats}<div class="circle-center">${center}</div></div>`;
}

function playerPicker(prompt) {
  const n = prompt.count ?? 1;
  return seatCircle({ pick: prompt, center: `<span class="center-hint">Tap ${n === 1 ? 'a player' : `${n} players`}</span>` });
}

function promptUI(prompt, submitAction) {
  if (!prompt) return '';
  let body = '';
  if (prompt.type === 'choosePlayers') {
    body = playerPicker(prompt) + `<button class="primary block" data-action="${submitAction}" ${ui.selected.length === (prompt.count ?? 1) ? '' : 'disabled'}>Confirm</button>`;
  } else if (prompt.type === 'yesNo') {
    body = `<div class="row"><button class="grow primary" data-action="${submitAction}" data-value="true">Yes</button><button class="grow" data-action="${submitAction}" data-value="false">No</button></div>`;
  } else if (prompt.type === 'chooseCharacter') {
    const opts = prompt.options ?? view.script.map((c) => c.id);
    body = `<div class="char-grid">${opts.map((o) => {
      const c = view.script.find((x) => x.id === o) ?? { name: o, team: 'townsfolk' };
      return `<button class="char-choice" data-action="${submitAction}" data-value='${esc(JSON.stringify(o))}'>${token(c, { size: 'token-small' })}<span>${esc(c.name)}</span></button>`;
    }).join('')}</div>`;
  } else if (prompt.type === 'chooseOption') {
    body = `<div class="stack">${(prompt.options ?? []).map((o) => `<button class="block" data-action="${submitAction}" data-value='${esc(JSON.stringify(o))}'>${esc(o)}</button>`).join('')}</div>`;
  } else if (prompt.type === 'guessCharacters') {
    // Rows of "player = character"; kept in ui.guesses so redraws don't lose them.
    const max = prompt.max ?? 5;
    const rows = Array.from({ length: max }, (_, i) => {
      const [pid, ch] = ui.guesses[i] ?? [];
      return `<div class="guess-row">
        <span class="guess-n">${roman(i + 1)}</span>
        <select data-guess="${i}" data-part="0"><option value="">Player…</option>${view.players.map((p) => `<option value="${p.id}" ${pid === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <select data-guess="${i}" data-part="1"><option value="">Character…</option>${view.script.map((c) => `<option value="${c.id}" ${ch === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      </div>`;
    }).join('');
    body = `${rows}<button class="primary block" data-action="${submitAction}" ${guessList().length ? '' : 'disabled'}>Confirm</button>`;
  } else if (prompt.type === 'confirm') {
    body = `<button class="primary block" data-action="${submitAction}" data-value="true">OK</button>`;
  }
  return `<p class="prompt">${esc(prompt.text ?? 'Choose')}</p>${body}`;
}

/** The complete "player = character" rows of a guessCharacters prompt. */
const guessList = () => ui.guesses.filter((g) => g?.[0] && g?.[1]);

function promptValue(prompt, el) {
  if (prompt?.type === 'choosePlayers') return ui.selected;
  if (prompt?.type === 'guessCharacters') return guessList();
  const v = el.dataset.value;
  return v === undefined ? null : JSON.parse(v);
}

/** A chronicle: entries grouped under "Day II", "Night III" …; newest group first (or oldest first), each group in order. */
function chronicle(items, { newestFirst = true, id = '', full = false } = {}) {
  const groups = [];
  for (const l of items) {
    if (groups.at(-1)?.when !== l.when) groups.push({ when: l.when, lines: [] });
    groups.at(-1).lines.push(l.text);
  }
  if (newestFirst) groups.reverse();
  const html = groups.map((g) => `<h4 class="chron-when">${numerals(esc(romanWhen(g.when)))}</h4>${g.lines.map((t) => `<p>${esc(t)}</p>`).join('')}`).join('');
  return `<div class="chronicle ${full ? 'full' : ''}" ${id ? `id="${id}"` : ''}>${html || '<p class="muted">Nothing yet.</p>'}</div>`;
}
/** "Night 3" → "Night III". */
const romanWhen = (when) => String(when).replace(/(\d+)$/, (n) => roman(Number(n)));

// ---------- day timer ----------

function timeText() {
  const left = Math.max(0, Math.ceil((dayDeadline - Date.now()) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}
const timerClass = () => (dayDeadline - Date.now() <= 60_000 ? 'timer warn' : 'timer');
/** Share of the day that is left, 0–1 (for the ring in the middle of the circle). */
const timeShare = () => (view?.day?.timeTotal ? Math.max(0, Math.min(1, (dayDeadline - Date.now()) / view.day.timeTotal)) : 1);
const timer = () => (dayDeadline == null ? '' : `<span class="${timerClass()}">${icon('hourglass')}<span data-timer>${timeText()}</span></span>`);
const timerRing = () => (dayDeadline == null ? '' : `<svg class="timer-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" pathLength="100"/><circle class="left" data-timer-ring cx="50" cy="50" r="46" pathLength="100" style="stroke-dasharray:${timeShare() * 100} 100"/></svg>`);

// Tick the countdown without redrawing the whole screen.
setInterval(() => {
  if (dayDeadline == null) return;
  for (const el of document.querySelectorAll('[data-timer]')) {
    el.textContent = timeText();
    el.parentElement.className = timerClass();
  }
  for (const el of document.querySelectorAll('[data-timer-ring]')) el.style.strokeDasharray = `${timeShare() * 100} 100`;
}, 250);

// ---------- phase change: a short title card ----------

let lastPhaseKey = null;
function phaseCurtain() {
  const key = view && ['night', 'day', 'ended'].includes(view.phase) ? `${view.phase}-${view.nightNumber}-${view.dayNumber}` : null;
  const changed = key && lastPhaseKey && key !== lastPhaseKey;
  lastPhaseKey = key;
  if (!changed) return;
  const card = view.phase === 'night'
    ? { cls: 'night', icon: 'moon', head: `Night ${roman(view.nightNumber)}`, sub: 'Close your eyes' }
    : view.phase === 'day'
      ? { cls: 'day', icon: 'sun', head: `Day ${roman(view.dayNumber)}`, sub: 'Dawn breaks over the town' }
      : { cls: view.winner === 'good' ? 'day' : 'night', icon: view.winner === 'good' ? 'sun' : 'skull', head: view.winner === 'good' ? 'Good wins' : 'Evil wins', sub: 'The game is over' };
  document.querySelector('.curtain')?.remove();
  document.body.insertAdjacentHTML('beforeend', `<div class="curtain ${card.cls}" aria-hidden="true">${icon(card.icon, 'curtain-icon')}<div class="curtain-head">${numerals(card.head)}</div><div class="curtain-sub">${card.sub}</div>${skyline('curtain-town')}</div>`);
  const el = document.querySelector('.curtain');
  setTimeout(() => el.remove(), 2700); // also when animations are switched off
}

// ---------- screens ----------

function homeScreen() {
  return `<div class="home-version">${versionTag()}</div>
  <div class="home">
    <div class="emblem" aria-hidden="true">${icon('moon', 'emblem-moon')}${skyline('emblem-town')}</div>
    ${title('Botc Host Bot')}
    <div class="panel stack home-card">
      <label class="field"><span>Your name</span><input id="name" maxlength="20" autocomplete="nickname"></label>
      <button class="primary block" data-action="create">Host a game</button>
      <div class="or"><span>or join</span></div>
      <div class="row"><input id="code" class="grow code-input" placeholder="CODE" maxlength="4" autocomplete="off" aria-label="Room code"><button data-action="join">Join</button></div>
    </div>
  </div>`;
}

function lobbyScreen() {
  const v = view;
  if (!ui.script) ui.script = new Set(v.scripts[0]?.characters ?? v.characters.map((c) => c.id));
  const seats = v.lobby.map((p, i) => `<li class="lobby-seat">
      <span class="seat-num">${roman(i + 1)}</span>
      <span class="grow">${esc(p.name)}</span>
      ${p.id === v.host ? `<span class="tag host" title="Host">${icon('crown')}</span>` : ''}
      ${p.bot ? `<span class="tag" title="Bot">${icon('automaton')}</span>` : p.online ? '' : '<span class="tag warn">offline</span>'}
      ${v.isHost ? `<span class="seat-tools">
        <button class="small icon-btn" data-action="move" data-id="${p.id}" data-dir="-1" title="Move up">${icon('up')}</button>
        <button class="small icon-btn" data-action="move" data-id="${p.id}" data-dir="1" title="Move down">${icon('down')}</button>
        ${p.id !== v.host ? `<button class="small icon-btn" data-action="kick" data-id="${p.id}" title="Remove">${icon('close')}</button>` : ''}
      </span>` : ''}
    </li>`).join('');
  const table = `<section class="panel">
      <div class="plaque" title="Room code">${[...String(v.room)].map((ch) => `<span>${esc(ch)}</span>`).join('')}</div>
      <h2>The table</h2>
      <ol class="lobby-seats">${seats}</ol>
      ${v.isHost ? `<div class="row lobby-tools">
        <button class="grow" data-action="addBot">${icon('automaton')}Add a bot</button>
        <select id="dayMinutes" class="auto" title="Time per day">${[0, 2, 3, 5, 8, 10, 12, 15, 20, 30].map((m) => `<option value="${m}" ${v.dayMinutes === m ? 'selected' : ''}>${m ? `${m} min days` : 'No time limit'}</option>`).join('')}</select>
      </div>
      ${aiPanel(v.ai)}
      <button class="primary block big-btn" data-action="start" ${v.lobby.length < 3 ? 'disabled' : ''}>Begin</button>`
      : `<p class="waiting">${icon('hourglass')}Waiting for the host${v.dayMinutes ? ` · ${v.dayMinutes} min days` : ''}</p>`}
    </section>`;
  if (!v.isHost) return `<div class="stage narrow">${table}</div>`;
  const byTeam = (team) => v.characters.filter((c) => c.team === team);
  const script = `<section class="panel script-pick">
      <div class="row"><h2 class="grow">Script</h2>
        <select id="scriptSel" class="auto">${v.scripts.map((s) => `<option value="${esc(s.id)}" ${ui.scriptId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}<option value="__all" ${ui.scriptId === '__all' ? 'selected' : ''}>All characters</option></select>
      </div>
      ${['townsfolk', 'outsider', 'minion', 'demon', 'fabled'].map((t) => byTeam(t).length ? `<h3 class="team-${t}">${teamLabel[t]}</h3>
        <div class="pick-grid">${byTeam(t).map((c) => `<label class="pick" title="${esc(c.ability)}"><input type="checkbox" data-char="${c.id}" ${ui.script.has(c.id) ? 'checked' : ''}>${token(c, { size: 'token-small' })}<span>${esc(c.name)}</span></label>`).join('')}</div>` : '').join('')}
    </section>`;
  return `<div class="lobby-grid">${table}${script}</div>`;
}

/** Host: who plays the bots. Simple rules, or a free AI model on this computer. */
function aiPanel(ai) {
  const mode = ai?.mode ?? '';
  const st = ai?.status;
  const status = !st ? ''
    : st.state === 'ready' ? `<p class="ai-status ok">${icon('automaton')}Ready</p>`
      : st.state === 'error' ? `<p class="ai-status warn">${icon('warn')}${esc(st.text)}</p>`
        : `<div class="ai-status"><progress max="1" value="${st.progress ?? 0}"></progress><span>${Math.round((st.progress ?? 0) * 100)}%</span></div><p class="small muted">Downloading the model. Only the first time.</p>`;
  return `<div class="ai-box">
    <label class="field"><span>Bots</span>
      <select id="aiMode">
        <option value="" ${mode ? '' : 'selected'}>Simple bots</option>
        <option value="browser" ${mode === 'browser' ? 'selected' : ''}>AI model · runs in this browser</option>
        <option value="local" ${mode === 'local' ? 'selected' : ''}>AI model · from a local app</option>
      </select>
    </label>
    ${mode === 'browser' ? `<select id="aiModel" title="Bigger models play better but need a stronger graphics card">${BROWSER_MODELS.map((m) => `<option value="${m.id}" ${ai.model === m.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select>` : ''}
    ${mode === 'local' ? `<div class="row">
      <input id="aiUrl" class="grow" value="${esc(ai.url)}" title="Ollama: http://localhost:11434/v1 · LM Studio: http://localhost:1234/v1" aria-label="Model app address">
      ${st?.models?.length
        ? `<select id="aiLocalModel" class="ai-model-name" aria-label="Model">${[...new Set([ai.model, ...st.models])].map((m) => `<option value="${esc(m)}" ${m === ai.model ? 'selected' : ''} ${st.models.includes(m) ? '' : 'disabled'}>${esc(m)}</option>`).join('')}</select>`
        : `<input id="aiLocalModel" class="ai-model-name" value="${esc(ai.model)}" title="The model's name in the app, e.g. qwen2.5:7b" aria-label="Model name">`}
    </div>` : ''}
    ${status}
  </div>`;
}

/** Send the host's bot choice from the lobby fields. */
function sendAi() {
  const mode = document.getElementById('aiMode').value;
  if (!mode) return send({ t: 'ai', mode: null });
  if (mode === 'browser') return send({ t: 'ai', mode, model: document.getElementById('aiModel')?.value || BROWSER_MODELS[0].id });
  const local = view.ai?.mode === 'local' ? view.ai : LOCAL_DEFAULTS;
  send({ t: 'ai', mode, url: document.getElementById('aiUrl')?.value || local.url, model: document.getElementById('aiLocalModel')?.value || local.model });
}

function nightScreen() {
  const n = view.night;
  const you = view.you;
  let body = '';
  if (n.stage === 'reveal') {
    body = n.answered
      ? sleeping('Waiting for the others')
      : `${characterCard(you.character, you.alignment)}<button class="primary block" data-action="ack">${icon('eyeClosed')}Close my eyes</button>`;
  } else if (n.stage === 'choices') {
    body = n.answered ? sleeping('Eyes closed') : `<div class="wake">${icon('eye')}You wake</div>${promptUI(n.prompt, 'answer')}`;
  } else if (n.stage === 'results') {
    body = n.answered
      ? sleeping('Waiting for the others')
      : `<h2 class="center">You learn</h2>${n.results.length ? n.results.map((r) => `<p class="parchment note">${esc(r)}</p>`).join('') : '<p class="muted center">Nothing.</p>'}<button class="primary block" data-action="ack">Understood</button>`;
  }
  return `<div class="stage narrow">
    ${you.alive ? '' : `<p class="dead-note">${icon('ghost')}Dead</p>`}
    <section class="panel night-panel">${body}</section>
  </div>`;
}
const sleeping = (text) => `<div class="sleeping">${icon('eyeClosed', 'sleep-icon')}<p>${text}</p></div>`;

function voteBlock() {
  const d = view.day;
  const v = d.vote;
  if (!v) return '';
  const mine = v.yourVote;
  return `<section class="panel vote">
    <p class="vote-line"><b>${pname(v.nominator)}</b> <span class="muted">nominates</span> <b class="nominee-name">${pname(v.nominee)}</b></p>
    <p class="small muted center">${v.voted.length} voted · ${d.threshold} needed${d.blockVotes ? ` · ${d.blockVotes} to beat the block` : ''}</p>
    ${v.canVote ? `<div class="row"><button class="grow primary ${mine === true ? 'selected' : ''}" data-action="vote" data-yes="1">${icon('hand')}Execute${view.you.alive ? '' : ' · ghost vote'}</button><button class="grow ${mine === false ? 'selected' : ''}" data-action="vote" data-yes="0">Spare</button></div>` : `<p class="muted center">${esc(v.blockedReason ?? 'No vote left')}</p>`}
    ${view.isHost ? '<button class="small block quiet" data-action="closeVote">Close the vote</button>' : ''}
  </section>`;
}

/** The middle of the day screen: the town circle and what you can do right now. */
function townColumn() {
  const d = view.day;
  const you = view.you;
  const alive = view.players.filter((p) => p.alive).length;
  let circle;
  let below;
  if (ui.mode === 'nominate') {
    circle = seatCircle({ pick: { allowSelf: true, allowDead: true, exclude: d.nominees }, center: '<span class="center-hint">Choose a nominee</span>' });
    below = `<div class="row"><button class="primary grow" data-action="doNominate" ${ui.selected.length === 1 ? '' : 'disabled'}>${icon('scales')}Nominate</button><button data-action="cancel">Cancel</button></div>`;
  } else if (ui.mode?.ability) {
    const a = d.actions.find((x) => x.characterId === ui.mode.ability);
    circle = '';
    below = a ? `<section class="panel"><p class="prompt">${esc(a.label)}</p>${a.prompt ? promptUI(a.prompt, 'doAbility') : `<button class="primary block" data-action="doAbility">Use it</button>`}<button class="block quiet" data-action="cancel">Cancel</button></section>` : '';
  } else {
    const block = d.block ? `<div class="center-block" title="On the block">${icon('scales')}${pname(d.block)} · ${d.blockVotes}</div>` : '';
    const center = `${timerRing()}${dayDeadline != null ? timer() : `<div class="center-day">${alive} alive</div>`}<div class="center-meta">${dayDeadline != null ? `${alive} alive · ` : ''}${d.threshold} to execute</div>${block}`;
    circle = seatCircle({ center });
    const canNominate = you.alive && !d.nominators.includes(you.id);
    below = d.vote ? voteBlock() : `<div class="town-actions">
      ${canNominate ? `<button class="primary big-btn" data-action="nominate">${icon('scales')}Nominate</button>` : ''}
      ${d.actions.map((a) => `<button data-action="ability" data-id="${a.characterId}">${esc(a.label)}</button>`).join('')}
    </div>`;
  }
  return `${circle}${below}`;
}

function chatPanel() {
  const msgs = (view.chat ?? []).slice(-80);
  return `<section class="panel talk">
    <h2>Table talk</h2>
    <div class="chat" id="chatBox">${msgs.map((m) => `<p class="${m.from === view.you.id ? 'mine' : ''}"><b>${esc(m.name)}</b>${esc(m.text)}</p>`).join('')}</div>
    <form class="row chat-form" data-form="say"><input id="chatInput" class="grow" placeholder="Say something" maxlength="300" autocomplete="off"><button class="primary">Send</button></form>
  </section>`;
}

/** Left column: your character, your bluff, what you've learned. */
function youPanel() {
  const you = view.you;
  const good = view.script.filter((c) => c.team === 'townsfolk' || c.team === 'outsider');
  const card = ui.showCharacter
    ? `${characterCard(you.character, you.alignment)}<button class="block quiet" data-action="toggleChar">${icon('eyeClosed')}Hide</button>`
    : `<button class="block reveal-btn" data-action="toggleChar">${icon('eye')}Show my character</button>`;
  const dead = you.alive ? '' : `<p class="dead-note">${icon('ghost')}Dead · ${you.ghostVote ? 'one ghost vote left' : 'no vote left'}</p>`;
  const bluff = you.bluff !== undefined ? `<h3>${icon('mask')}Bluff</h3>
      <div class="row"><select id="bluffChar" class="grow"><option value="">None</option>${good.map((c) => `<option value="${c.id}" ${you.bluff?.character === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select><button data-action="saveBluff">Save</button></div>
      <label class="check" title="Drunk or poisoned players' false information tries to match your claim"><input type="checkbox" id="bluffBackup" ${you.bluff?.backup !== false ? 'checked' : ''}>Back me up</label>` : '';
  const notes = you.inbox.map((m) => ({ when: m.when, text: m.text }));
  return `<section class="panel">${dead}${card}${bluff}${notes.length ? `<h3>${icon('quill')}Notes</h3>${chronicle(notes)}` : ''}</section>`;
}

function scriptPanel() {
  return `<section class="panel"><h2>Script</h2>${['townsfolk', 'outsider', 'minion', 'demon', 'fabled'].map((t) => {
    const cs = [...view.script, ...(view.fabled ?? [])].filter((c) => c.team === t);
    return cs.length ? `<h3 class="team-${t}">${teamLabel[t]}</h3>${cs.map((c) => `<div class="char-row">${token(c, { size: 'token-small' })}<span class="grow"><b>${esc(c.name)}</b><span class="small">${esc(c.ability)}</span></span></div>`).join('')}` : '';
  }).join('')}</section>`;
}

function dayScreen() {
  return `<div class="day-grid">
    <aside class="col">${youPanel()}${scriptPanel()}${view.isHost ? seatsPanel() : ''}</aside>
    <section class="col town-col">${townColumn()}</section>
    <aside class="col">${chatPanel()}<section class="panel"><h2>Chronicle</h2>${chronicle(view.publicLog ?? [])}</section></aside>
  </div>`;
}

function endScreen() {
  const good = view.winner === 'good';
  return `<div class="end-grid">
    <section>
      <div class="verdict ${good ? 'good' : 'evil'}">${icon(good ? 'sun' : 'skull', 'verdict-icon')}<h1>${good ? 'Good wins' : 'Evil wins'}</h1><div class="rule" aria-hidden="true"><span></span></div></div>
      <div class="grimoire">${view.grimoire.map((g) => {
        const c = [...view.script, ...(view.fabled ?? [])].find((x) => x.name === g.character) ?? { name: g.character, team: g.alignment === 'evil' ? 'demon' : 'townsfolk' };
        return `<div class="grim ${g.alive ? '' : 'dead'}">${token(c)}<span class="grim-name">${esc(g.name)}</span><span class="small team-${c.team}">${esc(g.character)}</span>${g.believes ? `<span class="small muted">thought ${esc(g.believes)}</span>` : ''}</div>`;
      }).join('')}</div>
      ${view.isHost ? '<button class="primary block big-btn" data-action="newGame">Play again</button>' : ''}
    </section>
    <section class="panel"><h2>Chronicle</h2>${chronicle(view.storytellerLog ?? [], { newestFirst: false, full: true })}</section>
  </div>`;
}

/** Host only: let a bot play for someone who left, so the game doesn't stall. */
function seatsPanel() {
  const humans = view.lobby.filter((p) => !p.bot && p.id !== view.host);
  if (!humans.length) return '';
  const offline = humans.filter((p) => !p.online).length;
  return `<details class="panel host-panel" ${offline ? 'open' : ''}>
    <summary>${icon('crown')}Seats${offline ? ` <span class="tag warn">${offline} offline</span>` : ''}</summary>
    ${humans.map((p) => `<div class="row seat-row"><span class="grow">${esc(p.name)} ${p.online ? '' : '<span class="tag warn">offline</span>'}</span><button class="small" data-action="botTakeOver" data-id="${p.id}" title="A bot plays this seat">${icon('automaton')}Bot</button></div>`).join('')}
  </details>`;
}

/** The host's full Grimoire log, over the game. */
function storytellerSheet() {
  return `<div class="sheet"><section class="panel sheet-body">
    <div class="row"><h2 class="grow">${icon('eye')}Grimoire</h2><button class="small icon-btn" data-action="closeLog" title="Close">${icon('close')}</button></div>
    ${chronicle(view.storytellerLog ?? [], { newestFirst: false, full: true })}
  </section></div>`;
}

/** "v0.1.0 · 3f2a9c1": which build is running. Changes with every deploy. */
function versionTag() {
  const built = VERSION.built ? new Date(VERSION.built).toLocaleString() : 'not built';
  return `<span class="version" title="Built ${esc(built)}">v${esc(VERSION.version)}${VERSION.commit ? ` · ${esc(VERSION.commit)}` : ''}</span>`;
}

/** The bar across the top: the phase, the room, and the host's controls. */
function topBar() {
  const ph = view?.phase;
  const phase = !view ? '' : ph === 'lobby' ? 'The Gathering' : ph === 'night' ? `Night ${roman(view.nightNumber)}` : ph === 'day' ? `Day ${roman(view.dayNumber)}` : view.winner === 'good' ? 'Good wins' : 'Evil wins';
  const phaseIcon = ph === 'night' ? 'moon' : ph === 'day' ? 'sun' : ph === 'ended' ? (view.winner === 'good' ? 'sun' : 'skull') : 'town';
  const hostDay = view?.isHost && ph === 'day'
    ? `${dayDeadline != null ? `<button class="small" data-action="addTime" data-min="1" title="One more minute">${icon('plus')}1 min</button><button class="small" data-action="addTime" data-min="-1" title="One minute less">${icon('minus')}1 min</button>` : ''}<button class="small danger" data-action="endDay">End the day</button>` : '';
  const log = view?.isHost && view.storytellerLog && ['night', 'day'].includes(ph)
    ? `<button class="small ${ui.showLog ? 'selected' : ''}" data-action="${ui.showLog ? 'closeLog' : 'openLog'}" title="Every secret in the game">${icon('eye')}Grimoire</button>` : '';
  const code = saved()?.room && view ? `<span class="room-chip" title="Room code">${esc(saved().room)}</span>` : '';
  const leave = saved()?.room && (view || saved()?.playerId)
    ? `<button class="small quiet" data-action="leave" title="${room ? 'End the game for everyone' : 'Leave the game'}">${icon('door')}${room ? 'Close room' : 'Leave'}</button>` : '';
  return `<header class="topbar">
    <div class="tb-brand">${icon('tower')}<span>Botc Host Bot</span>${versionTag()}${isLocal ? '<span class="tag" title="Local test mode">test</span>' : ''}</div>
    <div class="tb-phase">${phase ? `${icon(phaseIcon)}<span>${numerals(phase)}</span>` : ''}</div>
    <div class="tb-actions">${statusBar()}${hostDay}${log}${code}${leave}</div>
  </header>`;
}

/**
 * The screen is rebuilt on every update. Keep what the user is in the middle of:
 * text typed into any field with an id (and the cursor), and scroll positions of scroll boxes with an id.
 * (Choices in dropdowns/checkboxes are kept in `ui` and drawn from there.)
 */
function keepUserState() {
  const fields = [...app.querySelectorAll('input[id]:not([type=checkbox]):not([type=radio]), textarea[id]')]
    .map((el) => ({ id: el.id, value: el.value, focused: document.activeElement === el, start: el.selectionStart, end: el.selectionEnd }));
  const boxes = [...app.querySelectorAll('.chat[id], .log[id]')]
    .map((el) => ({ id: el.id, top: el.scrollTop, atBottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 20 }));
  return {
    restore() {
      for (const f of fields) {
        const el = document.getElementById(f.id);
        if (!el) continue;
        el.value = f.value;
        if (f.focused) { el.focus(); try { el.setSelectionRange(f.start, f.end); } catch {} }
      }
      for (const b of boxes) {
        const el = document.getElementById(b.id);
        if (el) el.scrollTop = b.atBottom ? el.scrollHeight : b.top;
      }
      // A chat that just appeared starts at the newest message.
      for (const el of app.querySelectorAll('.chat[id]')) if (!boxes.some((b) => b.id === el.id)) el.scrollTop = el.scrollHeight;
    },
  };
}

let renderDeferred = false;
function render() {
  // Redrawing would close a dropdown the user has open: wait until they're done with it.
  if (document.activeElement?.tagName === 'SELECT' && app.contains(document.activeElement)) { renderDeferred = true; return; }
  renderDeferred = false;
  const night = view?.phase === 'night';
  // The whole page changes mood with the phase: candlelit by day, moonlit by night.
  document.body.classList.toggle('night', night);
  document.body.classList.toggle('day', view?.phase === 'day');
  document.body.classList.toggle('ended', view?.phase === 'ended');
  // Reset selection whenever a new prompt appears.
  const key = night ? `${view.nightNumber}-${view.night.stage}-${JSON.stringify(view.night.prompt)}` : null;
  if (key !== ui.lastPromptKey) { ui.selected = []; ui.lastPromptKey = key; }
  if (view?.phase !== 'day') ui.mode = null;

  let html = '';
  if (!view) html = saved()?.playerId ? `<div class="sleeping loading">${icon('hourglass', 'sleep-icon')}<p>Reconnecting</p></div>` : homeScreen();
  else if (view.phase === 'lobby') html = lobbyScreen();
  else if (night) html = nightScreen() + (view.isHost ? `<div class="stage narrow">${seatsPanel()}</div>` : '');
  else if (view.phase === 'day') html = dayScreen();
  else if (view.phase === 'ended') html = endScreen();
  if (ui.showLog && view?.storytellerLog && view.phase !== 'ended') html += storytellerSheet();
  document.body.classList.toggle('home-page', !view);
  const kept = keepUserState();
  app.innerHTML = (view || saved()?.room ? topBar() : statusBar()) + `<div class="screen">${html}</div>`;
  kept.restore();
  phaseCurtain();
  if (view?.phase !== 'lobby') { ui.script = null; ui.scriptId = null; }
}

// ---------- events ----------

app.addEventListener('focusout', (e) => {
  if (e.target.tagName === 'SELECT' && renderDeferred) setTimeout(() => { if (renderDeferred) render(); });
});

app.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.dataset.form === 'say') {
    const input = document.getElementById('chatInput');
    if (input.value.trim()) send({ t: 'say', text: input.value });
    input.value = '';
  }
});

app.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.char) {
    t.checked ? ui.script.add(t.dataset.char) : ui.script.delete(t.dataset.char);
  } else if (t.dataset.guess !== undefined) {
    const row = (ui.guesses[Number(t.dataset.guess)] ??= ['', '']);
    row[Number(t.dataset.part)] = t.value;
    t.blur();
    render();
  } else if (['aiMode', 'aiModel', 'aiUrl', 'aiLocalModel'].includes(t.id)) {
    t.blur();
    sendAi();
  } else if (t.id === 'dayMinutes') {
    t.blur(); // done choosing: let the screen update
    send({ t: 'dayMinutes', minutes: Number(t.value) });
  } else if (t.id === 'scriptSel') {
    t.blur();
    const s = view.scripts.find((x) => x.id === t.value);
    ui.scriptId = t.value;
    ui.script = new Set(s ? s.characters : view.characters.map((c) => c.id));
    render();
  }
});

app.addEventListener('click', (e) => {
  const el = e.target.closest('button');
  if (!el) return;
  const pick = el.dataset.pick;
  if (pick) {
    const prompt = view.night?.prompt ?? (ui.mode?.ability ? view.day.actions.find((a) => a.characterId === ui.mode.ability)?.prompt : { count: 1 });
    const max = prompt?.count ?? 1;
    ui.selected = ui.selected.includes(pick) ? ui.selected.filter((x) => x !== pick) : [...ui.selected, pick].slice(-max);
    return render();
  }
  const a = el.dataset.action;
  const name = () => document.getElementById('name')?.value;
  switch (a) {
    case 'create': return createGame(name());
    case 'join': {
      const code = document.getElementById('code').value.trim().toUpperCase();
      if (!name()?.trim()) return toast('Enter a name.');
      if (code.length !== 4) return toast('Enter the 4-letter room code.');
      save({ room: code, host: false });
      return connectTo(code, { t: 'join', name: name() });
    }
    case 'leave':
      if (!confirm(room ? 'Leave and END this game for everyone?' : view && view.phase !== 'lobby' && view.phase !== 'ended' ? 'Leave this game? A bot will play your seat.' : 'Leave this game?')) return;
      if (!room && conn && view && view.phase !== 'ended') {
        // Wait for the host to confirm ('forget'), so the message isn't lost in the reload.
        send({ t: 'leave' });
        setTimeout(() => leave(), 3000);
        return;
      }
      return leave();
    case 'move': return send({ t: 'move', playerId: el.dataset.id, dir: Number(el.dataset.dir) });
    case 'kick': return send({ t: 'kick', playerId: el.dataset.id });
    case 'addBot': return send({ t: 'addBot' });
    case 'start': return send({ t: 'start', script: [...ui.script] });
    case 'ack': return send({ t: 'ack' });
    case 'answer': return send({ t: 'answer', choice: promptValue(view.night.prompt, el) });
    case 'toggleChar': ui.showCharacter = !ui.showCharacter; return render();
    case 'nominate': ui.mode = 'nominate'; ui.selected = []; return render();
    case 'doNominate': send({ t: 'nominate', target: ui.selected[0] }); ui.mode = null; ui.selected = []; return render();
    case 'ability': ui.mode = { ability: el.dataset.id }; ui.selected = []; ui.guesses = []; return render();
    case 'doAbility': {
      const act = view.day.actions.find((x) => x.characterId === ui.mode.ability);
      send({ t: 'dayAbility', character: ui.mode.ability, choice: act?.prompt ? promptValue(act.prompt, el) : null });
      ui.mode = null; ui.selected = [];
      return render();
    }
    case 'cancel': ui.mode = null; ui.selected = []; return render();
    case 'vote': return send({ t: 'vote', yes: el.dataset.yes === '1' });
    case 'closeVote': return send({ t: 'closeVote' });
    case 'botTakeOver':
      if (confirm(`Let a bot play for ${player(el.dataset.id)?.name}? They can't come back into this game.`)) send({ t: 'botTakeOver', playerId: el.dataset.id });
      return;
    case 'addTime': return send({ t: 'addTime', minutes: Number(el.dataset.min) });
    case 'endDay': if (confirm('End the day? If someone is about to be executed, they die.')) send({ t: 'endDay' }); return;
    case 'saveBluff': return send({ t: 'bluff', character: document.getElementById('bluffChar').value, backup: document.getElementById('bluffBackup').checked });
    case 'newGame': return send({ t: 'newGame' });
    case 'openLog':
      if (!ui.logOk && !confirm('Show everyone\'s secrets? (Cheat mode — only you see it.)')) return;
      ui.logOk = true; ui.showLog = true; render(); window.scrollTo(0, document.body.scrollHeight); return;
    case 'closeLog': ui.showLog = false; return render();
  }
});

// Start: resume whatever this phone was doing.
const s0 = saved();
if (s0?.host && s0.playerId) resumeHost(s0);
else if (s0?.playerId) connectTo(s0.room, { t: 'rejoin', playerId: s0.playerId, token: s0.token }, { quiet: true });
else save(null);
document.getElementById('town').innerHTML = skyline().repeat(8); // the town along the bottom of every screen
render();
