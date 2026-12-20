// The phone app. Renders whatever state the server sends.
const app = document.getElementById('app');
const toastEl = document.getElementById('toast');

import { Room } from './room.js';
import { startHost, joinHost, isLocal } from './net.js';
import { loadAll } from './loader.js';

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
  tab: 'town',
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

function statusBar() {
  const text = room
    ? (status === 'online' ? `📡 You are the host — keep this app open (room ${room.code})` : '📡 Host: going online…')
    : status === 'online' ? '' : status === 'connecting' ? 'Connecting…' : status === 'reconnecting' ? '⚠️ Lost connection — reconnecting…' : '';
  return `<div id="status" class="status ${status === 'online' ? '' : 'warn'}" ${text ? '' : 'hidden'}>${esc(text)}${isLocal ? ' · local test mode' : ''}</div>`;
}

// ---------- helpers ----------

const player = (id) => view.players?.find((p) => p.id === id) ?? view.lobby?.find((p) => p.id === id);
const pname = (id) => esc(player(id)?.name ?? '?');
const teamLabel = { townsfolk: 'Townsfolk', outsider: 'Outsider', minion: 'Minion', demon: 'Demon', fabled: 'Fabled' };

function characterCard(c, alignment) {
  if (!c) return '';
  return `<div class="card">
    <div class="muted small">You are the</div>
    <div class="name team-${c.team}">${esc(c.name)}</div>
    <div><span class="badge">${teamLabel[c.team]}</span> <span class="badge ${alignment}">${alignment === 'evil' ? 'Evil' : 'Good'}</span></div>
    <p>${esc(c.ability)}</p>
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
  const size = Math.min(22, 200 / n); // token width in % of the circle
  const seats = view.players.map((p, i) => {
    const angle = (i / n) * 2 * Math.PI - Math.PI / 2;
    const pos = `left:${50 + 40 * Math.cos(angle)}%;top:${50 + 40 * Math.sin(angle)}%`;
    const classes = ['seat', p.alive ? '' : 'dead', p.id === me ? 'me' : ''];
    const marks = [];
    if (!p.alive) marks.push(p.ghostVote ? '👻' : '☠️');
    if (d?.block === p.id) { classes.push('block'); marks.push('⚖️'); }
    if (d?.vote?.nominee === p.id) classes.push('nominee');
    if (d?.vote && d.vote.voted.includes(p.id)) marks.push('✋');
    const label = `<span class="seat-name">${esc(p.name)}</span>${marks.length ? `<span class="seat-marks">${marks.join('')}</span>` : ''}`;
    if (pick) {
      const disabled = (!pick.allowSelf && p.id === me) || (!pick.allowDead && !p.alive) || pick.exclude?.includes(p.id);
      if (ui.selected.includes(p.id)) classes.push('selected');
      return `<button data-pick="${p.id}" class="${classes.join(' ')}" style="${pos}" ${disabled ? 'disabled' : ''}>${label}</button>`;
    }
    return `<div class="${classes.join(' ')}" style="${pos}">${label}</div>`;
  }).join('');
  return `<div class="circle" style="--seat:${size}cqw">${seats}<div class="circle-center">${center}</div></div>`;
}

function playerPicker(prompt) {
  const n = prompt.count ?? 1;
  return seatCircle({ pick: prompt, center: `<span class="muted small">Tap ${n === 1 ? 'a player' : `${n} players`}</span>` });
}

function promptUI(prompt, submitAction) {
  if (!prompt) return '';
  let body = '';
  if (prompt.type === 'choosePlayers') {
    body = playerPicker(prompt) + `<button class="primary block" data-action="${submitAction}" ${ui.selected.length === (prompt.count ?? 1) ? '' : 'disabled'}>Confirm</button>`;
  } else if (prompt.type === 'yesNo') {
    body = `<div class="row"><button class="grow primary" data-action="${submitAction}" data-value="true">Yes</button><button class="grow" data-action="${submitAction}" data-value="false">No</button></div>`;
  } else if (prompt.type === 'chooseCharacter' || prompt.type === 'chooseOption') {
    const opts = prompt.options ?? view.script.map((c) => c.id);
    const label = (o) => (prompt.type === 'chooseCharacter' ? view.script.find((c) => c.id === o)?.name ?? o : o);
    body = `<div class="stack">${opts.map((o) => `<button class="block" data-action="${submitAction}" data-value='${esc(JSON.stringify(o))}'>${esc(label(o))}</button>`).join('')}</div>`;
  } else if (prompt.type === 'guessCharacters') {
    // Rows of "player = character"; kept in ui.guesses so redraws don't lose them.
    const max = prompt.max ?? 5;
    const rows = Array.from({ length: max }, (_, i) => {
      const [pid, ch] = ui.guesses[i] ?? [];
      return `<div class="row" style="margin-bottom:6px">
        <select data-guess="${i}" data-part="0"><option value="">— player —</option>${view.players.map((p) => `<option value="${p.id}" ${pid === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <select data-guess="${i}" data-part="1"><option value="">— character —</option>${view.script.map((c) => `<option value="${c.id}" ${ch === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      </div>`;
    }).join('');
    body = `${rows}<button class="primary block" data-action="${submitAction}" ${guessList().length ? '' : 'disabled'}>Confirm</button>`;
  } else if (prompt.type === 'confirm') {
    body = `<button class="primary block" data-action="${submitAction}" data-value="true">OK</button>`;
  }
  return `<p class="big">${esc(prompt.text ?? 'Choose')}</p>${body}`;
}

/** The complete "player = character" rows of a guessCharacters prompt. */
const guessList = () => ui.guesses.filter((g) => g?.[0] && g?.[1]);

function promptValue(prompt, el) {
  if (prompt?.type === 'choosePlayers') return ui.selected;
  if (prompt?.type === 'guessCharacters') return guessList();
  const v = el.dataset.value;
  return v === undefined ? null : JSON.parse(v);
}

function log() {
  const items = [...(view.publicLog ?? [])].reverse();
  return `<div class="log">${items.map((l) => `<p><span class="when">${esc(l.when)}</span>${esc(l.text)}</p>`).join('') || '<p class="muted">Nothing yet.</p>'}</div>`;
}

// ---------- day timer ----------

function timeText() {
  const left = Math.max(0, Math.ceil((dayDeadline - Date.now()) / 1000));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}
const timerClass = () => (dayDeadline - Date.now() <= 60_000 ? 'timer warn' : 'timer');
const timer = () => (dayDeadline == null ? '' : `<span class="${timerClass()}" data-timer>⏱️ ${timeText()}</span>`);

// Tick the countdown without redrawing the whole screen.
setInterval(() => {
  if (dayDeadline == null) return;
  for (const el of document.querySelectorAll('[data-timer]')) {
    el.textContent = `⏱️ ${timeText()}`;
    el.className = timerClass();
  }
}, 250);

// ---------- screens ----------

function homeScreen() {
  return `<h1>Botc Host Bot</h1>
  <p class="muted">A Storyteller in everyone's pocket. Sit together, keep your phone hidden at night. The phone that creates the game is the host and must stay open.</p>
  <div class="panel stack">
    <input id="name" placeholder="Your name" maxlength="20" autocomplete="nickname">
    <button class="primary block" data-action="create">Create a new game</button>
    <div class="row"><input id="code" class="grow" placeholder="Room code" maxlength="4" style="text-transform:uppercase"><button data-action="join">Join</button></div>
  </div>`;
}

function lobbyScreen() {
  const v = view;
  if (!ui.script) ui.script = new Set(v.scripts[0]?.characters ?? v.characters.map((c) => c.id));
  const playersHtml = v.lobby.map((p, i) => `<div class="row list-item">
      <span class="grow">${i + 1}. ${esc(p.name)} ${p.id === v.host ? '<span class="badge">host</span>' : ''} ${p.bot ? '<span class="badge">bot</span>' : p.online ? '' : '<span class="badge">offline</span>'}</span>
      ${v.isHost ? `<button class="small" data-action="move" data-id="${p.id}" data-dir="-1">↑</button><button class="small" data-action="move" data-id="${p.id}" data-dir="1">↓</button>${p.id !== v.you ? `<button class="small" data-action="kick" data-id="${p.id}">✕</button>` : ''}` : ''}
    </div>`).join('');
  const byTeam = (team) => v.characters.filter((c) => c.team === team);
  const scriptHtml = v.isHost ? `<div class="panel">
      <h2>Characters in this game</h2>
      <select id="scriptSel">${v.scripts.map((s) => `<option value="${esc(s.id)}" ${ui.scriptId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}<option value="__all" ${ui.scriptId === '__all' ? 'selected' : ''}>All characters</option></select>
      ${['townsfolk', 'outsider', 'minion', 'demon', 'fabled'].map((t) => `<h3 class="team-${t}">${teamLabel[t]}</h3>${byTeam(t).map((c) => `<label class="row list-item"><input type="checkbox" data-char="${c.id}" ${ui.script.has(c.id) ? 'checked' : ''}><span class="grow"><b>${esc(c.name)}</b><br><span class="small muted">${esc(c.ability)}</span></span></label>`).join('') || '<p class="muted small">None yet.</p>'}`).join('')}
    </div>
    <div class="panel row">
      <label for="dayMinutes" class="grow">⏱️ Time per day</label>
      <select id="dayMinutes" style="width:auto">${[0, 2, 3, 5, 8, 10, 12, 15, 20, 30].map((m) => `<option value="${m}" ${v.dayMinutes === m ? 'selected' : ''}>${m ? `${m} min` : 'No limit'}</option>`).join('')}</select>
    </div>
    <button class="block" data-action="addBot" style="margin-bottom:8px">🤖 Add a bot</button>
    <button class="primary block" data-action="start" ${v.lobby.length < 3 ? 'disabled' : ''}>Start game (${v.lobby.length} players)</button>` : `<p class="muted center">Waiting for the host to start…</p>${v.dayMinutes ? `<p class="muted center small">⏱️ Each day lasts ${v.dayMinutes} minutes.</p>` : ''}`;
  return `<p class="muted">Room code</p><div class="code">${esc(v.room)}</div>
    <p class="small muted">Others join at this same web address with the code. Seat order = order around the table.</p>
    <div class="panel">${playersHtml}</div>${scriptHtml}`;
}

function nightScreen() {
  const n = view.night;
  const you = view.you;
  let body = '';
  if (n.stage === 'reveal') {
    body = n.answered
      ? `<p class="center muted">Waiting for everyone…</p>`
      : `${characterCard(you.character, you.alignment)}<p class="muted center">Memorise this, then tap the button and close your eyes.</p><button class="primary block" data-action="ack">I'm ready</button>`;
  } else if (n.stage === 'choices') {
    body = n.answered ? `<p class="center muted">Eyes closed. The night goes on…</p>` : promptUI(n.prompt, 'answer');
  } else if (n.stage === 'results') {
    body = n.answered
      ? `<p class="center muted">Waiting for everyone…</p>`
      : `<h2>What you learn</h2>${n.results.length ? n.results.map((r) => `<div class="panel big">${esc(r)}</div>`).join('') : '<p class="muted">Nothing tonight.</p>'}<button class="primary block" data-action="ack">OK</button>`;
  }
  return `<h1 class="center">🌙 Night ${view.nightNumber}</h1>${you.alive ? '' : '<p class="center muted">(You are dead, but tap along anyway.)</p>'}<div class="panel">${body}</div>`;
}

function voteBlock() {
  const d = view.day;
  const v = d.vote;
  if (!v) return '';
  const mine = v.yourVote;
  return `<div class="panel vote">
    <p class="big"><b>${pname(v.nominator)}</b> nominated <b>${pname(v.nominee)}</b></p>
    <p class="small muted">${v.voted.length} voted so far · ${d.threshold} needed${d.blockVotes ? ` (and more than ${d.blockVotes - 1} to beat the current block)` : ''}</p>
    ${v.canVote ? `<div class="row"><button class="grow ${mine === true ? 'selected' : ''} primary" data-action="vote" data-yes="1">Vote YES${view.you.alive ? '' : ' (uses your ghost vote)'}</button><button class="grow ${mine === false ? 'selected' : ''}" data-action="vote" data-yes="0">No</button></div>` : `<p class="muted">${esc(v.blockedReason ?? 'You have no vote left.')}</p>`}
    ${view.isHost ? '<button class="small block" data-action="closeVote" style="margin-top:8px">Close vote now (host)</button>' : ''}
  </div>`;
}

function townTab() {
  const d = view.day;
  const you = view.you;
  let actionHtml = '';
  if (ui.mode === 'nominate') {
    actionHtml = `<div class="panel"><p class="big">Who do you nominate?</p>${playerPicker({ allowSelf: true, allowDead: true, exclude: d.nominees })}<p class="small muted center">Players already nominated today are greyed out.</p>
      <div class="row"><button class="primary grow" data-action="doNominate" ${ui.selected.length === 1 ? '' : 'disabled'}>Nominate</button><button data-action="cancel">Cancel</button></div></div>`;
  } else if (ui.mode?.ability) {
    const a = d.actions.find((x) => x.characterId === ui.mode.ability);
    actionHtml = a ? `<div class="panel"><p class="muted small">${esc(a.label)}</p>${a.prompt ? promptUI(a.prompt, 'doAbility') : `<button class="primary block" data-action="doAbility">Use it</button>`}<button class="block" data-action="cancel" style="margin-top:8px">Cancel</button></div>` : '';
  } else if (!d.vote) {
    const canNominate = you.alive && !d.nominators.includes(you.id);
    actionHtml = `<div class="stack">
      ${canNominate ? '<button class="primary block" data-action="nominate">Nominate someone</button>' : ''}
      ${d.actions.length ? `<details class="panel"><summary>Public abilities (use or bluff)</summary><div class="stack" style="margin-top:8px">${d.actions.map((a) => `<button class="block" data-action="ability" data-id="${a.characterId}">${esc(a.label)}</button>`).join('')}</div></details>` : ''}
      ${view.isHost && dayDeadline != null ? '<div class="row"><button class="grow" data-action="addTime" data-min="1">⏱️ +1 min (host)</button><button class="grow" data-action="addTime" data-min="-1">−1 min</button></div>' : ''}
      ${view.isHost ? '<button class="danger block" data-action="endDay">End the day (host)</button>' : ''}
    </div>`;
  }
  const blockHtml = d.block ? `<p>⚖️ About to be executed: <b>${pname(d.block)}</b> (${d.blockVotes} votes)</p>` : '<p class="muted">Nobody is about to be executed.</p>';
  const alive = view.players.filter((p) => p.alive).length;
  const circle = ui.mode ? '' : seatCircle({ center: `<b>Day ${view.dayNumber}</b>${dayDeadline != null ? `<br>${timer()}` : ''}<br><span class="small muted">${alive} alive · ${d.threshold} votes to execute</span>` });
  return `${circle}${voteBlock()}${actionHtml}<div class="panel">${blockHtml}</div>${chatPanel()}<h2>What happened</h2>${log()}`;
}

function chatPanel() {
  const msgs = (view.chat ?? []).slice(-60);
  return `<div class="panel">
    <h3 style="margin-top:0">Table talk</h3>
    <div class="chat" id="chatBox">${msgs.map((m) => `<p class="${m.from === view.you.id ? 'mine' : ''}"><b>${esc(m.name)}</b> ${esc(m.text)}</p>`).join('') || '<p class="muted small">Nobody has said anything yet.</p>'}</div>
    <form class="row" data-form="say" style="margin-top:8px"><input id="chatInput" class="grow" placeholder="Say something…" maxlength="300" autocomplete="off"><button class="primary">Send</button></form>
  </div>`;
}

function meTab() {
  const you = view.you;
  const hidden = !ui.showCharacter;
  const evil = you.bluff !== undefined;
  const good = view.script.filter((c) => c.team === 'townsfolk' || c.team === 'outsider');
  const bluffHtml = evil ? `<div class="panel">
      <h2>Your bluff</h2>
      <p class="small muted">Which character are you claiming? If "back me up" is on, the Storyteller tries to make drunk or poisoned players' false information match your story.</p>
      <select id="bluffChar"><option value="">— none —</option>${good.map((c) => `<option value="${c.id}" ${you.bluff?.character === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <label class="row" style="margin-top:8px"><input type="checkbox" id="bluffBackup" ${you.bluff?.backup !== false ? 'checked' : ''}> Back me up</label>
      <button class="block" data-action="saveBluff" style="margin-top:8px">Save bluff</button>
      ${you.bluff ? `<p class="small">Current: <b>${esc(view.script.find((c) => c.id === you.bluff.character)?.name)}</b>${you.bluff.backup ? ' (backed up)' : ''}</p>` : ''}
    </div>` : '';
  return `<div class="panel">${hidden ? '<button class="block" data-action="toggleChar">Show my character (keep the screen hidden)</button>' : `${characterCard(you.character, you.alignment)}<button class="block" data-action="toggleChar" style="margin-top:8px">Hide</button>`}</div>
    ${bluffHtml}
    <h2>My notes</h2>
    <div class="log">${[...you.inbox].reverse().map((m) => `<p><span class="when">${esc(m.when)}</span>${esc(m.text)}</p>`).join('') || '<p class="muted">Nothing yet.</p>'}</div>`;
}

function charactersTab() {
  return ['townsfolk', 'outsider', 'minion', 'demon', 'fabled'].map((t) => {
    const cs = [...view.script, ...(view.fabled ?? [])].filter((c) => c.team === t);
    return cs.length ? `<h3 class="team-${t}">${teamLabel[t]}</h3><div class="panel">${cs.map((c) => `<div class="list-item"><b>${esc(c.name)}</b><br><span class="small">${esc(c.ability)}</span></div>`).join('')}</div>` : '';
  }).join('');
}

function dayScreen() {
  const tabs = [['town', 'Town'], ['me', 'Me'], ['chars', 'Characters']];
  const content = ui.tab === 'me' ? meTab() : ui.tab === 'chars' ? charactersTab() : townTab();
  return `<h1 class="row"><span class="grow">☀️ Day ${view.dayNumber}</span>${timer()}</h1>
    ${view.you.alive ? '' : '<p class="muted">You are dead. You can still talk, and you have ' + (view.you.ghostVote ? 'one ghost vote left.' : 'no votes left.') + '</p>'}
    <div class="tabs">${tabs.map(([k, l]) => `<button class="${ui.tab === k ? 'active' : ''}" data-action="tab" data-id="${k}">${l}</button>`).join('')}</div>${content}`;
}

function endScreen() {
  return `<h1 class="center">${view.winner === 'good' ? '😇 Good wins!' : '😈 Evil wins!'}</h1>
    <div class="panel">${view.grimoire.map((g) => `<div class="list-item row"><span class="grow ${g.alive ? '' : 'player dead'}">${esc(g.name)}</span><span>${esc(g.character)}${g.believes ? ` <span class="small muted">(thought: ${esc(g.believes)})</span>` : ''} <span class="badge ${g.alignment}">${g.alignment}</span></span></div>`).join('')}</div>
    ${view.isHost ? '<button class="primary block" data-action="newGame">New game, same players</button>' : ''}
    <h2>Everything that happened</h2>${storytellerLog()}`;
}

function storytellerLog() {
  const items = view.storytellerLog ?? [];
  let last = null;
  return `<div class="log st-log">${items.map((l) => {
    const head = l.when !== last ? `<h3>${esc(l.when)}</h3>` : '';
    last = l.when;
    return `${head}<p>${esc(l.text)}</p>`;
  }).join('') || '<p class="muted">Nothing yet.</p>'}</div>`;
}

/** Host only: let a bot play for someone who left or whose phone died, so the game doesn't stall. */
function seatsPanel() {
  const humans = view.lobby.filter((p) => !p.bot && p.id !== view.host);
  if (!humans.length) return '';
  const offline = humans.filter((p) => !p.online).length;
  return `<details class="panel" style="margin-top:32px" ${offline ? 'open' : ''}>
    <summary>Players${offline ? ` — ⚠️ ${offline} offline` : ''} (host)</summary>
    <p class="small muted">If someone left or their phone died, a bot can play their seat so the game goes on.</p>
    ${humans.map((p) => `<div class="row list-item"><span class="grow">${esc(p.name)} ${p.online ? '' : '<span class="badge">offline</span>'}</span><button class="small" data-action="botTakeOver" data-id="${p.id}">🤖 Bot takes over</button></div>`).join('')}
  </details>`;
}

function storytellerScreen() {
  return `<h1>🕵️ Storyteller log</h1>
    <p class="small muted">Everything that has happened, secrets included. Newest at the bottom.</p>
    <button class="block" data-action="closeLog">Close</button>
    ${storytellerLog()}
    <button class="block" data-action="closeLog" style="margin-top:12px">Close</button>`;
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
  document.body.classList.toggle('night', night);
  // Reset selection whenever a new prompt appears.
  const key = night ? `${view.nightNumber}-${view.night.stage}-${JSON.stringify(view.night.prompt)}` : null;
  if (key !== ui.lastPromptKey) { ui.selected = []; ui.lastPromptKey = key; }
  if (view?.phase !== 'day') ui.mode = null;

  let html = '';
  if (!view) html = saved()?.playerId ? '<p class="center muted" style="margin-top:40vh">Reconnecting to your game…</p>' : homeScreen();
  else if (view.phase === 'lobby') html = lobbyScreen();
  else if (night) html = nightScreen();
  else if (view.phase === 'day') html = dayScreen();
  else if (view.phase === 'ended') html = endScreen();
  if (ui.showLog && view?.storytellerLog && view.phase !== 'ended') html = storytellerScreen();
  const seats = view?.isHost && ['night', 'day'].includes(view.phase) && !ui.showLog ? seatsPanel() : '';
  const cheatBtn = view?.isHost && view.storytellerLog && !['lobby', 'ended'].includes(view.phase) && !ui.showLog
    ? '<button class="small block" data-action="openLog" style="margin-top:32px;opacity:.6">🕵️ Storyteller log (shows all secrets)</button>' : '';
  const leaveBtn = saved()?.room && (view || saved()?.playerId) ? `<button class="small block" data-action="leave" style="margin-top:32px;opacity:.6">${room ? 'End game & stop hosting' : 'Leave game'}</button>` : '';
  const kept = keepUserState();
  app.innerHTML = statusBar() + html + seats + cheatBtn + leaveBtn;
  kept.restore();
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
    case 'tab': ui.tab = el.dataset.id; return render();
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
render();
