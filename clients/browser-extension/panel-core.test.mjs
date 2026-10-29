import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACCENTS, THEMES } from './themes.js';
import { accentFgOn, approvalActions, approvalsByBot, bubbleTone, contrast, controlLabel, eventsUrl, isBusy, maxUpdatedSeq, mergeEntry, parseInline, parseMarkdown, pendingCounts, pickerBots, resolveTheme, safeUrl, statusLabel, tabRows, toRows } from './panel-core.js';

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

test('pendingCounts and statusLabel: per-Bot badge counts, one-word presence', () => {
  assert.deepEqual(pendingCounts([{ botId: 'a' }, { agentId: 'a' }, { botId: 'b' }, {}]), { a: 2, b: 1 });
  assert.deepEqual(['idle', 'thinking', 'working', 'waiting'].map((status) => statusLabel({ status })), ['', 'Thinking', 'Working', 'Needs your OK']);
});

test('toRows: plain flag and approval tone reach the rows', () => {
  const rows = toRows([e('1', 1, 1, { kind: 'assistant_text', text: '**x**', plain: true }), e('2', 2, 2, { kind: 'approval', approvalId: 'p', title: 'T', summary: 's', status: 'denied' })]);
  assert.equal(rows[0].plain, true);
  assert.equal(rows[1].tone, 'bad');
});

// ---- Markdown ----
const flat = (nodes) => nodes.map((n) => (n.tag === undefined ? n.text : n.tag === 'br' ? '\n' : n.text ?? flat(n.kids ?? []))).join('');
const tags = (nodes) => nodes.flatMap((n) => [n.tag, ...(n.kids ? tags(n.kids) : [])]).filter(Boolean);

test('markdown: paragraphs, line breaks, headings, emphasis, inline code', () => {
  const t = parseMarkdown('# Title\n\nline one\nline two\n\n**bold** and *it* and `a*b` and snake_case_word');
  assert.deepEqual(t.map((n) => n.tag), ['h1', 'p', 'p']);
  assert.deepEqual(t[1].kids.map((n) => n.tag ?? 'text'), ['text', 'br', 'text']);
  assert.deepEqual(tags(t[2].kids), ['strong', 'em', 'code']);
  assert.equal(flat(t[2].kids), 'bold and it and a*b and snake_case_word');
});

test('markdown: fenced code keeps its text verbatim (even unterminated), lists nest, quotes recurse', () => {
  assert.deepEqual(parseMarkdown('```js\nlet a = "<b>";\n```'), [{ tag: 'pre', text: 'let a = "<b>";', lang: 'js' }]);
  assert.deepEqual(parseMarkdown('~~~\nopen **'), [{ tag: 'pre', text: 'open **', lang: '' }]);
  const [ul, ol] = parseMarkdown('- a\n- b\n  - c\n\n3. x\n4. y');
  assert.deepEqual([ul.tag, ul.kids.length, tags(ul.kids[1].kids)], ['ul', 2, ['ul', 'li']]);
  assert.deepEqual([ol.tag, ol.start, ol.kids.length], ['ol', 3, 2]);
  const [q] = parseMarkdown('> quoted\n> more');
  assert.deepEqual([q.tag, q.kids[0].tag], ['blockquote', 'p']);
});

test('markdown: links are http, https and mailto only; unterminated markers stay literal', () => {
  const [p] = parseMarkdown('[ok](https://a.example/x) [mail](mailto:a@b.co) [bad](javascript:alert(1)) [data](data:text/html,x) [rel](/x) https://c.example/y.');
  assert.deepEqual(p.kids.filter((n) => n.tag === 'a').map((n) => n.href), ['https://a.example/x', 'mailto:a@b.co', 'https://c.example/y']);
  assert.ok(flat(p.kids).includes('[bad](javascript:alert(1))'));
  assert.equal(safeUrl(' javascript:alert(1)'), '');
  assert.equal(safeUrl('java\tscript:alert(1)'), '');
  assert.equal(safeUrl('JAVASCRIPT:alert(1)'), '');
  assert.equal(flat(parseInline('half **open and `tick')), 'half **open and `tick');
});

test('markdown XSS: html tags and handlers are only ever text nodes, never tags', () => {
  const src = '<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n[<b>x</b>](https://e.x "t\\" onclick=\\"x")\n```\n<svg onload=1>\n```\n> <iframe src=javascript:1>';
  const t = parseMarkdown(src);
  const allowed = new Set(['p', 'br', 'a', 'pre', 'blockquote', 'strong', 'em', 'code', 'ul', 'ol', 'li', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
  assert.ok(tags(t).every((x) => allowed.has(x)), tags(t).join());
  assert.ok(flat(t).includes('<script>alert(1)</script>') && flat(t).includes('<img src=x onerror=alert(1)>'));
  const walk = (ns) => ns.flatMap((n) => [n, ...(n.kids ? walk(n.kids) : [])]);
  assert.ok(walk(t).filter((n) => n.tag === 'a').every((n) => /^(https?|mailto):/.test(n.href)));
});

// ---- theme + contrast ----
test('resolveTheme: system follows the OS, unknown ids fall back, swatches use the theme base, warn stays the theme warn', () => {
  assert.equal(resolveTheme({ theme: 'system' }, true).id, 'dark');
  assert.equal(resolveTheme({}, false).id, 'light');
  assert.equal(resolveTheme({ theme: 'nope', accent: 'nope' }, true).id, 'dark');
  assert.equal(resolveTheme({ theme: 'nord' }, false).id, 'nord');
  const cream = resolveTheme({ theme: 'cream', accent: 'blue' }, true);
  assert.equal(cream.accent, ACCENTS.blue.l);
  assert.equal(resolveTheme({ theme: 'nord', accent: 'blue' }, false).accent, ACCENTS.blue.d);
  assert.equal(resolveTheme({ theme: 'nord' }, false).accent, THEMES.find((t) => t.id === 'nord').t.accent);
  assert.equal(resolveTheme({ theme: 'nord', accent: 'red' }, false).vars['--warn'], THEMES.find((t) => t.id === 'nord').t.warn);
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
