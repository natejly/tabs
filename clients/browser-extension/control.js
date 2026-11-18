// Chrome control: a websocket to the Boathouse server and the commands it sends. Imported by background.js (MV3 service worker).
// Everything acts only in tabs of the "Boathouse" tab group. Input and screenshots go through chrome.debugger so events are trusted.
const GROUP = 'Boathouse';
const STOP_ERROR = 'The owner stopped Chrome control.';
let ws = null;
let backoff = 1000;
let stopped = false;
// debugger is a required permission (Chrome forbids it as optional), so chrome.debugger existing is not consent: contains() on the optional grants is. The API can also be absent (inactive) while contains() says true, so check both.
const hasControl = async () => !!chrome.debugger && (await chrome.permissions.contains(BH_CTL_PERMS));
let granted = null; // last known debugger/all-sites grant; null until checked, never assumed true
let current = null; // the group tab commands default to
let reqId = 0;
let lastCmd = 0; // when the server last sent a command (the popup shows "Controlling a tab" for a few seconds after)
const waiting = new Map(); // our requests to the server (sites), by id
const attached = new Set();
const offers = new Map(); // tabId -> offeredAt: the owner's chat tab, offered from the side panel; in memory only (each send re-offers)

const store = (k) => chrome.storage.local.get(k);
const send = (s, m) => s && s.readyState === 1 && s.send(JSON.stringify(m));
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

let connecting = false; // set synchronously: connect() is called from several places in the same tick
let retry = null; // the one reconnect timer
let repaired = false; // one automatic re-pair per chain of 4401 closes
const later = (ms) => { clearTimeout(retry); retry = setTimeout(connect, ms); };
async function connect() {
  if (ws || connecting) return;
  connecting = true;
  try {
    const { serverUrl = 'http://localhost:4000', token = '', stopped: was = false } = await store(['serverUrl', 'token', 'stopped']);
    stopped = was;
    const on = await isEnabled();
    if (!on) chrome.alarms?.clear('bh-reconnect');
    if (ws || !on) return;
    chrome.alarms?.create('bh-reconnect', { periodInMinutes: 0.5 }); // wakes a suspended service worker to reconnect (timers die with it)
    if (!token) {
      // Paired by the first Allow click or by an earlier Boathouse; if Boathouse wasn't running then, keep trying on the reconnect backoff (no gesture needed for fetch).
      if (!isLocal(serverUrl)) return;
      try { await pair(); later(0); } catch (e) { if (e.status === 403) { console.warn('Boathouse refused to pair; not retrying.', bhRedact(e.message)); return; } later(e.status === 429 ? 30000 : backoff); backoff = Math.min(backoff * 2, 30000); }
      return; // pair() stored the token
    }
    granted = await hasControl(); // before the socket: onopen must reach hello synchronously
    const sock = (ws = new WebSocket(serverUrl.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ext/chrome'));
    let ping;
    sock.onopen = () => {
      if (ws !== sock) return sock.close();
      backoff = 1000;
      send(sock, { type: 'hello', token, granted, browsing: true }); // browsing: push me what each Bot is doing (older servers ignore it)
      send(sock, { type: 'state', stopped });
      ping = setInterval(() => send(sock, { type: 'ping' }), 20000); // keeps the service worker alive
      chrome.storage.local.remove('lastClose');
      updateBadge();
    };
    sock.onmessage = (e) => { if (ws !== sock) return; try { onServer(sock, JSON.parse(e.data)); } catch (err) { console.error('Boathouse control:', err); } };
    sock.onclose = async (e) => {
      clearInterval(ping);
      if (ws !== sock) return; // a replaced socket must not take down the live one
      ws = null;
      for (const w of waiting.values()) w.reject(new Error('Not connected to Boathouse.'));
      waiting.clear();
      updateBadge();
      unmarkAll().catch(() => {}); // no connection, no agent in the tab: the pill's Stop would have nothing to stop
      await chrome.storage.local.set({ lastClose: { code: e.code, reason: oneLine(e.reason, 120), at: Date.now() } });
      if (e.code === 4401) { // the server rejected our token: never retry the same one
        const { serverUrl: u = LOCAL } = await store('serverUrl');
        if (!isLocal(u) || repaired) return;
        repaired = true;
        connecting = true; // the token removal below must not start a second connect
        try { await chrome.storage.local.remove('token'); await pair(); later(0); } catch { later(30000); } finally { connecting = false; }
        return;
      }
      repaired = false;
      // 4002: another browser holds the connection. No immediate retry here; the alarm retries once lastClose is older than 45 s, and
      // explicit triggers (enable/token/server change, startup, permission change) reconnect sooner. Legacy 4000 'replaced' is an ordinary reconnect.
      if (e.code === 4002) return;
      later(backoff);
      backoff = Math.min(backoff * 2, 30000);
    };
    sock.onerror = () => {};
  } finally { connecting = false; }
}

function ask(type, extra) {
  return new Promise((resolve, reject) => {
    if (!ws || ws.readyState !== 1) return reject(new Error('Not connected to Boathouse.'));
    const id = 'x' + ++reqId;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error('Boathouse did not answer.')); }, 10000);
    waiting.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    send(ws, { type, id, ...extra });
  });
}

async function onServer(sock, m) {
  if (!m || typeof m !== 'object' || Array.isArray(m)) return;
  if (m.type === 'browsing' && !m.cmd) { setBrowsing(m.bots); return; }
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
    clearTimeout(idle);
    idle = setTimeout(unmarkAll, PILL_IDLE_MS); // a run that has gone quiet leaves no pill behind
    send(sock, { id: m.id, ok: true, result: await run(m.cmd, m.args || {}) });
  } catch (e) {
    send(sock, { id: m.id, ok: false, error: bhRedact(e.message) });
  }
}

// ---- what each Bot is doing in Chrome (server frame -> session storage -> the side panel) ----
let browsing = {};
function setBrowsing(bots) {
  browsing = bhCleanBrowsing(bots); // text is data: bounded, closed set of states
  chrome.storage.session?.set({ browsing }).catch(() => {}); // the panel listens to storage.onChanged; web pages cannot write session storage
}

// ---- stop / resume ----
async function setStopped(v) {
  stopped = v;
  await chrome.storage.local.set({ stopped: v });
  if (v) {
    offers.clear();
    detachAll();
    for (const t of await groupTabs()) mark(t.id, false);
  }
  send(ws, { type: 'state', stopped: v });
  updateBadge();
}

// ---- tabs ----
// Every group titled Boathouse, in any window (one per window at most: addToGroup never moves a tab across windows).
async function groupTabs() {
  if (!chrome.tabGroups) return []; // optional permission, not granted yet
  const groups = await chrome.tabGroups.query({ title: GROUP });
  return (await Promise.all(groups.map((g) => chrome.tabs.query({ groupId: g.id })))).flat();
}

// "not allowed yet" must stay: the server's isEnvError matches it to stop retries.
const INACTIVE = `Chrome control is not allowed yet: Chrome's debugger access is inactive, so click, type, scroll and screenshot can't run, though reading pages still works. Ask the owner to turn "Let Boathouse use Chrome" off and on in the Boathouse side panel (or reload the extension); don't retry.`;
// The server only fails fast on granted === false, and we report granted just at hello/onAdded, so tell it when an API turns out absent.
function inactive() {
  if (granted !== false) { granted = false; send(ws, { type: 'state', stopped, granted }); }
  return new Error(INACTIVE);
}

async function addToGroup(tabId) {
  if (!chrome.tabGroups) throw inactive();
  const { windowId } = await chrome.tabs.get(tabId);
  const [g] = await chrome.tabGroups.query({ title: GROUP, windowId }); // this tab's own window: a groupId from another window would move the tab there
  const id = await chrome.tabs.group(g ? { tabIds: [tabId], groupId: g.id } : { tabIds: [tabId], createProperties: { windowId } });
  if (!g) await chrome.tabGroups.update(id, { title: GROUP, color: 'orange' });
}

// `current` survives a service-worker restart in storage.session (restored lazily, on first use).
let restored = false;
async function restoreCurrent() {
  if (restored) return;
  restored = true;
  try { if (current == null) current = (await chrome.storage.session.get('current')).current ?? null; } catch { /* no session storage */ }
}
function setCurrent(id) {
  if (current != null && current !== id) mark(current, false); // the pill follows the working tab, it is not left on the ones the agent has moved on from
  current = id;
  try { chrome.storage.session.set({ current: id }); } catch { /* no session storage */ }
}

// The owner's chat tab joins the group only when the Bot first uses it. Control must still be on and granted.
async function adoptOffered(tabId) {
  if (!(await isEnabled()) || !(await hasControl())) { offers.delete(tabId); return undefined; }
  const t = await chrome.tabs.get(tabId).catch(() => null);
  if (!t || !bhTabHost(t.url)) { offers.delete(tabId); return undefined; }
  offers.delete(tabId);
  try { await addToGroup(tabId); } catch (e) { throw new Error(`Could not use the owner's tab: ${oneLine(e.message, 120)}`); } // before any pill: run() marks only after tabFor returns
  return chrome.tabs.get(tabId);
}

async function tabFor(tabId) {
  await restoreCurrent();
  const tabs = await groupTabs();
  let t = tabId == null ? tabs.find((x) => x.id === current) || tabs.at(-1) : tabs.find((x) => x.id === tabId);
  if (!t && tabId != null && bhOfferLive(offers, tabId, Date.now())) t = await adoptOffered(tabId);
  if (!t) throw new Error(tabId == null ? 'No Boathouse tab yet. Use navigate or tab_new first.' : `Tab ${tabId} is not in the Boathouse group.`);
  setCurrent(t.id);
  return t;
}

// ~15 s cap; false means the tab was still loading.
async function loaded(tabId) {
  for (let i = 0; i < 60; i++) {
    if ((await chrome.tabs.get(tabId)).status === 'complete') return true;
    await sleep(250);
  }
  return false;
}

async function open(url, tabId) {
  if (url && !/^https?:\/\//i.test(url)) throw new Error('Only http(s) URLs can be opened.');
  let t;
  if (tabId === 'new') {
    t = await chrome.tabs.create({ url: url || 'about:blank', active: false }); // never steal the owner's focus; handoff is the one deliberate exception
    await addToGroup(t.id);
  } else t = await chrome.tabs.update(tabId, { url });
  setCurrent(t.id);
  if (url) {
    await loaded(t.id);
    const now = await chrome.tabs.get(t.id);
    // Chrome keeps the requested URL on a tab showing its error page, but refuses scripts there ("... is showing error page").
    const failed = /^chrome-error:/i.test(now.url || '') || (await inPage(t.id, () => 1).then(() => false, (e) => /error page|chrome-error/i.test(e.message)));
    if (failed) throw new Error(`Could not load ${oneLine(url, 200)}: the page failed to load (site not found, no connection, or blocked).`);
  }
  return page(t.id);
}

async function page(tabId) {
  const t = await chrome.tabs.get(tabId);
  await mark(tabId, true);
  const loading = t.status === 'loading' ? ' (still loading; the page may be incomplete)' : '';
  const dlg = dialogs.get(tabId);
  dialogs.delete(tabId);
  const note = dlg ? ` A JavaScript dialog was dismissed automatically: ${dlg.join('; ')}.` : '';
  return { text: `Tab ${tabId}: "${oneLine(t.title)}" ${t.url}${loading}${note}`, url: t.url, tabId }; // url: the server re-checks where we really landed (redirects)
}

// New tabs opened by a page in the group (target=_blank, window.open) join the group and become current; the next click reports them.
const adopted = [];
let adopting = Promise.resolve();
function adopt(tab) {
  if (tab.openerTabId == null || stopped || !ws) return;
  adopting = adopting.then(async () => {
    if (!(await groupTabs()).some((t) => t.id === tab.openerTabId)) return;
    await addToGroup(tab.id);
    setCurrent(tab.id);
    adopted.push(tab.id);
  }).catch(() => {});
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
const PILL_IDLE_MS = 60000;
let idle = null;
async function unmarkAll() { for (const t of await groupTabs()) mark(t.id, false); }

// Everything that reads or locates elements, in one function (it is serialized into the page). It sees open shadow roots and same-origin iframes.
// Refs live in the extension's isolated world (a Map), not in page-visible attributes, so a page cannot forge one.
// ops: read {offset, viewportOnly, query} | point {ref, coordinate, check} | info {ref, coordinate} | focus {ref, append} | value {}
function pageScript(op, a) {
  const SEL = 'a[href],button,input,select,textarea,[role],[contenteditable=""],[contenteditable="true"],[onclick],label,summary,[tabindex]:not([tabindex="-1"])'; // [role] already covers role=menuitem/option/tab/switch/checkbox/radio/link/button
  const ROLE = { a: 'link', button: 'button', select: 'select', textarea: 'textbox', summary: 'button', label: 'label' };
  const SENSITIVE_AC = /\b(cc-number|cc-csc|cc-exp|cc-exp-month|cc-exp-year|cc-name|one-time-code|current-password|new-password)\b/i;
  const SENSITIVE_NAME = /card|cvv|cvc|iban|ssn/i;
  const one = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const R = (window.__bhRefs ||= { n: 0, byRef: new Map(), byEl: new WeakMap() });
  const frameDoc = (el) => { if (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME') return undefined; try { return el.contentDocument || null; } catch { return null; } };
  const up = (n) => n.parentNode || n.host || (n.defaultView && n.defaultView.frameElement) || null;
  const within = (a, b) => { for (let n = b; n; n = up(n)) if (n === a) return true; return false; };
  const related = (el, hit) => el === hit || within(el, hit) || within(hit, el);
  const all = (root, out = []) => {
    for (const el of root.querySelectorAll('*')) {
      out.push(el);
      if (el.shadowRoot) all(el.shadowRoot, out);
      const d = frameDoc(el);
      if (d) all(d, out);
    }
    return out;
  };
  const crossFrame = (el) => frameDoc(el) === null; // an iframe we cannot look into
  const sensitive = (el) => el.type === 'password' || SENSITIVE_AC.test(el.getAttribute('autocomplete') || '') || SENSITIVE_NAME.test(`${el.name || ''} ${el.id || ''}`);
  const pos = (el) => { // viewport rect of el, in top-window coordinates
    const r = el.getBoundingClientRect();
    let x = r.left, y = r.top;
    for (let w = el.ownerDocument.defaultView; w && w.frameElement; w = w.parent) {
      const f = w.frameElement.getBoundingClientRect();
      x += f.left + w.frameElement.clientLeft;
      y += f.top + w.frameElement.clientTop;
    }
    return { x, y, w: r.width, h: r.height };
  };
  const visible = (el) => {
    if (el.closest('[aria-hidden="true"]')) return false; // a common hiding place for text aimed at the model
    const r = el.getBoundingClientRect();
    const cs = el.ownerDocument.defaultView.getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0;
  };
  const deepHit = (x, y) => { // the element a click at (x, y) really lands on, through shadow roots and same-origin frames
    let doc = document, hit = null;
    for (let i = 0; i < 10; i++) {
      let h = doc.elementFromPoint(x, y);
      if (!h) break;
      for (let j = 0; j < 10 && h.shadowRoot; j++) { const s = h.shadowRoot.elementFromPoint(x, y); if (!s || s === h) break; h = s; }
      hit = h;
      const d = frameDoc(h);
      if (!d) break;
      const r = h.getBoundingClientRect();
      x -= r.left + h.clientLeft; y -= r.top + h.clientTop; doc = d;
    }
    return hit;
  };
  const deepActive = () => { let d = document, el = d.activeElement; for (let i = 0; i < 10 && el; i++) { const n = el.shadowRoot ? el.shadowRoot.activeElement : frameDoc(el) ? frameDoc(el).activeElement : null; if (!n) break; el = n; } return el; };
  const find = (ref) => { const el = R.byRef.get(String(ref)); return el && el.isConnected ? el : null; };
  const describe = (t) => ({ text: one([t.type, t.getAttribute('aria-label'), t.innerText, t.title, t.placeholder, ['button', 'submit'].includes(t.type) ? t.value : ''].join(' '), 120), type: t.type || t.tagName.toLowerCase(), isPassword: t.type === 'password' || crossFrame(t), inForm: t.tagName === 'INPUT' && !!t.form && !['button', 'submit', 'checkbox', 'radio'].includes(t.type), sensitiveForm: !!t.form && !!t.form.querySelector('input[type=password], input[autocomplete^=cc-], input[name*=card i], input[id*=card i], input[name*=cvv i], input[id*=cvv i], input[name*=expiry i], input[id*=expiry i], input[name*=iban i], input[id*=iban i]'), composer: t.tagName === 'TEXTAREA' || t.isContentEditable === true || t.getAttribute('contenteditable') === '' || t.getAttribute('contenteditable') === 'true' || t.getAttribute('role') === 'textbox' });
  const center = (el) => { const p = pos(el); return { x: Math.round(p.x + p.w / 2), y: Math.round(p.y + p.h / 2) }; };
  const short = (el) => one(el.getAttribute('aria-label') || el.innerText || el.title || el.alt || el.tagName.toLowerCase(), 40);

  if (op === 'read') {
    const q = a.query ? String(a.query).toLowerCase() : '';
    if (!a.offset && !q) { R.n = 0; R.byRef.clear(); R.byEl = new WeakMap(); } // a fresh listing renumbers; paging and find keep earlier refs valid
    const rows = [];
    for (const el of all(document)) {
      const cross = crossFrame(el);
      if (!cross && !el.matches(SEL)) continue;
      if (!visible(el)) continue;
      const tag = el.tagName.toLowerCase();
      const type = el.type || '';
      const role = cross ? 'frame' : el.getAttribute('role') || (tag === 'input' ? (['button', 'submit', 'reset'].includes(type) ? 'button' : type === 'checkbox' || type === 'radio' ? type : type === 'password' ? 'password' : 'textbox') : ROLE[tag] || 'element');
      const name = cross ? 'cross-origin frame, contents not readable' : one(el.getAttribute('aria-label') || el.innerText || el.placeholder || el.title || el.alt || (['button', 'submit'].includes(type) ? el.value : ''), 80);
      if (q && !`${role} ${name}`.toLowerCase().includes(q)) continue;
      const p = pos(el);
      const dy = p.y + p.h < 0 ? -(p.y + p.h) : p.y > innerHeight ? p.y - innerHeight : 0;
      const dx = p.x + p.w < 0 ? -(p.x + p.w) : p.x > innerWidth ? p.x - innerWidth : 0;
      rows.push({ el, d: dx + dy, role, name, tag, type });
    }
    const pool = a.viewportOnly ? rows.filter((r) => r.d === 0) : rows;
    pool.sort((x, y) => x.d - y.d); // stable: in-viewport first in page order, then nearest
    const off = Math.max(0, a.offset | 0);
    const shown = pool.slice(off, off + 300);
    const lines = [one(document.title, 200), location.href];
    lines.push(off ? `showing ${off + 1}-${off + shown.length} of ${pool.length}` : `showing ${shown.length} of ${pool.length}`);
    for (const { el, role, name, tag, type } of shown) {
      let ref = R.byEl.get(el);
      if (!ref) { ref = String(++R.n); R.byEl.set(el, ref); R.byRef.set(ref, el); }
      let extra = '';
      if (tag === 'a') extra = ' -> ' + one(el.getAttribute('href'), 60);
      else if ((tag === 'input' || tag === 'textarea') && el.value && !['button', 'submit', 'checkbox', 'radio'].includes(type)) extra = sensitive(el) ? ' value [hidden]' : ` value "${one(el.value, 40)}"`;
      else if (type === 'checkbox' || type === 'radio') extra = el.checked ? ' (checked)' : '';
      lines.push(`[${ref}] ${role} "${name}"${extra}`);
    }
    if (off + shown.length < pool.length) lines.push(`... ${pool.length - off - shown.length} more; call read_page with offset ${off + shown.length}, or use find`);
    return lines.join('\n');
  }

  if (op === 'point' || op === 'info') {
    let el = null, hit = null;
    if (a.ref) {
      el = find(a.ref);
      if (!el) return { error: `No element [${a.ref}]. Run read_page again.` };
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      const c = center(el);
      hit = deepHit(c.x, c.y) || el;
      if (op === 'point') {
        if (a.check && !related(el, hit)) return { error: `That element is covered by ${short(hit)}. Scroll it into view, close the overlay or popup, or call read_page again for a fresh ref.` }; // the click would land on something else
        return c;
      }
    } else if (a.coordinate) {
      hit = el = deepHit(a.coordinate[0], a.coordinate[1]);
    } else hit = el = deepActive();
    const t = hit && hit !== document.body && hit !== document.documentElement ? hit : null;
    if (!t) return { url: location.href, target: undefined };
    const target = describe(t); // what a click would actually press
    if (el && el !== hit && el.type === 'password') target.isPassword = true; // typing goes to the ref'd element, not the one on top
    return { url: location.href, target };
  }

  if (op === 'gate') { // cheap visible-only heuristics: what is blocking the agent here?
    const els = all(document).filter((el) => visible(el));
    const text = (el) => `${el.getAttribute('src') || ''} ${el.getAttribute('class') || ''} ${el.id || ''} ${el.getAttribute('title') || ''}`;
    const body = one(document.body && document.body.innerText, 5000).toLowerCase();
    if (els.some((el) => el.tagName === 'IFRAME' && /recaptcha|hcaptcha|turnstile|captcha/i.test(text(el))) || els.some((el) => /g-recaptcha|h-captcha|cf-turnstile/.test(el.getAttribute('class') || '')) || /verify you are human|are you a robot|i'm not a robot/.test(body)) return { kind: 'captcha' };
    if (els.some((el) => el.tagName === 'INPUT' && (/one-time-code/i.test(el.getAttribute('autocomplete') || '') || /otp|verification.?code|2fa|mfa/i.test(`${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label') || ''}`))) || /verification code|two-factor|2-step verification/.test(body)) return { kind: '2fa' };
    if (els.some((el) => el.tagName === 'INPUT' && el.type === 'password')) return { kind: 'login' };
    return { kind: null };
  }

  if (op === 'focus') {
    let el = a.ref ? find(a.ref) : deepActive();
    if (!el) return { ok: false };
    if (a.ref) { el.scrollIntoView({ block: 'center', behavior: 'instant' }); el.focus(); }
    else if (!(el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return { ok: false }; // nothing editable focused: typing would go nowhere
    if (el.tagName === 'SELECT') return { ok: true, select: true };
    try {
      const edit = el.isContentEditable;
      const sel = el.ownerDocument.getSelection();
      if (edit && sel) { sel.selectAllChildren(el); if (a.append) sel.collapseToEnd(); }
      else if (el.select) { if (a.append) el.setSelectionRange(el.value.length, el.value.length); else el.select(); }
    } catch { /* types without a selection (number, email): select() above still ran or typing appends */ }
    return { ok: true };
  }

  if (op === 'select') { // a native <select> takes no typed text: pick the option by value or label
    const el = a.ref ? find(a.ref) : deepActive();
    if (!el || el.tagName !== 'SELECT') return { error: 'Not a dropdown.' };
    const want = String(a.text).trim().toLowerCase();
    const opts = [...el.options];
    const o = opts.find((x) => x.value.toLowerCase() === want) || opts.find((x) => one(x.text, 80).toLowerCase() === want);
    if (!o) return { error: `No option "${one(a.text, 40)}". Options: ${opts.slice(0, 40).map((x) => one(x.text, 40)).join(' | ')}` };
    el.value = o.value;
    for (const t of ['input', 'change']) el.dispatchEvent(new Event(t, { bubbles: true }));
    return { label: one(o.text, 80) };
  }

  if (op === 'click') { // fallback when the debugger cannot attach: a plain DOM click (not a trusted event)
    const el = find(a.ref);
    if (!el) return { ok: false };
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    el.click();
    return { ok: true };
  }

  if (op === 'value') {
    const el = deepActive();
    if (!el || el === document.body) return { has: false };
    const isField = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA';
    if (!isField && !el.isContentEditable) return { has: false };
    return { has: true, value: sensitive(el) ? '[hidden]' : one(isField ? el.value : el.innerText, 200) };
  }
  return undefined;
}

function getTextScript() {
  const el = document.querySelector('main, [role="main"]') || document.body;
  return `${document.title}\n${location.href}\n${(el.innerText || '').trim().slice(0, 50000)}`; // innerText leaves out hidden elements
}
const viewScript = () => ({ w: innerWidth, h: innerHeight });

// A PDF opens in Chrome's viewer, which has no page text for us.
async function isPdf(t) {
  if (/\.pdf([?#]|$)/i.test(t.url || '')) return true;
  try { return (await inPage(t.id, () => document.contentType)) === 'application/pdf'; } catch { return false; }
}
const PDF_TEXT = 'This tab shows a PDF. Use get_text to read its text (find does not work on PDFs), or screenshot. If get_text still says this, ask the owner to reload the Boathouse extension in chrome://extensions.';

// PDF text: the server (after its site check on this tab's url) names a one-use upload slot; we fetch the tab's own url with the owner's cookies and post the bytes there.
// Never a url from the server: only what the tab is on, and only if it is still the url the server checked (`expectUrl`).
const PDF_MAX = 20 * 1024 * 1024;
const PDF_BIG = 'This PDF is larger than 20 MB, too large to read here. Ask the owner for its text or a smaller file.';
async function readPdf(t, a) {
  const url = (await chrome.tabs.get(t.id)).url || '';
  if (!/^https?:\/\//i.test(url)) throw new Error('Only http(s) PDFs can be read.');
  if (a.expectUrl !== url) throw new Error('The tab moved to another page since it was checked. Call get_text again.');
  let res;
  try { res = await fetch(url, { credentials: 'include' }); } catch { throw new Error('Could not download the PDF (network error). Retry once; if it fails again, tell the owner.'); }
  if (res.status === 401 || res.status === 403) throw new Error('This PDF needs owner sign-in: call handoff.');
  if (!res.ok) throw new Error(`Could not download the PDF (HTTP ${res.status}).`);
  if (res.url && new URL(res.url).origin !== new URL(url).origin) { res.body?.cancel(); throw new Error('The PDF redirected to another site, so it was not read.'); }
  if (Number(res.headers.get('content-length')) > PDF_MAX) { res.body?.cancel(); throw new Error(PDF_BIG); }
  const chunks = [];
  let n = 0;
  const rd = res.body.getReader();
  for (;;) {
    const { done, value } = await rd.read();
    if (done) break;
    n += value.length;
    if (n > PDF_MAX) { rd.cancel(); throw new Error(PDF_BIG); } // no (or a false) Content-Length
    chunks.push(value);
  }
  const head = new TextDecoder('latin1').decode(chunks[0]?.subarray(0, 1024) ?? new Uint8Array());
  if (!head.includes('%PDF-')) throw new Error('That tab did not return a PDF (a sign-in page or an error?). Try screenshot, or call handoff if it needs sign-in.');
  const { serverUrl = LOCAL, token = '' } = await store(['serverUrl', 'token']);
  const up = await fetch(serverUrl.replace(/\/+$/, '') + '/api/chromectl/pdf/' + a.pdfUpload, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/pdf' }, body: new Blob(chunks, { type: 'application/pdf' }) });
  if (!up.ok) throw new Error(`Boathouse did not accept the PDF (HTTP ${up.status}).`);
  return { text: `PDF sent (${n} bytes).`, pdf: true };
}

// ---- input and screenshots (CDP) ----
const dialogs = new Map(); // tabId -> dialogs we dismissed since the last result
let idleTimer = null;
function detachAll() {
  for (const id of attached) chrome.debugger.detach({ tabId: id }).catch(() => {});
  attached.clear();
}
// `noDebugger` marks the failures where click and scroll may fall back to a page script.
const noDebugger = (e) => Object.assign(new Error(`Chrome's debugger is not attached to this tab (${oneLine(e.message, 100)}). Close DevTools on it, or ask the owner to turn "Let Boathouse use Chrome" off and on in the Boathouse side panel.`), { noDebugger: true });
async function cdp(tabId, method, params) {
  const off = () => new Error('Chrome control is not allowed yet. Turn it on in the Boathouse side panel.');
  if (!(await isEnabled())) throw off();
  if (!chrome.debugger) throw inactive(); // enabled and permitted, but the API is absent in this worker
  if (!(await hasControl())) throw off();
  if (!attached.has(tabId)) {
    try { await chrome.debugger.attach({ tabId }, '1.3'); } catch (e) { if (!/already attached/i.test(e.message)) throw noDebugger(e); }
    attached.add(tabId);
    await chrome.debugger.sendCommand({ tabId }, 'Page.enable').catch(() => {}); // for javascriptDialogOpening
  }
  clearTimeout(idleTimer);
  idleTimer = setTimeout(detachAll, 10000); // the "debugging" infobar goes away when we are idle
  try { return await chrome.debugger.sendCommand({ tabId }, method, params); } catch (e) {
    if (/not attached|detached/i.test(e.message)) { attached.delete(tabId); throw noDebugger(e); }
    throw e;
  }
}
// register once chrome.debugger exists (at load; permissions.onAdded retries for profiles where it was inactive).
let detachWatched = false;
function watchDetach() {
  if (detachWatched || !chrome.debugger) return;
  detachWatched = true;
  chrome.debugger.onDetach.addListener((src, reason) => {
    attached.delete(src.tabId);
    if (reason === 'canceled_by_user') setStopped(true); // the owner pressed Cancel on Chrome's infobar
  });
  chrome.debugger.onEvent.addListener((src, method, p) => {
    if (method !== 'Page.javascriptDialogOpening') return;
    const list = dialogs.get(src.tabId) || [];
    list.push(`${p.type} "${oneLine(p.message, 100)}"`);
    dialogs.set(src.tabId, list);
    chrome.debugger.sendCommand({ tabId: src.tabId }, 'Page.handleJavaScriptDialog', { accept: p.type === 'alert' || p.type === 'beforeunload' }).catch(() => {});
  });
  // After a service-worker restart our attachments are still there: pick them up so they get detached again.
  chrome.debugger.getTargets().then((ts) => { for (const t of ts) if (t.attached && t.tabId != null) attached.add(t.tabId); if (attached.size) idleTimer = setTimeout(detachAll, 10000); }).catch(() => {});
}
watchDetach();

const ALIAS = { return: 'Enter', esc: 'Escape', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', pgup: 'PageUp', pgdn: 'PageDown', del: 'Delete', spacebar: 'Space', ' ': 'Space' };
const KEYS = { Enter: [13, '\r'], Tab: [9], Escape: [27], Backspace: [8], Delete: [46], ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40], Home: [36], End: [35], PageUp: [33], PageDown: [34], Space: [32, ' '] };
for (let i = 1; i <= 12; i++) KEYS['F' + i] = [111 + i];
const COMMANDS = { a: 'selectAll', c: 'copy', v: 'paste', x: 'cut' };

async function pressKey(tabId, spec) {
  const parts = spec.split('+');
  const name = parts.pop();
  const mods = parts.map((p) => p.toLowerCase());
  const modifiers = (mods.includes('alt') ? 1 : 0) | (mods.includes('ctrl') || mods.includes('control') ? 2 : 0) | (mods.includes('meta') || mods.includes('cmd') ? 4 : 0) | (mods.includes('shift') ? 8 : 0);
  const k = Object.keys(KEYS).find((x) => x.toLowerCase() === (ALIAS[name.toLowerCase()] || name).toLowerCase());
  if (!k && name.length > 1) throw new Error(`Unknown key "${oneLine(name, 40)}". Use one of: ${Object.keys(KEYS).join(', ')}, or a single character, optionally with ctrl+, alt+, shift+ or cmd+.`); // never type a mistyped name into the page
  const base = k ? { key: k === 'Space' ? ' ' : k, code: k, windowsVirtualKeyCode: KEYS[k][0], text: KEYS[k][1] } : { key: name, code: /^[a-z]$/i.test(name) ? 'Key' + name.toUpperCase() : name, windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0), text: modifiers & 6 ? undefined : name };
  const commands = modifiers & 6 && COMMANDS[name.toLowerCase()] ? [COMMANDS[name.toLowerCase()]] : undefined;
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: base.text ? 'keyDown' : 'rawKeyDown', modifiers, ...base, commands });
  await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', modifiers, key: base.key, code: base.code, windowsVirtualKeyCode: base.windowsVirtualKeyCode });
}

// After a click or key: if the page is navigating, wait for it, then say whether the URL moved.
async function settle(tabId, before) {
  if ((await chrome.tabs.get(tabId)).status === 'loading') await loaded(tabId);
  const now = await chrome.tabs.get(tabId);
  return now.url !== before ? ` URL changed to ${now.url}.` : ' Same page.';
}

async function pointAt(tabId, a, check = false) {
  if (a.ref) {
    const r = await inPage(tabId, pageScript, ['point', { ref: a.ref, check }]);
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
      if (a.tabId != null) return open(a.url, (await tabFor(a.tabId)).id); // only tabs of the Boathouse group
      await restoreCurrent();
      const tabs = await groupTabs();
      const id = (tabs.find((x) => x.id === current) || tabs.at(-1))?.id;
      return open(a.url, id == null ? 'new' : id);
    }
    case 'tab_new': return open(a.url, 'new');
    case 'tabs_list': {
      await restoreCurrent();
      const tabs = await groupTabs();
      const lines = tabs.map((t) => `[${t.id}] "${oneLine(t.title)}" ${t.url}${t.id === current ? ' (current)' : ''}`);
      for (const id of [...offers.keys()]) {
        if (!bhOfferLive(offers, id, Date.now()) || tabs.some((t) => t.id === id)) continue;
        const t = await chrome.tabs.get(id).catch(() => null);
        if (t && bhTabHost(t.url)) lines.push(`[${t.id}] "${oneLine(t.title)}" ${t.url} (the owner's current tab, offered with "Using this tab"; it joins the Boathouse group when you use it)`);
        else offers.delete(id);
      }
      return { text: lines.length ? lines.join('\n') : 'No tabs in the Boathouse group yet.' };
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
    case 'handoff': { // the one place focus is deliberately taken: the owner must act in this tab (login, captcha, 2FA). Never closes tabs (SSO redirects).
      await chrome.tabs.update(t.id, { active: true });
      await chrome.windows.update(t.windowId, { focused: true });
      return page(t.id);
    }
    case 'detect_gate': return inPage(t.id, pageScript, ['gate', {}]);
    case 'info': return inPage(t.id, pageScript, ['info', { ref: a.ref ?? null, coordinate: a.coordinate ?? null }]); // undefined args are unserializable
    case 'read_page': {
      if (await isPdf(t)) return a.pdfUpload && !a.query ? readPdf(t, a) : { text: PDF_TEXT };
      return { text: await inPage(t.id, pageScript, ['read', { offset: a.offset ?? 0, viewportOnly: !!a.viewport_only, query: a.query ?? '' }]) };
    }
    case 'get_text': {
      if (await isPdf(t)) return a.pdfUpload ? readPdf(t, a) : { text: PDF_TEXT };
      return { text: await inPage(t.id, getTextScript) };
    }
    case 'screenshot': {
      const v = (await cdp(t.id, 'Page.getLayoutMetrics')).cssVisualViewport;
      const r = await cdp(t.id, 'Page.captureScreenshot', { format: 'jpeg', quality: 60, clip: { x: v.pageX, y: v.pageY, width: v.clientWidth, height: v.clientHeight, scale: 1 } });
      return { text: `Screenshot attached (${Math.round(v.clientWidth)}x${Math.round(v.clientHeight)}). Coordinates are viewport pixels.`, jpegBase64: r.data };
    }
    case 'click': {
      const { x, y } = await pointAt(t.id, a, true);
      let how = 'Clicked.';
      try {
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp(t.id, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
      } catch (e) {
        if (!e.noDebugger || !a.ref || !(await inPage(t.id, pageScript, ['click', { ref: a.ref }])).ok) throw e;
        how = "Clicked (the debugger is not attached, so this used a plain page click as a fallback; some pages ignore it).";
      }
      await sleep(400);
      await adopting;
      const fresh = adopted.splice(0).at(-1); // a click that opened a tab in the group: report that tab, so the server checks its site
      if (fresh != null) {
        await loaded(fresh);
        const p = await page(fresh);
        return { ...p, text: `Clicked. A new tab opened (now current). ` + p.text };
      }
      const after = await settle(t.id, t.url);
      const p = await page(t.id);
      return { ...p, text: `${how} ${p.text}${after}` };
    }
    case 'type': {
      const f = await inPage(t.id, pageScript, ['focus', { ref: a.ref ?? null, append: !!a.append }]);
      if (a.ref && !f.ok) throw new Error(`No element [${a.ref}]. Run read_page again.`);
      if (!f.ok) throw new Error('No text field is focused. Click the field first (or pass its ref), then type.');
      if (f.select) {
        const s = await inPage(t.id, pageScript, ['select', { ref: a.ref ?? null, text: String(a.text ?? '') }]);
        if (s.error) throw new Error(bhRedact(s.error));
        return { text: `Selected "${s.label}".` };
      }
      await cdp(t.id, 'Input.insertText', { text: String(a.text ?? '') });
      const v = await inPage(t.id, pageScript, ['value', {}]).catch(() => ({ has: false }));
      return { text: v.has ? `Typed. The field now contains: ${JSON.stringify(v.value)}` : 'Typed.' };
    }
    case 'key': {
      await pressKey(t.id, String(a.keys || ''));
      await sleep(200);
      const after = await settle(t.id, t.url);
      return { ...(await page(t.id)), text: 'Pressed ' + a.keys + '.' + after };
    }
    case 'scroll': {
      const v = await inPage(t.id, viewScript);
      const at = a.ref || a.coordinate ? await pointAt(t.id, a) : { x: v.w / 2, y: v.h / 2 };
      const d = (a.direction || 'down'), n = (Number(a.amount) || 1) * 0.8;
      const deltaX = d === 'left' ? -n * v.w : d === 'right' ? n * v.w : 0, deltaY = d === 'up' ? -n * v.h : d === 'down' ? n * v.h : 0;
      let how = '';
      try { await cdp(t.id, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX, deltaY }); } catch (e) {
        if (!e.noDebugger) throw e;
        await inPage(t.id, (dx, dy) => window.scrollBy(dx, dy), [deltaX, deltaY]); // the page itself, not an inner scroller under (x, y)
        how = ' (the debugger is not attached, so this used a page scroll as a fallback)';
      }
      await sleep(300);
      return { text: 'Scrolled ' + d + '.' + how };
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
  offers.clear();
  detachAll();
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
      await restoreCurrent();
      const { lastClose = null } = await store('lastClose');
      return { enabled: controlEnabled, granted: await chrome.permissions.contains(BH_CTL_PERMS), connected, lastClose, browsing, stopped, controlling: connected && !stopped && (attached.size > 0 || Date.now() - lastCmd < 5000), hasToken: !!token, current, local: isLocal(serverUrl), sites: connected ? await ask('sites:get') : [] };
    }
    if (msg.type === 'control:pair') { repaired = false; return pair(); }
    if (msg.type === 'control:pair-panel') return pair(true);
    if (msg.type === 'control:enable') { await chrome.storage.local.set({ controlEnabled: true }); return 'ok'; }
    if (msg.type === 'control:disable') { await disable(); return 'ok'; }
    if (msg.type === 'control:offer') {
      if (!(await isEnabled()) || !(await hasControl())) throw new Error('Chrome control is not on.');
      const t = await chrome.tabs.get(msg.tabId).catch(() => null);
      if (!t || !bhTabHost(t.url)) throw new Error('That tab cannot be used.');
      offers.set(msg.tabId, Date.now());
      return 'ok';
    }
    if (msg.type === 'control:unoffer') { offers.delete(msg.tabId); return 'ok'; }
    if (msg.type === 'control:stop') { await setStopped(!!msg.on); return 'ok'; }
    if (msg.type === 'control:takeover') { // you take the wheel (or hand it back): the server holds that Bot's Chrome calls meanwhile
      const r = await ask('takeover:set', { agentId: msg.agentId, on: msg.on });
      browsing = bhCleanBrowsing({ ...browsing, [msg.agentId]: { ...browsing[msg.agentId], held: r.held === true } });
      chrome.storage.session?.set({ browsing }).catch(() => {});
      return r;
    }
    throw new Error('unknown control message');
  })();
}

chrome.storage.onChanged.addListener(async (c) => {
  if (!(c.controlEnabled || c.token || c.serverUrl)) return;
  const { lastClose } = await store('lastClose');
  if (lastClose?.code === 4002) await chrome.storage.local.remove('lastClose'); // an explicit change lifts the refusal
  if (ws) ws.close(); else connect();
});
chrome.alarms?.onAlarm.addListener(async (al) => {
  if (al.name !== 'bh-reconnect' || ws || connecting) return;
  const { lastClose } = await store('lastClose');
  // 4002 is usually our own dead socket that the server reaps within ~30 s (ping 20 s + pong 10 s), e.g. after a service-worker restart.
  // Retry once it is old enough; a genuine second browser is just refused again.
  if (lastClose?.code !== 4002 || Date.now() - (lastClose.at || 0) > 45000) connect();
});
chrome.tabs.onRemoved.addListener((id) => offers.delete(id));
chrome.tabs.onUpdated.addListener(async (id, info) => {
  if (info.groupId !== undefined && !(await groupTabs()).some((t) => t.id === id)) { offers.delete(id); return mark(id, false); } // dragged out: no standing offer either // the owner took it out of the Boathouse group: it is theirs again
  // A reload drops the pill: put it back, but only on the tab being worked in and only while the agent is active.
  if (info.status === 'complete' && ws && !stopped && id === current && Date.now() - lastCmd < PILL_IDLE_MS && (await groupTabs()).some((t) => t.id === id)) mark(id, true);
});
chrome.tabs.onCreated.addListener(adopt);
chrome.runtime.onStartup.addListener(connect);
chrome.permissions.onAdded.addListener(async () => { watchDetach(); granted = await hasControl(); send(ws, { type: 'state', stopped, granted }); connect(); });
chrome.permissions.onRemoved.addListener(async () => { granted = await hasControl(); if (ws) ws.close(); }); // reconnect re-checks isEnabled, so revoking access ends control
connect();
