import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CodeEvent, CodeSession, Task } from '@boathouse/protocol'
import { SubagentList } from '../renderer/src/components/Lists'
import { codingActive, paneTabs, shownPaneTab } from '../renderer/src/lib/paneTabs'
import { ActivityStream } from '../renderer/src/plugins/coding/ActivityStream'
import { CodingSessionList } from '../renderer/src/plugins/coding/BotCoding'
import { SessionChrome, SessionInput } from '../renderer/src/plugins/coding/CodeSessionPage'
import { codingRows, confirmedStatus } from '../renderer/src/plugins/coding/rows'
import { subagentRows } from '../renderer/src/lib/subagents'

test('pane tabs: meetings, subagents, and coding only while that work is active', () => {
  const idle = { dev: false, meeting: false, subagents: false, coding: false }
  assert.deepEqual(paneTabs(idle), ['Details', 'Library', 'Computer', 'Context'])
  assert.deepEqual(paneTabs({ ...idle, dev: true }), ['Details', 'Library', 'Computer', 'Context'])
  assert.deepEqual(paneTabs({ dev: false, meeting: true, subagents: true, coding: true }), ['Details', 'Meetings', 'Subagents', 'Coding', 'Library', 'Computer', 'Context'])
  assert.equal(shownPaneTab('Coding', ['Details', 'Library']), 'Details')
  assert.equal(shownPaneTab('Library', ['Details', 'Library']), 'Library')
})

test('user and agent sessions both take input and add no controls', () => {
  for (const origin of ['user', 'agent'] as const) {
    const html = renderToStaticMarkup(createElement(SessionInput, { origin, live: true, value: 'hi', onChange() {}, onSubmit() {} }))
    assert.match(html, /<textarea/)
    assert.match(html, /Message this session/)
    assert.doesNotMatch(html, /<button|Steer|Resume|Interrupt|Stop|Queue merge|Approve|Deny/)
    if (origin === 'user') assert.match(html, /autofocus/i)
    else assert.doesNotMatch(html, /autofocus/i)
  }
  const idle = renderToStaticMarkup(createElement(SessionInput, { origin: 'agent', live: false, value: '', onChange() {}, onSubmit() {} }))
  assert.match(idle, /disabled/)
  assert.doesNotMatch(idle, /<button/)
})

test('summary bubbles: owner on the right, Claude on the left, no role prefix; tool calls and notes for every owner (S04), raw cards in Dev mode', () => {
  const events = [
    { seq: 1, at: 1, kind: 'note', text: 'Owner: hello from me' },
    { seq: 2, at: 2, kind: 'note', text: 'orchestrator: ship it' },
    { seq: 3, at: 3, kind: 'text', text: 'On it' },
    { seq: 4, at: 4, kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } },
    { seq: 5, at: 5, kind: 'tool_result', toolUseId: 't1', tail: 'a', isError: false },
    { seq: 6, at: 6, kind: 'note', text: 'Server restarted' },
    { seq: 7, at: 7, kind: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'a.ts' } },
  ] as CodeEvent[]
  const html = renderToStaticMarkup(createElement(ActivityStream, { events, agentId: 'a', sessionId: 's', live: true }))
  assert.match(html, /bub-user/)
  assert.match(html, /hello from me/)
  assert.match(html, /ship it/)
  assert.match(html, /bub-agent/)
  assert.match(html, /On it/)
  assert.doesNotMatch(html, /Owner:|orchestrator:/)
  assert.match(html, /\$ ls/)
  assert.match(html, /Server restarted/)
  assert.match(html, /a\.ts/)
  assert.doesNotMatch(html, /Steer|Resume|Queue merge|Approve|Deny/)
  const tweak = renderToStaticMarkup(createElement(ActivityStream, { events, agentId: 'a', sessionId: 's', live: true, dev: true }))
  assert.match(tweak, /\$ ls/)
  assert.match(tweak, /Server restarted/)
  assert.match(tweak, /a\.ts/)
  const userAt = html.indexOf('bub-user')
  const agentAt = html.indexOf('bub-agent')
  assert.ok(userAt >= 0 && agentAt > userAt)
})

test('session header toggles Summary and Terminal and can close', () => {
  const summary = renderToStaticMarkup(createElement(SessionChrome, { title: 'Add greeting', badge: 'Running', badgeClass: 'info', view: 'summary', onView() {}, onClose() {} }))
  assert.match(summary, /aria-label="Coding session view"/)
  assert.match(summary, /aria-checked="true">\s*Summary/)
  assert.match(summary, /aria-label="Close"/)
  assert.doesNotMatch(summary, /Steer|Stop|Interrupt|Resume|Queue merge/)
  const live = renderToStaticMarkup(createElement(SessionChrome, { title: 'Add greeting', badge: 'Running', view: 'summary', onView() {}, onStop() {} }))
  assert.match(live, />Stop</) // a live session can be stopped; the button is not in the Dev-only fold
  const ended = renderToStaticMarkup(createElement(SessionChrome, { title: 'Add greeting', badge: 'Idle', view: 'summary', onView() {}, onResume() {} }))
  assert.match(ended, />Resume</)
  assert.doesNotMatch(ended, />Stop</)
  const term = renderToStaticMarkup(createElement(SessionChrome, { title: 'Add greeting', badge: 'Running', view: 'terminal', onView() {}, onClose() {} }))
  assert.match(term, /aria-checked="true">\s*Terminal/)
})

const session = (over: Partial<CodeSession> = {}): CodeSession => ({
  id: 's1', agentId: 'a', repoId: 'r', cwd: '/wt', title: 'Fix it', prompt: '', source: 'agent', state: 'running', live: true,
  files: [], costUsd: 0, turns: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, createdAt: 5, ...over,
})
const job = (over: Partial<Task> = {}): Task => ({ id: 't1', agentId: 'a', kind: 'cli', title: 't', status: 'running', startedAt: 1, ...over })

test('coding rows: supervisor status, worktree, activity, commit; no status without a supervisor task', () => {
  assert.equal(confirmedStatus(undefined, 'running'), null)
  assert.equal(confirmedStatus('running', 'waiting'), 'Waiting')
  assert.equal(confirmedStatus('running', 'running'), 'Running')
  assert.equal(confirmedStatus('running', 'running', 'stalled'), 'Stalled')
  assert.equal(confirmedStatus('running', 'running', 'idle'), 'Idle')
  assert.equal(confirmedStatus('running', 'running', 'needs you'), 'Waiting')
  assert.equal(confirmedStatus('done'), 'Done')
  assert.equal(confirmedStatus('failed'), 'Failed')
  assert.equal(confirmedStatus('cancelled'), 'Failed')
  const rows = codingRows(
    [session(), session({ id: 'old', title: 'Old', state: 'stopped', live: false, createdAt: 1, cwd: '/repo' })],
    [
      job({ handle: 'claude-code:s1', result: 'editing app.ts', commit: 'abc123 add greeting', cwd: '/wt' }),
      job({ id: 'c1', handle: 'cursor:c1', title: 'Cursor job', status: 'done', cwd: '/repo/.cursor/wt', result: 'cursor-agent finished', startedAt: 4, commit: 'def456 cursor' }),
      job({ id: 'shell', kind: 'shell', title: 'not a session', handle: 'shell' }),
    ],
    [{ id: 'r', label: 'Repo', path: '/repo' }],
    'a',
  )
  assert.deepEqual(rows.map((r) => [r.cli, r.title, r.status, r.place, r.commit, r.sessionId ?? '']), [
    ['Claude Code', 'Fix it', 'Running', '/wt', 'abc123 add greeting', 's1'],
    ['Cursor', 'Cursor job', 'Done', '/repo/.cursor/wt', 'def456 cursor', ''],
    ['Claude Code', 'Old', null, 'Repo', '', 'old'],
  ])
  assert.equal(rows[0]!.activity, 'editing app.ts')
  assert.equal(rows[2]!.status, null)
})

test('subagents: the panel lists who is running; a finished row is gone', () => {
  const t = (id: string, status: Task['status'], startedAt: number): Task => ({ id, agentId: 'a', kind: 'subagent', title: id, status, startedAt, result: `result ${id}` })
  const rows = subagentRows([t('old', 'done', 1), t('run', 'running', 3), t('mid', 'failed', 2), { ...t('shell', 'running', 9), kind: 'shell' }], 1)
  assert.deepEqual(rows.map((r) => r.id), ['run', 'mid'])
  const tasks = [t('Long report', 'done', 1_000), t('Live one', 'running', 2_000)]
  let opened = ''
  const html = renderToStaticMarkup(createElement(SubagentList, { tasks, now: 62_000, onOpen: (t) => { opened = t.id } }))
  assert.match(html, /Subagents/)
  assert.match(html, /Live one/)
  assert.match(html, /running/)
  assert.doesNotMatch(html, /Long report/)
  assert.match(html, /<button/)
  assert.doesNotMatch(html, /aria-expanded|result Long|Add /)
  assert.equal(opened, '')
  assert.equal(renderToStaticMarkup(createElement(SubagentList, { tasks: [t('Long report', 'done', 1_000)], now: 1, onOpen: () => {} })), '')
})

test('coding rows: "at" is the last activity (latest spawn or end), not the creation time; a session cut by a restart is marked interrupted', () => {
  const DAY = 86_400_000
  const now = 100 * DAY
  const repos = [{ id: 'r', label: 'Repo', path: '/repo' }]
  const old = session({ id: 'old', live: false, state: 'stopped', createdAt: now - 8 * DAY, endedAt: now - 8 * DAY + 1, sdkSessionId: 'x' })
  assert.equal(codingRows([old], [], repos, 'a')[0].at, now - 8 * DAY + 1)
  assert.equal(codingActive(codingRows([old], [], repos, 'a'), now), false, 'all old and ended: unchanged')
  const resumedToday = codingRows([old], [job({ handle: 'claude-code:old', startedAt: now - 3_600_000, status: 'done' })], repos, 'a')
  assert.equal(resumedToday[0].at, now - 3_600_000, 'a session that ran an hour ago is not 8 days old')
  assert.equal(codingActive(resumedToday, now), true)
  const cut = session({ id: 'cut', live: false, state: 'idle', createdAt: now - 20 * DAY, sdkSessionId: 'x' }) // recoverSessions: idle, no endedAt
  const cutRows = codingRows([cut], [], repos, 'a')
  assert.equal(cutRows[0].interrupted, true)
  assert.equal(codingActive(cutRows, now), true, 'the restart notice says Resume in the Coding tab, so the tab is there while it is resumable')
  const closed = codingRows([{ ...cut, endedAt: now - 20 * DAY }], [], repos, 'a')
  assert.equal(closed[0].interrupted, false)
  assert.equal(codingActive(closed, now), false)
})

test('Coding list shows the row and opens a Claude Code session on click', () => {
  const rows = codingRows([session()], [job({ handle: 'claude-code:s1', result: 'editing', commit: 'abc123 hi' })], [{ id: 'r', label: 'Repo', path: '/repo' }], 'a')
  let opened = ''
  const html = renderToStaticMarkup(createElement(CodingSessionList, { rows, focus: 's1', onOpen: (r) => { opened = r.sessionId ?? '' } }))
  assert.match(html, /Fix it/)
  assert.match(html, /Claude Code/)
  assert.match(html, /Running/)
  assert.match(html, /\/wt/)
  assert.match(html, /editing/)
  assert.match(html, /abc123 hi/)
  assert.match(html, /aria-current="true"/)
  assert.doesNotMatch(html, /New session|Start session|<form|<textarea/i)
  assert.equal(opened, '')
})

test('codex runs become Codex rows, found by handle or by the .codex worktree', () => {
  const t = (id: string, over: Partial<Task>) => ({ id, agentId: 'a', kind: 'cli', title: id, status: 'running', startedAt: 1, ...over }) as Task
  const rows = codingRows([], [t('h', { handle: 'codex:h' }), t('w', { cwd: '/r/.codex/worktrees/x' }), t('c', { handle: 'cursor:c' })], [], 'a')
  assert.deepEqual(rows.filter((r) => r.cli === 'Codex').map((r) => r.id).sort(), ['h', 'w'])
  assert.equal(rows.filter((r) => r.cli === 'Cursor').length, 1)
})
