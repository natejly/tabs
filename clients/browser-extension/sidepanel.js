// Boathouse chat in Chrome's side panel. Talks to the same server transcript and Bot ids as desktop and iOS, so threads match everywhere.
// Auth is a device token (Settings > Devices > "Chrome side panel") minted by the local, Origin-checked pairing in control.js.
import { parseMarkdown } from './markdown.js';
import { agentMark, approvalsByBot, bubbleTone, controlLabel, eventsUrl, isBusy, maxUpdatedSeq, mergeAll, mergeEntry, pickerBots, STALL_MS, tabRows, toRows, uuid } from './panel-core.js';

const api = typeof browser !== 'undefined' ? browser : chrome;
const $ = (id) => document.getElementById(id);
const LOCAL = 'http://localhost:4000';
const isLocal = (url) => { try { const u = new URL(url); return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'); } catch { return false; } };
const h = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids.filter((k) => k != null)); return el; }; // textContent only: model text is never HTML
const ATTRS = new Set(['href', 'target', 'rel', 'class']); // the only attributes markdown.js may set
const toDom = (nodes) => nodes.map((n) => { if (typeof n === 'string') return document.createTextNode(n); const [tag, attrs, ...kids] = n, el = document.createElement(tag); for (const k in attrs) if (ATTRS.has(k)) el.setAttribute(k, attrs[k]); el.append(...toDom(kids)); return el; });

const S = { server: LOCAL, deviceToken: '', agents: [], botId: '', entries: [], es: null, retry: 0, pending: [], sheet: false, st: null };

// ---- server calls ----
class AuthError extends Error {}
async function call(method, path, body) {
  const res = await fetch(S.server.replace(/\/+$/, '') + path, { method, headers: { Authorization: 'Bearer ' + S.deviceToken, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) throw new AuthError('unauthorized');
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))).error) || 'Server said ' + res.status);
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
    banner('Chat in the side panel works with Boathouse on this Mac. For a remote Boathouse, use the Boathouse app; the extension can still send pages (see options).', { action: ['Open options', () => api.runtime.openOptionsPage()] });
    return false;
  }
  try {
    await ctl({ type: 'control:pair-panel' }); // older installs have a control token but no chat device
    S.deviceToken = (await api.storage.local.get('deviceToken')).deviceToken || '';
    return !!S.deviceToken;
  } catch (e) {
    banner(e.message, { bad: true, action: ['Retry', start] });
    return false;
  }
}

// ---- Bots ----
async function loadAgents() {
  S.agents = await call('GET', '/api/agents');
  const { panelBot } = await api.storage.local.get('panelBot');
  const bots = pickerBots(S.agents, S.botId || panelBot);
  if (!bots.length) return;
  if (!bots.some((b) => b.id === S.botId)) S.botId = bots.some((b) => b.id === panelBot) ? panelBot : bots[0].id;
  drawPicker();
}

function drawPicker() {
  const { others } = approvalsByBot(S.pending, S.botId);
  $('bot').replaceChildren(...pickerBots(S.agents, S.botId).map((a) => h('option', { value: a.id, selected: a.id === S.botId, textContent: (agentMark(a) ? agentMark(a) + ' ' : '') + a.name + (others[a.id] ? ` (${others[a.id]} waiting)` : '') })));
  const a = S.agents.find((x) => x.id === S.botId);
  $('avatar').textContent = agentMark(a);
  $('avatar').style.background = a?.color && /^#[0-9a-f]{3,8}$/i.test(a.color) ? a.color + '33' : '';
}

$('bot').onchange = () => { S.botId = $('bot').value; api.storage.local.set({ panelBot: S.botId }); openChat(); };

// ---- thread ----
async function openChat() {
  S.entries = [];
  drawPicker();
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
    // Revoked in Settings > Devices (or the server was reset): mint a new chat device and carry on.
    S.deviceToken = '';
    api.storage.local.remove('deviceToken').then(() => (S.retry++ < 2 ? start() : banner('Boathouse refused this Chrome. Re-pair from Settings > Devices, then reopen the panel.', { bad: true, action: ['Retry', () => { S.retry = 0; start(); }] })));
  } else banner(isLocal(S.server) ? "Can't reach Boathouse. Is the app running?" : e.message, { bad: true, action: ['Retry', start] });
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
    S.esTimer = setTimeout(() => botId === S.botId && call('GET', '/api/agents').then(connectEvents, fail), Math.min(1000 * 2 ** S.retry++, 15000));
  };
  // A socket that went dead across sleep never fires onerror; the server pings every 15s, so silence for 3 pings means reconnect.
  const arm = () => { clearTimeout(S.esWatch); S.esWatch = setTimeout(reconnect, STALL_MS); };
  es.onopen = () => { S.retry = 0; arm(); };
  es.addEventListener('ping', arm);
  es.addEventListener('entry', (ev) => {
    arm();
    if (botId !== S.botId) return;
    try { S.entries = mergeEntry(S.entries, JSON.parse(ev.data)); } catch { return; }
    drawThread();
    pollApprovals();
  });
  es.onerror = reconnect;
}

const rendered = new Map(); // row id -> [signature, element]
function drawThread(reset = false) {
  const el = $('thread');
  if (reset) { rendered.clear(); el.replaceChildren($('empty')); }
  const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  const rows = toRows(S.entries);
  const seen = new Set();
  let prev = $('empty');
  for (const r of rows) {
    seen.add(r.id);
    const sig = JSON.stringify(r);
    let cur = rendered.get(r.id);
    if (!cur || cur[0] !== sig) {
      const node = rowEl(r);
      if (cur) cur[1].replaceWith(node);
      cur = [sig, node];
      rendered.set(r.id, cur);
    }
    if (prev.nextSibling !== cur[1]) prev.after(cur[1]);
    prev = cur[1];
  }
  for (const [id, [, node]] of rendered) if (!seen.has(id)) { node.remove(); rendered.delete(id); }
  const bot = S.agents.find((a) => a.id === S.botId);
  $('empty').hidden = rows.length > 0;
  $('empty').textContent = rows.length ? '' : `No messages yet. Say hi to ${bot?.name || 'your Bot'}.`;
  const busy = isBusy(S.entries);
  $('halt').hidden = !busy;
  if (near || reset) el.scrollTop = el.scrollHeight;
}

// User bubbles take the open Bot's color (same toning as desktop/iOS); drawThread(true) on a Bot switch rebuilds them.
function tint(el) {
  const c = S.agents.find((a) => a.id === S.botId)?.color, [l, d] = [bubbleTone(c, false), bubbleTone(c, true)];
  if (l && d) { el.classList.add('tinted'); for (const [k, v] of [['bg-l', l.bg], ['fg-l', l.fg], ['bg-d', d.bg], ['fg-d', d.fg]]) el.style.setProperty('--ub-' + k, v); }
  return el;
}

function rowEl(r) {
  switch (r.type) {
    case 'user': return tint(h('div', { className: 'msg user', textContent: r.text }));
    case 'agent': return h('div', { className: 'msg agent md' + (r.streaming ? ' streaming' : '') }, ...toDom(parseMarkdown(r.text)));
    case 'status': return h('div', { className: 'note', textContent: r.text });
    case 'tool': return h('div', { className: 'note', textContent: (r.running ? '… ' : '') + r.text });
    case 'error': return h('div', { className: 'note error', role: 'alert', textContent: r.text });
    case 'approval': return approvalEl(r);
  }
}

// The permission style (amber rail + tint) belongs to this card alone.
function approvalEl(r) {
  if (!r.pending) return h('div', { className: 'approval done', textContent: `${r.result || 'Resolved'}: ${r.title}` });
  const err = h('div', { className: 'hint', role: 'alert' });
  const btns = r.actions.map((a) => h('button', {
    className: a.primary ? 'primary' : '', textContent: a.label, title: a.hint || '',
    onclick: async () => {
      btns.forEach((b) => (b.disabled = true));
      try { await call('POST', `/api/approvals/${encodeURIComponent(r.approvalId)}/resolve`, { resolution: a.resolution }); } catch (e) { err.textContent = e.message; btns.forEach((b) => (b.disabled = false)); }
    },
  }));
  const hint = r.actions.length === 1 ? 'This one needs approving in the Boathouse app (Touch ID or a secret).' : (r.actions.find((a) => a.hint) || {}).hint;
  return h('div', { className: 'approval pending', role: 'group', ariaLabel: 'Permission request' },
    h('div', { className: 'title', textContent: r.title }),
    r.intent ? h('div', { className: 'intent', textContent: r.intent }) : null,
    r.summary ? h('div', { textContent: r.summary }) : null,
    r.detail && r.detail !== r.summary ? h('pre', { textContent: r.detail }) : null,
    h('div', { className: 'actions' }, ...btns),
    hint ? h('div', { className: 'hint', textContent: hint }) : null,
    err);
}

// Approvals waiting on Bots other than the open one.
async function pollApprovals() {
  try { S.pending = await call('GET', '/api/approvals'); } catch { return; }
  const { others } = approvalsByBot(S.pending, S.botId);
  const n = Object.values(others).reduce((a, b) => a + b, 0);
  $('others').hidden = !n;
  if (n) {
    const first = Object.keys(others)[0];
    $('others').replaceChildren(`${n} permission request${n > 1 ? 's' : ''} waiting on other Bots. `, h('button', { textContent: 'Show', onclick: () => { S.botId = first; api.storage.local.set({ panelBot: first }); openChat(); } }));
  }
  drawPicker();
}

// ---- composer ----
async function send() {
  const text = $('text').value.trim();
  if (!text) return;
  $('text').value = '';
  fit();
  try { await call('POST', '/api/sendPrompt', { agentId: S.botId, messageId: uuid(), text }); } catch (e) { $('text').value = text; fit(); fail(e); }
}
const fit = () => { $('text').style.height = 'auto'; $('text').style.height = Math.min($('text').scrollHeight, 120) + 'px'; };
$('text').oninput = fit;
$('text').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
$('send').onclick = send;
$('halt').onclick = () => call('POST', '/api/interrupt', { agentId: S.botId }).catch(fail);

// ---- Chrome sheet: what the popup used to do, plus the Boathouse tab group ----
const inSite = (host, sites) => sites.some((s) => host === s || host.endsWith('.' + s));
const say = (t) => ($('msg').textContent = t);
const OPTIONS_HINT = 'Open options to paste a token for this server.';

$('chromeBtn').onclick = () => { S.sheet = !S.sheet; $('sheet').hidden = !S.sheet; $('chromeBtn').setAttribute('aria-expanded', String(S.sheet)); drawChrome(); };

$('on').onchange = async () => {
  const want = $('on').checked;
  say('');
  try {
    if (!want) await ctl({ type: 'control:disable' });
    else {
      if (!(await api.permissions.request({ origins: ['<all_urls>'] }))) throw new Error('Boathouse needs access to all sites to work in your tabs. Nothing was turned on.');
      const st = await ctl({ type: 'control:status' });
      if (st.local || !st.hasToken) await ctl({ type: 'control:pair' });
      else await ctl({ type: 'control:enable' });
    }
  } catch (e) {
    $('on').checked = !want;
    say(e.message);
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
  const [tone, label] = controlLabel(st);
  $('dot').className = 'dot ' + (tone === 'off' ? '' : tone);
  $('chromeLabel').textContent = 'Chrome · ' + label;
  if (!S.sheet) return;
  $('on').checked = st.enabled;
  $('cc').hidden = !st.enabled;
  if (!st.enabled) return;
  $('stop').textContent = st.stopped ? 'Resume' : 'Stop';
  $('stop').onclick = async () => { await ctl({ type: 'control:stop', on: !st.stopped }); drawChrome(); };
  const [g] = await api.tabGroups.query({ title: 'Boathouse' });
  const tabs = g ? await api.tabs.query({ groupId: g.id }) : [];
  const rows = tabRows(tabs, st);
  $('tabs').replaceChildren(...(rows.length ? rows.map((t) => h('li', { className: t.current ? 'cur' : '' }, h('button', { title: t.host, onclick: () => { api.tabs.update(t.id, { active: true }); api.windows.update(t.windowId, { focused: true }); } },
    t.favicon ? h('img', { src: t.favicon, alt: '' }) : h('span', { className: 'ph' }),
    h('span', { className: 't', textContent: t.title }),
    t.using ? h('span', { className: 'tag', textContent: 'in use' }) : null))) : [h('li', { className: 'muted', textContent: 'No Boathouse tabs open yet.' })]));
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  let host = '';
  try { host = /^https?:$/.test(new URL(tab.url).protocol) ? new URL(tab.url).hostname : ''; } catch { /* no active tab */ }
  $('allow').parentElement.hidden = !host || !st.connected || !host.includes('.') || /^[\d.]+$/.test(host); // localhost and IPs can't be trusted
  $('host').textContent = host;
  $('allow').checked = inSite(host, st.sites);
  const save = async (sites) => { await ctl({ type: 'control:sites', sites }); drawChrome(); };
  $('allow').onchange = () => save($('allow').checked ? [...st.sites, host] : st.sites.filter((s) => !(host === s || host.endsWith('.' + s))));
  $('sites').replaceChildren(...st.sites.map((s) => h('div', {}, s, h('button', { textContent: '×', title: 'Remove ' + s, ariaLabel: 'Remove ' + s, onclick: () => save(st.sites.filter((v) => v !== s)) }))));
}
api.tabs.onUpdated.addListener(() => S.sheet && drawChrome());
api.tabs.onRemoved.addListener(() => S.sheet && drawChrome());
setInterval(drawChrome, 2500); // control state lives in the service worker; poll it like the popup did
setInterval(pollApprovals, 5000);

async function start() {
  banner('');
  if (!(await ensurePaired())) return;
  try { await loadAgents(); } catch (e) { return fail(e); }
  if (!S.botId) return banner('No Bots yet. Create one in Boathouse.');
  pollApprovals();
  openChat();
}
start();
drawChrome();
