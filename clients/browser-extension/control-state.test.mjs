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
