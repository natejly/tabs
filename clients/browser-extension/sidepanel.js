// Tabs chat in Chrome's side panel. Talks to the same server transcript and Bot ids as desktop and iOS, so threads match everywhere.
// Looks and navigates like the iOS app: a Bot list, then a chat. Auth is a device token (Settings > Serving > "Chrome side panel") minted by the local, Origin-checked pairing in control.js.
import { parseMarkdown } from './markdown.js';
import { accentFgOn, activityFor, livePresence, mergeAgent, workingState, skipNeedsConfirm, APPROVAL_WAITING, MODE_LABEL, agentMode, chatUrl, isModeKey, modePatch, nextMode, approvalsByBot, bubbleTone, controlLabel, eventsUrl, isBusy, maxUpdatedSeq, mergeEntry, pendingCounts, pickerBots, resolveTheme, shortError, retrying, retryDelay, STALL_MS, statusLabel, tabRows, toRows, uuid } from './panel-core.js';
import { mountCrewmate, mateColor, unmountCrewmate, STATUS_MOOD } from './crewmate.js';
import { ASK_TEXT, WATCH_EVERY, browseApproval, browsingNow, moodOf, pageInfo, statusLine, watchFor, watchWords } from './browse-core.js';
import { CLOCK_TICK_MS } from './display.js';

const api = typeof browser !== 'undefined' ? browser : chrome;
const skipOk = new Set(); // chat sessions where the owner already confirmed Skip
const $ = (id) => document.getElementById(id);
const LOCAL = 'http://localhost:4000';
const isLocal = (url) => { try { const u = new URL(url); return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'); } catch { return false; } };
const h = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids.filter((k) => k != null)); return el; }; // textContent only: model text is never HTML
const ATTRS = new Set(['href', 'target', 'rel', 'class']); // the only attributes markdown.js may set
const toDom = (nodes) => nodes.map((n) => { if (typeof n === 'string') return document.createTextNode(n); const [tag, attrs, ...kids] = n, el = document.createElement(tag); for (const k in attrs) if (ATTRS.has(k)) el.setAttribute(k, attrs[k]); el.append(...toDom(kids)); return el; });
const wide = matchMedia('(min-width: 760px)');
const dark = matchMedia('(prefers-color-scheme: dark)');

const S = { server: LOCAL, deviceToken: '', agents: [], botId: '', entries: [], es: null, retry: 0, pending: [], sheet: false, st: null, settings: {}, dark: true, screen: 'list', frame: {}, page: null, watches: [], saved: new Set(), tabCount: 0, activity: null, offline: false, lastEvent: undefined, shownAt: 0 };
const bot = () => S.agents.find((a) => a.id === S.botId);

// ---- server calls ----
class AuthError extends Error {}
async function call(method, path, body) {
  const res = await fetch(S.server.replace(/\/+$/, '') + path, { method, headers: { Authorization: 'Bearer ' + S.deviceToken, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) throw new AuthError('unauthorized');
  if (!res.ok) throw new Error(shortError(bhRedact((await res.json().catch(() => ({}))).error) || 'Server said ' + res.status));
  return res.json();
}
const ctl = (msg) => api.runtime.sendMessage(msg).then((r) => { if (!r.ok) throw new Error(r.message); return r.message; });

function banner(text, { bad = false, action } = {}) {
  const el = $('banner');
  el.hidden = !text;
  el.className = bad ? 'bad' : '';
  el.replaceChildren(...(text ? [text] : []));
  if (text && action) el.append(' ', h('a', { href: '#', textContent: action[0], onclick: (e) => { e.preventDefault(); action[1](); } }));
}

// ---- pairing ----
async function ensurePaired() {
  const v = await api.storage.local.get(['serverUrl', 'deviceToken']);
  S.server = v.serverUrl || LOCAL;
  S.deviceToken = v.deviceToken || '';
  if (S.deviceToken) return true;
  if (!isLocal(S.server)) {
    banner('Chat in the side panel works with Tabs on this Mac. For a remote Tabs, use the Tabs app; the extension can still send pages (see options).', { action: ['Open options', () => api.runtime.openOptionsPage()] });
    return false;
  }
  try {
    await ctl({ type: 'control:pair-panel' }); // older installs have a control token but no chat device
    S.deviceToken = (await api.storage.local.get('deviceToken')).deviceToken || '';
    return !!S.deviceToken;
  } catch (e) {
    banner(shortError(e.message), { bad: true, action: ['Retry', start] });
    return false;
  }
}

// ---- theme: the server's choice, applied like iOS Appearance.apply; no settings (or a failed read) means Auto ----
function applyTheme() {
  const t = resolveTheme(S.settings, dark.matches);
  for (const [k, v] of Object.entries(t.vars)) document.documentElement.style.setProperty(k, v);
  document.documentElement.style.colorScheme = t.dark ? 'dark' : 'light';
  if (t.dark !== S.dark) { S.dark = t.dark; drawThread(true); drawHome(); }
}
dark.addEventListener('change', applyTheme);

// ---- Bots ----
async function refresh() {
  const [agents, pending, settings] = await Promise.all([call('GET', '/api/agents'), call('GET', '/api/approvals').catch(() => null), call('GET', '/api/settings').catch(() => null)]);
  S.agents = agents;
  if (pending) S.pending = pending;
  if (settings) { S.settings = { theme: settings.theme, accent: settings.accent }; applyTheme(); }
  drawHome();
  drawHeader();
  drawOthers();
}

// A Bot's Crewmate (shape and color from its avatar or its id; the main Bot is the lavender squircle). Mood is the Bot's own state, never decoration.
const mate = (el, a, size, mood) => mountCrewmate(el, a, { size, mood, dark: S.dark });
const browseNow = () => browsingNow(S.frame, S.botId, Date.now(), browseApproval(S.pending, S.botId));
/** The selected Bot's mood: what you hold, what waits on you, what it is doing in Chrome, else its own status. */
function moodNow(a) {
  const b = browseNow();
  return moodOf(livePresence(a, S.entries), { held: b.held, needsYou: (pendingCounts(S.pending)[a?.id] || 0) > 0, browsing: b.active && !b.held });
}

const swBtns = new Map(); // bot id -> button
function drawSwitch() {
  const counts = pendingCounts(S.pending);
  const list = pickerBots(S.agents, S.botId);
  const row = $('switch');
  for (const a of list) {
    let btn = swBtns.get(a.id);
    if (!btn) {
      btn = h('button', { type: 'button', className: 'sw', onclick: () => pick(a.id) }, h('span', { className: 'sw-av' }), h('span', { className: 'sw-badge' }));
      swBtns.set(a.id, btn);
    }
    const n = counts[a.id] || 0, on = a.id === S.botId;
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('aria-label', `${a.name}${a.role ? ', ' + a.role : ''}${n ? `, needs you (${n})` : ''}`);
    btn.title = a.name;
    btn.style.setProperty('--bot', mateColor(a));
    const badge = btn.lastChild;
    badge.hidden = !n;
    badge.textContent = String(n);
    mate(btn.firstChild, a, 34, on ? moodNow(a) : STATUS_MOOD[a.status] || 'idle');
    if (row.children[list.indexOf(a)] !== btn) row.insertBefore(btn, row.children[list.indexOf(a)] || null);
  }
  for (const [id, btn] of swBtns) if (!list.some((a) => a.id === id)) { unmountCrewmate(btn.firstChild); btn.remove(); swBtns.delete(id); }
}

/** The Bot's color tints the composers (send button, field edge) and the page card's call to action. */
function drawTint() {
  const hex = mateColor(bot());
  const app = $('app');
  if (!hex) { app.style.removeProperty('--bot'); app.style.removeProperty('--bot-fg'); return; }
  app.style.setProperty('--bot', hex);
  app.style.setProperty('--bot-fg', accentFgOn(hex, true));
  for (const id of ['homeText', 'text']) $(id).placeholder = `Message ${bot()?.name || ''}`.trim();
}

function drawIdentity() {
  const a = bot(), mood = moodNow(a), b = browseNow();
  $('homeName').replaceChildren(a?.name || '', a?.role ? h('span', { className: 'role', textContent: ` · ${a.role}` }) : null);
  $('homeStatus').textContent = a ? statusLine(mood, b.held, b.rows) : '';
  if (a) mate($('homeAvatar'), a, 44, mood);
  $('openChat').hidden = !a;
}

// ---- this page ----
async function refreshPage() {
  let tab;
  try { [tab] = await api.tabs.query({ active: true, currentWindow: true }); } catch { /* no tabs API in a stub */ }
  const info = pageInfo(tab);
  const moved = info?.key !== S.page?.key;
  S.page = info;
  if (moved) $('pageMsg').textContent = '';
  drawPage();
}
function drawPage() {
  const a = bot(), p = S.page, name = a?.name || 'your Bot';
  $('pageTitle').textContent = p ? p.title : 'No web page open';
  $('pageWhere').textContent = p ? p.where : 'Open a page to ask about it, save it or watch it.';
  $('pageIcon').replaceChildren(...(p?.favicon ? [h('img', { src: p.favicon, alt: '' })] : []));
  $('askPage').textContent = `Ask ${name} about this page`;
  const saved = !!p && S.saved.has(`${a?.id}|${p.key}`), w = p ? watchFor(S.watches, p.key) : undefined;
  for (const id of ['askPage', 'savePage', 'watchPage']) $(id).disabled = !p || !a;
  $('savePage').setAttribute('aria-pressed', String(saved));
  $('savePage').querySelector('.lbl').textContent = saved ? 'Saved to Library' : 'Save to Library';
  $('savePage').querySelector('.sub').textContent = saved ? `In ${name}'s Library` : 'Page as a note';
  $('watchPage').setAttribute('aria-pressed', String(!!w));
  $('watchPage').querySelector('.lbl').textContent = w ? 'Watching this page' : 'Watch this page for changes';
  $('watchPage').querySelector('.sub').textContent = w ? `Checks ${watchWords(w.every)}. Tap to stop.` : 'Tell me when it changes';
  if (w) closeWatchPick();
}
const pageSay = (t) => ($('pageMsg').textContent = t);

$('askPage').onclick = async () => {
  const t = await eligibleTab(), name = bot()?.name || 'Your Bot';
  if (!t) return pageSay(`Turn on Chrome (the Chrome button above) so ${name} can read this page.`);
  pageSay('');
  try {
    // The page itself never rides in the message: the Bot reads the tab with its chrome tool, so what it reads is marked untrusted by the existing taint rules. Title and address go as quoted data.
    await ctl({ type: 'control:offer', tabId: t.id });
    await sendText(ASK_TEXT, { kind: 'tab', id: String(t.id), url: t.url.slice(0, 2000), title: (t.title || '').slice(0, 300) });
    show('chat', 'chat');
  } catch (e) { pageSay(shortError(e.message)); }
};
$('savePage').onclick = async () => {
  const p = S.page, a = bot();
  if (!p || !a) return;
  pageSay('Saving...');
  try {
    const r = await api.runtime.sendMessage({ type: 'send', mode: 'page', note: '', agentId: a.id });
    if (!r?.ok) throw new Error(r?.message);
    S.saved.add(`${a.id}|${p.key}`);
    pageSay('');
  } catch (e) { pageSay(shortError(e.message)); }
  drawPage();
};
const closeWatchPick = () => { $('watchPick').hidden = true; $('watchPage').setAttribute('aria-expanded', 'false'); };
$('watchPick').replaceChildren(...WATCH_EVERY.map((o) => h('button', { type: 'button', textContent: o.label, onclick: () => setWatch(o.id) })), h('button', { type: 'button', className: 'ghost', textContent: 'Cancel', onclick: closeWatchPick }));
$('watchPage').onclick = async () => {
  const p = S.page, a = bot(), w = p ? watchFor(S.watches, p.key) : undefined;
  if (!p || !a) return;
  if (!w) { $('watchPick').hidden = !$('watchPick').hidden; $('watchPage').setAttribute('aria-expanded', String(!$('watchPick').hidden)); return; }
  try { await call('DELETE', `/api/page-watches/${encodeURIComponent(w.id)}`); pageSay(''); } catch (e) { pageSay(shortError(e.message)); }
  await loadWatches();
};
async function setWatch(every) {
  const p = S.page, a = bot();
  if (!p || !a) return;
  try { await call('POST', '/api/page-watches', { agentId: a.id, url: p.url, title: p.title, every }); pageSay(''); } catch (e) { pageSay(shortError(e.message)); }
  closeWatchPick();
  await loadWatches();
}
async function loadWatches() {
  const id = S.botId;
  if (!id || !S.deviceToken) return;
  try { const w = await call('GET', `/api/page-watches?agentId=${encodeURIComponent(id)}`); if (id === S.botId) S.watches = Array.isArray(w) ? w : []; } catch { if (id === S.botId) S.watches = []; } // an older server has no route: no watch shown, the click says why
  drawPage();
}

// ---- browsing now ----
const stepLi = (r) => h('li', { className: r.state }, h('span', { className: 'mark', ariaHidden: 'true' }), h('span', { className: 'txt', textContent: r.text }));
function drawBrowse() {
  const a = bot(), b = browseNow(), ask = browseApproval(S.pending, S.botId), name = a?.name || 'Your Bot';
  $('tabsLine').textContent = S.tabCount ? `${S.tabCount} tab${S.tabCount > 1 ? 's' : ''}` : '';
  $('notBrowsing').textContent = `${name} is not using Chrome. Tabs it opens show up here, in the Tabs tab group.`;
  $('notBrowsing').hidden = b.active;
  $('browseBody').hidden = !b.active;
  const sig = JSON.stringify(b.rows);
  if ($('steps').dataset.sig !== sig) { $('steps').dataset.sig = sig; $('steps').replaceChildren(...b.rows.map(stepLi)); }
  const showAsk = !!ask && !b.held;
  $('askCard').hidden = !showAsk;
  if (showAsk) {
    $('askText').replaceChildren(h('strong', { textContent: 'Sending a form always asks. ' }), `${name} wants to: ${ask.summary || ask.title}`);
    $('askYes').hidden = !ask.inline;
    $('askHint').textContent = ask.inline ? '' : 'This one needs approving in the Tabs app.';
    $('askYes').onclick = () => answer(ask, 'allow-once');
    $('askNo').onclick = () => answer(ask, 'deny');
  }
  $('heldNote').hidden = !b.held;
  $('heldNote').textContent = `You have the wheel. ${name} waits and sees what you do on the tab.`;
  $('takeOver').textContent = b.held ? `Hand back to ${name}` : 'Take over this tab';
  $('takeOver').className = 'wide' + (b.held ? ' primary' : '');
}
async function answer(ask, resolution) {
  $('askYes').disabled = $('askNo').disabled = true;
  try { await call('POST', `/api/approvals/${encodeURIComponent(ask.approvalId)}/resolve`, { resolution, actionHash: ask.actionHash }); await pollApprovals(); } catch (e) { $('askHint').textContent = shortError(e.message); }
  $('askYes').disabled = $('askNo').disabled = false;
}
$('takeOver').onclick = async () => {
  const a = bot();
  if (!a) return;
  const on = !browseNow().held;
  try {
    const r = await ctl({ type: 'control:takeover', agentId: a.id, on });
    S.frame = { ...S.frame, [a.id]: { steps: [], at: 0, ...S.frame[a.id], held: r?.held === true } };
    drawHome();
  } catch (e) { pageSay(shortError(e.message)); }
};

function drawHome() { drawSwitch(); drawIdentity(); drawPage(); drawBrowse(); drawTint(); }

function drawHeader() {
  const a = bot();
  const live = livePresence(a, S.entries); // follows the stream (agent frames, entries), not only the poll
  $('name').textContent = a?.name || '';
  $('presence').textContent = statusLabel(live);
  mate($('avatar'), a, 32, moodNow(a));
  const m = agentMode(a);
  $('mode').hidden = m === 'normal'; $('mode').className = 'mode ' + m; $('mode').textContent = MODE_LABEL[m]; $('mode').title = 'Shift+Tab cycles Normal, Plan, Skip permissions';
}

// Narrow: the panes stack (push/back); the hidden one is inert so focus and screen readers skip it. Wide: both show.
function show(screen, focus) {
  S.screen = screen;
  $('app').dataset.screen = screen;
  $('listPane').inert = !wide.matches && screen === 'chat';
  $('chatPane').inert = !wide.matches && screen === 'list';
  if (focus === 'chat') $('text').focus({ preventScroll: true });
  if (focus === 'list') document.querySelector('#switch [aria-pressed=true]')?.focus({ preventScroll: true });
}
wide.addEventListener('change', () => { if (wide.matches && !S.botId) { const b = pickerBots(S.agents, '')[0]; if (b) pick(b.id); } show(S.screen); });
$('back').onclick = () => show('list', 'list');
$('chatPane').onkeydown = (e) => { if (e.key === 'Escape' && !wide.matches && !$('sheet').open) show('list', 'list'); };

/** Make this Bot the one the home screen is about (and load its chat in the background, so status and approvals are live). */
function pick(id) {
  if (id === S.botId && S.entries.length) return drawHome();
  S.botId = id;
  S.watches = [];
  api.storage.local.set({ panelBot: id });
  closeWatchPick();
  pageSay('');
  openChat();
  drawHome();
  loadWatches();
}
/** Pick a Bot and show its chat. */
function select(id, user) { pick(id); show('chat', user && 'chat'); }
$('openChat').onclick = () => show('chat', 'chat');

// ---- thread ----
async function openChat() {
  S.entries = [];
  S.activity = null;
  S.offline = false;
  drawHeader();
  drawThread(true);
  try {
    S.entries = (await call('GET', `/api/agents/${encodeURIComponent(S.botId)}/transcript?limit=100`)).entries;
    banner('');
  } catch (e) { return fail(e); }
  drawThread(true);
  connectEvents().catch(fail);
}

function fail(e) {
  if (e instanceof AuthError) {
    // Revoked in Settings > Serving (or the server was reset): mint a new chat device and carry on.
    S.deviceToken = '';
    api.storage.local.remove('deviceToken').then(() => (S.retry++ < 2 ? start() : banner('Tabs refused this Chrome. Re-pair from Settings > Serving, then reopen the panel.', { bad: true, action: ['Retry', () => { S.retry = 0; start(); }] })));
  } else banner(isLocal(S.server) ? "Can't reach Tabs. Is the app running?" : shortError(e.message), { bad: true, action: ['Retry', start] });
}

async function connectEvents() {
  S.es?.close();
  clearTimeout(S.esTimer);
  clearTimeout(S.esWatch);
  const botId = S.botId;
  let ticket; // EventSource can't send headers: trade the token for a 30s single-use ticket so the token never sits in a URL
  try { ticket = (await call('POST', '/api/events/ticket')).ticket; } catch (e) { if (e instanceof AuthError) throw e; ticket = ''; }
  if (botId !== S.botId) return;
  const es = (S.es = new EventSource(eventsUrl(S.server, ticket, botId, maxUpdatedSeq(S.entries))));
  const reconnect = () => { // reconnect by hand so `since` is fresh; the server also closes the stream when the token is revoked
    es.close();
    clearTimeout(S.esWatch);
    clearTimeout(S.esTimer);
    retrying({ probe: () => call('GET', '/api/agents'), live: () => botId === S.botId, onOk: () => { banner(''); connectEvents().catch(fail); }, onErr: fail, isAuth: (e) => e instanceof AuthError, next: () => retryDelay(S.retry++), wait: (f, ms) => (S.esTimer = setTimeout(f, ms)) });
  };
  // A socket that went dead across sleep never fires onerror; the server pings every 15s, so silence for 3 pings means reconnect.
  const arm = () => { clearTimeout(S.esWatch); S.esWatch = setTimeout(reconnect, STALL_MS); };
  es.onopen = () => { S.retry = 0; arm(); clearTimeout(S.offTimer); S.offline = false; drawWorking(); };
  es.addEventListener('ping', arm);
  es.addEventListener('entry', (ev) => {
    arm();
    if (botId !== S.botId) return;
    try { S.entries = mergeEntry(S.entries, JSON.parse(ev.data)); } catch { return; }
    S.lastEvent = Date.now();
    drawHeader();
    drawThread();
    pollApprovals();
  });
  es.addEventListener('settings', (ev) => { // live theme/accent while a thread is open; the 5 s refresh still covers the list screen (no stream there)
    arm();
    try { const st = JSON.parse(ev.data); S.settings = { theme: st.theme, accent: st.accent }; applyTheme(); } catch { /* ignore */ }
  });
  es.addEventListener('activity', (ev) => { // the narrated status line, only sent because eventsUrl asks for activity=1
    arm();
    try { const line = activityFor(JSON.parse(ev.data), botId); if (line === undefined) return; S.activity = line; S.lastEvent = Date.now(); drawWorking(); } catch { /* ignore */ }
  });
  es.addEventListener('agent', (ev) => { // every Bot's status rides this stream: presence and the badge in the list stay live between polls
    arm();
    try { S.agents = mergeAgent(S.agents, JSON.parse(ev.data)); } catch { return; }
    drawHome(); drawHeader(); drawWorking();
  });
  es.onerror = () => { clearTimeout(S.offTimer); S.offTimer = setTimeout(() => { S.offline = true; drawWorking(); }, 3000); reconnect(); }; // desktop waits 3 s too: a blip is not "Waiting for connection"
}

const rendered = new Map(); // row id -> [signature, element]
function drawThread(reset = false) {
  const el = $('thread');
  if (reset) { rendered.clear(); el.replaceChildren($('empty')); workKey = ''; }
  const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  const rows = toRows(S.entries, bot()?.name);
  const tone = bubbleTone(bot()?.color, S.dark); // the owner's own bubbles only; null falls back to the theme's accent-over-surface
  const seen = new Set();
  let prev = $('empty');
  for (const r of rows) {
    seen.add(r.id);
    const sig = JSON.stringify(r) + (r.type === 'user' ? JSON.stringify(tone) : '');
    let cur = rendered.get(r.id);
    if (!cur || cur[0] !== sig) {
      const node = rowEl(r, tone);
      if (cur) cur[1].replaceWith(node);
      cur = [sig, node];
      rendered.set(r.id, cur);
    }
    if (prev.nextSibling !== cur[1]) prev.after(cur[1]);
    prev = cur[1];
  }
  for (const [id, [, node]] of rendered) if (!seen.has(id)) { node.remove(); rendered.delete(id); }
  $('empty').hidden = rows.length > 0;
  $('empty').textContent = rows.length ? '' : `No messages yet. Say hi to ${bot()?.name || 'your Bot'}.`;
  drawButtons();
  drawWorking(true);
  if (near || reset) el.scrollTop = el.scrollHeight;
}

// ---- working indicator (desktop simple mode): one status line or the typing dots, last in the thread, with the Bot's mini avatar ----
const work = $('working');
let workKey = '';
function drawWorking(inThread) {
  const w = workingState({ agent: bot(), entries: S.entries, activity: S.activity, offline: S.offline, lastEvent: S.lastEvent, shownAt: S.shownAt });
  const kind = w.typing ? 'typing' : w.status ? 'status' : '';
  if (!kind) { workKey = ''; S.shownAt = 0; work.hidden = true; return; }
  const thread = $('thread'), near = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
  if (!S.shownAt) S.shownAt = Date.now(); // floor for "No update": a turn that starts long after the last entry must not open on "No update for 3h"
  const key = kind + '|' + (kind === 'status' ? w.label + '|' + w.offline : '') + '|' + w.mood + '|' + bot()?.id;
  const name = bot()?.name || 'Bot';
  if (key !== workKey) {
    workKey = key;
    const ava = h('span', { className: 'ava-mini', ariaHidden: 'true' });
    mate(ava, bot(), 24, STATUS_MOOD[w.mood] || 'working');
    work.replaceChildren(ava, kind === 'typing'
      ? h('div', { className: 'typing-bubble', role: 'status', ariaLabel: `${name} is typing` }, h('i'), h('i'), h('i'))
      // The role=status wrap stays put; the keyed inner line is new for each label so the flip replays. The clock suffix is aria-hidden: only the label and "No update" are read.
      : h('div', { className: 'status-wrap', role: 'status' }, h('div', { className: `activity-line ${w.offline ? 'status-offline' : 'shimmer'} status-flip` }, h('span', { className: 'lbl', textContent: w.label }), h('span', { className: 'sfx', ariaHidden: 'true' }))));
  }
  if (kind === 'status') {
    work.querySelector('.sfx').textContent = w.suffix;
    work.querySelector('.status-wrap').setAttribute('aria-label', `${name}: ${w.spoken}`);
  }
  work.hidden = false;
  if (thread.lastElementChild !== work) thread.append(work);
  if (near && !inThread) thread.scrollTop = thread.scrollHeight;
}
setInterval(drawWorking, CLOCK_TICK_MS); // the clock text moves in 5 s steps

const thumbs = new Map(); // attachment id -> object URL, or '' when the server has none
/** A chat attachment chip: name + kind/size, the Quick Look picture when the server has one (404 elsewhere: no picture). Opens the chat in the app. */
function chipEl(f) {
  const img = h('img', { className: 'att-thumb', alt: '', hidden: true });
  const show = (u) => { if (u) { img.src = u; img.hidden = false; } };
  if (f.office) {
    if (thumbs.has(f.id)) show(thumbs.get(f.id));
    else fetch(S.server.replace(/\/+$/, '') + '/api/thumb/attachment/' + encodeURIComponent(f.id), { headers: { Authorization: 'Bearer ' + S.deviceToken } })
      .then((res) => (res.ok ? res.blob() : null)).then((b) => { const u = b ? URL.createObjectURL(b) : ''; thumbs.set(f.id, u); show(u); }, () => {});
  }
  return h('a', { className: 'att-chip', href: chatUrl(S.botId), title: f.name }, img, h('span', { className: 'att-name', textContent: f.name }), h('span', { className: 'att-meta', textContent: f.label }));
}

const pillsEl = (r) => (r.reactions.length ? [h('div', { className: 'reactions', role: 'img', ariaLabel: `Reactions: ${r.reactions.join(' ')}` }, ...r.reactions.map((e) => h('span', { textContent: e })))] : []);

function rowEl(r, tone) {
  switch (r.type) {
    case 'user': {
      const el = h('div', { className: `msg user${r.plain ? ' plain' : ''}` });
      if (r.text) el.append(h('span', { textContent: r.text }));
      if (r.files.length) el.append(h('div', { className: 'att-chips' }, ...r.files.map(chipEl)));
      el.append(...pillsEl(r));
      if (tone) { el.style.setProperty('--bub-bg', tone.bg); el.style.setProperty('--bub-fg', tone.fg); }
      return el;
    }
    case 'agent': {
      const el = h('div', { className: `msg agent md${r.streaming ? ' streaming' : ''}` });
      if (r.plain) { el.classList.add('plain'); el.textContent = r.text; }
      else el.append(...toDom(parseMarkdown(r.text)));
      el.append(...pillsEl(r));
      return el;
    }
    case 'tool': return h('div', { className: 'note error', textContent: `Couldn't finish: ${r.text}` });
    case 'error': return h('div', { className: 'note error', role: 'alert', textContent: r.text });
    case 'approval': return approvalEl(r);
    case 'card': return h('div', { className: 'card-row' }, h('span', { className: 'card-title', textContent: r.title }), h('a', { href: chatUrl(S.botId), textContent: 'Open in Tabs' }));
  }
}

// The permission style (amber rail + tint) belongs to this card alone; its layout follows iOS ApprovalCardView.
function approvalEl(r) {
  const head = (state, cls) => h('div', { className: 'head' }, h('div', { className: 'title', textContent: r.title }), h('div', { className: 'state ' + (cls || ''), textContent: state }));
  if (!r.pending) {
    return h('details', { className: 'approval done' }, h('summary', { textContent: `${r.result || 'Resolved'}: ${r.title}` }),
      h('div', { className: 'body' }, head(r.result || 'Resolved', r.tone), r.intent ? h('div', { className: 'intent', textContent: r.intent }) : null, r.summary ? h('div', { className: 'summary', textContent: r.summary }) : null));
  }
  const err = h('div', { className: 'hint', role: 'alert' });
  const btns = r.actions.map((a) => h('button', {
    className: a.primary ? 'primary' : '', textContent: a.label, title: a.hint || '',
    onclick: async () => {
      btns.forEach((b) => (b.disabled = true));
      // The hash binds the click to the card as shown: the server answers 409 if what would run changed, 410 if it expired.
      try { await call('POST', `/api/approvals/${encodeURIComponent(r.approvalId)}/resolve`, { resolution: a.resolution, actionHash: r.actionHash }); } catch (e) { err.textContent = shortError(e.message); btns.forEach((b) => (b.disabled = false)); }
    },
  }));
  const hint = r.stale ? 'This card is out of date. Reopen it in the Tabs app.' : r.actions.length === 1 ? 'This one needs approving in the Tabs app (Touch ID or a secret).' : (r.actions.find((a) => a.hint) || {}).hint;
  return h('div', { className: 'approval pending', role: 'group', ariaLabel: 'Permission request' },
    head(APPROVAL_WAITING),
    r.intent ? h('div', { className: 'intent', textContent: r.intent }) : null,
    r.summary ? h('div', { className: 'summary', textContent: r.summary }) : null,
    r.fields.length ? h('dl', { className: 'fields' }, ...r.fields.flatMap((f) => [h('dt', { textContent: f.label }), h('dd', { textContent: f.value })])) : null,
    r.detail ? h('pre', { textContent: r.detail }) : null,
    h('div', { className: 'actions' }, ...btns),
    hint ? h('div', { className: 'hint', textContent: hint }) : null,
    err);
}

// Approvals waiting on Bots other than the open one.
async function pollApprovals() {
  try { S.pending = await call('GET', '/api/approvals'); } catch { return; }
  drawOthers();
  drawHome();
}
function drawOthers() {
  const { others } = approvalsByBot(S.pending, S.botId);
  const n = Object.values(others).reduce((a, b) => a + b, 0);
  $('others').hidden = !n;
  if (n) {
    const first = Object.keys(others)[0];
    $('others').replaceChildren(`${n} permission request${n > 1 ? 's' : ''} waiting on other Bots. `, h('button', { textContent: 'Show', onclick: () => select(first, true) }));
  }
}

// ---- composer: Send, or Stop in the same spot while a reply is being written and the box is empty (typing during a reply sends as a steer) ----
function drawButtons() {
  const has = !!$('text').value.trim(), busy = isBusy(S.entries);
  $('send').hidden = busy && !has;
  $('send').disabled = !has;
  $('halt').hidden = !(busy && !has);
}
async function sendText(text, viewing) { await call('POST', '/api/sendPrompt', { agentId: S.botId, messageId: uuid(), text, viewing: viewing ?? await offerTab() }); }
async function send() {
  const text = $('text').value.trim();
  if (!text) return;
  $('text').value = '';
  fit();
  try { await sendText(text); } catch (e) { $('text').value = text; fit(); fail(e); }
}
// The home screen's own composer: send, then show the conversation.
const fitHome = () => { $('homeText').style.height = 'auto'; $('homeText').style.height = Math.min($('homeText').scrollHeight, 132) + 'px'; $('homeSend').disabled = !$('homeText').value.trim(); };
async function homeSend() {
  const text = $('homeText').value.trim();
  if (!text || !S.botId) return;
  $('homeText').value = '';
  fitHome();
  show('chat', 'chat');
  try { await sendText(text); } catch (e) { $('text').value = text; fit(); fail(e); }
}
$('homeText').oninput = fitHome;
$('homeText').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); homeSend(); } };
$('homeSend').onclick = homeSend;
// ---- "Using this tab": the chip, and the tab offered to the Bot on send ----
let useTab = true, tabNow = null;
api.storage.local.get('useTab').then((v) => { useTab = v.useTab !== false; drawTabChip(); }, () => {});
// The active tab of this window when Chrome control is on and granted and it is an ordinary http(s) page; else null.
async function eligibleTab() {
  try {
    const granted = await api.permissions.contains(BH_CTL_PERMS);
    const { controlEnabled } = await api.storage.local.get('controlEnabled');
    if (!api.debugger || !granted || !effectiveControlEnabled(controlEnabled, granted)) return null;
    const [t] = await api.tabs.query({ active: true, currentWindow: true });
    return t && bhTabHost(t.url) ? t : null;
  } catch { return null; }
}
async function drawTabChip() {
  const t = (tabNow = await eligibleTab()), b = $('tabChip');
  b.hidden = !t;
  if (!t) return;
  b.textContent = `${useTab ? 'Using this tab' : 'Not using this tab'} · ${bhTabHost(t.url)}`;
  b.title = useTab ? 'Tabs can read and act on this tab. Click to stop.' : 'Click to let Tabs use this tab.';
  b.setAttribute('aria-pressed', String(useTab));
}
$('tabChip').onclick = () => {
  useTab = !useTab;
  api.storage.local.set({ useTab }).catch(() => {});
  if (!useTab && tabNow) ctl({ type: 'control:unoffer', tabId: tabNow.id }).catch(() => {});
  drawTabChip();
};
// Offer the tab to the service worker, and name it in the message only if that worked.
async function offerTab() {
  const t = useTab ? await eligibleTab() : null;
  if (!t) return undefined;
  try { await ctl({ type: 'control:offer', tabId: t.id }); } catch { return undefined; }
  return { kind: 'tab', id: String(t.id), url: t.url.slice(0, 2000), title: (t.title || '').slice(0, 300) };
}
for (const ev of [api.tabs.onActivated, api.tabs.onUpdated, api.storage.onChanged, api.permissions.onAdded, api.permissions.onRemoved]) ev.addListener(() => drawTabChip());
for (const ev of [api.tabs.onActivated, api.tabs.onUpdated, api.windows?.onFocusChanged]) ev?.addListener(() => refreshPage()); // the page card follows the tab you are on
// What each Bot is doing in Chrome: the service worker keeps the server's frame in session storage (web pages cannot write there).
api.storage.onChanged.addListener((c, area) => { if (area === 'session' && c.browsing) { S.frame = c.browsing.newValue || {}; drawHome(); } });
api.storage.session?.get('browsing').then((v) => { if (v?.browsing) { S.frame = v.browsing; drawHome(); } }, () => {});
const fit = () => { $('text').style.height = 'auto'; $('text').style.height = Math.min($('text').scrollHeight, 132) + 'px'; drawButtons(); };
$('text').oninput = fit;
$('text').onkeydown = (e) => {
  if (isModeKey(e) && bot()) {
    e.preventDefault();
    const next = nextMode(agentMode(bot())), sid = bot().currentSessionId || '';
    if (skipNeedsConfirm(next, skipOk, sid)) { if (!confirm('Skip permissions?\n\nThe Bot will run tools without asking in this chat except sending as you, payments, force pushes / hard resets and saved secrets. This also covers routines, heartbeats, tasks and Bot-to-Bot work, and pages in the Bot\'s browser can use your camera, microphone and location.')) return; skipOk.add(sid); }
    call('PATCH', `/api/agents/${encodeURIComponent(S.botId)}`, modePatch(next)).then(refresh).catch(fail);
    return;
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
};
$('send').onclick = send;
$('halt').onclick = () => call('POST', '/api/interrupt', { agentId: S.botId }).catch(fail);

// ---- Chrome sheet: what the popup used to do, plus the Tabs tab group ----
const inSite = (host, sites) => sites.includes(host);
const say = (t) => ($('msg').textContent = t);
const OPTIONS_HINT = 'Open options to paste a token for this server.';

const pills = document.querySelectorAll('.chromeBtn');
const sheetState = (open) => { S.sheet = open; pills.forEach((b) => b.setAttribute('aria-expanded', String(open))); };
pills.forEach((b) => (b.onclick = () => { $('sheet').showModal(); sheetState(true); drawChrome(); }));
$('sheet').onclose = () => sheetState(false);
$('sheet').onclick = (e) => { if (e.target === $('sheet')) $('sheet').close(); }; // backdrop click
$('sheetClose').onclick = () => $('sheet').close();

$('on').onchange = async () => {
  const want = $('on').checked;
  say('');
  try {
    if (!want) await ctl({ type: 'control:disable' });
    else {
      if (!(await api.permissions.request(BH_CTL_PERMS))) throw new Error('Tabs needs access to all sites to work in your tabs. Nothing was turned on.');
      const st = await ctl({ type: 'control:status' });
      if (st.local || !st.hasToken) await ctl({ type: 'control:pair' });
      else await ctl({ type: 'control:enable' });
    }
  } catch (e) {
    $('on').checked = !want;
    say(shortError(e.message));
    if (e.message === OPTIONS_HINT) $('msg').append(' ', h('a', { href: '#', textContent: 'Open options', onclick: () => api.runtime.openOptionsPage() }));
  }
  setTimeout(drawChrome, 400);
};

for (const mode of ['page', 'selection']) {
  $(mode).onclick = async () => {
    $('s').textContent = 'Sending...';
    try { $('s').textContent = (await api.runtime.sendMessage({ type: 'send', mode, note: $('note').value })).message; } catch { $('s').textContent = 'Could not send'; }
  };
}
$('opts').onclick = (e) => { e.preventDefault(); api.runtime.openOptionsPage(); };

async function drawChrome() {
  let st;
  try { st = await ctl({ type: 'control:status' }); } catch { return; }
  S.st = st;
  if (st.browsing) S.frame = st.browsing; // the poll backs up the storage event, and moves the staleness clock
  const [tone, label] = controlLabel(st);
  document.querySelectorAll('.chromeBtn .dot').forEach((d) => (d.className = 'dot ' + (tone === 'off' ? '' : tone)));
  document.querySelectorAll('.chromeLabel').forEach((l) => { l.textContent = 'Chrome · ' + label; l.title = label; });
  const [grp] = st.enabled && st.granted && api.tabGroups ? await api.tabGroups.query({ title: 'Tabs' }).catch(() => []) : [];
  S.tabCount = grp ? (await api.tabs.query({ groupId: grp.id }).catch(() => [])).length : 0;
  drawBrowse(); drawIdentity();
  if (!S.sheet) return;
  const on = st.enabled && st.granted;
  $('on').checked = on;
  $('cc').hidden = !on;
  if (!on) return;
  if (!st.connected && st.lastClose) say(label); // the full reason; the pill truncates
  $('stop').textContent = st.stopped ? 'Resume' : 'Stop';
  $('stop').onclick = async () => { await ctl({ type: 'control:stop', on: !st.stopped }); drawChrome(); };
  const [g] = api.tabGroups ? await api.tabGroups.query({ title: 'Tabs' }) : []; // absent until the owner grants Chrome control
  const tabs = g ? await api.tabs.query({ groupId: g.id }) : [];
  const rows = tabRows(tabs, st);
  $('tabs').replaceChildren(...(rows.length ? rows.map((t) => h('li', { className: t.current ? 'cur' : '' }, h('button', { title: t.host, onclick: () => { api.tabs.update(t.id, { active: true }); api.windows.update(t.windowId, { focused: true }); } },
    t.favicon ? h('img', { src: t.favicon, alt: '' }) : h('span', { className: 'ph' }),
    h('span', { className: 't', textContent: t.title }),
    t.using ? h('span', { className: 'tag', textContent: 'in use' }) : null))) : [h('li', { className: 'muted', textContent: 'No Tabs tabs open yet.' })]));
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try { host = /^https?:$/.test(new URL(tab.url).protocol) ? new URL(tab.url).hostname : ''; } catch { /* no active tab */ }
  $('allow').parentElement.hidden = !host || !st.connected || !host.includes('.') || /^[\d.]+$/.test(host); // localhost and IPs can't be trusted
  $('host').textContent = host;
  $('allow').checked = inSite(host, st.sites);
  $('allow').disabled = true; // read-only: only the owner changes sites, in the Tabs app
  $('sites').replaceChildren(...st.sites.map((s) => h('div', {}, s)), h('p', { className: 'muted', textContent: 'Change allowed sites in the Tabs app.' }));
}
api.tabs.onUpdated.addListener(() => S.sheet && drawChrome());
api.tabs.onRemoved.addListener(() => S.sheet && drawChrome());
setInterval(drawChrome, 2500); // control state lives in the service worker; poll it like the popup did
let polls = 0; // the open stream carries agent and settings frames, so the poll only backs it up (15 s); without a stream it stays 5 s
setInterval(() => { if (S.deviceToken && (S.es?.readyState !== 1 || ++polls % 3 === 0)) refresh().catch(() => {}); }, 5000); // approvals, badges and theme follow the server; errors here stay quiet

async function start() {
  banner('');
  if (!(await ensurePaired())) return;
  try { await refresh(); } catch (e) { return fail(e); }
  const bots = pickerBots(S.agents, '');
  if (!bots.length) return banner('No Bots yet. Create one in Tabs.');
  // Reopening lands on the home screen with the Bot you last had open.
  const { panelBot } = await api.storage.local.get('panelBot');
  const mine = pickerBots(S.agents, panelBot).some((b) => b.id === panelBot) ? panelBot : '';
  const id = mine || bots[0].id;
  pollApprovals();
  refreshPage();
  pick(id); // the home screen is the landing, narrow or wide; the chat is one tap away
  show('list');
}
show('list');
start();
drawChrome();
