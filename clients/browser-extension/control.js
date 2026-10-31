// Chrome control: a websocket to the Boathouse server and the commands it sends. Imported by background.js (MV3 service worker).
// Everything acts only in tabs of the "Boathouse" tab group. Input and screenshots go through chrome.debugger so events are trusted.
const GROUP = 'Boathouse';
const STOP_ERROR = 'The owner stopped Chrome control.';
let ws = null;
let backoff = 1000;
let stopped = false;
let current = null; // the group tab commands default to
let reqId = 0;
let lastCmd = 0; // when the server last sent a command (the popup shows "Controlling a tab" for a few seconds after)
const waiting = new Map(); // our requests to the server (sites), by id
const attached = new Set();

const store = (k) => chrome.storage.local.get(k);
const send = (m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m));
const oneLine = (s, n = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n); // tab titles are page-controlled: no fake lines, bounded
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function updateBadge() {
  const on = ws && ws.readyState === 1 && !stopped;
  chrome.action.setBadgeText({ text: on ? 'ON' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#f97316' });
}

// ---- connection ----
// On by default once Chrome has granted all sites (that needs a user gesture, so the first run is onboarding.html). An explicit false (popup switch off) always wins.
async function isEnabled() {
  const { controlEnabled } = await store('controlEnabled');
  return effectiveControlEnabled(controlEnabled, await chrome.permissions.contains(BH_CTL_PERMS));
}

let pairing = false;
async function connect() {
  const { serverUrl = 'http://localhost:4000', token = '', stopped: was = false } = await store(['serverUrl', 'token', 'stopped']);
  stopped = was;
  if (ws || pairing || !(await isEnabled())) return;
  if (!token) {
    // Paired by the first Allow click or by an earlier Boathouse; if Boathouse wasn't running then, keep trying on the reconnect backoff (no gesture needed for fetch).
    if (!isLocal(serverUrl)) return;
    pairing = true;
    try { await pair(); } catch (e) { if (e.status === 403) { console.warn('Boathouse refused to pair; not retrying.', bhRedact(e.message)); return; } setTimeout(connect, e.status === 429 ? 30000 : backoff); backoff = Math.min(backoff * 2, 30000); } finally { pairing = false; }
    return; // pair() stored the token; the storage listener reconnects
  }
  const sock = (ws = new WebSocket(serverUrl.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ext/chrome'));
  let ping;
  sock.onopen = () => {
    backoff = 1000;
    send({ type: 'hello', token });
    send({ type: 'state', stopped });
    ping = setInterval(() => send({ type: 'ping' }), 20000); // keeps the service worker alive
    updateBadge();
  };
  sock.onmessage = (e) => { try { onServer(JSON.parse(e.data)); } catch (err) { console.error('Boathouse control:', err); } };
  sock.onclose = (e) => {
    clearInterval(ping);
    ws = null;
    for (const w of waiting.values()) w.reject(new Error('Not connected to Boathouse.'));
    waiting.clear();
    updateBadge();
    setTimeout(connect, e.code === 4401 ? 30000 : backoff);
    backoff = Math.min(backoff * 2, 30000);
  };
  sock.onerror = () => {};
}

function ask(type, extra) {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== 1) return reject(new Error('Not connected to Boathouse.'));
    const id = 'x' + ++reqId;
    waiting.set(id, { resolve, reject });
    send({ type, id, ...extra });
  });
}

async function onServer(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return;
  if (!m.cmd) { // a reply to one of our requests
    const w = waiting.get(m.id);
    if (w) { waiting.delete(m.id); m.ok ? w.resolve(m.result) : w.reject(new Error(bhRedact(m.error))); }
    return;
  }
  try {
    if (stopped) throw new Error(STOP_ERROR);
    const bad = bhCheckCmd(m.cmd, m.args); // allowlist + field types, before anything touches a tab
    if (bad) throw new Error(bad);
    lastCmd = Date.now();
    send({ id: m.id, ok: true, result: await run(m.cmd, m.args || {}) });
  } catch (e) {
    send({ id: m.id, ok: false, error: bhRedact(e.message) });
  }
}

// ---- stop / resume ----
async function setStopped(v) {
  stopped = v;
  await chrome.storage.local.set({ stopped: v });
  if (v) {
    for (const id of attached) chrome.debugger.detach({ tabId: id }).catch(() => {});
    attached.clear();
    for (const t of await groupTabs()) mark(t.id, false);
  }
  send({ type: 'state', stopped: v });
  updateBadge();
}

// ---- tabs ----
async function groupTabs() {
  if (!chrome.tabGroups) return []; // optional permission, not granted yet
  const [g] = await chrome.tabGroups.query({ title: GROUP });
  return g ? chrome.tabs.query({ groupId: g.id }) : [];
}

async function addToGroup(tabId) {
  if (!chrome.tabGroups) throw new Error('Chrome control is not allowed yet. Turn it on in the Boathouse side panel.');
  const [g] = await chrome.tabGroups.query({ title: GROUP });
  const id = await chrome.tabs.group(g ? { tabIds: [tabId], groupId: g.id } : { tabIds: [tabId] });
  if (!g) await chrome.tabGroups.update(id, { title: GROUP, color: 'orange' });
}

async function tabFor(tabId) {
  const tabs = await groupTabs();
  const t = tabId == null ? tabs.find((x) => x.id === current) || tabs.at(-1) : tabs.find((x) => x.id === tabId);
  if (!t) throw new Error(tabId == null ? 'No Boathouse tab yet. Use navigate or tab_new first.' : `Tab ${tabId} is not in the Boathouse group.`);
  current = t.id;
  return t;
}

async function loaded(tabId) {
  for (let i = 0; i < 60; i++) {
    if ((await chrome.tabs.get(tabId)).status === 'complete') return;
    await sleep(250);
  }
}

async function open(url, tabId) {
  if (url && !/^https?:\/\//i.test(url)) throw new Error('Only http(s) URLs can be opened.');
  let t;
  if (tabId === 'new') {
    t = await chrome.tabs.create({ url: url || 'about:blank', active: true });
    await addToGroup(t.id);
  } else t = await chrome.tabs.update(tabId, { url });
  current = t.id;
  if (url) await loaded(t.id);
  return page(t.id);
}

async function page(tabId) {
  const t = await chrome.tabs.get(tabId);
  await mark(tabId, true);
  return { text: `Tab ${tabId}: "${oneLine(t.title)}" ${t.url}`, url: t.url, tabId }; // url: the server re-checks where we really landed (redirects)
}

// ---- page scripts (self-contained: they run inside the page) ----
const inPage = async (tabId, func, args = []) => (await chrome.scripting.executeScript({ target: { tabId }, func, args }))[0].result;

// The "Boathouse is using this tab" pill. Closed shadow root; only a trusted click on Stop counts.
// ponytail: the page can remove the host element; it comes back on the next command.
function pillScript(on) {
  if (window.__bhHost && !window.__bhHost.isConnected) window.__bhHost = null;
  if (!on) { if (window.__bhHost) window.__bhHost.remove(); window.__bhHost = null; return; }
  if (window.__bhHost) return;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;bottom:16px;right:16px';
  const root = host.attachShadow({ mode: 'closed' });
  const box = document.createElement('div');
  box.style.cssText = 'font:13px system-ui;background:#f97316;color:#fff;padding:6px 10px;border-radius:999px;box-shadow:0 2px 8px #0005';
  const btn = document.createElement('button');
  btn.textContent = 'Stop';
  btn.style.cssText = 'margin-left:6px;border:0;border-radius:999px;padding:2px 8px;cursor:pointer;font:inherit';
  btn.addEventListener('click', (e) => { if (e.isTrusted) chrome.runtime.sendMessage({ type: 'stop' }); });
  box.append('Boathouse is using this tab · ', btn);
  root.append(box);
  document.documentElement.append(host);
  window.__bhHost = host;
}
const mark = (tabId, on) => inPage(tabId, pillScript, [on]).catch(() => {});

function readPageScript() {
  const SEL = 'a[href],button,input,select,textarea,[role],[contenteditable=""],[contenteditable="true"],[onclick]';
  const ROLE = { a: 'link', button: 'button', select: 'select', textarea: 'textbox' };
  const one = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const visible = (el) => {
    if (el.closest('[aria-hidden="true"]')) return false; // a common hiding place for text aimed at the model
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0;
  };
  document.querySelectorAll('[data-boathouse-ref]').forEach((e) => e.removeAttribute('data-boathouse-ref'));
  const lines = [one(document.title, 200), location.href];
  let n = 0;
  for (const el of document.querySelectorAll(SEL)) {
    if (!visible(el)) continue;
    if (n >= 300) { lines.push('... more elements below; scroll, or use find'); break; }
    const tag = el.tagName.toLowerCase();
    const type = el.type || '';
    const role = el.getAttribute('role') || (tag === 'input' ? (['button', 'submit', 'reset'].includes(type) ? 'button' : type === 'checkbox' || type === 'radio' ? type : type === 'password' ? 'password' : 'textbox') : ROLE[tag] || 'element');
    const name = one(el.getAttribute('aria-label') || el.innerText || el.placeholder || el.title || el.alt || (['button', 'submit'].includes(type) ? el.value : ''), 80);
    let extra = '';
    if (tag === 'a') extra = ' -> ' + one(el.getAttribute('href'), 60);
    else if ((tag === 'input' || tag === 'textarea') && type !== 'password' && el.value && !['button', 'submit', 'checkbox', 'radio'].includes(type)) extra = ` value "${one(el.value, 40)}"`;
    else if (type === 'checkbox' || type === 'radio') extra = el.checked ? ' (checked)' : '';
    const ref = String(++n);
    el.setAttribute('data-boathouse-ref', ref);
    lines.push(`[${ref}] ${role} "${name}"${extra}`);
  }
  return lines.join('\n');
}

function getTextScript() {
  const el = document.querySelector('main, article, [role="main"]') || document.body;
  return `${document.title}\n${location.href}\n${(el.innerText || '').trim().slice(0, 50000)}`; // innerText leaves out hidden elements
}

// Where an action lands: the element's center (scrolled into view), or the page as it is. Never returns password values.
function targetScript(ref, coordinate, measure) {
  let el = null;
  if (ref) el = document.querySelector(`[data-boathouse-ref="${CSS.escape(ref)}"]`);
  else if (coordinate) el = document.elementFromPoint(coordinate[0], coordinate[1]);
  else el = document.activeElement;
  if (measure) {
    if (!el) return { error: `No element [${ref}]. Run read_page again.` };
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  }
  const t = el && el !== document.body && el !== document.documentElement ? el : null;
  const text = t ? [t.type, t.getAttribute('aria-label'), t.innerText, t.title, t.placeholder, ['button', 'submit'].includes(t.type) ? t.value : ''].join(' ').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
  return { url: location.href, target: t ? { text, type: t.type || t.tagName.toLowerCase(), isPassword: t.type === 'password' } : undefined };
}

const focusScript = (ref) => {
  const el = document.querySelector(`[data-boathouse-ref="${CSS.escape(ref)}"]`);
  if (!el) return false;
  el.scrollIntoView({ block: 'center' });
  el.focus();
  return true;
};
const viewScript = () => ({ w: innerWidth, h: innerHeight });

// ---- input and screenshots (CDP) ----
async function cdp(tabId, method, params) {
  if (!chrome.debugger) throw new Error('Chrome control is not allowed yet. Turn it on in the Boathouse side panel.');
  if (!attached.has(tabId)) {
    try { await chrome.debugger.attach({ tabId }, '1.3'); } catch (e) { if (!/already attached/i.test(e.message)) throw e; }
    attached.add(tabId);
  }
  return chrome.debugger.sendCommand({ tabId }, method, params);
}
// debugger is an optional permission: register once it exists (at load if already granted, else from permissions.onAdded).
let detachWatched = false;
function watchDetach() {
  if (detachWatched || !chrome.debugger) return;
  detachWatched = true;
  chrome.debugger.onDetach.addListener((src) => attached.delete(src.tabId));
}
watchDetach();

const KEYS = { Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40], Home: [36], End: [35], PageUp: [33], PageDown: [34], Space: [32, ' '] };
const COMMANDS = { a: 'selectAll', c: 'copy', v: 'paste', x: 'cut' };

async function pressKey(tabId, spec) {
  const parts = spec.split('+');
  const name = parts.pop();
  const mods = parts.map((p) => p.toLowerCase());
  const modifiers = (mods.includes('alt') ? 1 : 0) | (mods.includes('ctrl') || mods.includes('control') ? 2 : 0) | (mods.includes('meta') || mods.includes('cmd') ? 4 : 0) | (mods.includes('shift') ? 8 : 0);
  const k = Object.keys(KEYS).find((x) => x.toLowerCase() === name.toLowerCase());
  const base = k ? { key: k === 'Space' ? ' ' : k, code: k, windowsVirtualKeyCode: KEYS[k][0], text: KEYS[k][1] } : { key: name, code: /^[a-z]$/i.test(name) ? 'Key' + name.toUpperCase() : name, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0), text: modifiers & 6 ? undefined : name };
  const commands = modifiers & 6 && COMMANDS[name.toLowerCase()] ? [COMMANDS[name.toLowerCase()]] : undefined;
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: base.text ? 'keyDown' : 'rawKeyDown', modifiers, ...base, commands });
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', modifiers, key: base.key, code: base.code, windowsVirtualKeyCode: base.windowsVirtualKeyCode });
}

async function pointAt(tabId, a) {
  if (a.ref) {
    const r = await inPage(tabId, targetScript, [a.ref, null, true]);
    if (r.error) throw new Error(bhRedact(r.error));
    return r;
  }
  if (Array.isArray(a.coordinate)) return { x: a.coordinate[0], y: a.coordinate[1] };
  throw new Error('Give a ref or a coordinate.');
}

// ---- commands ----
async function run(cmd, a) {
  switch (cmd) {
    case 'confirm': return confirmWithOwner(a);
    case 'navigate': {
      const tabs = await groupTabs();
      const id = a.tabId ?? (tabs.find((x) => x.id === current) || tabs.at(-1))?.id;
      return open(a.url, id == null ? 'new' : id);
    }
    case 'tab_new': return open(a.url, 'new');
    case 'tabs_list': {
      const tabs = await groupTabs();
      return { text: tabs.length ? tabs.map((t) => `[${t.id}] "${oneLine(t.title)}" ${t.url}${t.id === current ? ' (current)' : ''}`).join('\n') : 'No tabs in the Boathouse group yet.' };
    }
    case 'tab_close': {
      const t = await tabFor(a.tabId);
      attached.delete(t.id);
      await chrome.tabs.remove(t.id);
      return { text: `Closed tab ${t.id}.` };
    }
    case 'tab_switch': {
      const t = await tabFor(a.tabId);
      await chrome.tabs.update(t.id, { active: true });
      return page(t.id);
    }
  }
  const t = await tabFor(a.tabId);
  await mark(t.id, true);
  switch (cmd) {
    case 'info': return inPage(t.id, targetScript, [a.ref ?? null, a.coordinate ?? null, false]); // undefined args are unserializable
    case 'read_page': return { text: await inPage(t.id, readPageScript) };
    case 'get_text': return { text: await inPage(t.id, getTextScript) };
    case 'screenshot': {
      const v = (await cdp(t.id, 'Page.getLayoutMetrics')).cssVisualViewport;
      const r = await cdp(t.id, 'Page.captureScreenshot', { format: 'jpeg', quality: 60, clip: { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight, scale: 1 } });
      return { text: `Screenshot attached (${Math.round(v.clientWidth)}x${Math.round(v.clientHeight)}). Coordinates are viewport pixels.`, jpegBase64: r.data };
    }
    case 'click': {
      const { x, y } = await pointAt(t.id, a);
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp(t.id, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
      await sleep(400);
      const p = await page(t.id);
      return { ...p, text: 'Clicked. ' + p.text };
    }
    case 'type': {
      if (a.ref && !(await inPage(t.id, focusScript, [a.ref]))) throw new Error(`No element [${a.ref}]. Run read_page again.`);
      await cdp(t.id, 'Input.insertText', { text: String(a.text ?? '') });
      return { text: 'Typed.' };
    }
    case 'key': {
      await pressKey(t.id, String(a.keys || ''));
      await sleep(200);
      return { ...(await page(t.id)), text: 'Pressed ' + a.keys + '.' };
    }
    case 'scroll': {
      const v = await inPage(t.id, viewScript);
      const at = a.ref || a.coordinate ? await pointAt(t.id, a) : { x: v.w / 2, y: v.h / 2 };
      const d = (a.direction || 'down'), n = (Number(a.amount) || 1) * 0.8;
      await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: d === 'left' ? -n * v.w : d === 'right' ? n * v.w : 0, deltaY: d === 'up' ? -n * v.h : d === 'down' ? n * v.h : 0 });
      await sleep(300);
      return { text: 'Scrolled ' + d + '.' };
    }
    default: throw new Error('Unknown command ' + cmd);
  }
}

// ---- asking the owner (MCP calls have no card in Boathouse): our own popup window, never an in-page dialog ----
async function confirmWithOwner(a) {
  const id = crypto.randomUUID();
  const base = chrome.runtime.getURL('approve.html');
  const q = new URLSearchParams({ id, text: oneLine(a.text, 500), site: oneLine(a.site, 255), offer: a.offerAllowSite ? '1' : '0' });
  const win = await chrome.windows.create({ url: `${base}?${q}`, type: 'popup', width: 440, height: 300, focused: true });
  return new Promise((resolve) => {
    const finish = (r) => {
      clearTimeout(timer);
      chrome.runtime.onMessage.removeListener(onMsg);
      chrome.windows.onRemoved.removeListener(onGone);
      chrome.windows.remove(win.id).catch(() => {});
      resolve(r);
    };
    const onMsg = (m, sender) => { if (m && typeof m === 'object' && m.type === 'approve' && m.id === id && (sender.url || '').startsWith(base)) finish({ ok: !!m.ok, allowSite: !!m.allowSite }); };
    const onGone = (wid) => { if (wid === win.id) finish({ ok: false }); };
    const timer = setTimeout(() => finish({ ok: false }), 60000);
    chrome.runtime.onMessage.addListener(onMsg);
    chrome.windows.onRemoved.addListener(onGone);
  });
}

// ---- on / off ----
const LOCAL = 'http://localhost:4000';
const isLocal = (url) => { try { const u = new URL(url); return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'); } catch { return false; } };

// One-step pairing with a Boathouse on this Mac. Done here (not in the popup) so the request carries our chrome-extension:// Origin, which the server checks.
// panelOnly (the side panel's re-pair for an older install): mint just the chat device, leave the control token, switch and Stop state alone.
async function pair(panelOnly = false) {
  const { serverUrl = LOCAL } = await store('serverUrl');
  if (!isLocal(serverUrl)) throw new Error('Open options to paste a token for this server.');
  // A random id per Chrome profile, kept in this profile's storage: two profiles pairing with one Boathouse don't replace each other.
  let { deviceId } = await store('deviceId');
  if (!deviceId) { deviceId = crypto.randomUUID(); await chrome.storage.local.set({ deviceId }); }
  let res;
  try { res = await fetch(serverUrl.replace(/\/+$/, '') + '/api/chromectl/pair?device=' + deviceId + (panelOnly ? '&panel=1' : ''), { method: 'POST' }); } catch { throw new Error("Boathouse isn't running. Open the Boathouse app and try again."); }
  const revoked = res.status === 403 && panelOnly && (await res.json().catch(() => ({}))).error?.startsWith('Revoked');
  if (!res.ok) throw Object.assign(new Error(revoked ? 'Revoked in Boathouse Settings > Devices. Turn Your Chrome on in the extension to pair again.' : res.status === 403 ? 'This Boathouse refused to pair. Open options and paste a token.' : 'Pairing failed (' + res.status + ').'), { status: res.status });
  const { token, deviceToken } = await res.json();
  // deviceToken authenticates the side panel's chat calls (a Settings > Devices row, revocable there).
  if (panelOnly) await chrome.storage.local.set({ deviceToken });
  else await chrome.storage.local.set({ token, deviceToken, controlEnabled: true, stopped: false });
  return 'ok';
}

// Off: same cleanup as Stop (detach the debugger, remove the pill), then drop the socket so the badge clears.
async function disable() {
  await chrome.storage.local.set({ controlEnabled: false });
  for (const id of attached) chrome.debugger.detach({ tabId: id }).catch(() => {});
  attached.clear();
  for (const t of await groupTabs()) mark(t.id, false);
  if (ws) ws.close();
  updateBadge();
}

// ---- popup / pill messages ----
function controlMessage(msg) { // msg and sender are already vetted by bhCheckMessage in background.js
  if (msg.type === 'stop') return setStopped(true).then(() => 'stopped');
  if (!/^control:/.test(msg.type)) return undefined;
  return (async () => {
    if (msg.type === 'control:status') {
      const controlEnabled = await isEnabled();
      const connected = !!ws && ws.readyState === 1;
      const { serverUrl = LOCAL, token = '' } = await store(['serverUrl', 'token']);
      return { enabled: controlEnabled, connected, stopped, controlling: connected && !stopped && (attached.size > 0 || Date.now() - lastCmd < 5000), hasToken: !!token, current, local: isLocal(serverUrl), sites: connected ? await ask('sites:get') : [] };
    }
    if (msg.type === 'control:pair') return pair();
    if (msg.type === 'control:pair-panel') return pair(true);
    if (msg.type === 'control:enable') { await chrome.storage.local.set({ controlEnabled: true }); return 'ok'; }
    if (msg.type === 'control:disable') { await disable(); return 'ok'; }
    if (msg.type === 'control:stop') { await setStopped(!!msg.on); return 'ok'; }
    if (msg.type === 'control:sites') return ask('sites:set', { sites: msg.sites });
    throw new Error('unknown control message');
  })();
}

chrome.storage.onChanged.addListener((c) => { if (c.controlEnabled || c.token || c.serverUrl) { if (ws) ws.close(); else connect(); } });
chrome.tabs.onUpdated.addListener(async (id, info) => { if (info.status === 'complete' && ws && !stopped && (await groupTabs()).some((t) => t.id === id)) mark(id, true); });
chrome.runtime.onStartup.addListener(connect);
chrome.permissions.onAdded.addListener(() => { watchDetach(); connect(); });
chrome.permissions.onRemoved.addListener(() => { if (ws) ws.close(); }); // reconnect re-checks isEnabled, so revoking access ends control
connect();
