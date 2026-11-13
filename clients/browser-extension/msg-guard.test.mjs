import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const read = (n) => readFileSync(new URL(n, import.meta.url), 'utf8');
const ID = 'abcdefghijklmnopabcdefghijklmnop';
const BASE = `chrome-extension://${ID}/`;
const ctx = vm.createContext({});
vm.runInContext(read('msg-guard.js') + ';globalThis.m = bhCheckMessage; globalThis.c = bhCheckCmd', ctx);
const chk = (msg, sender) => ctx.m(msg, sender, ID, BASE);
const panel = { id: ID, url: BASE + 'sidepanel.html', origin: BASE.slice(0, -1) };
const optionsTab = { ...panel, url: BASE + 'options.html', tab: { id: 3 } }; // options opens in a tab but is still an extension page
const web = { id: ID, url: 'https://evil.example/x', tab: { id: 9 } }; // the pill's isolated world in a web page

test('wrong or missing sender id is rejected, even for stop', () => {
  for (const type of ['stop', 'control:sites', 'send']) assert.ok(chk({ type, sites: [], mode: 'page' }, { ...panel, id: 'otherextension' }));
  assert.ok(chk({ type: 'stop' }, { url: BASE + 'x.html' }));
  assert.ok(chk({ type: 'stop' }, undefined));
});

test('a web-page context may only stop', () => {
  assert.equal(chk({ type: 'stop' }, web), null);
  const spoofs = [{ type: 'control:sites', sites: ['evil.com'] }, { type: 'control:pair' }, { type: 'control:enable' }, { type: 'control:disable' }, { type: 'control:stop', on: false }, { type: 'send', mode: 'page' }, { type: 'test' }, { type: 'approve', id: 'x', ok: true, allowSite: true }];
  for (const s of spoofs) assert.ok(chk(s, web), s.type);
  // a url that merely contains our base, or a lookalike origin, is not an extension page
  assert.ok(chk({ type: 'test' }, { id: ID, url: 'https://evil.example/' + BASE }));
  assert.ok(chk({ type: 'test' }, { ...panel, origin: 'https://evil.example' }));
});

test('extension pages: bad shapes rejected', () => {
  const bad = [
    { type: 'control:sites', sites: ['a.com'] }, { type: 'control:stop', on: 'yes' }, { type: 'control:stop' },
    { type: 'send', mode: 'all' }, { type: 'send', mode: 'page', note: 'x'.repeat(5001) }, { type: 'send', mode: 'page', note: 5 },
    { type: 'approve', id: 5, ok: true }, { type: 'approve', id: 'x', ok: 'true' }, { type: 'approve', id: 'x', ok: true, allowSite: 1 },
    { type: 'nope' }, { type: 5 }, {}, null, 'stop', [],
  ];
  for (const b of bad) assert.ok(chk(b, panel), JSON.stringify(b)?.slice(0, 60));
});

test('extension pages: valid messages pass', () => {
  const ok = [
    { type: 'control:stop', on: true },
    { type: 'send', mode: 'selection', note: 'hi' }, { type: 'send', mode: 'page', note: 'x'.repeat(5000) }, { type: 'send', mode: 'page' }, { type: 'test' }, { type: 'stop' },
    { type: 'approve', id: 'abc', ok: false, allowSite: false }, { type: 'control:status' }, { type: 'control:pair' }, { type: 'control:pair-panel' }, { type: 'control:enable' }, { type: 'control:disable' },
  ];
  for (const m of ok) assert.equal(chk(m, panel), null, m.type);
  assert.equal(chk({ type: 'control:enable' }, optionsTab), null);
});

test('server commands: allowlist and field types', () => {
  const ok = [
    ['navigate', { url: 'https://example.com/a?b=1', tabId: 4 }], ['navigate', { url: 'http://x.test' }], ['tab_new', {}], ['tab_new', { url: 'https://a.test' }], ['tabs_list'],
    ['click', { ref: '12' }], ['click', { coordinate: [10.5, 20] }], ['type', { ref: '3', text: 'hello' }], ['key', { keys: 'ctrl+a' }],
    ['scroll', { direction: 'down', amount: 2 }], ['info', { tabId: 1, ref: null }], ['screenshot', {}], ['read_page', { tabId: 2 }], ['read_page', { offset: 300, viewport_only: true, query: 'Sign in' }], ['type', { ref: '2', text: 'x', append: true }], ['get_text', {}],
    ['confirm', { text: 'Click on x.com', site: 'x.com', offerAllowSite: true }], ['tab_close', { tabId: 1 }], ['tab_switch', { tabId: 1 }],
  ];
  for (const [cmd, args] of ok) assert.equal(ctx.c(cmd, args), null, cmd);
  const bad = [
    ['eval', {}], ['__proto__', {}], ['toString', {}], [undefined, {}], [5, {}], ['click', []], ['click', 'x'], ['navigate', { url: 'javascript:alert(1)' }], ['navigate', { url: 'https://a.test/' + 'x'.repeat(2100) }],
    ['navigate', { url: 5 }], ['navigate', { url: 'https://a.test', tabId: '4' }], ['navigate', { tabId: 1.5 }], ['type', { text: 'x'.repeat(100001) }], ['type', { text: 5 }], ['click', { ref: 'x'.repeat(17) }],
    ['click', { coordinate: [1] }], ['click', { coordinate: [1, NaN] }], ['click', { coordinate: ['1', 2] }], ['click', { coordinate: [Infinity, 2] }], ['key', { keys: 'x'.repeat(65) }], ['key', {}],
    ['scroll', { direction: 'sideways' }], ['scroll', { amount: NaN }], ['scroll', { amount: '2' }], ['confirm', { text: 5 }],
    ['read_page', { offset: -1 }], ['read_page', { offset: 1.5 }], ['read_page', { viewport_only: 'yes' }], ['read_page', { query: 'x'.repeat(201) }], ['read_page', { query: 5 }], ['type', { text: 'x', append: 'yes' }],
  ];
  for (const [cmd, args] of bad) assert.ok(ctx.c(cmd, args), `${cmd} ${JSON.stringify(args)?.slice(0, 40)}`);
  assert.equal(ctx.c('tabs_list', undefined), null);
});

test('every command run() handles is in the validator, and every permission request uses the shared set', () => {
  const cases = [...read('control.js').matchAll(/case '([a-z_]+)':/g)].map((m) => m[1]);
  const known = ['confirm', 'navigate', 'tab_new', 'tabs_list', 'tab_close', 'tab_switch', 'info', 'read_page', 'get_text', 'screenshot', 'click', 'type', 'key', 'scroll', 'handoff', 'detect_gate'];
  for (const c of known) assert.ok(cases.includes(c), c);
  for (const c of cases.filter((x) => known.includes(x))) assert.equal(ctx.c(c, {}) === 'unknown command', false, c);
  for (const f of ['options.js', 'onboarding.js', 'sidepanel.js']) assert.doesNotMatch(read(f), /permissions\.request\(\{[^)]*all_urls/, f);
  for (const f of ['options.js', 'onboarding.js', 'sidepanel.js']) assert.match(read(f), /permissions\.request\(BH_CTL_PERMS\)/, f);
  assert.match(read('control.js'), /permissions\.contains\(BH_CTL_PERMS\)/);
  assert.match(read('options.js'), /permissions\.contains\(BH_CTL_PERMS\)/);
  for (const h of ['onboarding.html', 'sidepanel.html', 'options.html']) assert.match(read(h), /control-state\.js/, h);
});

test('manifest: minimal, locked down, no external connections', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.equal(m.version, '0.4.3');
  assert.deepEqual(m.permissions.sort(), ['activeTab', 'alarms', 'contextMenus', 'debugger', 'scripting', 'sidePanel', 'storage', 'tabs']); // Chrome forbids debugger in optional_permissions
  assert.deepEqual(m.optional_permissions.sort(), ['tabGroups']);
  assert.deepEqual(m.externally_connectable, { ids: [], matches: [] });
  assert.match(m.content_security_policy.extension_pages, /script-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'/);
  assert.equal(m.web_accessible_resources, undefined);
  assert.equal(m.content_scripts, undefined);
  assert.doesNotMatch(read('background.js'), /onMessageExternal/);
  for (const h of ['approve', 'onboarding', 'options', 'sidepanel']) {
    const html = read(h + '.html');
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i, h + ' has an inline script');
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, h + ' has an inline handler');
  }
});

// Loads the real background.js with a fake chrome; checks a spoofed message is refused before anything runs.
function boot() {
  let listener;
  const calls = { fetch: 0, ws: 0, set: 0 };
  const ev = () => ({ addListener() {} });
  const chrome = {
    runtime: { id: ID, getURL: (p = '') => BASE + p, onMessage: { addListener: (f) => (listener = f) }, onStartup: ev(), onInstalled: ev() },
    storage: { local: { get: async () => ({}), set: async () => { calls.set++; } }, onChanged: ev() },
    permissions: { contains: async () => true, onAdded: ev(), onRemoved: ev() },
    action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    sidePanel: { setPanelBehavior: async () => {} }, commands: { onCommand: ev() }, contextMenus: { onClicked: ev(), create() {} },
    tabs: { onUpdated: ev(), onRemoved: ev(), onCreated: ev(), query: async () => [] }, scripting: {},
  };
  const sb = { chrome, navigator: { userAgent: 'Chrome' }, console, setTimeout, clearTimeout, setInterval, crypto, fetch: async () => { calls.fetch++; return { ok: true, status: 200 }; }, WebSocket: class { constructor() { calls.ws++; } } };
  sb.importScripts = (...fs) => fs.forEach((f) => vm.runInContext(read(f), sb, { filename: f }));
  vm.createContext(sb);
  vm.runInContext(read('background.js'), sb, { filename: 'background.js' });
  const send = (msg, sender) => new Promise((resolve) => { const keep = listener(msg, sender, resolve); if (keep !== true) setImmediate(() => resolve('no reply')); });
  return { send, calls };
}

test('background.js: spoofed messages get ok:false and never reach storage, fetch or the socket', async () => {
  const { send, calls } = boot();
  for (const msg of [{ type: 'control:sites', sites: ['evil.com'] }, { type: 'control:pair' }, { type: 'control:enable' }, { type: 'send', mode: 'page' }, { type: 'test' }]) {
    for (const sender of [{ id: 'other', url: BASE + 'sidepanel.html' }, { id: ID, url: 'https://evil.example/', tab: { id: 1 } }]) {
      const r = await send(msg, sender);
      assert.equal(r.ok, false, msg.type);
    }
  }
  assert.equal(calls.fetch, 0);
  assert.equal(calls.ws, 0);
  assert.equal(calls.set, 0);
  const stop = await send({ type: 'stop' }, { id: ID, url: 'https://evil.example/', tab: { id: 1 } });
  assert.equal(stop.ok, true); // fail-safe path still works from a page
  assert.equal((await send({ type: 'control:stop', on: 'yes' }, { id: ID, url: BASE + 'sidepanel.html' })).ok, false);
});

test('control:offer / unoffer: panel only, integer tab id; a web page or another extension cannot offer a tab', () => {
  for (const type of ['control:offer', 'control:unoffer']) {
    assert.equal(chk({ type, tabId: 7 }, panel), null);
    assert.equal(chk({ type, tabId: 0 }, optionsTab), null);
    for (const bad of [{}, { tabId: '7' }, { tabId: 1.5 }, { tabId: -1 }, { tabId: null }, { tabId: [7] }, { tabId: NaN }]) assert.ok(chk({ type, ...bad }, panel), JSON.stringify(bad));
    assert.ok(chk({ type, tabId: 7 }, web), 'web-page context'); // pill world in a page
    assert.ok(chk({ type, tabId: 7 }, { ...web, url: 'https://evil.example/' + BASE }), 'lookalike url');
    assert.ok(chk({ type, tabId: 7 }, { ...panel, id: 'otherextension' }), 'other extension');
    assert.ok(chk({ type, tabId: 7 }, { ...panel, origin: 'https://evil.example' }), 'spoofed origin');
    assert.ok(chk({ type, tabId: 7 }, undefined));
  }
});

test('control:takeover and send agentId: panel only, Bot id shaped', () => {
  assert.equal(chk({ type: 'control:takeover', agentId: 'bot-1', on: true }, panel), null);
  for (const bad of [{}, { agentId: 'a', on: 'yes' }, { agentId: '', on: true }, { agentId: 'a/b', on: true }, { agentId: 'x'.repeat(65), on: false }, { agentId: 5, on: true }]) assert.ok(chk({ type: 'control:takeover', ...bad }, panel), JSON.stringify(bad));
  assert.ok(chk({ type: 'control:takeover', agentId: 'a', on: true }, web)); // a web page cannot take the wheel
  assert.equal(chk({ type: 'send', mode: 'page', agentId: 'bot-1' }, panel), null);
  assert.ok(chk({ type: 'send', mode: 'page', agentId: '../x' }, panel));
  assert.ok(chk({ type: 'send', mode: 'page', agentId: 5 }, panel));
});

test('bhCleanBrowsing bounds what a frame can put in storage', () => {
  const clean = vm.runInContext('bhCleanBrowsing', ctx);
  const o = clean({ b1: { held: 1, at: 'x', steps: Array.from({ length: 20 }, (_, i) => ({ id: i, text: ' a  b\n'.repeat(80), state: i % 2 ? 'error' : 'weird' })) }, '': {}, 'a b': {} });
  assert.deepEqual([...Object.keys(o)], ['b1']);
  assert.equal(o.b1.held, false); // only literal true
  assert.equal(o.b1.at, 0);
  assert.equal(o.b1.steps.length, 8);
  assert.ok(o.b1.steps.every((s) => s.text.length <= 120 && !/\n/.test(s.text) && ['done', 'error', 'current'].includes(s.state)));
  assert.deepEqual(Object.keys(clean(null)), []);
  assert.deepEqual(Object.keys(clean([1])), []);
});
