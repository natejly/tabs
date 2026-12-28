import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ACCENTS, THEMES } from './themes.js';
import { activityFor, activityLabel, livePresence, mergeAgent, workingState, accentFgOn, chatUrl, approvalActions, approvalsByBot, bubbleTone, contrast, controlLabel, eventsUrl, isBusy, maxUpdatedSeq, mergeEntry, agentMode, isModeKey, modePatch, nextMode, skipNeedsConfirm, pendingCounts, pickerBots, resolveTheme, retrying, retryDelay, shortError, closeReason, statusLabel, tabRows, toRows } from './panel-core.js';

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
    e('2', 2, 2, { kind: 'tool_call', name: 'boathouse_browser', input: { action: 'navigate' }, status: 'running' }),
    e('3', 3, 3, { kind: 'tool_call', name: 'x', input: {}, status: 'error', via: 'p' }),
    e('3b', 3, 3, { kind: 'tool_call', name: 'boathouse_browser', input: { action: 'navigate' }, status: 'error' }),
    e('3c', 3, 3, { kind: 'thinking', streaming: true }),
    e('4', 4, 4, { kind: 'assistant_text', text: 'secret', streaming: false, held: true }),
    e('5', 5, 5, text('on it', true)),
    e('6', 6, 6, { kind: 'error', message: 'boom' }),
  ]);
  assert.deepEqual(rows.map((r) => r.type), ['user', 'tool', 'agent', 'error']);
  assert.equal(rows[1].text, 'Used the browser · navigate'); // only the failed step stays; running and nested ones are the status line's job
  assert.equal(rows[1].failed, true);
  assert.equal(rows[2].streaming, true);
});

test('isBusy: true while a reply streams or a tool runs', () => {
  assert.equal(isBusy([e('1', 1, 1, text('x', true))]), true);
  assert.equal(isBusy([e('1', 1, 1, text('x', false))]), false);
  assert.equal(isBusy([e('1', 1, 1, { kind: 'tool_call', name: 'n', input: {}, status: 'running' })]), true);
});

test('approvals: pending card offers Approve/Deny (+ remember, chat scope); resolved offers none; Touch ID and vault only Deny', () => {
  const base = { kind: 'approval', approvalId: 'p', title: 'T', summary: 's', detail: 'd', status: 'pending', actionHash: 'h' };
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

test('approvals: rows carry the card hash; no hash = no buttons; past expiresAt reads Expired', () => {
  const base = { kind: 'approval', approvalId: 'p', title: 'T', summary: 's', detail: 'd', status: 'pending', actionHash: 'h' };
  const [ok] = toRows([e('1', 1, 1, base)], '', 1000);
  assert.equal(ok.actionHash, 'h');
  assert.equal(ok.stale, false);
  const [old] = toRows([e('1', 1, 1, { ...base, actionHash: undefined })], '', 1000);
  assert.deepEqual(old.actions, []);
  assert.equal(old.stale, true);
  const [gone] = toRows([e('1', 1, 1, { ...base, expiresAt: 999 })], '', 1000);
  assert.equal(gone.pending, false);
  assert.equal(gone.result, 'Expired');
  assert.deepEqual(gone.actions, []);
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
  assert.deepEqual(controlLabel({ enabled: true, connected: false, lastClose: { code: 1006, reason: '' } }), ['bad', 'Not connected']);
  assert.match(controlLabel({ enabled: true, connected: false, lastClose: { code: 4401, reason: 'bad token' } })[1], /^Not connected: .*token.*bad token/);
  assert.deepEqual(controlLabel({ enabled: true, connected: true, stopped: true }), ['off', 'Stopped']);
  assert.deepEqual(controlLabel({ enabled: true, connected: true, controlling: true }), ['use', 'Controlling a tab']);
  assert.deepEqual(controlLabel({ enabled: true, connected: true }), ['ok', 'Connected, ready']);
  assert.deepEqual(controlLabel({ enabled: true, connected: true, granted: true }), ['ok', 'Connected, ready']);
  assert.deepEqual(controlLabel({ enabled: false, granted: false }), ['off', 'Off']);
  assert.deepEqual(controlLabel({ enabled: true, connected: true, granted: false }), ['bad', 'Needs permission, turn on the switch']);
});

test('tabRows: marks the current tab and whether it is in use; falls back to host for the title', () => {
  const rows = tabRows([{ id: 1, windowId: 9, title: '', url: 'https://a.example/x' }, { id: 2, windowId: 9, title: 'B', url: 'about:blank', favIconUrl: 'f.png' }], { current: 2, controlling: true });
  assert.deepEqual(rows.map((r) => [r.title, r.current, r.using]), [['a.example', false, false], ['B', true, true]]);
});

test('pickerBots: main first, hidden and archived out unless open; eventsUrl encodes', () => {
  const a = [{ id: 'z', kind: 'bot', name: 'Zed' }, { id: 'm', kind: 'bot', name: 'Main', isMain: true }, { id: 'h', kind: 'bot', name: 'Hid', hidden: true }, { id: 'c', kind: 'bot', name: 'Arc', archived: true }];
  assert.deepEqual(pickerBots(a, '').map((x) => x.id), ['m', 'z']);
  assert.deepEqual(pickerBots(a, 'h').map((x) => x.id), ['m', 'h', 'z']);
  assert.equal(eventsUrl('http://localhost:1/', 't k', 'a/b', 3), 'http://localhost:1/events?agentId=a%2Fb&since=3&activity=1&ticket=t%20k');
});

test('pendingCounts and statusLabel: per-Bot badge counts, one-word presence', () => {
  assert.deepEqual(pendingCounts([{ botId: 'a' }, { agentId: 'a' }, { botId: 'b' }, {}]), { a: 2, b: 1 });
  assert.deepEqual(['idle', 'thinking', 'working', 'waiting'].map((status) => statusLabel({ status })), ['', 'Thinking', 'Working', 'Needs you']);
});

test('toRows: plain flag and approval tone reach the rows', () => {
  const rows = toRows([e('1', 1, 1, { kind: 'assistant_text', text: '**x**', plain: true }), e('2', 2, 2, { kind: 'approval', approvalId: 'p', title: 'T', summary: 's', status: 'denied' })]);
  assert.equal(rows[0].plain, true);
  assert.equal(rows[1].tone, 'bad');
});

// ---- theme + contrast ----
test('resolveTheme: system follows the OS, unknown ids fall back, swatches use the theme base, warn stays the theme warn', () => {
  assert.equal(resolveTheme({ theme: 'system' }, true).id, 'dark');
  assert.equal(resolveTheme({}, false).id, 'light');
  assert.equal(resolveTheme({ theme: 'nope', accent: 'nope' }, true).id, 'dark');
  assert.equal(resolveTheme({ theme: 'nope' }, false).id, 'light');
  assert.equal(resolveTheme({ theme: 'nord' }, false).id, 'nord'); // a theme of its own, whatever the OS says
  assert.equal(resolveTheme({ theme: 'dark' }, false).id, 'dark');
  assert.equal(resolveTheme({ theme: 'light', accent: 'blue' }, true).accent, ACCENTS.blue.l);
  assert.equal(resolveTheme({ theme: 'dark', accent: 'blue' }, false).accent, ACCENTS.blue.d);
  assert.equal(resolveTheme({ theme: 'dark' }, false).accent, THEMES.find((t) => t.id === 'dark').t.accent);
  assert.equal(resolveTheme({ theme: 'dark', accent: 'red' }, false).vars['--warn'], THEMES.find((t) => t.id === 'dark').t.warn);
  assert.equal(resolveTheme({ accent: '__proto__' }, true).accent, THEMES[0].t.accent);
  assert.equal(accentFgOn('#ffffff', false), '#0b0d18');
  assert.equal(accentFgOn('#000000', true), '#ffffff');
});

test('contrast: every theme x accent keeps text, status and accent pairs at 4.5:1', () => {
  const bad = [];
  const chk = (label, fg, bg) => { const c = contrast(fg, bg); if (c < 4.5) bad.push(`${label}: ${fg} on ${bg} = ${c.toFixed(2)}`); };
  const mixHex = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(b.slice(i, i + 2), 16) + (parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)) * t).toString(16).padStart(2, '0')).join('');
  for (const th of THEMES) {
    for (const accent of ['default', ...Object.keys(ACCENTS)]) {
      const { vars: v } = resolveTheme({ theme: th.id, accent }, false);
      const L = `${th.id}/${accent}`;
      for (const bg of ['--bg', '--surface', '--surface-2']) {
        for (const fg of ['--text', '--text-2', '--text-3', '--info', '--ok', '--bad']) chk(`${L} ${fg}`, v[fg], v[bg]);
      }
      chk(`${L} accent-fg`, v['--accent-fg'], v['--accent']);
      chk(`${L} text on fallback owner bubble`, v['--text'], v['--user-bubble']);
      chk(`${L} text on pending card`, v['--text-2'], mixHex(v['--warn'], v['--surface'], 0.14 * 0.55)); // the amber tint is faint; this is a worst-case approximation
    }
  }
  assert.deepEqual(bad, []);
});

test('contrast: owner bubble text is AA on the toned Bot color in both bases, for palette and arbitrary colors', () => {
  const colors = ['#2BB3A3', '#F07B6B', '#9B8CF2', '#7FB685', '#5DA9E9', '#F2C14E', '#E58FB5', '#F39A4B', '#000000', '#ffffff', '#ff0000', '#00ff00', '#0000ff'];
  for (let i = 0; i < 200; i++) colors.push('#' + ((i * 2654435761) >>> 8).toString(16).padStart(6, '0').slice(-6));
  for (const c of colors) for (const dark of [true, false]) {
    const t = bubbleTone(c, dark);
    assert.ok(contrast(t.fg, t.bg) >= 4.5, `${c} ${dark}: ${t.bg} / ${t.fg}`);
  }
  for (const c of ['', '#fff', 'red', '#12345', '#1234567', undefined, null, '#gggggg', 'url(x)']) assert.equal(bubbleTone(c, true), null);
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

test('shortError shows short plain text only', () => {
  assert.equal(shortError('Approval already resolved'), 'Approval already resolved');
  for (const bad of ['{"error":"x"}', 'a\nb', 'x'.repeat(100), '', undefined]) assert.equal(shortError(bad), "Couldn't do that. Try again.");
});

test('retryDelay: exponential, capped at 30s', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(retryDelay), [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
});

test('retrying: keeps going after network errors, stops on success, auth error, or bot switch', async () => {
  const run = async (errs, live = () => true) => {
    const q = [], log = [];
    let i = 0;
    retrying({ probe: () => (errs[i++] ? Promise.reject(errs[i - 1]) : Promise.resolve()), live, onOk: () => log.push('ok'), onErr: (e) => log.push(e), isAuth: (e) => e === 'auth', next: () => 1, wait: (f) => q.push(f) });
    while (q.length) { q.shift()(); await new Promise((r) => setImmediate(r)); }
    return log;
  };
  assert.deepEqual(await run(['net', 'net', 0]), ['net', 'net', 'ok']);
  assert.deepEqual(await run(['auth', 0]), ['auth']);
  assert.deepEqual(await run(['net'], () => false), []);
});

test('sidepanel.css: owner bubbles keep line breaks', () => {
  assert.match(readFileSync(new URL('./sidepanel.css', import.meta.url), 'utf8'), /\.msg\.user\{[^}]*white-space:pre-wrap/);
});

test('toRows: widget/artifact entries are slim cards, tools use human labels, text is sanitized', () => {
  const rows = toRows([
    e('1', 1, 1, { kind: 'widget', pluginId: 'ambition', type: 'ambition.plan', data: {}, fallback: 'Plan: ship it', state: 'open' }),
    e('2', 2, 2, { kind: 'artifact', type: 'canvas', id: 'c', title: 'Sales dashboard' }),
    e('3', 3, 3, { kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', data: {}, fallback: 'x', state: 'open' }),
    e('4', 4, 4, { kind: 'tool_call', name: 'box_write_file', input: { path: 'qa.txt' }, status: 'error' }),
    e('5', 5, 5, { kind: 'tool_call', name: 'canvas_create', input: {}, status: 'error' }),
    e('6', 6, 6, text('<msg id="m9"/>Hello<ambition>plan</ambition>')),
    e('7', 7, 7, { kind: 'user_message', text: '<msg id="m1"/>hi\n<excerpts>Passages' }),
  ]);
  assert.deepEqual(rows.filter((r) => r.type === 'card').map((r) => r.title), ['Plan: ship it', 'Sales dashboard']);
  assert.deepEqual(rows.filter((r) => r.type === 'tool').map((r) => r.text), ['Wrote qa.txt', 'Made a canvas']); // failed steps keep their human label
  assert.equal(rows.find((r) => r.type === 'agent').text, 'Hello');
  assert.equal(rows.find((r) => r.type === 'user').text, 'hi');
});

test('toRows: approval title by tool with the Bot name, fields table, intent not repeated; actions are distinct', () => {
  const b = { kind: 'approval', approvalId: 'a', surface: 'box_shell', title: "Run a command on Boathouse's computer", toolName: 'box_write_file', intent: 'Write qa.txt', summary: 'Write qa.txt', detail: '{"path":"qa.txt"}', status: 'pending', actionHash: 'h', grant: true, chatScope: 'box_write_file', presentation: { title: "Run a command on Boathouse's computer", fields: [{ label: 'Path', value: 'qa.txt' }, { label: 'Content', value: 'hi' }] } };
  const [r] = toRows([e('1', 1, 1, b)], 'Wren');
  assert.equal(r.title, "Write a file on Wren's computer");
  assert.equal(r.summary, '');
  assert.deepEqual(r.fields, [{ label: 'Path', value: 'qa.txt' }, { label: 'Content', value: 'hi' }]);
  assert.equal(r.detail, '');
  assert.deepEqual(r.actions.map((a) => a.label), ['Approve', 'Deny', 'Always allow', 'Allow for this chat']);
  assert.equal(r.actions[3].hint, 'Remembers writing files for this chat only');
});

test('toRows: field values keep their line breaks', () => {
  const b = { kind: 'approval', approvalId: 'a', toolName: 'box_write_file', status: 'pending', actionHash: 'h', presentation: { title: 't', fields: [{ label: 'Content', value: 'Day 1\n  Day 2 \n\nx' }] } };
  assert.equal(toRows([{ entryId: 'e', body: b }])[0].fields[0].value, 'Day 1\nDay 2\n\nx');
});

test('chatUrl: valid ids deep-link to the chat, junk falls back to open', () => {
  assert.equal(chatUrl('abc-123_X'), 'boathouse://chat/abc-123_X');
  for (const bad of ['', undefined, 'a/b', 'a b', '../x', 'x'.repeat(65)]) assert.equal(chatUrl(bad), 'boathouse://open');
});

test('mode cycle: normal -> plan -> skip -> normal, patch flags match, derived from the agent', () => {
  assert.deepEqual(['normal', 'plan', 'skip'].map(nextMode), ['plan', 'skip', 'normal']);
  assert.deepEqual(['normal', 'plan', 'skip'].map(modePatch), [{ planMode: false, skipPermissions: false }, { planMode: true, skipPermissions: false }, { planMode: false, skipPermissions: true }]);
  assert.deepEqual([{}, { planMode: true }, { skipPermissions: true }, undefined].map(agentMode), ['normal', 'plan', 'skip', 'normal']);
});

test('isModeKey: plain Shift+Tab only', () => {
  const k = (o) => ({ key: 'Tab', shiftKey: true, ...o });
  assert.equal(isModeKey(k({})), true);
  for (const o of [{ shiftKey: false }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { isComposing: true }, { key: 'a' }]) assert.equal(isModeKey(k(o)), false, JSON.stringify(o));
});

test('toRows: attachments become chips with kind and size or pages, not "(attachment)"', () => {
  const [r] = toRows([e('1', 1, 1, { kind: 'user_message', text: '', attachments: [{ id: 'a1', name: 'deck.pptx', kind: 'pptx', size: 5000, pages: 12 }, { id: 'a2', name: 'x.csv', kind: 'csv', size: 2048 }] })]);
  assert.equal(r.text, '');
  assert.deepEqual(r.files, [{ id: 'a1', name: 'deck.pptx', label: 'Slides · 12 p', office: true }, { id: 'a2', name: 'x.csv', label: 'CSV · 2.0 KB', office: false }]);
  const [im] = toRows([e('2', 2, 2, { kind: 'user_message', text: '', images: [{}] })]);
  assert.equal(im.text, '(attachment)');
});

test('toRows: a reaction shows on its message, since it can be the whole reply; a finished react step does not', () => {
  const rows = toRows([
    e('1', 1, 5, { kind: 'user_message', text: 'thanks', reactions: [{ emoji: '👍', by: 'bot', at: 1 }, { emoji: '👍', by: 'owner', at: 2 }, { emoji: '🎉', by: 'bot', at: 3 }] }),
    e('2', 2, 2, { kind: 'tool_call', name: 'react', input: { emoji: '👍' }, status: 'done' }),
    e('3', 3, 3, text('Hello.', false)),
  ]);
  assert.deepEqual(rows.map((r) => [r.type, r.reactions]), [['user', ['👍', '🎉']], ['agent', []]]);
});

test('toRows: a finished reply that was blanked draws no empty bubble, unless a reaction sits on it', () => {
  const rows = toRows([
    e('1', 1, 1, { kind: 'user_message', text: 'thanks' }),
    e('2', 2, 2, text('', false)),
    e('3', 3, 3, { kind: 'assistant_text', text: ' ', streaming: false, reactions: [{ emoji: '👍', by: 'owner', at: 1 }] }),
  ]);
  assert.deepEqual(rows.map((r) => r.id), ['1', '3']);
});

test('closeReason says plainly when another browser is connected', () => {
  assert.equal(closeReason({ code: 4002, reason: 'x' }), 'Another browser is connected');
});

test('Shift+Tab from Plan asks before Skip, once per session', () => {
  const ok = new Set();
  assert.equal(skipNeedsConfirm(nextMode('plan'), ok, 's1'), true);
  ok.add('s1');
  assert.equal(skipNeedsConfirm('skip', ok, 's1'), false);
  assert.equal(skipNeedsConfirm('skip', ok, 's2'), true);
  assert.equal(skipNeedsConfirm('plan', ok, 's2'), false);
});

// ---- working indicator (parity with desktop typing.ts / TypingIndicator / statusClock) ----
const bot = { id: 'b', status: 'thinking' };
const ent = (id, body) => ({ entryId: id, seq: 1, updatedSeq: 1, createdAt: 1000, agentId: 'b', body });
const user = ent('u', { kind: 'user_message', text: 'hi' });
const W = (o) => workingState({ agent: bot, entries: [user], now: 2000, ...o });

test('workingState: shimmer status before the first token, falls back to Thinking, typing dots only while text streams', () => {
  assert.deepEqual([W({}).status, W({}).typing, W({}).label], [true, false, 'Thinking']);
  const empty = W({ entries: [user, ent('a', { kind: 'assistant_text', text: '', streaming: true })] });
  assert.deepEqual([empty.status, empty.typing], [true, false]); // stream open, no text yet
  const typing = W({ entries: [user, ent('a', { kind: 'assistant_text', text: 'Hel', streaming: true })] });
  assert.deepEqual([typing.status, typing.typing], [false, true]);
  const done = W({ entries: [user, ent('a', { kind: 'assistant_text', text: 'Hello', streaming: false })] });
  assert.deepEqual([done.status, done.typing], [false, false]); // reply finished: nothing stale
  assert.deepEqual([W({ agent: { id: 'b', status: 'idle' } }).status, W({ agent: undefined }).typing], [false, false]);
});

test('workingState: the activity line is the label; stock acknowledgements fall back; mood follows the status', () => {
  assert.equal(W({ activity: 'Reading your calendar…' }).label, 'Reading your calendar');
  assert.equal(W({ activity: 'On it.' }).label, 'Thinking');
  assert.equal(W({ activity: null }).label, 'Thinking');
  assert.equal(activityLabel('  Checking the weather '), 'Checking the weather');
  assert.deepEqual([W({}).mood, W({ agent: { ...bot, status: 'working' } }).mood], ['thinking', 'working']);
});

test('workingState: a pending approval pauses the status line (the card is the thing to look at)', () => {
  const appr = ent('p', { kind: 'approval', status: 'pending', approvalId: 'x' });
  assert.equal(W({ entries: [user, appr] }).status, false);
  assert.equal(W({ entries: [user, { ...appr, body: { ...appr.body, status: 'approved' } }] }).status, true);
});

test('workingState: elapsed time after 10 s, No update after 60 s, Waiting for connection when the stream is down', () => {
  const t = (now, extra = {}) => W({ now, shownAt: 0, lastEvent: now, agent: { ...bot, answering: ['u'] }, ...extra });
  assert.equal(t(1000 + 9000).suffix, '');
  assert.equal(t(1000 + 40_000).suffix, ' · 40s');
  assert.equal(t(1000 + 120_000, { lastEvent: 1000 }).suffix, ' · 2m · No update for 2m');
  assert.match(t(1000 + 120_000, { lastEvent: 1000 }).spoken, /No update for over a minute/);
  const off = t(5000, { offline: true, entries: [user, ent('a', { kind: 'assistant_text', text: 'Hel', streaming: true })] });
  assert.deepEqual([off.label, off.offline, off.status, off.typing, off.suffix], ['Waiting for connection', true, true, false, '']); // dots collapse into the one line
  assert.equal(t(5000, { offline: true }).label, 'Waiting for connection');
});

test('activityFor / mergeAgent / livePresence: frames for the open Bot only; agent frames replace; drafting reads Thinking', () => {
  assert.equal(activityFor({ agentId: 'b', line: 'Searching' }, 'b'), 'Searching');
  assert.equal(activityFor({ agentId: 'b', line: null }, 'b'), null);
  assert.equal(activityFor({ agentId: 'z', line: 'x' }, 'b'), undefined);
  assert.equal(activityFor(null, 'b'), undefined);
  const list = [{ id: 'a', status: 'idle' }, { id: 'b', status: 'idle' }];
  assert.deepEqual(mergeAgent(list, { id: 'b', status: 'working' }).map((x) => x.status), ['idle', 'working']);
  assert.equal(mergeAgent(list, { id: 'c' }).length, 3);
  assert.equal(mergeAgent(list, { nope: 1 }), list);
  assert.equal(statusLabel(livePresence({ id: 'b', status: 'idle' }, [ent('a', { kind: 'assistant_text', text: 'x', streaming: true })])), 'Thinking');
  assert.equal(statusLabel(livePresence({ id: 'b', status: 'working' }, [])), 'Working');
});
