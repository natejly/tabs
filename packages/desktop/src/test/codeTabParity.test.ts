import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CodeCaps, CodeControl, CodeEvent, CodeSession, CodeSetup } from '@boathouse/protocol'
import type { MenuEntry } from '../renderer/src/ui'
import { bashCommand, bashLine, ccMenu, ccModeOf, ccNote, ccWords, compact, contextChip, ctxLine, tokensLine, costTip, effortChoices, modelChoices, rateChip, taskLive, terminalAllowed, thinkingLabel, viewAllowed } from '../renderer/src/plugins/claude-code/tab/claude'
import { PartialRow, showSuggestion, StatusLine, SuggestionChip, UsageChip } from '../renderer/src/plugins/claude-code/tab/CcParts'
import { ElicitCard, elicitContent, elicitLink, elicitStart } from '../renderer/src/plugins/claude-code/tab/ElicitCard'
import { Tasks } from '../renderer/src/plugins/claude-code/tab/Tasks'
import { ToolThumbs } from '../renderer/src/plugins/claude-code/tab/ToolThumbs'
import { CcFacts, CcUsage, SetupView } from '../renderer/src/plugins/claude-code/tab/CcDetails'
import { EFFORTS } from '../renderer/src/plugins/claude-code/tab/ModelChip'
import { partialText, runEventStream } from '../renderer/src/plugins/claude-code/tab/liveEvents'
import { buildRows } from '../renderer/src/plugins/claude-code/tab/model'
import { buildTimeline, type Item } from '../renderer/src/plugins/claude-code/tab/timeline'

const s = (o: Partial<CodeSession> = {}): CodeSession => ({ id: 's1', agentId: 'b1', repoId: 'r', cwd: '/r', title: 't', prompt: 'p', source: 'agent', state: 'idle', live: true, files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 1, ...o }) as CodeSession
const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)
type Leaf = Extract<MenuEntry, { onSelect(): void }>
type Group = Extract<MenuEntry, { sub: MenuEntry[] }>
const group = (items: MenuEntry[], prefix: string): Group => items.find((x): x is Group => x !== 'sep' && 'sub' in x && x.label.startsWith(prefix))!
const leaf = (items: MenuEntry[], label: string): Leaf => items.find((x): x is Leaf => x !== 'sep' && !('sub' in x) && x.label === label)!
const labels = (items: MenuEntry[]) => items.map((x) => (x === 'sep' ? '-' : x.label))
const caps: CodeCaps = { from: 'session', at: 1, version: '2.1.0', outputStyle: 'Explanatory', outputStyles: ['default', 'Explanatory', 'Learning'], mcp: [{ name: 'github', status: 'connected', tools: 12 }, { name: 'linear', status: 'disabled' }], tools: ['Read', 'Edit', 'Bash'], commands: [{ name: 'review', description: 'Review a PR' }], agents: [{ name: 'planner' }], skills: ['pdf'], plugins: [{ name: 'tools-kit', version: '1.0.0' }], models: [{ id: 'opus', label: 'Opus', efforts: ['low', 'high'] }, { id: 'sonnet', label: 'Sonnet' }] }

test('controls menu: every submenu and item, each one control op', () => {
  const ops: CodeControl[] = []
  let dir = 0
  const menu = (o: Partial<CodeSession>, c: CodeCaps | null | undefined) => ccMenu({ s: s(o), caps: c, run: (x) => ops.push(x), addDir: () => dir++ })
  const items = menu({ ccMode: 'plan', cc: { thinking: { type: 'enabled', budgetTokens: 16384 }, autocompact: 'auto' } }, caps)
  assert.deepEqual(labels(items), ['Mode · Plan mode', 'Thinking · 16k tokens', 'Output style · Explanatory', 'Fast mode', 'Auto-compact', '-', 'Compact now', 'Reload plugins', 'MCP servers', 'Add a folder…'])
  const mode = group(items, 'Mode')
  assert.deepEqual(mode.sub.map((x) => x !== 'sep' && x.label), ['Normal', 'Accept edits', 'Plan mode', "Don't ask"])
  assert.deepEqual(mode.sub.map((x) => x !== 'sep' && 'checked' in x && x.checked), [false, false, true, false])
  leaf(mode.sub, 'Accept edits').onSelect()
  const think = group(items, 'Thinking')
  assert.deepEqual(think.sub.map((x) => x !== 'sep' && x.label), ['Default', 'Adaptive', 'Off', '4k tokens', '16k tokens', '32k tokens'])
  assert.equal((leaf(think.sub, '16k tokens') as Leaf).checked, true)
  leaf(think.sub, 'Default').onSelect() // no call: there is no op that unsets it
  for (const l of ['Adaptive', 'Off', '4k tokens', '32k tokens']) leaf(think.sub, l).onSelect()
  const style = group(items, 'Output style')
  assert.deepEqual(style.sub.map((x) => x !== 'sep' && x.label), ['default', 'Explanatory', 'Learning'])
  leaf(style.sub, 'Learning').onSelect()
  leaf(group(items, 'Fast mode').sub, 'On').onSelect(); leaf(group(items, 'Fast mode').sub, 'Off').onSelect()
  assert.equal(leaf(group(items, 'Auto-compact').sub, 'On').checked, true)
  leaf(group(items, 'Auto-compact').sub, 'Off').onSelect()
  leaf(items, 'Compact now').onSelect(); leaf(items, 'Reload plugins').onSelect()
  const mcp = group(items, 'MCP servers')
  assert.deepEqual(mcp.sub.map((x) => x !== 'sep' && x.label), ['github · connected', 'linear · disabled'])
  const gh = (mcp.sub[0] as Group).sub, ln = (mcp.sub[1] as Group).sub
  assert.deepEqual([labels(gh), labels(ln)], [['Reconnect', 'Turn off'], ['Reconnect', 'Turn on']])
  leaf(gh, 'Reconnect').onSelect(); leaf(gh, 'Turn off').onSelect(); leaf(ln, 'Turn on').onSelect()
  leaf(items, 'Add a folder…').onSelect()
  assert.equal(dir, 1)
  assert.deepEqual(ops, [
    { op: 'mode', value: 'acceptEdits' }, { op: 'thinking', value: 0 }, { op: 'thinking', value: null }, { op: 'thinking', value: 4096 }, { op: 'thinking', value: 32768 },
    { op: 'outputStyle', value: 'Learning' }, { op: 'fast', value: true }, { op: 'fast', value: false }, { op: 'autocompact', value: false }, { op: 'compact' }, { op: 'reloadPlugins' },
    { op: 'mcpReconnect', name: 'github' }, { op: 'mcpToggle', name: 'github', enabled: false }, { op: 'mcpToggle', name: 'linear', enabled: true },
  ])
  // Run in background only while a turn runs; output style falls back to the current one; MCP says when it is loading or has none.
  const running = menu({ state: 'running' }, undefined)
  assert.ok(labels(running).includes('Run in background'))
  ops.length = 0; leaf(running, 'Run in background').onSelect(); assert.deepEqual(ops, [{ op: 'background' }])
  assert.deepEqual(labels(group(running, 'Output style').sub), ['default'])
  assert.deepEqual(labels(group(running, 'MCP servers').sub), ['Loading…'])
  assert.deepEqual(labels(group(menu({}, null), 'MCP servers').sub), ['None reported'])
  assert.equal(group(menu({}, null), 'Mode').label, 'Mode · Normal')
  assert.equal(ccModeOf(s({ cc: { mode: 'acceptEdits' } })), 'acceptEdits')
  assert.equal(thinkingLabel({ thinking: { type: 'adaptive' } }), 'Adaptive')
})

test('controls: the chip\'s word after an answer', () => {
  assert.equal(ccNote({ ok: true, applied: 'now' }, 'mode'), 'Applied')
  assert.equal(ccNote({ ok: true, applied: 'typed' }, 'compact'), 'Typed in the terminal')
  assert.equal(ccNote({ ok: true, applied: 'next-start' }, 'thinking'), 'Next start')
  assert.equal(ccNote({ ok: true, applied: 'now', result: { moved: false } }, 'background'), 'Nothing to move')
})

test('composer bar: context, plan limit and cost chips', () => {
  assert.equal(contextChip(undefined), null)
  assert.deepEqual(contextChip({ pct: 42.4, tokens: 84_000, max: 200_000 }), { text: '42% context', tip: '84,000 of 200,000 tokens in the context window', warn: false })
  assert.equal(contextChip({ pct: 91, tokens: 1, max: 2 })!.warn, true)
  const u = html(createElement(UsageChip, { s: { costUsd: 1.5, tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, context: { pct: 42, tokens: 84_000, max: 200_000 }, rateLimit: { status: 'allowed_warning', kind: 'five_hour' } } }))
  assert.match(u, /data-testid="ct-usage"/); assert.match(u, />\$1\.50 · 42%</); assert.match(u, /ct-usage tnum warn/)
  assert.equal(rateChip({ status: 'allowed' }), null)
  assert.deepEqual(rateChip({ status: 'allowed_warning', kind: 'five_hour', resetsAt: 5 }, (ms) => `at ${ms}`), { text: 'Near limit', tip: '5-hour limit, resets at 5' })
  assert.equal(rateChip({ status: 'rejected', kind: 'seven_day' }, () => '')!.text, 'Limit reached')
  assert.equal(costTip({ input: 1200, output: 30, cacheRead: 5000, cacheWrite: 7 }), 'Cost so far. Tokens: 1,200 input, 30 output, 5,000 cache read, 7 cache write')
  assert.equal(html(createElement(UsageChip, { s: { costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, context: undefined, rateLimit: undefined } })), '')
})

test('suggestion chip: only with an empty box and no turn; picking it hands the text back', () => {
  assert.equal(showSuggestion({ suggestion: 'Run the tests' }, '', false), true)
  assert.equal(showSuggestion({ suggestion: 'Run the tests' }, 'typing', false), false)
  assert.equal(showSuggestion({ suggestion: 'Run the tests' }, '', true), false)
  assert.equal(showSuggestion({}, '', false), false)
  const h = html(createElement(SuggestionChip, { text: 'Run the tests', onPick: () => {} }))
  assert.match(h, /data-testid="ct-suggest"/); assert.match(h, /Suggested/); assert.match(h, /Run the tests/)
})

test('bash mode: "!cmd" on a Claude Code session runs, anything else sends', () => {
  assert.equal(bashCommand('!ls -la', {}), 'ls -la')
  assert.equal(bashCommand('  ! git status ', { engine: 'claude-code' }), 'git status')
  assert.equal(bashCommand('!ls', { engine: 'codex' }), null)
  assert.equal(bashCommand('!', {}), null)
  assert.equal(bashCommand('run !this', {}), null)
  assert.equal(bashLine({ code: 2 }), 'Ran it (exit 2); the command and its output go with your next message')
})

test('token streaming: partial frames parse, reach onPartial, and draw as a live text row', async () => {
  assert.equal(partialText('{"text":"Hel"}'), 'Hel')
  assert.equal(partialText('{"text":null}'), null)
  assert.equal(partialText('nope'), null)
  const enc = new TextEncoder()
  const got: (string | null)[] = []
  let stop = () => {}
  await new Promise<void>((done) => {
    let n = 0
    stop = runEventStream({
      open: async () => { if (n++) { done(); return new Promise(() => {}) } return new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode('event: partial\ndata: {"text":"Hel"}\n\nevent: partial\ndata: {"text":"Hello"}\n\nevent: partial\ndata: {"text":null}\n\n')); c.close() } })) },
      getAfter: () => 0, onEvents: () => {}, onSnapshot: () => {}, onUp: () => {}, onPartial: (t) => got.push(t), sleep: async () => {},
    })
  })
  stop()
  assert.deepEqual(got, ['Hel', 'Hello', null])
  const h = html(createElement(PartialRow, { text: 'Working on **it**' }))
  assert.match(h, /class="ct-text ct-partial"/); assert.match(h, /data-streaming="true"/); assert.match(h, /aria-live="polite"/); assert.match(h, /Working on/)
})

test('elicitation card: a link to open, or a form with each field type', () => {
  const url = html(createElement(ElicitCard, { sessionId: 's1', e: { id: 'e1', server: 'Linear', message: 'Sign in to Linear', mode: 'url', url: 'https://linear.app/oauth?x=1' }, onDone: () => {} }))
  assert.match(url, /data-testid="ct-elicit"/); assert.match(url, /data-mode="url"/); assert.match(url, /Sign in to Linear/)
  for (const w of ['Open link', 'Done', 'Cancel', 'linear.app']) assert.ok(url.includes(w), w)
  assert.ok(!url.includes('Submit'))
  assert.equal(elicitLink('javascript:alert(1)'), undefined)
  assert.equal(elicitLink('https://x.dev/a'), 'https://x.dev/a')
  const fields = [
    { name: 'title', label: 'Title', type: 'string' as const, required: true },
    { name: 'count', label: 'Count', type: 'number' as const },
    { name: 'urgent', label: 'Urgent', type: 'boolean' as const },
    { name: 'team', label: 'Team', type: 'enum' as const, options: ['Core', 'Web'], required: true },
  ]
  const form = html(createElement(ElicitCard, { sessionId: 's1', e: { id: 'e2', server: 'Linear', message: 'New issue', mode: 'form', fields }, onDone: () => {} }))
  assert.match(form, /data-mode="form"/)
  assert.match(form, /type="text"/); assert.match(form, /type="number"/); assert.match(form, /role="checkbox"|type="checkbox"/)
  for (const w of ['Title', 'Count', 'Urgent', 'Team', '(required)', 'Submit', 'Decline', 'Cancel']) assert.ok(form.includes(w), w)
  const start = elicitStart(fields)
  assert.deepEqual(start, { title: '', count: '', urgent: false, team: '' })
  assert.deepEqual(elicitContent(fields, start).missing, ['Title', 'Team'])
  assert.deepEqual(elicitContent(fields, { title: ' Bug ', count: '3', urgent: true, team: 'Web' }), { content: { title: 'Bug', count: 3, urgent: true, team: 'Web' }, missing: [] })
  assert.deepEqual(elicitContent(fields, { title: 'x', count: 'three', urgent: false, team: 'Core' }).missing, ['Count'])
})

test('background tasks: a line that opens into the list; running ones have Stop', () => {
  assert.equal(html(createElement(Tasks, { tasks: [] })), '')
  const tasks = [{ id: 't1', description: 'npm run dev', status: 'running', at: 1 }, { id: 't2', description: 'Lint', status: 'completed', at: 2 }]
  const shut = html(createElement(Tasks, { tasks, onStop: () => {} }))
  assert.match(shut, /data-testid="ct-tasks"/); assert.match(shut, /1 task running/); assert.match(shut, /npm run dev/); assert.ok(!shut.includes('ct-task-stop'))
  const open = html(createElement(Tasks, { tasks, onStop: () => {}, defaultOpen: true }))
  assert.equal(open.match(/data-testid="ct-task-stop"/g)?.length, 1)
  assert.match(open, /aria-label="Stop npm run dev"/); assert.ok(!open.includes('Lint'), 'a finished task leaves the list')
  const multi = html(createElement(Tasks, { tasks: [{ id: 't3', description: 'cd /x && sed -i s/a/b/ f\nrm -rf y', status: 'running', at: 3 }], defaultOpen: true }))
  assert.ok(!multi.includes('rm -rf'), 'one truncated line, never the raw multi-line command')
  assert.equal(html(createElement(Tasks, { tasks: [tasks[1]!] })), '', 'nothing running: no row')
  assert.ok(taskLive('running') && !taskLive('failed') && !taskLive('completed'))
})

test('tool pictures: the result event\'s images reach the row and draw as thumbnails', () => {
  const img = { id: '0123456789abcdef.png', name: 'Image 1', kind: 'image' as const, mime: 'image/png', size: 10 }
  const ev = [{ seq: 1, at: 1, kind: 'tool_use', id: 'a', name: 'mcp__browser__screenshot', input: {} }, { seq: 2, at: 2, kind: 'tool_result', toolUseId: 'a', tail: 'ok', isError: false, images: [img] }] as CodeEvent[]
  const row = buildRows(ev)[0]!
  assert.deepEqual(row.kind === 'tool' && row.images, [img])
  const items: Item[] = buildTimeline(ev, {})
  const works = items.flatMap((i) => (i.kind === 'work' ? [i.w] : i.kind === 'group' ? i.works : i.kind === 'fold' ? i.items.flatMap((x) => (x.kind === 'work' ? [x.w] : [])) : []))
  assert.deepEqual(works[0]?.images, [img])
  const h = html(createElement(ToolThumbs, { sessionId: 's1', images: [img] }))
  assert.match(h, /class="tl-imgs"/); assert.match(h, /data-testid="tl-thumb"/); assert.match(h, /Loading Image 1/)
  assert.equal(html(createElement(ToolThumbs, { images: [img] })), '', 'no session, no fetch')
})

test('status line: one quiet monospace line', () => {
  const h = html(createElement(StatusLine, { text: 'main · Opus · 42%' }))
  assert.match(h, /class="ct-row ct-statusline"/); assert.match(h, /main · Opus · 42%/)
})

test('terminal view: Dev mode, or a session in the live terminal', () => {
  const term = { id: 'terminal', devOnly: true }
  assert.equal(terminalAllowed(false, {}), false)
  assert.equal(terminalAllowed(true, {}), true)
  assert.equal(terminalAllowed(false, { pty: true }), true)
  assert.equal(viewAllowed(term, false, { pty: true }), true)
  assert.equal(viewAllowed(term, false, {}), false)
  assert.equal(viewAllowed({ id: 'diff' }, false, {}), true)
})

test('model chip: Claude Code\'s own model list with a Default entry, and only the efforts the model lists', () => {
  const fallback = [{ id: 'claude-opus-4-5', label: 'Opus 4.5' }]
  assert.deepEqual(modelChoices('claude-code', caps, fallback).map((m) => m.id), ['default', 'opus', 'sonnet'])
  assert.deepEqual(modelChoices('claude-code', null, fallback).map((m) => m.id), ['default', 'claude-opus-4-5'])
  assert.deepEqual(modelChoices('codex', null, [{ id: 'gpt-5', label: 'GPT-5' }]).map((m) => m.id), ['gpt-5'])
  const list = modelChoices('claude-code', caps, fallback)
  assert.deepEqual(effortChoices(EFFORTS, 'opus', list).map((e) => e.value), ['low', 'high'])
  assert.deepEqual(effortChoices(EFFORTS, 'sonnet', list).map((e) => e.value), EFFORTS.map((e) => e.value))
  assert.deepEqual(effortChoices(EFFORTS, undefined, list).map((e) => e.value), EFFORTS.map((e) => e.value))
})

test('details: the Claude Code section shows the mode, options, caps, tokens, context and the setup', () => {
  assert.deepEqual(ccWords({ thinking: { type: 'adaptive' }, agent: 'planner', addDirs: ['/a'], debug: true, sandbox: true }), ['thinking adaptive', 'agent planner', '1 more folder', 'debug', 'sandbox'])
  const facts = html(createElement(CcFacts, { s: { ccMode: 'acceptEdits', cc: { debug: true } }, caps }))
  for (const w of ['Accept edits', 'debug', '2.1.0', 'Explanatory', 'Tools', 'MCP servers', 'Slash commands', 'Agents', 'Skills', 'Plugins']) assert.ok(facts.includes(w), w)
  assert.ok(!facts.includes('cache read') && !facts.includes('Context:'), 'tokens and context moved to Usage')
  assert.match(facts, /data-testid="dp-cc-tools"[^>]*>.*Tools.*>3</)
  assert.match(html(createElement(CcFacts, { s: {}, caps: undefined })), /Loading what Claude Code reports/)
  const setup: CodeSetup = { memory: [{ scope: 'project', path: '/r/CLAUDE.md', exists: true, editable: true }, { scope: 'user', path: '/home/u/.claude/CLAUDE.md', exists: false, editable: false }], hooks: [{ scope: 'project', event: 'PreToolUse', matcher: 'Bash', command: 'lint.sh' }], rules: [{ scope: 'user', kind: 'deny', rule: 'Bash(rm *)' }], agents: [{ scope: 'project', name: 'reviewer', path: '/r/.claude/agents/reviewer.md' }] }
  const v = html(createElement(SetupView, { id: 's1', setup }))
  assert.equal(v.match(/data-testid="dp-cc-memory"/g)?.length, 2)
  assert.equal(v.match(/aria-label="Edit project memory"/g)?.length, 1, 'only an editable file offers Edit')
  for (const w of ['Setup', 'project · CLAUDE.md', 'none yet', 'Hooks', 'Permission rules', 'Agents']) assert.ok(v.includes(w), w)
})

test('details: Usage shows context bar, real breakdown, cost, tokens and the plan limit', () => {
  assert.deepEqual([2500, 322_623, 70_852_751, 2_358_417, 191_125, 1_000_000, 999_999, 0].map(compact), ['2.5k', '323k', '70.9M', '2.4M', '191k', '1M', '1M', '0'])
  assert.equal(ctxLine({ pct: 19.1, tokens: 191_125, max: 1_000_000 }), '19% \u00b7 191k / 1M')
  assert.equal(tokensLine({ input: 2500, output: 322_623, cacheRead: 70_852_751, cacheWrite: 2_358_417 }), '2.5k in \u00b7 323k out \u00b7 70.9M cache read \u00b7 2.4M cache write')
  const u = html(createElement(CcUsage, { s: { costUsd: 11.74, tokens: { input: 2500, output: 322_623, cacheRead: 70_852_751, cacheWrite: 2_358_417 }, context: { pct: 19, tokens: 191_125, max: 1_000_000, breakdown: [{ label: 'Messages', tokens: 150_000 }, { label: 'System prompt', tokens: 8000 }] }, rateLimit: { status: 'allowed_warning', kind: 'five_hour' } } }))
  for (const w of ['19% \u00b7 191k / 1M', 'Messages', '150k', '$11.74', '70.9M cache read', 'Near limit']) assert.ok(u.includes(w), w)
  assert.ok(!html(createElement(CcUsage, { s: { costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } })).includes('Usage'), 'nothing to show, no block')
  assert.ok(!html(createElement(CcUsage, { s: { costUsd: 0, tokens: undefined as never, context: { pct: 5, tokens: 10_000, max: 200_000 } } })).includes('ctx-list'), 'no breakdown list without Claude Code\'s categories')
})
