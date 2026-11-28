import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASK_TEXT, BROWSE_STALE_MS, WORDS, browseApproval, browsingNow, moodOf, pageInfo, statusLine, watchFor } from './browse-core.js';

test('pageInfo: ordinary pages only; title and url are bounded one-line data', () => {
  const p = pageInfo({ url: 'https://www.runblog.example/guides/trail?x=1#frag', title: '  Trail\n runners \t compared  ', favIconUrl: 'https://runblog.example/f.ico' });
  assert.equal(p.title, 'Trail runners compared');
  assert.equal(p.host, 'runblog.example');
  assert.equal(p.where, 'runblog.example/guides/trail');
  assert.equal(p.key, 'https://www.runblog.example/guides/trail?x=1'); // no fragment
  assert.equal(p.favicon, 'https://runblog.example/f.ico');
  for (const url of ['chrome://extensions', 'file:///etc/passwd', 'javascript:alert(1)', 'about:blank', '', undefined, 'https://chromewebstore.google.com/detail/x']) assert.equal(pageInfo({ url, title: 'x' }), null, String(url));
  assert.equal(pageInfo({ url: 'https://a.example/', title: 'x'.repeat(900) }).title.length, 200);
  assert.equal(pageInfo({ url: 'https://a.example/', title: '' }).title, 'a.example'); // no title: the host
  assert.equal(pageInfo({ url: 'https://a.example/', title: 't', favIconUrl: 'javascript:1' }).favicon, '');
});

test('page text is never part of the ask: a fixed question, no placeholders', () => {
  assert.ok(!/[{}$<>]/.test(ASK_TEXT));
});

test('browsingNow: fresh steps are browsing, stale ones are not; held pauses the current step', () => {
  const now = 1_000_000;
  const frame = { b1: { held: false, at: now - 5000, steps: [{ id: '1', text: 'Opened runblog.example', state: 'done' }, { id: '2', text: 'Reading runblog.example', state: 'current' }, { id: '3', text: 'Clicked a button', state: 'error' }] } };
  const a = browsingNow(frame, 'b1', now);
  assert.equal(a.active, true);
  assert.deepEqual(a.rows.map((r) => r.state), ['done', 'current', 'error']);
  assert.equal(browsingNow(frame, 'b1', now + BROWSE_STALE_MS + 1).active, false);
  assert.equal(browsingNow(frame, 'other', now).active, false);
  assert.equal(browsingNow(undefined, 'b1', now).active, false);
  const held = browsingNow({ b1: { ...frame.b1, held: true } }, 'b1', now);
  assert.equal(held.held, true);
  assert.deepEqual(held.rows.map((r) => r.state), ['done', 'paused', 'error']);
  const hold = browsingNow({ b1: { held: true, at: 0, steps: [] } }, 'b1', now); // taken over with nothing recent: still a card, so Hand back is reachable
  assert.equal(hold.active, true);
});

test('browsingNow: a pending approval is the last step, waiting; it is not shown while you hold the wheel', () => {
  const now = 5000;
  const ask = { approvalId: 'p1', title: 'Use your Chrome?', summary: 'Click Book appointment on clinic.example' };
  const frame = { b1: { held: false, at: now, steps: [{ id: '1', text: 'Opened clinic.example', state: 'done' }] } };
  const r = browsingNow(frame, 'b1', now, ask);
  assert.equal(r.rows.at(-1).state, 'waiting');
  assert.equal(r.rows.at(-1).text, 'Click Book appointment on clinic.example');
  assert.equal(browsingNow(undefined, 'b1', now, ask).active, true); // an ask alone is enough
  assert.equal(browsingNow({ b1: { ...frame.b1, held: true } }, 'b1', now, ask).rows.some((x) => x.state === 'waiting'), false);
});

test('step text from the server is re-bounded and cannot carry markup into state', () => {
  const rows = browsingNow({ b: { at: 1, steps: [{ id: 7, text: 'a\n'.repeat(200), state: '<script>' }] } }, 'b', 2).rows;
  assert.equal(rows[0].text.includes('\n'), false);
  assert.ok(rows[0].text.length <= 120);
  assert.equal(rows[0].state, 'done'); // unknown state -> done, never a class name from the wire
});

test('browseApproval: only this Bot, only chrome/browse, oldest first', () => {
  const list = [{ approvalId: 'x', botId: 'b2', toolName: 'chrome', createdAt: 1 }, { approvalId: 'y', botId: 'b1', toolName: 'bash', createdAt: 2 }, { approvalId: 'z', botId: 'b1', toolName: 'browse', createdAt: 4 }, { approvalId: 'w', botId: 'b1', toolName: 'chrome', createdAt: 3 }];
  assert.equal(browseApproval(list, 'b1').approvalId, 'w');
  assert.equal(browseApproval(list, 'nobody'), undefined);
  assert.equal(browseApproval(null, 'b1'), undefined);
});

test('moodOf / statusLine use plain words', () => {
  assert.equal(moodOf({ status: 'idle' }), 'idle');
  assert.equal(moodOf({ status: 'thinking' }), 'thinking');
  assert.equal(moodOf({ status: 'idle' }, { browsing: true }), 'working');
  assert.equal(moodOf({ status: 'working' }, { needsYou: true }), 'waiting');
  assert.equal(moodOf({ status: 'working' }, { held: true }), 'idle');
  assert.deepEqual(Object.values(WORDS), ['Ready', 'Thinking', 'Working', 'Needs you']);
  assert.equal(statusLine('working', false, [{ state: 'current', text: 'Reading shoe reviews' }]), 'Working. Reading shoe reviews');
  assert.equal(statusLine('idle', false, []), 'Ready');
  assert.equal(statusLine('idle', true, []), 'You have the wheel');
  assert.equal(statusLine('waiting', false, [{ state: 'waiting', text: 'Wants to click Book' }]), 'Needs you. Wants to click Book');
});

test('watchFor matches the page without its #fragment', () => {
  const w = [{ id: '1', url: 'https://a.example/p?x=1' }, { id: '2', url: 'bad' }];
  assert.equal(watchFor(w, 'https://a.example/p?x=1').id, '1');
  assert.equal(watchFor(w, 'https://a.example/q'), undefined);
  assert.equal(watchFor(undefined, 'k'), undefined);
});
