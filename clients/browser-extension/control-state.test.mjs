import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const ctx = vm.createContext({});
vm.runInContext(readFileSync(new URL('./control-state.js', import.meta.url), 'utf8') + ';globalThis.f = effectiveControlEnabled', ctx);

test('control is on by default once all-sites access is granted; an explicit choice wins', () => {
  assert.equal(ctx.f(undefined, true), true);
  assert.equal(ctx.f(undefined, false), false);
  assert.equal(ctx.f(false, true), false);
  assert.equal(ctx.f(true, false), true);
});

test('options page, service worker and manifest all use the shared state', () => {
  const read = (n) => readFileSync(new URL(n, import.meta.url), 'utf8');
  assert.match(read('options.js'), /effectiveControlEnabled\(/);
  assert.match(read('control.js'), /effectiveControlEnabled\(/);
  assert.match(read('options.html'), /control-state\.js/);
  assert.match(read('background.js'), /control-state\.js/);
  assert.match(read('control.js'), /granted: await chrome\.permissions\.contains\(BH_CTL_PERMS\)/);
  assert.match(read('sidepanel.js'), /st\.enabled && st\.granted/);
  assert.match(read('options.js'), /&& granted/);
});

test('BH_CTL_PERMS asks only for what the manifest lists as optional (Chrome rejects the whole request otherwise)', () => {
  const m = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url), 'utf8'));
  const perms = vm.runInContext('BH_CTL_PERMS', ctx);
  for (const p of perms.permissions) assert.ok(m.optional_permissions.includes(p), p);
  for (const o of perms.origins) assert.ok(m.optional_host_permissions.includes(o), o);
  for (const p of ['debugger', 'declarativeNetRequest', 'devtools', 'geolocation', 'mdns', 'proxy', 'tts', 'ttsEngine', 'wallpaper']) assert.ok(!m.optional_permissions.includes(p), p + ' is not allowed as optional');
});

const tab = vm.createContext({ URL });
vm.runInContext(readFileSync(new URL('./control-state.js', import.meta.url), 'utf8') + ';globalThis.host = bhTabHost; globalThis.live = bhOfferLive; globalThis.MS = BH_OFFER_MS', tab);

test('chip host: ordinary http(s) pages only', () => {
  assert.equal(tab.host('https://canvas.yale.edu/courses/1'), 'canvas.yale.edu');
  assert.equal(tab.host('http://localhost:3000/x'), 'localhost');
  for (const u of ['chrome://settings', 'chrome-extension://abc/sidepanel.html', 'file:///etc/hosts', 'about:blank', 'view-source:https://a.test', 'javascript:alert(1)', 'https://chromewebstore.google.com/detail/x', 'https://chrome.google.com/webstore/detail/x', '', undefined, 'not a url'])
    assert.equal(tab.host(u), null, String(u));
  assert.equal(tab.host('https://chrome.google.com/other'), 'chrome.google.com');
});

test('offers: live until 10 minutes, a re-offer refreshes, expired and unknown tabs are refused and dropped', () => {
  const offers = new Map([[5, 1000]]);
  assert.equal(tab.live(offers, 5, 1000 + tab.MS), true);
  assert.equal(tab.live(offers, 6, 1000), false); // never offered
  assert.equal(tab.live(offers, 5, 1000 + tab.MS + 1), false);
  assert.equal(offers.has(5), false); // expiry drops it
  offers.set(5, 1000 + tab.MS); // re-offer on a later send
  assert.equal(tab.live(offers, 5, 1000 + tab.MS * 1.5), true);
});

test('control.js: tabFor adopts only a live offer, behind isEnabled and hasControl, and unoffer / stop / disable / drag-out drop it', () => {
  const src = readFileSync(new URL('./control.js', import.meta.url), 'utf8');
  assert.match(src, /bhOfferLive\(offers, tabId, Date\.now\(\)\)\) t = await adoptOffered/);
  assert.match(src, /async function adoptOffered[\s\S]{0,200}isEnabled\(\)\)[^\n]*hasControl\(\)/);
  assert.match(src, /control:offer'\) \{\s*if \(!\(await isEnabled\(\)\) \|\| !\(await hasControl\(\)\)\)/);
  assert.match(src, /onRemoved\.addListener\(\(id\) => offers\.delete\(id\)\)/);
  assert.match(src, /offers\.clear\(\);\s*\n\s*detachAll/); // disable
  assert.match(src, /if \(v\) \{\s*offers\.clear\(\)/); // stop
  assert.match(src, /offers\.delete\(id\); return mark\(id, false\)/); // dragged out
});
