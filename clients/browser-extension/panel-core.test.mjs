import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvalActions, approvalsByBot, bubbleTone, contrast, controlLabel, eventsUrl, isBusy, maxUpdatedSeq, mergeEntry, pickerBots, tabRows, toRows } from './panel-core.js';

const e = (entryId, seq, updatedSeq, body) => ({ entryId, seq, updatedSeq, agentId: 'a', sessionId: 's', createdAt: 0, body });
const text = (t, streaming) => ({ kind: 'assistant_text', text: t, streaming });

test('mergeEntry: streaming snapshots replace by entryId, stale ones are ignored, order follows seq', () => {
  let l = [];
  l = mergeEntry(l, e('2', 2, 5, text('Hel', true)));
  l = mergeEntry(l, e('1', 1, 4, { kind: 'user_message', text: 'hi' }));
  l = mergeEntry(l, e('2', 2, 7, text('Hello', true)));
  l = mergeEntry(l, e('2', 2, 6, text('Hell', true))); // late duplicate
  assert.deepEqual(l.map((x) => x.entryId), ['1', '2']);
  assert.equal(l[1].body.text, 'Hello');
  assert.equal(maxUpdatedSeq(l), 7);
});

test('toRows: user, streaming reply, tool line, error; held replies and nested tool calls are dropped', () => {
  const rows = toRows([
    e('1', 1, 1, { kind: 'user_message', text: 'go' }),
    e('2', 2, 2, { kind: 'tool_call', name: 'chrome', input: { action: 'navigate' }, status: 'running' }),
    e('3', 3, 3, { kind: 'tool_call', name: 'x', input: {}, status: 'done', via: 'p' }),
    e('4', 4, 4, { kind: 'assistant_text', text: 'secret', streaming: false, held: true }),
    e('5', 5, 5, text('on it', true)),
    e('6', 6, 6, { kind: 'error', message: 'boom' }),
  ]);
  assert.deepEqual(rows.map((r) => r.type), ['user', 'tool', 'agent', 'error']);
  assert.equal(rows[1].text, 'chrome · navigate');
  assert.equal(rows[1].running, true);
  assert.equal(rows[2].streaming, true);
});

test('isBusy: true while a reply streams or a tool runs', () => {
  assert.equal(isBusy([e('1', 1, 1, text('x', true))]), true);
  assert.equal(isBusy([e('1', 1, 1, text('x', false))]), false);
  assert.equal(isBusy([e('1', 1, 1, { kind: 'tool_call', name: 'n', input: {}, status: 'running' })]), true);
});

test('approvals: pending card offers Approve/Deny (+ remember, chat scope); resolved offers none; Touch ID and vault only Deny', () => {
  const base = { kind: 'approval', approvalId: 'p', title: 'T', summary: 's', detail: 'd', status: 'pending' };
  assert.deepEqual(approvalActions(base).map((a) => a.resolution), ['allow-once', 'deny']);
  assert.deepEqual(approvalActions({ ...base, remember: 'Always allow x.com', chatScope: 'chrome' }).map((a) => a.resolution), ['allow-once', 'deny', 'always', 'always-chat']);
  assert.deepEqual(approvalActions({ ...base, grant: true }).map((a) => a.label), ['Approve', 'Deny', 'Always allow']);
  assert.deepEqual(approvalActions({ ...base, strength: 'touchid', remember: 'x' }).map((a) => a.resolution), ['deny']);
  assert.deepEqual(approvalActions({ ...base, vault: { secret: 's' } }).map((a) => a.resolution), ['deny']);
  assert.deepEqual(approvalActions({ ...base, status: 'approved' }), []);
  const [r] = toRows([e('1', 1, 1, { ...base, status: 'denied' })]);
  assert.equal(r.pending, false);
  assert.equal(r.result, 'Denied');
});

test('approvalsByBot: splits the open Bot from the others and counts the rest', () => {
  const p = (id, botId, createdAt) => ({ approvalId: id, agentId: botId, botId, createdAt });
  const { mine, others } = approvalsByBot([p('1', 'a', 2), p('2', 'b', 1), p('3', 'a', 1), p('4', 'b', 3)], 'a');
  assert.deepEqual(mine.map((x) => x.approvalId), ['3', '1']);
  assert.deepEqual(others, { b: 2 });
});

test('controlLabel: off, not connected, stopped, controlling, ready; never an amber tone', () => {
  assert.deepEqual(controlLabel({ enabled: false }), ['off', 'Off']);
  assert.deepEqual(controlLabel({ enabled: true, connected: false }), ['bad', 'Not connected']);
  assert.deepEqual(controlLabel({ enabled: true, connected: true, stopped: true }), ['off', 'Stopped']);
  assert.deepEqual(controlLabel({ enabled: true, connected: true, controlling: true }), ['use', 'Controlling a tab']);
  assert.deepEqual(controlLabel({ enabled: true, connected: true }), ['ok', 'Connected, ready']);
});

test('tabRows: marks the current tab and whether it is in use; falls back to host for the title', () => {
  const rows = tabRows([{ id: 1, windowId: 9, title: '', url: 'https://a.example/x' }, { id: 2, windowId: 9, title: 'B', url: 'about:blank', favIconUrl: 'f.png' }], { current: 2, controlling: true });
  assert.deepEqual(rows.map((r) => [r.title, r.current, r.using]), [['a.example', false, false], ['B', true, true]]);
});

test('pickerBots: main first, hidden and archived out unless open; eventsUrl encodes', () => {
  const a = [{ id: 'z', kind: 'bot', name: 'Zed' }, { id: 'm', kind: 'bot', name: 'Main', isMain: true }, { id: 'h', kind: 'bot', name: 'Hid', hidden: true }, { id: 'c', kind: 'bot', name: 'Arc', archived: true }];
  assert.deepEqual(pickerBots(a, '').map((x) => x.id), ['m', 'z']);
  assert.deepEqual(pickerBots(a, 'h').map((x) => x.id), ['m', 'h', 'z']);
  assert.equal(eventsUrl('http://localhost:1/', 't k', 'a/b', 3), 'http://localhost:1/events?agentId=a%2Fb&since=3&ticket=t%20k');
});

test('agentMark: own emoji kept, legacy robot default and empty are unset', async () => {
  const { agentMark } = await import('./panel-core.js');
  assert.equal(agentMark({ emoji: '🦊' }), '🦊');
  assert.equal(agentMark({ emoji: '🤖' }), '');
  assert.equal(agentMark({ emoji: '' }), '');
  assert.equal(agentMark(undefined), '');
});

test('bubbleTone: every Blade color gets AA text in both themes; non-hex is null', () => {
  for (const hex of ['#2BB3A3', '#F07B6B', '#9B8CF2', '#7FB685', '#5DA9E9', '#F2C14E', '#E58FB5', '#F39A4B']) {
    for (const dark of [false, true]) {
      const t = bubbleTone(hex, dark);
      assert.ok(t && contrast(t.bg, t.fg) >= 4.5, `${hex} dark=${dark}`);
    }
  }
  assert.equal(bubbleTone('teal', true), null);
  assert.equal(bubbleTone(undefined, false), null);
});
