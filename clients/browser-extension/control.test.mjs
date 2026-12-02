import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const read = (n) => readFileSync(new URL(n, import.meta.url), 'utf8');
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// ---- a tiny fake DOM: just enough for pageScript (shadow roots, iframes, rects, hit-testing) ----
class El {
  constructor(tag, attrs = {}, kids = [], doc) {
    this.tagName = tag.toUpperCase(); this.attrs = attrs; this.children = []; this.parentNode = null; this.ownerDocument = doc; this.isConnected = true;
    this.shadowRoot = null; this.y = attrs.y ?? 0; this.clientLeft = 0; this.clientTop = 0;
    for (const k of ['type', 'value', 'name', 'id', 'placeholder', 'title', 'alt']) this[k] = attrs[k] ?? (k === 'type' && this.tagName === 'INPUT' ? 'text' : '');
    this.innerText = attrs.text || '';
    for (const c of kids) this.add(c);
  }
  add(c) { c.parentNode = this; this.children.push(c); return c; }
  getAttribute(n) { return this.attrs[n] ?? null; }
  // The real selector list, parsed just far enough: tag, [attr], [attr="v"], :not([tabindex="-1"]).
  matches(sel) {
    return sel.split(',').some((one) => {
      const m = one.match(/^([a-z]*)(?:\[([a-z-]+)(?:="([^"]*)")?\])?(:not\(\[tabindex="-1"\]\))?$/i);
      if (!m) return false;
      const [, tag, attr, val, not] = m;
      if (tag && this.tagName !== tag.toUpperCase()) return false;
      if (attr && !(attr in this.attrs && (val === undefined || this.attrs[attr] === val))) return false;
      if (not && this.attrs.tabindex === '-1') return false;
      return true;
    });
  }
  closest() { for (let n = this; n; n = n.parentNode) if (n.attrs?.['aria-hidden'] === 'true') return n; return null; }
  getBoundingClientRect() { return { left: 0, top: this.y, x: 0, y: this.y, width: 100, height: 20 }; }
  scrollIntoView() {}
  focus() {}
  get contentDocument() { if (this.tagName !== 'IFRAME') return undefined; return this.attrs.cross ? null : this.frame; }
  querySelectorAll() { const out = []; const walk = (n) => { for (const c of n.children) { out.push(c); walk(c); } }; walk(this); return out; }
}
function makeDoc(frameElement = null) {
  const doc = { frameElement, hit: null, title: 'T' };
  doc.root = new El('html', {}, [], doc);
  doc.defaultView = { frameElement, parent: null, getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1' }) };
  doc.querySelectorAll = () => doc.root.querySelectorAll();
  doc.querySelector = (sel) => doc.root.querySelectorAll().find((e) => sel.split(',').some((x) => (x.trim() === 'main' && e.tagName === 'MAIN') || (x.trim() === '[role="main"]' && e.attrs.role === 'main') || (x.trim() === 'article' && e.tagName === 'ARTICLE'))) || null;
  doc.elementFromPoint = () => doc.hit;
  doc.getSelection = () => ({});
  doc.activeElement = null;
  doc.el = (tag, attrs, kids) => doc.root.add(new El(tag, attrs, kids, doc));
  return doc;
}

// ---- load the real scripts into a vm with a fake chrome ----
function boot({ store: init = { serverUrl: 'http://localhost:4000', token: 'old', controlEnabled: true }, tabs = [], perm = true, dbg = false } = {}) {
  let has = perm;
  const store = { ...init };
  const socks = []; const sent = []; const fetches = []; const timers = [];
  class WS {
    constructor(url) { this.url = url; this.readyState = 0; socks.push(this); }
    send(d) { sent.push([this, JSON.parse(d)]); }
    close() { this.readyState = 3; }
  }
  const ev = () => ({ addListener() {} });
  const chrome = {
    storage: {
      local: {
        get: async (k) => Object.fromEntries([].concat(k).filter((x) => x in store).map((x) => [x, store[x]])),
        set: async (o) => Object.assign(store, o),
        remove: async (k) => { for (const x of [].concat(k)) delete store[x]; },
      },
      session: { get: async () => ({}), set: async () => {} },
      onChanged: ev(),
    },
    permissions: { contains: async () => has, onAdded: { addListener(f) { chrome.permissions.added = f; } }, onRemoved: ev() },
    ...(dbg ? { debugger: { onDetach: ev(), onEvent: ev(), getTargets: async () => [], attach: async () => {}, detach: async () => {}, sendCommand: async () => ({}) } } : {}),
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    runtime: { onStartup: ev() },
    tabGroups: { query: async () => [{ id: 1 }], update: async () => {} },
    tabs: {
      onUpdated: { addListener(f) { chrome.tabs.fireUpdated = f; } }, onRemoved: ev(), onCreated: ev(), query: async () => tabs,
      get: async (id) => tabs.find((t) => t.id === id) || { id, status: 'complete', url: 'https://a.test/', title: 'A' },
      update: async (id, p) => { chrome.tabs.updated = [id, p]; return { id }; },
      group: async () => 1, create: async (o) => { chrome.tabs.createdWith = o; return { id: 77 }; },
    },
    alarms: { created: [], create(n, o) { this.created.push([n, o]); }, clear() {}, onAlarm: { addListener(f) { chrome.alarms.fire = f; } } },
    windows: { update: async (id, p) => { chrome.windows.updated = [id, p]; } },
    scripting: { executeScript: async () => [{ result: undefined }] },
  };
  const sb = {
    chrome, console, crypto, URL, URLSearchParams, location: { href: 'https://a.test/' }, innerWidth: 1000, innerHeight: 600,
    setInterval: () => 0, clearInterval() {}, clearTimeout,
    setTimeout: (f, ms) => (ms >= 10000 ? (timers.push({ f, ms }), 0) : setTimeout(f, ms)), // long timers are fired by hand
    fetch: async (u) => { fetches.push(u); return { ok: true, status: 200, json: async () => ({ token: 'new', deviceToken: 'd' }) }; },
    WebSocket: WS,
  };
  sb.window = sb;
  vm.createContext(sb);
  for (const f of ['redact.js', 'control-state.js', 'msg-guard.js', 'control.js']) vm.runInContext(read(f), sb, { filename: f });
  return { setPerm: (v) => { has = v; }, sb, store, socks, sent, fetches, timers, chrome, ev: (code) => vm.runInContext(code, sb) };
}
const open = (s) => { s.readyState = 1; s.onopen(); };

test('connect() twice in the same tick opens one socket and says hello once', async () => {
  const b = boot();
  b.sb.connect(); b.sb.connect();
  await tick();
  assert.equal(b.socks.length, 1);
  open(b.socks[0]);
  assert.equal(b.sent.filter(([, m]) => m.type === 'hello').length, 1);
  assert.equal(b.sent[0][0], b.socks[0]);
});

test('a stale socket closing does not null the live one', async () => {
  const b = boot();
  await tick();
  const a = b.socks[0];
  b.ev('ws = null'); // as if replaced
  b.sb.connect();
  await tick();
  assert.equal(b.socks.length, 2);
  b.socks[1].readyState = 1;
  a.onclose({ code: 1006, reason: '' });
  await tick();
  assert.equal(b.ev('ws'), b.socks[1]);
  assert.equal(b.ev('retry'), null); // no reconnect timer from a stale close
});

test('4401 on a local server clears the token, pairs once, then stops retrying', async () => {
  const b = boot();
  await tick();
  b.socks[0].onclose({ code: 4401, reason: 'bad token' });
  await tick(80);
  assert.equal(b.fetches.length, 1);
  assert.match(b.fetches[0], /\/api\/chromectl\/pair/);
  assert.equal(b.store.token, 'new');
  assert.equal(b.store.lastClose.code, 4401);
  assert.equal(b.store.lastClose.reason, 'bad token');
  assert.equal(b.socks.length, 2); // reconnected with the new token
  b.socks[1].onclose({ code: 4401, reason: 'bad token' });
  await tick(80);
  assert.equal(b.fetches.length, 1); // not again
  assert.equal(b.socks.length, 2);
});

test('ask() rejects after 10 s and cleans up', async () => {
  const b = boot();
  await tick();
  open(b.socks[0]);
  const p = b.sb.ask('sites:get');
  assert.equal(b.ev('waiting.size'), 1);
  b.timers.find((t) => t.ms === 10000).f();
  await assert.rejects(p, /did not answer/);
  assert.equal(b.ev('waiting.size'), 0);
});

test('navigate with a tabId outside the Boathouse group is refused; an error page is reported', async () => {
  const tabs = [{ id: 10, status: 'complete', url: 'https://a.test/', title: 'A' }];
  const b = boot({ tabs });
  await assert.rejects(b.sb.run('navigate', { url: 'https://b.test/', tabId: 99 }), /not in the Boathouse group/);
  assert.equal(b.chrome.tabs.updated, undefined);
  const r = await b.sb.run('navigate', { url: 'https://b.test/', tabId: 10 });
  assert.equal(r.tabId, 10);
  assert.deepEqual(JSON.parse(JSON.stringify(b.chrome.tabs.updated)), [10, { url: 'https://b.test/' }]);
  tabs[0].url = 'chrome-error://chromewebdata/';
  await assert.rejects(b.sb.run('navigate', { url: 'https://nonexistent.invalid/', tabId: 10 }), /Could not load/);
});

function page(build) {
  const b = boot();
  const doc = makeDoc();
  build(doc);
  b.sb.document = doc;
  return { ...b, doc, read: (a = {}) => b.sb.pageScript('read', a) };
}

test('read_page hides card, password, one-time-code values and card-like names', () => {
  const p = page((d) => {
    d.el('input', { autocomplete: 'cc-number', value: '4111 1111 1111 1111', name: 'x' });
    d.el('input', { type: 'password', value: 'hunter2' });
    d.el('input', { autocomplete: 'one-time-code', value: '482913' });
    d.el('input', { name: 'billingCvv', value: '123' });
    d.el('input', { value: 'plain name' });
  });
  const out = p.read();
  assert.equal((out.match(/value \[hidden\]/g) || []).length, 4);
  assert.match(out, /value "plain name"/);
  for (const secret of ['4111', 'hunter2', '482913', '123"']) assert.ok(!out.includes(secret), secret);
});

test('read_page walks open shadow roots and same-origin iframes; cross-origin frames are flagged', () => {
  const p = page((d) => {
    const host = d.el('div');
    const root = { host, children: [], parentNode: null, querySelectorAll: () => root.children.flatMap((c) => [c, ...c.querySelectorAll()]), elementFromPoint: () => null };
    const sp = new El('input', { type: 'password', placeholder: 'shadowpw' }, [], d);
    sp.parentNode = root; root.children.push(sp);
    host.shadowRoot = root;
    const fd = makeDoc();
    const ifr = d.el('iframe', {}, []);
    ifr.frame = fd; fd.frameElement = ifr; fd.defaultView.frameElement = ifr; fd.defaultView.parent = d.defaultView;
    fd.el('button', { text: 'inside frame' });
    d.el('iframe', { cross: true });
  });
  const out = p.read();
  assert.match(out, /password "shadowpw"/);
  assert.match(out, /button "inside frame"/);
  assert.match(out, /frame "cross-origin frame/);
  const cross = p.doc.root.children.at(-1);
  const info = p.sb.pageScript('info', { ref: null, coordinate: [5, 5] });
  assert.equal(info.target, undefined); // nothing under the point yet
  p.doc.hit = cross;
  assert.equal(p.sb.pageScript('info', { ref: null, coordinate: [5, 5] }).target.isPassword, true);
});

test('read_page caps at 300, reports the true total, pages with offset, finds past the cap, keeps refs valid', () => {
  const p = page((d) => { for (let i = 1; i <= 450; i++) d.el('button', { text: `btn ${i}`, y: i * 10 }); });
  const first = p.read();
  assert.match(first, /showing 300 of 450/);
  assert.match(first, /offset 300/);
  const rest = p.read({ offset: 300 });
  assert.match(rest, /showing 301-450 of 450/);
  const hit = p.read({ query: 'BTN 449' });
  assert.match(hit, /showing 1 of 1/);
  const ref = hit.match(/\[(\d+)\] button "btn 449"/)[1];
  const target = p.sb.pageScript('point', { ref, check: false });
  assert.equal(typeof target.x, 'number'); // the ref from the 450-element page is still valid
  assert.equal(p.sb.pageScript('point', { ref: '99999' }).error.startsWith('No element'), true);
  const vp = p.read({ viewportOnly: true });
  assert.match(vp, /showing \d+ of \d+/);
  assert.ok(+vp.match(/of (\d+)/)[1] < 450);
});

test('click is refused when something else covers the target; info classifies what is really hit', () => {
  const p = page((d) => {
    d.el('button', { text: 'Subscribe' });
    d.cover = d.el('div', { text: 'We use cookies' });
  });
  p.read();
  const btn = p.doc.root.children[0];
  p.doc.hit = p.doc.cover;
  const r = p.sb.pageScript('point', { ref: '1', check: true });
  assert.match(r.error, /^That element is covered by We use cookies\./);
  assert.equal(p.sb.pageScript('info', { ref: '1' }).target.text, 'We use cookies');
  p.doc.hit = btn;
  assert.equal(typeof p.sb.pageScript('point', { ref: '1', check: true }).x, 'number');
});

test('type replaces by default and echoes the value, masked for sensitive fields', () => {
  const p = page((d) => { d.el('input', { value: 'old' }); d.el('input', { type: 'password', value: 'pw' }); });
  p.read();
  const [plain, pw] = p.doc.root.children;
  let selected = 0;
  for (const el of [plain, pw]) el.select = () => selected++;
  assert.equal(p.sb.pageScript('focus', { ref: '1', append: false }).ok, true);
  assert.equal(selected, 1);
  p.doc.activeElement = plain;
  assert.deepEqual({ ...p.sb.pageScript('value', {}) }, { has: true, value: 'old' });
  p.doc.activeElement = pw;
  assert.equal(p.sb.pageScript('value', {}).value, '[hidden]');
});

test('a fresh 4002 stores lastClose and does not reconnect (timer or alarm); an explicit enable lifts it; 4000 still reconnects', async () => {
  const b = boot();
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(b.chrome.alarms.created[0])), ['bh-reconnect', { periodInMinutes: 0.5 }]);
  b.socks[0].onclose({ code: 4002, reason: 'Another browser is connected' });
  await tick(30);
  assert.equal(b.store.lastClose.code, 4002);
  assert.equal(b.ev('retry'), null);
  await b.chrome.alarms.fire({ name: 'bh-reconnect' });
  await tick(30);
  assert.equal(b.socks.length, 1); // alarm skipped
  b.sb.connect(); // an explicit trigger (startup, permission change) does connect
  await tick(30);
  assert.equal(b.socks.length, 2);
  b.socks[1].onclose({ code: 4000, reason: 'replaced' });
  await tick(30);
  assert.notEqual(b.ev('retry'), null);
});

test('the alarm retries a 4002 only once it is older than 45 s', async () => {
  const b = boot();
  await tick();
  b.socks[0].onclose({ code: 4002, reason: 'Another browser is connected' });
  await tick(30);
  b.store.lastClose.at = Date.now() - 30000;
  await b.chrome.alarms.fire({ name: 'bh-reconnect' });
  await tick(30);
  assert.equal(b.socks.length, 1);
  b.store.lastClose.at = Date.now() - 46000;
  await b.chrome.alarms.fire({ name: 'bh-reconnect' });
  await tick(30);
  assert.equal(b.socks.length, 2);
});

test('the alarm reconnects when there is no socket, and not while connected', async () => {
  const b = boot();
  await tick();
  open(b.socks[0]);
  await b.chrome.alarms.fire({ name: 'bh-reconnect' });
  await tick(30);
  assert.equal(b.socks.length, 1);
  b.socks[0].onclose({ code: 1006, reason: '' });
  await tick(30);
  clearTimeout(b.ev('retry'));
  await b.chrome.alarms.fire({ name: 'bh-reconnect' });
  await tick(30);
  assert.equal(b.socks.length, 2);
});

test('tab_new opens inactive; handoff activates the tab and focuses its window; detect_gate and composer flag', async () => {
  const tabs = [{ id: 10, windowId: 5, status: 'complete', url: 'https://a.test/', title: 'A' }];
  const b = boot({ tabs });
  await b.sb.run('tab_new', { url: 'https://b.test/' });
  assert.equal(b.chrome.tabs.createdWith.active, false);
  const r = await b.sb.run('handoff', { tabId: 10 });
  assert.equal(r.tabId, 10);
  assert.deepEqual(JSON.parse(JSON.stringify(b.chrome.tabs.updated)), [10, { active: true }]);
  assert.deepEqual(JSON.parse(JSON.stringify(b.chrome.windows.updated)), [5, { focused: true }]);
  const gate = (build) => { const p = page(build); p.doc.body = { innerText: p.doc.bodyText || '' }; return p.sb.pageScript('gate', {}).kind; };
  assert.equal(gate((d) => d.el('input', { type: 'password' })), 'login');
  assert.equal(gate((d) => d.el('input', { autocomplete: 'one-time-code' })), '2fa');
  assert.equal(gate((d) => d.el('iframe', { src: 'https://www.google.com/recaptcha/api2/anchor' })), 'captcha');
  assert.equal(gate((d) => d.el('p', { text: 'hi' })), null);
  const p = page((d) => { d.el('textarea'); d.el('button', { text: 'x' }); });
  p.read();
  const [ta, btn] = p.doc.root.children;
  p.doc.hit = ta;
  assert.equal(p.sb.pageScript('info', { ref: '1' }).target.composer, true);
  p.doc.hit = btn;
  assert.equal(p.sb.pageScript('info', { ref: '2' }).target.composer, false);
});

test('hello carries granted (the debugger/all-sites grant), and a later grant sends a state frame on the open socket', async () => {
  const c = boot({ perm: true, dbg: true });
  await tick();
  open(c.socks[0]);
  assert.deepEqual(c.sent.filter(([, m]) => m.type === 'hello').map(([, m]) => m.granted), [true]);
  assert.equal(c.sent[1][1].type, 'state'); // the state frame still follows hello
  c.setPerm(false);
  await c.chrome.permissions.added();
  assert.deepEqual(JSON.parse(JSON.stringify(c.sent.at(-1)[1])), { type: 'state', stopped: false, granted: false });
});

test('R3 state: permissions.contains says true but chrome.debugger is absent -> hello granted false', async () => {
  const b = boot({ perm: true, dbg: false });
  await tick();
  open(b.socks[0]);
  assert.equal(b.sent.find(([, m]) => m.type === 'hello')[1].granted, false);
});

test('a socket opened while the grant is off says granted false in hello', async () => {
  const b = boot({ store: { serverUrl: 'http://localhost:4000', token: 'old', controlEnabled: true }, perm: false });
  await tick();
  assert.equal(b.socks.length, 1); // an explicit controlEnabled wins over the missing grant
  open(b.socks[0]);
  assert.equal(b.sent.find(([, m]) => m.type === 'hello')[1].granted, false);
});

test('read_page lists labels, summaries, tabindex and role widgets, but not tabindex=-1 or plain divs', () => {
  const p = page((d) => {
    d.el('label', { text: 'Remember me' });
    d.el('summary', { text: 'More details' });
    d.el('div', { tabindex: '0', text: 'focusable div' });
    d.el('div', { tabindex: '-1', text: 'not focusable' });
    d.el('div', { role: 'menuitem', text: 'Open' });
    d.el('div', { text: 'plain' });
  });
  const out = p.read();
  for (const n of ['Remember me', 'More details', 'focusable div', 'Open']) assert.match(out, new RegExp(`"${n}"`), n);
  assert.doesNotMatch(out, /not focusable|plain/);
  assert.match(out, /showing 4 of 4/);
});

test('get_text prefers main over a first article, and falls back to the body', () => {
  const feed = page((d) => { d.el('main', { text: 'whole feed: A B C' }, [new El('article', { text: 'A' }, [], d)]); });
  feed.sb.document.body = { innerText: 'BODY' };
  assert.match(feed.sb.getTextScript(), /whole feed: A B C/);
  const bare = page((d) => { d.el('article', { text: 'only A' }); });
  bare.sb.document.body = { innerText: 'BODY TEXT' };
  assert.match(bare.sb.getTextScript(), /BODY TEXT/); // no main: the body, not one article
  assert.doesNotMatch(bare.sb.getTextScript(), /only A/);
});

test('type with nothing editable focused is an error, not Typed.; a focused field or ref still works', () => {
  const p = page((d) => { d.el('input', { value: 'x' }); d.el('button', { text: 'go' }); });
  assert.equal(p.sb.pageScript('focus', { ref: null, append: false }).ok, false); // body focused
  p.doc.activeElement = p.doc.root.children[1];
  assert.equal(p.sb.pageScript('focus', { ref: null, append: false }).ok, false); // a button is not editable
  p.doc.activeElement = p.doc.root.children[0];
  p.doc.root.children[0].select = () => {};
  assert.equal(p.sb.pageScript('focus', { ref: null, append: false }).ok, true);
});

test('type into a native select sets the option by value or label and fires input and change', () => {
  const p = page((d) => {
    const sel = d.el('select', {}, []);
    sel.options = [{ value: 'us', text: 'United States' }, { value: 'ca', text: 'Canada' }];
    sel.dispatched = [];
    sel.dispatchEvent = (e) => sel.dispatched.push(e.type);
  });
  p.sb.Event = class { constructor(type) { this.type = type; } };
  p.read();
  const sel = p.doc.root.children[0];
  assert.equal(p.sb.pageScript('focus', { ref: '1', append: false }).select, true);
  assert.equal(p.sb.pageScript('select', { ref: '1', text: 'canada' }).label, 'Canada');
  assert.equal(sel.value, 'ca');
  assert.deepEqual(sel.dispatched, ['input', 'change']);
  assert.equal(p.sb.pageScript('select', { ref: '1', text: 'us' }).label, 'United States');
  assert.match(p.sb.pageScript('select', { ref: '1', text: 'France' }).error, /No option "France".*United States \| Canada/);
});

// ---- keys ----
function keyBoot() {
  const b = boot({ dbg: true });
  const events = [];
  b.chrome.debugger.sendCommand = async (_t, method, params) => { if (method === 'Input.dispatchKeyEvent') events.push(params); return {}; };
  return { ...b, events };
}
test('key names: aliases map to real keys; unknown multi-character names are an error, never typed', async () => {
  const k = keyBoot();
  for (const [spec, key, vk] of [['Return', 'Enter', 13], ['esc', 'Escape', 27], ['Up', 'ArrowUp', 38], ['Down', 'ArrowDown', 40], ['F5', 'F5', 116], ['PageDown', 'PageDown', 34], ['pgdn', 'PageDown', 34], ['Del', 'Delete', 46]]) {
    k.events.length = 0;
    await k.sb.pressKey(1, spec);
    assert.equal(k.events[0].key, key, spec);
    assert.equal(k.events[0].windowsVirtualKeyCode, vk, spec);
    assert.equal(k.events[0].text === undefined || key === 'Enter', true, spec); // no literal text for named keys
  }
  k.events.length = 0;
  await k.sb.pressKey(1, 'Cmd+A');
  assert.deepEqual([k.events[0].modifiers, [...k.events[0].commands]], [4, ['selectAll']]);
  await k.sb.pressKey(1, 'x');
  assert.equal(k.events.at(-2).text, 'x'); // a single character is still typed
  k.events.length = 0;
  await assert.rejects(k.sb.pressKey(1, 'Retrun'), /Unknown key "Retrun".*Enter.*Escape.*ArrowDown.*F1/);
  assert.equal(k.events.length, 0);
});

// ---- after click / key: wait for load, say what happened ----
function clickBoot({ attach } = {}) {
  const tabs = [{ id: 10, windowId: 5, status: 'complete', url: 'https://a.test/', title: 'A' }];
  const b = boot({ tabs, dbg: true });
  const doc = makeDoc();
  doc.el('button', { text: 'Next' });
  doc.el('input', { value: 'v' });
  b.sb.document = doc;
  b.sb.Event = class { constructor(type) { this.type = type; } };
  b.chrome.scripting.executeScript = async ({ func, args }) => [{ result: func(...(args || [])) }];
  b.sb.pageScript('read', {});
  doc.hit = doc.root.children[0];
  const calls = [];
  b.chrome.debugger.sendCommand = async (_t, method, params) => { calls.push(method); if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased' && b.nav) b.nav(tabs[0]); return {}; };
  if (attach) b.chrome.debugger.attach = attach;
  return Object.assign(b, { tabs, doc, calls }); // same object: tests set b.nav
}
test('click waits for a navigation to finish and says the URL changed; a click that does nothing says Same page', async () => {
  const c = clickBoot();
  c.nav = (t) => { t.status = 'loading'; setTimeout(() => { t.status = 'complete'; t.url = 'https://b.test/next'; t.title = 'B'; }, 700); };
  const r = await c.sb.run('click', { ref: '1' });
  assert.match(r.text, /URL changed to https:\/\/b\.test\/next/);
  assert.doesNotMatch(r.text, /still loading/); // it waited for load
  c.nav = undefined;
  const r2 = await c.sb.run('click', { ref: '1' });
  assert.match(r2.text, /Same page/);
});

test('key waits for the load it started and reports the URL change', async () => {
  const c = clickBoot();
  c.chrome.debugger.sendCommand = async (_t, method, params) => { if (params?.type === 'keyUp') { c.tabs[0].status = 'loading'; setTimeout(() => { c.tabs[0].status = 'complete'; c.tabs[0].url = 'https://a.test/search?q=1'; }, 600); } return {}; };
  const r = await c.sb.run('key', { keys: 'Enter' });
  assert.match(r.text, /^Pressed Enter\./);
  assert.match(r.text, /URL changed to https:\/\/a\.test\/search\?q=1/);
});

// ---- debugger granted but not attachable ----
test('click with a ref falls back to element.click() when the debugger cannot attach, and says so', async () => {
  const c = clickBoot({ attach: async () => { throw new Error('Cannot attach to this target.'); } });
  let clicked = 0;
  c.doc.root.children[0].click = () => clicked++;
  const r = await c.sb.run('click', { ref: '1' });
  assert.equal(clicked, 1);
  assert.match(r.text, /fallback/i);
  assert.match(r.text, /debugger/i);
  await assert.rejects(c.sb.run('click', { coordinate: [5, 5] }), /debugger is not attached.*side panel/is); // no ref: no fallback
});

test('scroll falls back to window.scrollBy when the debugger cannot attach; type, key and screenshot give an actionable error', async () => {
  const c = clickBoot({ attach: async () => { throw new Error('Cannot attach to this target.'); } });
  const by = [];
  c.sb.window.scrollBy = (x, y) => by.push([x, y]);
  c.sb.innerHeight = 600; c.sb.innerWidth = 1000;
  const r = await c.sb.run('scroll', { direction: 'down' });
  assert.deepEqual(by, [[0, 480]]);
  assert.match(r.text, /fallback/i);
  for (const [cmd, a] of [['key', { keys: 'Enter' }], ['screenshot', {}]]) await assert.rejects(c.sb.run(cmd, a), /Chrome's debugger is not attached.*Close DevTools.*side panel/s, cmd);
  c.doc.activeElement = c.doc.root.children[1];
  c.doc.root.children[1].select = () => {};
  await assert.rejects(c.sb.run('type', { text: 'hi' }), /Chrome's debugger is not attached/);
});

// ---- PDF text: fetch the tab's own url, upload to the server's slot ----
const PDF_URL = 'https://school.test/course/week1.pdf';
const pdfBytes = (n = 100) => { const u = new Uint8Array(n); u.set(Buffer.from('%PDF-1.4\n')); return u; };
function resp({ status = 200, headers = {}, chunks = [pdfBytes()], url = PDF_URL } = {}) {
  let i = 0, cancelled = false;
  return { ok: status >= 200 && status < 300, status, url, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, body: { cancel() { cancelled = true; }, getReader: () => ({ read: async () => (i < chunks.length && !cancelled ? { done: false, value: chunks[i++] } : { done: true }), cancel() { cancelled = true; } }) } };
}
function pdfBoot(serve) {
  const tabs = [{ id: 10, windowId: 5, status: 'complete', url: PDF_URL, title: 'Week 1' }];
  const b = boot({ tabs });
  const calls = [];
  b.sb.fetch = async (u, o) => { calls.push([u, o]); return u.startsWith('http://localhost:4000/') ? { ok: true, status: 200 } : serve(u, o); };
  b.sb.Blob = Blob; b.sb.TextDecoder = TextDecoder;
  return Object.assign(b, { tabs, calls });
}
const SLOT = { pdfUpload: 'slot-0123456789', expectUrl: PDF_URL };

test('pdf: get_text on a PDF tab fetches exactly the tab url with credentials and posts the bytes to the slot with the control token', async () => {
  const b = pdfBoot(() => resp());
  const r = await b.sb.run('get_text', { ...SLOT });
  assert.equal(r.pdf, true);
  assert.equal(b.calls.length, 2);
  assert.equal(b.calls[0][0], PDF_URL);
  assert.equal(b.calls[0][1].credentials, 'include');
  assert.equal(b.calls[1][0], 'http://localhost:4000/api/chromectl/pdf/slot-0123456789');
  assert.equal(b.calls[1][1].method, 'POST');
  assert.equal(b.calls[1][1].headers.Authorization, 'Bearer old');
  assert.equal(b.calls[1][1].body.size, 100);
  assert.equal((await b.sb.run('read_page', { ...SLOT })).pdf, true); // read_page too
});

test('pdf: without a slot (old server, find) the stub points at get_text and nothing is fetched', async () => {
  const b = pdfBoot(() => resp());
  assert.match((await b.sb.run('get_text', {})).text, /Use get_text/);
  assert.match((await b.sb.run('read_page', { ...SLOT, query: 'x' })).text, /find does not work/);
  assert.equal(b.calls.length, 0);
});

test('pdf: refuses when the tab is no longer on the url the server checked, and never fetches another url', async () => {
  const b = pdfBoot(() => resp());
  await assert.rejects(b.sb.run('get_text', { ...SLOT, expectUrl: 'https://other.test/x.pdf' }), /moved to another page/);
  b.tabs[0].url = 'https://evil.test/steal.pdf'; // navigated after the check
  await assert.rejects(b.sb.run('get_text', { ...SLOT }), /moved to another page/);
  assert.equal(b.calls.length, 0);
});

test('pdf: only http(s) tabs', async () => {
  const b = pdfBoot(() => resp());
  b.tabs[0].url = 'file:///Users/me/a.pdf';
  await assert.rejects(b.sb.run('get_text', { ...SLOT, expectUrl: 'file:///Users/me/a.pdf' }), /Only http\(s\)/);
  assert.equal(b.calls.length, 0);
});

test('pdf: size cap by Content-Length and by the stream itself', async () => {
  const big = 20 * 1024 * 1024;
  const b = pdfBoot(() => resp({ headers: { 'content-length': String(big + 1) } }));
  await assert.rejects(b.sb.run('get_text', { ...SLOT }), /larger than 20 MB/);
  assert.equal(b.calls.length, 1); // never uploaded
  const s = pdfBoot(() => resp({ chunks: [pdfBytes(big / 2), new Uint8Array(big / 2), new Uint8Array(1)] })); // no header
  await assert.rejects(s.sb.run('get_text', { ...SLOT }), /larger than 20 MB/);
  assert.equal(s.calls.length, 1);
  const ok = pdfBoot(() => resp({ chunks: [pdfBytes(big / 2), new Uint8Array(big / 2)] })); // exactly the cap
  assert.equal((await ok.sb.run('get_text', { ...SLOT })).pdf, true);
});

test('pdf: a response that is not a PDF is refused and not uploaded', async () => {
  const b = pdfBoot(() => resp({ headers: { 'content-type': 'text/html' }, chunks: [Buffer.from('<html>Sign in</html>')] }));
  await assert.rejects(b.sb.run('get_text', { ...SLOT }), /did not return a PDF/);
  assert.equal(b.calls.length, 1);
});

test('pdf: 401/403 say the owner must sign in; other errors and network failures are actionable', async () => {
  for (const status of [401, 403]) await assert.rejects(pdfBoot(() => resp({ status })).sb.run('get_text', { ...SLOT }), /needs owner sign-in: call handoff/);
  await assert.rejects(pdfBoot(() => resp({ status: 500 })).sb.run('get_text', { ...SLOT }), /HTTP 500/);
  await assert.rejects(pdfBoot(() => { throw new TypeError('Failed to fetch'); }).sb.run('get_text', { ...SLOT }), /network error/);
});

test('pdf: a redirect to another origin is refused', async () => {
  const b = pdfBoot(() => resp({ url: 'https://login.other.test/sso' }));
  await assert.rejects(b.sb.run('get_text', { ...SLOT }), /redirected to another site/);
  assert.equal(b.calls.length, 1);
});

test('pdf: the server rejecting the upload is reported', async () => {
  const b = pdfBoot(() => resp());
  const f = b.sb.fetch;
  b.sb.fetch = async (u, o) => (u.startsWith('http://localhost') ? { ok: false, status: 404 } : f(u, o));
  await assert.rejects(b.sb.run('get_text', { ...SLOT }), /did not accept the PDF \(HTTP 404\)/);
});

test('pdf: the command guard only lets a well-formed slot and an http(s) expectUrl through', () => {
  const ck = (a) => vm.runInContext('bhCheckCmd', boot().sb)('get_text', a);
  assert.equal(ck({ ...SLOT }), null);
  assert.ok(ck({ pdfUpload: 'x', expectUrl: PDF_URL })); // too short
  assert.ok(ck({ pdfUpload: '../../etc/passwd-aaaa', expectUrl: PDF_URL }));
  assert.ok(ck({ pdfUpload: 'slot-0123456789' })); // no url
  assert.ok(ck({ pdfUpload: 'slot-0123456789', expectUrl: 'file:///x.pdf' }));
});

// ---- the "Boathouse is using this tab" pill follows the working tab and never outlives the work ----
function pillBoot() {
  const tabs = [10, 11].map((id) => ({ id, windowId: 5, status: 'complete', url: `https://a.test/${id}`, title: 'A' })); // the Boathouse group; the owner's own tab 99 is not in it
  const b = boot({ tabs });
  const on = new Set(); const ever = new Set();
  b.chrome.scripting.executeScript = async ({ target, func, args }) => { if (func.name === 'pillScript') { (args[0] ? on.add(target.tabId) : on.delete(target.tabId)); ever.add(target.tabId); } return [{ result: undefined }]; };
  return Object.assign(b, { tabs, on, ever });
}

test('pill: only the working tab has it; moving to another tab takes it off the old one; the owner\'s other tabs never get one', async () => {
  const b = pillBoot();
  await b.sb.run('get_text', { tabId: 10 });
  assert.deepEqual([...b.on], [10]);
  await b.sb.run('get_text', { tabId: 11 });
  await tick();
  assert.deepEqual([...b.on], [11]);
  await assert.rejects(b.sb.run('get_text', { tabId: 99 }), /not in the Boathouse group/);
  assert.equal(b.ever.has(99), false);
});

test('pill: gone when the connection drops, and after the run has been quiet for a minute', async () => {
  const b = pillBoot();
  await tick();
  open(b.socks[0]);
  await b.sb.run('get_text', { tabId: 10 });
  assert.deepEqual([...b.on], [10]);
  b.socks[0].onclose({ code: 1006, reason: '' });
  await tick();
  assert.deepEqual([...b.on], []);
  // quiet: a command from the server arms the idle timer; when it fires the pill is removed
  await b.sb.run('get_text', { tabId: 10 });
  assert.deepEqual([...b.on], [10]);
  b.sb.onServer({ send() {} }, { id: '1', cmd: 'tabs_list', args: {} });
  await tick();
  const t = b.timers.at(-1);
  assert.equal(t.ms, 60000);
  t.f();
  await tick();
  assert.deepEqual([...b.on], []);
});

test('pill: Stop and turning control off remove it from every Boathouse tab', async () => {
  const b = pillBoot();
  await b.sb.run('get_text', { tabId: 10 });
  b.on.add(11); // left on an earlier tab by an older version
  await b.sb.setStopped(true);
  await tick();
  assert.deepEqual([...b.on], []);
  const c = pillBoot();
  await c.sb.run('get_text', { tabId: 10 });
  await c.sb.disable();
  await tick();
  assert.deepEqual([...c.on], []);
});

test('pill: a tab the owner drags out of the group loses it; a reload re-adds it only on the working tab while the agent is active', async () => {
  const b = pillBoot();
  await tick();
  open(b.socks[0]);
  await b.sb.run('get_text', { tabId: 10 });
  b.ev('lastCmd = Date.now()');
  b.on.clear();
  await b.chrome.tabs.fireUpdated(11, { status: 'complete' }); // not the working tab
  assert.deepEqual([...b.on], []);
  await b.chrome.tabs.fireUpdated(10, { status: 'complete' }); // reload of the working tab
  assert.deepEqual([...b.on], [10]);
  b.tabs.splice(0, 1); // the owner drags tab 10 out of the group
  await b.chrome.tabs.fireUpdated(10, { groupId: -1 });
  assert.deepEqual([...b.on], []);
  await b.chrome.tabs.fireUpdated(10, { status: 'complete' }); // no longer ours: never re-marked
  assert.deepEqual([...b.on], []);
  const q = pillBoot(); // an agent that has been quiet for over a minute: a reload by the owner gets no pill
  await tick();
  open(q.socks[0]);
  await q.sb.run('get_text', { tabId: 10 });
  q.ev('lastCmd = Date.now() - 61000');
  q.on.clear();
  await q.chrome.tabs.fireUpdated(10, { status: 'complete' });
  assert.deepEqual([...q.on], []);
});

test('browsing: hello asks for it; a server frame is cleaned, stored for the panel and returned by status; web-supplied junk is dropped', async () => {
  const b = boot();
  await tick();
  open(b.socks[0]);
  assert.equal(b.sent.find(([, m]) => m.type === 'hello')[1].browsing, true);
  const saved = [];
  b.chrome.storage.session.set = async (o) => { saved.push(o); };
  const long = 'x'.repeat(500) + '\n<b>';
  b.socks[0].onmessage({ data: JSON.stringify({ type: 'browsing', bots: { b1: { held: false, at: 5, steps: [{ id: 1, text: long, state: 'current' }, { id: 2, text: 'ok', state: '<img>' }, 'junk'] }, 'bad id!': { steps: [] }, b2: 'nope' } }) });
  await tick();
  assert.deepEqual(Object.keys(saved.at(-1).browsing), ['b1']);
  const steps = saved.at(-1).browsing.b1.steps;
  assert.equal(steps.length, 2);
  assert.ok(steps[0].text.length <= 120 && !steps[0].text.includes('\n'));
  assert.deepEqual(JSON.parse(JSON.stringify(steps.map((s) => s.state))), ['current', 'done']);
  assert.deepEqual(JSON.parse(JSON.stringify(b.ev('browsing'))), JSON.parse(JSON.stringify(saved.at(-1).browsing)));
});

test('browsing: a frame is never taken for a reply or a command', async () => {
  const b = boot();
  await tick();
  open(b.socks[0]);
  const n = b.sent.length;
  b.socks[0].onmessage({ data: JSON.stringify({ type: 'browsing', bots: {} }) });
  await tick();
  assert.equal(b.sent.length, n); // no error frame answering a "command"
});

test('control:takeover asks the server and mirrors the answer into the stored state', async () => {
  const b = boot();
  await tick();
  open(b.socks[0]);
  const saved = [];
  b.chrome.storage.session.set = async (o) => { saved.push(o); };
  const msg = b.sb.controlMessage({ type: 'control:takeover', agentId: 'b1', on: true });
  await tick();
  const req = b.sent.find(([, m]) => m.type === 'takeover:set')[1];
  assert.deepEqual([req.agentId, req.on], ['b1', true]);
  b.socks[0].onmessage({ data: JSON.stringify({ id: req.id, ok: true, result: { held: true } }) });
  assert.equal((await msg).held, true);
  assert.equal(saved.at(-1).browsing.b1.held, true);
});

test('debugger gone after hello: click and screenshot fail with the inactive message and tell the server granted:false once', async () => {
  const b = boot({ perm: true, dbg: true, tabs: [{ id: 5, url: 'https://a.test/', status: 'complete' }] });
  await tick();
  open(b.socks[0]);
  assert.equal(b.sent.find(([, m]) => m.type === 'hello')[1].granted, true);
  delete b.chrome.debugger; // granted-but-inactive: the API vanishes from the worker
  for (const cmd of ['click', 'screenshot']) {
    await assert.rejects(b.ev(`run(${JSON.stringify(cmd)}, { tabId: 5, coordinate: [1, 1] })`), (e) => /not allowed yet/.test(e.message) && /reading pages still works/i.test(e.message));
  }
  const states = b.sent.filter(([, m]) => m.type === 'state' && m.granted === false);
  assert.equal(states.length, 1); // only on the change, not per failure
});
