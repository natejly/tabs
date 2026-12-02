import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const ctx = vm.createContext({ URL, URLSearchParams });
vm.runInContext(readFileSync(new URL('./msg-guard.js', import.meta.url), 'utf8') + ';globalThis.p = bhParseHandoff', ctx);
const q = (bot, url) => '?' + new URLSearchParams({ bot, url });

test('handoff accepts a Bot id and an http(s) page, nothing else', () => {
  assert.deepEqual({ ...ctx.p(q('bot-1', 'https://example.com/a?b=1')) }, { bot: 'bot-1', url: 'https://example.com/a?b=1' });
  for (const u of ['javascript:alert(1)', 'file:///etc/passwd', 'chrome://settings', 'data:text/html,x', 'nope', '']) assert.equal(ctx.p(q('bot-1', u)), null, u);
  for (const b of ['', 'a b', '../x', 'x'.repeat(65)]) assert.equal(ctx.p(q(b, 'https://a.test/')), null, b);
  assert.equal(ctx.p(''), null);
});
test('the page is wired to the parser and opens the side panel from a click', () => {
  const js = readFileSync(new URL('./handoff.js', import.meta.url), 'utf8');
  assert.match(js, /bhParseHandoff\(location\.search\)/);
  assert.match(js, /go\.onclick/);
  assert.match(js, /sidePanel\.open/);
  assert.match(readFileSync(new URL('./handoff.html', import.meta.url), 'utf8'), /msg-guard\.js/);
});
