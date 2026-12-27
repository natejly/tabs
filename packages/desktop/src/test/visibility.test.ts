import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, EntryBody, TurnStats } from '@boathouse/protocol'
import { NO_ROOM } from '../main/saveStream'
import { isSettledCard, decisionWidget, dedupeEventLines, errorView, PLAIN_ERROR, isReadTool, isStockAck, presenceLine, recentTurns, routineChrome, routineMeta, shownError, statusLine, visibleEntry, sessionNoticeRuns, sessionNoticeTitle, toolCalls, toolCallsPatch, zenPatch } from '../renderer/src/lib/visibility'
import { errText } from '../renderer/src/api'

const e = (body: EntryBody, n = 1): Entry => ({ seq: n, updatedSeq: n, entryId: `e${n}`, agentId: 'a', sessionId: 's', body, createdAt: n })
const turn = (usd: number): TurnStats => ({ model: 'm', inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, usd, priced: true, ms: 5, toolCalls: 0 })

test('simple chat hides thinking and routine noise; Dev mode shows all', () => {
  const hidden: EntryBody[] = [
    { kind: 'thinking', summary: 'x', streaming: false },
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
  assert.equal(visibleEntry(search, false), true) // tool rows show in every mode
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
  assert.equal(visibleEntry(partial, true), false) // "When finished" holds in Dev mode too
  assert.equal(visibleEntry(e({ kind: 'assistant_text', text: 'One.\n\nTwo', streaming: true }), true, true, false, true), true)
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
  assert.deepEqual(thinkingView('  \nFirst line\nsecond', false), { label: 'Thought', preview: 'First line', expandable: true })
  assert.equal(thinkingView('abc', true).label, 'Thinking')
  assert.equal(thinkingView('abc', true, 9000).label, 'Thinking') // still streaming: no duration yet
  assert.equal(thinkingView('abc', true).expandable, true)
  // finished: "Thought for Ns" (the done label)
  assert.equal(thinkingView('abc', false, 12_400).label, 'Thought for 12s')
  assert.equal(thinkingView('', false, 65_000).label, 'Thought for 1m 5s')
  assert.equal(thinkingView('abc', false, 120_000).label, 'Thought for 2m')
  assert.equal(thinkingView('abc', false, 400).label, 'Thought')
})

test('NO_REPLY never shows: hidden entry, stripped text', async () => {
  const { visibleEntry, replyText } = await import('../renderer/src/lib/visibility')
  const e = (text: string, streaming = false) => ({ seq: 1, entryId: 'e', agentId: 'a', createdAt: 1, updatedSeq: 1, body: { kind: 'assistant_text', text, streaming } }) as never
  assert.equal(visibleEntry(e('NO_REPLY'), true), false)
  assert.equal(visibleEntry(e('NO_', true), true), false)
  assert.equal(visibleEntry(e('No problem'), true), true)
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

test('what the app itself says about a failed save is shown, without the words Electron puts in front', () => {
  const from = (kind: string, text: string) => `Error invoking remote method 'desktop:saveDelivered': ${kind}: ${text}`
  for (const said of [NO_ROOM, 'The original file is gone.', 'The file did not arrive whole. Try again.', "Tabs can't reach its server, so the file was not saved. Try again in a moment."]) assert.equal(shownError(from('Error', said), false), said)
  assert.equal(shownError(from('TypeError', 'terminated'), false), PLAIN)
  assert.equal(shownError(from('Error', "ENOENT: no such file or directory, open '/x'"), false), PLAIN)
  assert.equal(shownError(from('Error', NO_ROOM), true), from('Error', NO_ROOM))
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

test('isSettledCard: answered or acknowledged cards go, waiting ones stay, Dev mode keeps all', () => {
  const ap = (status: string, decidedBy?: string) => ({ kind: 'approval', status, decidedBy } as never)
  const wg = (type: string, state: string, data: unknown = {}) => ({ kind: 'widget', type, state, data } as never)
  assert.equal(isSettledCard(ap('approved', 'user'), false), true)
  assert.equal(isSettledCard(ap('denied', 'user'), false), true)
  assert.equal(isSettledCard(ap('expired'), false), true)
  assert.equal(isSettledCard(ap('pending'), false), false)
  assert.equal(isSettledCard(ap('auto_blocked', 'auto-mode'), false), false)
  assert.equal(isSettledCard(ap('approved', 'user'), true), false)
  assert.equal(isSettledCard(wg('core.questions', 'done'), false), true)
  assert.equal(isSettledCard(wg('core.questions', 'active'), false), false)
  assert.equal(isSettledCard(wg('core.questions', 'failed'), false), false)
  assert.equal(isSettledCard(wg('files.delivered', 'done'), false), false)
  assert.equal(isSettledCard(wg('core.notice', 'done', { actions: [{ id: 'ok' }] }), false), true)
  assert.equal(isSettledCard(wg('core.notice', 'done', { row: true }), false), false)
  assert.equal(isSettledCard({ kind: 'suggestion', status: 'dismissed' } as never, false), true)
  assert.equal(isSettledCard({ kind: 'suggestion', status: 'accepted', note: 'needs connection' } as never, false), false)
  assert.equal(isSettledCard({ kind: 'suggestion', status: 'open' } as never, false), false)
  assert.equal(isSettledCard({ kind: 'outbox', status: 'sent' } as never, false), false) // stays as a quiet line
  assert.equal(isSettledCard({ kind: 'outbox', status: 'cancelled' } as never, false), true)
  assert.equal(isSettledCard({ kind: 'outbox', status: 'held' } as never, false), false)
})

import { sentRecord } from '../renderer/src/lib/apps'
test('sentRecord is one plain line with recipient and subject', () => {
  const o = (x: object) => ({ kind: 'outbox', id: '1', pluginId: 'google', summary: 'Email', dueAt: 0, status: 'sent', ...x }) as never
  assert.equal(sentRecord(o({ to: ['Alex <alex@x.com>'], subject: 'Re: offsite plan' })), 'Sent to Alex — Re: offsite plan')
  assert.equal(sentRecord(o({ to: ['a@x.com', 'b@x.com'], preview: 'hello there' })), 'Sent to a@x.com +1 — hello there')
  assert.equal(sentRecord(o({ summary: 'Message to Sam' })), 'Sent — Message to Sam')
})

test('tool calls per surface keep what the old switches and filter meant', () => {
  assert.equal(toolCalls({}, 'bot'), 'hidden')
  assert.equal(toolCalls({}, 'code'), 'all')
  const old = { showBotToolCalls: true, toolCallFilter: 'failures' } as const
  assert.equal(toolCalls(old, 'bot'), 'failures')
  assert.equal(toolCalls(old, 'code'), 'failures')
  assert.equal(toolCalls({ toolCallFilter: 'failures' }, 'bot'), 'hidden')
  // choosing on one surface leaves the other alone
  const next = { ...old, ...toolCallsPatch('bot', 'all') }
  assert.equal(toolCalls(next, 'bot'), 'all')
  assert.equal(toolCalls(next, 'code'), 'failures')
  assert.equal(toolCalls({ ...next, ...toolCallsPatch('code', 'hidden') }, 'code'), 'hidden')
})

test('Zen on and off again brings the failures choice back', () => {
  const old = { showBotToolCalls: true, toolCallFilter: 'failures' } as const
  const on = { ...old, ...zenPatch(old, true) }
  assert.equal(on.toolCallFilter, 'zen')
  const off = { ...on, ...zenPatch(on, false) }
  assert.equal(off.toolCallFilter, 'all')
  assert.equal(toolCalls(off, 'bot'), 'failures')
  assert.equal(toolCalls(off, 'code'), 'failures')
})
