import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, EntryBody, TurnStats } from '@boathouse/protocol'
import { decisionWidget, dedupeEventLines, errorView, failedSteps, PLAIN_ERROR, STEP_ERROR, isReadTool, isStockAck, presenceLine, recentTurns, routineChrome, routineMeta, shownError, statusLine, visibleEntry, sessionNoticeRuns, sessionNoticeTitle } from '../renderer/src/lib/visibility'
import { errText } from '../renderer/src/api'

const e = (body: EntryBody, n = 1): Entry => ({ seq: n, updatedSeq: n, entryId: `e${n}`, agentId: 'a', sessionId: 's', body, createdAt: n })
const turn = (usd: number): TurnStats => ({ model: 'm', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, usd, priced: true, ms: 5, toolCalls: 0 })

test('simple chat hides thinking, tools and routine noise; Dev mode shows all', () => {
  const hidden: EntryBody[] = [
    { kind: 'thinking', summary: 'x', streaming: false },
    { kind: 'tool_call', toolUseId: 't', name: 'box_shell', input: {}, status: 'done', startedAt: 1 },
    { kind: 'routine_event', routineId: 'r', name: 'n', event: 'fired' },
    { kind: 'task_event', taskId: 't', taskKind: 'subagent', title: 't', event: 'started' },
    { kind: 'user_message', text: 'tick', initiator: 'routine' },
  ]
  const shown: EntryBody[] = [
    { kind: 'user_message', text: 'hi', initiator: 'user' },
    { kind: 'assistant_text', text: 'hey', streaming: false },
    { kind: 'outbox', id: 'o', pluginId: 'p', summary: 's', dueAt: 1, status: 'held' },
    { kind: 'error', message: 'boom' },
    { kind: 'widget', pluginId: 'core', type: 'core.confirm', data: {}, fallback: 'f', state: 'active' },
    { kind: 'routine_report', routineId: 'r', name: 'Watch', text: 'Package arrived', done: true },
    { kind: 'event_line', text: 'New routine “Morning digest”', open: { kind: 'routine', id: 'r' } },
  ]
  for (const b of hidden) { assert.equal(visibleEntry(e(b), false), false, b.kind); assert.equal(visibleEntry(e(b), true), true, b.kind) }
  const plan = e({ kind: 'plan', todos: [{ content: 'Ship', status: 'pending' }] })
  assert.equal(visibleEntry(plan, false), true) // the plan card is a one-line record in the transcript
  assert.equal(visibleEntry(plan, true), true)
  const todo = e({ kind: 'tool_call', toolUseId: 't', name: 'todo_write', input: {}, status: 'done', startedAt: 1 })
  assert.equal(visibleEntry(todo, true), false)
  for (const b of shown) assert.equal(visibleEntry(e(b), false), true, b.kind)
  const search = e({ kind: 'tool_call', toolUseId: 't', name: 'web_search', input: { query: 'tide' }, status: 'done', startedAt: 1 })
  assert.equal(visibleEntry(search, false), false)
  assert.equal(visibleEntry(search, true), true)
  const mail = e({ kind: 'widget', pluginId: 'google', type: 'google.email', data: {}, fallback: 'Checking email', state: 'active' })
  assert.equal(visibleEntry(mail, false), false)
  assert.equal(visibleEntry(mail, true), true)
  assert.equal(isReadTool('web_search'), true)
  assert.equal(isReadTool('box_shell'), false)
  assert.equal(decisionWidget('google.draft'), true)
  assert.equal(decisionWidget('google.email'), false)
  assert.equal(decisionWidget('shop.purchase'), true)
  assert.equal(decisionWidget('claude-code.allow_repo'), true)
  assert.equal(decisionWidget('claude-code.questions'), true)
  assert.equal(decisionWidget('computer.handoff'), true)
  const session = e({ kind: 'widget', pluginId: 'claude-code', type: 'claude-code.session', data: {}, fallback: 'Coding', state: 'active' })
  assert.equal(visibleEntry(session, false), false) // a delegated session is never a chat card
  assert.equal(visibleEntry(session, true), false)
  const partial = e({ kind: 'assistant_text', text: 'Hel', streaming: true })
  assert.equal(visibleEntry(partial, false), false)
  assert.equal(visibleEntry(partial, true), true)
  for (const text of ['Working on it', 'On it.', 'Checking now', 'Working on it in the main chat']) {
    assert.equal(visibleEntry(e({ kind: 'assistant_text', text, streaming: false }), false), false, text)
    assert.equal(visibleEntry(e({ kind: 'assistant_text', text, streaming: false }), true), true, text)
  }
  assert.equal(visibleEntry(e({ kind: 'assistant_text', text: 'On it. The tide is at 4.', streaming: false }), false), true)
  assert.equal(isStockAck('Working on it.'), true)
  assert.equal(isStockAck('Reading a file'), false)
  assert.equal(presenceLine(true, 'Working on it'), null)
  assert.equal(presenceLine(true, 'Reading a file'), 'Reading a file')
  assert.equal(presenceLine(true, 'Searching your inbox…'), 'Searching your inbox')
  assert.equal(presenceLine(true, 'Reading a file...'), 'Reading a file')
  assert.equal(statusLine('Working on it in the main chat', false), null)
  assert.equal(statusLine('Working on it in the main chat', true), 'Working on it in the main chat')
})

test('errors are plain in simple mode, raw in Dev mode', () => {
  const raw = '{"type":"error","error":{"message":"overloaded"}}'
  assert.equal(errorView({ kind: 'error', message: raw }, false).text, 'Something went wrong.')
  assert.equal(errorView({ kind: 'error', message: raw }, false).retry, true)
  assert.equal(errorView({ kind: 'error', message: raw }, false).detail, undefined)
  assert.equal(errorView({ kind: 'error', message: raw, code: 'x' }, true).detail, `${raw}\n(x)`)
  assert.equal(errorView({ kind: 'error', message: 'Stopped: the Bot repeated the same action' }, false).text, 'Stopped: the Bot repeated the same action')
})

test('recentTurns keeps the last stamped reply of each turn, newest first', () => {
  const es = [
    e({ kind: 'user_message', text: 'a', initiator: 'user' }, 1),
    e({ kind: 'assistant_text', text: 'one', streaming: false, turn: turn(1) }, 2),
    e({ kind: 'assistant_text', text: 'two', streaming: false, turn: turn(2) }, 3),
    e({ kind: 'user_message', text: 'b', initiator: 'user' }, 4),
    e({ kind: 'assistant_text', text: 'three', streaming: false, turn: turn(3) }, 5),
  ]
  assert.deepEqual(recentTurns(es).map((t) => t.turn.usd), [3, 2])
})

test('routine chrome (Routine badge, Held, Watch finished) is Dev-only, as one meta row', () => {
  const pro = { source: 'routine', why: 'Reminder "x"' }
  assert.equal(routineChrome(pro, false), false)
  assert.equal(routineChrome(pro, true), true)
  assert.equal(routineChrome({ source: 'heartbeat', why: '' }, false), true)
  assert.deepEqual(routineMeta({ proactive: pro, held: true, done: true }, 'routine_report'), { text: 'Routine · Held · Watch finished', why: 'Reminder "x"' })
  assert.equal(routineMeta({ proactive: { source: 'heartbeat', why: '' } }, 'assistant_text'), null)
})

test('conversation totals sum the last stamped reply of each owner turn; unpriced is labelled', async () => {
  const { conversationTotals, costLabel, tokenParts, thinkingView } = await import('../renderer/src/lib/visibility')
  const t = (inp: number, usd: number, priced = true): TurnStats => ({ ...turn(usd), inputTokens: inp, outputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 2, priced })
  const u = (n: number) => e({ kind: 'user_message', text: 'q', initiator: 'user' }, n)
  const a = (n: number, s: TurnStats) => e({ kind: 'assistant_text', text: 'r', streaming: false, turn: s }, n)
  // turn 1 has two stamped replies (cumulative): only the last counts
  const tot = conversationTotals([u(1), a(2, t(100, 0.1)), a(3, t(150, 0.15)), u(4), a(5, t(50, 0, false))])
  assert.equal(tot.turns, 2)
  assert.equal(tot.inputTokens, 200)
  assert.equal(tot.cacheReadTokens, 10); assert.equal(tot.cacheWriteTokens, 4)
  assert.equal(tot.pricedTurns, 1); assert.equal(tot.unpricedTurns, 1)
  assert.equal(conversationTotals([]).turns, 0)
  assert.equal(costLabel(0, 0, 2), 'unpriced')
  assert.match(costLabel(0.15, 1, 1), /\+ 1 unpriced$/)
  assert.deepEqual(tokenParts({ inputTokens: 12_000, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 2000 }), ['12k in', '3 out', '2k cache write'])
  // thinking rows
  assert.deepEqual(thinkingView('', true), { label: 'Thinking', preview: '', expandable: false })
  assert.deepEqual(thinkingView('  \nFirst line\nsecond', false), { label: 'Thinking', preview: 'First line', expandable: true })
  assert.equal(thinkingView('abc', true).label, 'Thinking')
  assert.equal(thinkingView('abc', true).expandable, true)
})

test('NO_REPLY never shows: hidden entry, stripped text', async () => {
  const { visibleEntry, replyText } = await import('../renderer/src/lib/visibility')
  const e = (text: string, streaming = false) => ({ seq: 1, entryId: 'e', agentId: 'a', createdAt: 1, updatedSeq: 1, body: { kind: 'assistant_text', text, streaming } }) as never
  assert.equal(visibleEntry(e('NO_REPLY'), true), false)
  assert.equal(visibleEntry(e('NO_', true), true), false)
  assert.equal(visibleEntry(e('No problem', true), true), true)
  assert.equal(replyText({ text: 'Done. NO_REPLY' }), 'Done.')
})

const PLAIN = 'Something went wrong.'
const view = (message: string, code?: string) => errorView({ kind: 'error', message, ...(code ? { code } : {}) }, false)

test('raw model, runtime and OS errors never reach simple mode', () => {
  for (const raw of [
    'Model error (400): messages.0.content: invalid_request_error',
    'Anthropic error: Connection error. (api_error)',
    'openai error: bad gateway',
    'overloaded_error',
    'TypeError: Cannot read properties of undefined (reading \'x\')',
    'Error: boom',
    'SyntaxError: Unexpected token < in JSON at position 0',
    'ENOENT: no such file or directory, open \'/Users/me/.boathouse/x.json\'',
    'connect ECONNREFUSED 127.0.0.1:4000', 'getaddrinfo ENOTFOUND api.example.com', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'EACCES', 'EPERM',
    'fetch failed', 'x is not a function', 'value was undefined', 'SQLITE_BUSY: database is locked', 'HTTP 502', 'status 500',
    'failed\n    at run (/app/loop.ts:12:3)', 'at Foo (bar.js:1:2)', 'see loop.ts:908', 'two\nlines',
    '{"error":{"type":"x"}}', 'a'.repeat(200),
  ]) assert.equal(view(raw).text, PLAIN, raw)
  assert.equal(view('Whatever', 'api_error').text, PLAIN)
})

test('short friendly errors pass through', () => {
  for (const ok of [
    'Model provider is overloaded', 'The Claude API key was rejected', 'Rate limited by the model provider; try again shortly',
    'This phone was unpaired.', 'The original file is gone.', 'Stopped.', 'The Internet connection appears to be offline.',
    "The model didn't start responding in time",
  ]) assert.equal(view(ok).text, ok)
})

test('Lost connection drops the raw cause in simple mode only', () => {
  const raw = 'Lost connection to the model provider (read ECONNRESET); try again'
  assert.equal(view(raw).text, 'Lost connection to the model provider; try again')
  assert.equal(errorView({ kind: 'error', message: raw }, true).detail, raw)
  assert.equal(shownError('Model error (500): x', false), PLAIN)
  assert.equal(shownError('Model error (500): x', true), 'Model error (500): x')
})

test('errText is raw in Dev mode and plain otherwise', () => {
  const store = new Map<string, string>()
  const g = globalThis as { localStorage?: unknown }
  const prev = g.localStorage, log = console.error
  let logged = 0
  console.error = () => { logged++ }
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null }
  try {
    const err = new Error('Model error (500): boom')
    assert.equal(errText(err), PLAIN)
    assert.equal(logged, 1)
    assert.equal(errText('Out of credit'), 'Out of credit')
    assert.equal(logged, 1)
    store.set('boathouse.dev', '1')
    assert.equal(errText(err), 'Model error (500): boom')
  } finally { g.localStorage = prev; console.error = log }
})

test('dedupeEventLines drops back-to-back identical event lines only', () => {
  const line = (text: string, n: number, items?: string[]) => e({ kind: 'event_line', text, items }, n)
  const out = dedupeEventLines([line('Completed 3 tasks', 1, ['a']), line('Completed 3 tasks', 2, ['a']), line('Completed 3 tasks', 3, ['b']), e({ kind: 'assistant_text', text: 'hi', streaming: false }, 4), line('Completed 3 tasks', 5, ['b'])])
  assert.deepEqual(out.map((x) => x.entryId), ['e1', 'e3', 'e4', 'e5'])
})

// failedSteps
type S = Extract<EntryBody, { kind: 'tool_call' }>['status']
let n = 0
const U = () => e({ kind: 'user_message', text: 'go', initiator: 'user' }, ++n)
const A = () => e({ kind: 'assistant_text', text: 'reply', streaming: false }, ++n)
const T = (name: string, status: S, output?: string, input: unknown = {}) => e({ kind: 'tool_call', toolUseId: `t${++n}`, name, input, status, ...(output === undefined ? {} : { output }), startedAt: 1 }, n)
const fs = (all: Entry[], live = false) => failedSteps(all, all.filter((x) => x.body.kind === 'user_message' || x.body.kind === 'assistant_text'), live)

test('failedSteps: an error with no later success is counted under the last shown entry', () => {
  const a = A(), all = [U(), T('web_fetch', 'error', 'Page not found'), a]
  const m = fs(all)
  assert.deepEqual([...m.keys()], [a.entryId])
  assert.equal(m.get(a.entryId)![0]!.reason, 'Page not found')
})
test('failedSteps: a later success of the same tool clears it; of a different tool does not', () => {
  assert.equal(fs([U(), T('web_fetch', 'error', 'nope'), T('web_fetch', 'done'), A()]).size, 0)
  assert.equal(fs([U(), T('web_fetch', 'error', 'nope'), T('web_search', 'done'), A()]).size, 1)
})
test('failedSteps: success then a later failure of the same tool is counted', () => {
  assert.equal(fs([U(), T('web_fetch', 'done'), T('web_fetch', 'error', 'nope'), A()]).size, 1)
})
test('failedSteps: denied and cancelled are not failures', () => {
  assert.equal(fs([U(), T('web_fetch', 'denied', 'no'), T('web_search', 'cancelled'), A()]).size, 0)
})
test('failedSteps: pass, todo_write and Bot-to-Bot cards are skipped', () => {
  assert.equal(fs([U(), e({ kind: 'tool_call', toolUseId: 'v', name: 'web_fetch', input: {}, status: 'error', output: 'x', via: 'ask1', startedAt: 1 }, ++n), A()]).size, 0) // ran inside another Bot's side session
  assert.equal(fs([U(), T('pass', 'error', 'x'), T('todo_write', 'error', 'x'), T('ask_bot', 'error', 'x', { bot: 'Ada', question: 'hi' }), A()]).size, 0)
})
test('failedSteps: each turn keeps its own footer on its own last shown entry', () => {
  const a1 = A(), a2 = A()
  const m = fs([U(), T('web_fetch', 'error', 'one'), a1, U(), T('web_search', 'error', 'two'), a2])
  assert.deepEqual([...m.keys()], [a1.entryId, a2.entryId])
  assert.equal(m.get(a1.entryId)!.length + m.get(a2.entryId)!.length, 2)
})
test('failedSteps: a retry storm of one tool is one row, with the newest reason; a turn with nothing shown is dropped', () => {
  const a = A()
  assert.deepEqual(fs([U(), T('web_fetch', 'error', 'first'), T('web_fetch', 'error', 'second'), a]).get(a.entryId)!.map((x) => x.reason), ['second'])
  const all = [U(), T('web_fetch', 'error', 'x')]
  assert.equal(failedSteps(all, []).size, 0)
})
test('failedSteps: live drops the newest turn only', () => {
  const a1 = A()
  const m = fs([U(), T('web_fetch', 'error', 'one'), a1, U(), T('web_search', 'error', 'two'), A()], true)
  assert.deepEqual([...m.keys()], [a1.entryId])
})
test('failedSteps: technical output is plain, secrets are scrubbed', () => {
  const a = A()
  const m = fs([U(), T('web_fetch', 'error', 'TypeError: x is not a function\n    at foo (a.ts:1:1)'), T('web_search', 'error', ''), T('host_shell', 'error', 'bad token sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'), a]).get(a.entryId)!
  assert.deepEqual(m.slice(0, 2).map((x) => x.reason), [STEP_ERROR, STEP_ERROR])
  assert.ok(!m[2]!.reason.includes('abcdefghijklmnop'))
  const leak = fs([U(), T('host_read_file', 'error', 'x', { path: '/tmp/sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789' }), A()])
  assert.ok(![...leak.values()].flat().some((x) => x.label.includes('abcdefghijklmnop')))
})

test('errorView: the bare "Something went wrong; try again" is generic, so retry is offered', () => {
  assert.deepEqual(errorView({ kind: 'error', message: 'Something went wrong; try again', code: 'internal' }, false), { text: PLAIN_ERROR, retry: true })
})

test('failedSteps: labels use the failed form, unknown tools are worded, args stay safe', () => {
  const label = (name: string, input: unknown = {}) => { const a = A(); return fs([U(), T(name, 'error', 'x', input), a]).get(a.entryId)![0]!.label }
  assert.equal(label('boathouse_browser'), "Couldn't finish using the browser")
  assert.equal(label('file_read', { path: 'a.md' }), "Couldn't finish reading a file")
  assert.equal(label('some_new_tool'), "Couldn't finish: Some new tool")
  assert.ok(!label('web_fetch', { url: 'https://x.io/p?token=1' }).includes('token'))
})

test('failedSteps: a browser error reason fits the footer unchanged', () => {
  const m = 'The owner is using the browser right now. Stop and wait; call read_page before you act again.'
  const a = A(); assert.equal(fs([U(), T('boathouse_browser', 'error', m), a]).get(a.entryId)![0]!.reason, m)
})
test('a send while the server is down says so, instead of "Something went wrong"', async () => {
  const { OFFLINE_ERROR, isNetworkError } = await import('../renderer/src/lib/visibility')
  const { surfaceError } = await import('../renderer/src/lib/chatSend')
  assert.equal(isNetworkError(new TypeError('Failed to fetch')), true)
  assert.equal(isNetworkError(new TypeError('fetch failed')), true)
  assert.equal(isNetworkError(new Error('Model error (500)')), false)
  assert.match(OFFLINE_ERROR, /can't reach its server/)
  assert.equal(surfaceError(OFFLINE_ERROR, false), OFFLINE_ERROR)
  assert.equal(surfaceError('{"error":"x"}', false), PLAIN_ERROR)
})
test('a file save that cannot reach the server uses file wording; the chat wording is unchanged', async () => {
  const { OFFLINE_ERROR, FILE_OFFLINE_ERROR } = await import('../renderer/src/lib/visibility')
  assert.match(FILE_OFFLINE_ERROR, /^Couldn't save/)
  assert.doesNotMatch(FILE_OFFLINE_ERROR, /message/i)
  assert.match(OFFLINE_ERROR, /Your message is kept/)
})


test('session-start notices: 3+ consecutive collapse (old and new wording), fewer or interrupted ones stay lines', () => {
  const n = (text: string, i: number) => ({ entry: e({ kind: 'notice', text }, i) })
  assert.equal(sessionNoticeTitle('Started coding session "Fix it"'), '"Fix it"')
  assert.equal(sessionNoticeTitle('Shared "Fix it" with this Bot.'), '"Fix it"')
  assert.equal(sessionNoticeTitle('New conversation'), null)
  const three = [n('Started coding session "A"', 1), n('Shared "B" with this Bot.', 2), n('Started coding session "C"', 3)]
  const r = sessionNoticeRuns(three)
  assert.equal(r.get('e1')?.length, 3)
  assert.equal(r.get('e2'), null)
  assert.equal(r.get('e3'), null)
  assert.equal(sessionNoticeRuns(three.slice(0, 2)).size, 0)
  const msg = { entry: e({ kind: 'assistant_text', text: 'hi', streaming: false }, 9) }
  assert.equal(sessionNoticeRuns([three[0]!, three[1]!, msg, three[2]!]).size, 0)
})
