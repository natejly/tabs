import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { CodeEvent, CodeSession, Task } from '@boathouse/protocol'
import { SubagentList } from '../renderer/src/components/Lists'
import { tabsFor } from '../renderer/src/components/RightPane'
import { CodingSessionList } from '../renderer/src/components/code/BotCoding'
import { codingRows, confirmedStatus } from '../renderer/src/lib/code/rows'
import { eventsToLines } from '../renderer/src/lib/code/terminal'
import { subagentRows } from '../renderer/src/lib/subagents'

test('tabsFor: Details, Subagents, Coding sessions, Library, Computer; Context only in Tweaker mode', () => {
  assert.deepEqual([...tabsFor(false)], ['Details', 'Subagents', 'Coding sessions', 'Library', 'Computer'])
  assert.ok(tabsFor(true).includes('Context'))
  assert.ok(!tabsFor(false).includes('Context'))
})

test('eventsToLines renders text, tool calls, results, notes and the finish line', () => {
  const b = { id: 's', at: 0 }
  const ev = [
    { ...b, seq: 1, kind: 'text', text: 'Hello' },
    { ...b, seq: 2, kind: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls   -la' } },
    { ...b, seq: 3, kind: 'tool_result', toolUseId: 't1', tail: 'a\nb\n', isError: false },
    { ...b, seq: 4, kind: 'tool_result', toolUseId: 't1', tail: 'boom', isError: true },
    { ...b, seq: 5, kind: 'tool_result', toolUseId: 't1', tail: '  ', isError: false },
    { ...b, seq: 6, kind: 'note', text: 'n' },
    { ...b, seq: 7, kind: 'status', state: 'idle' },
    { ...b, seq: 8, kind: 'result', costUsd: 0.5, turns: 1, durationMs: 1, subtype: 'success' },
  ] as unknown as CodeEvent[]
  assert.deepEqual(eventsToLines(ev), [
    { kind: 'text', text: 'Hello' },
    { kind: 'cmd', text: '$ Bash ls -la' },
    { kind: 'out', text: 'a\nb' },
    { kind: 'err', text: 'boom' },
    { kind: 'note', text: 'n' },
    { kind: 'note', text: '[idle]' },
    { kind: 'done', text: 'Finished · $0.50 · 1 turn' },
  ])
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

test('subagents: running then recent; simple list hides activity, tweaker can open it', () => {
  const t = (id: string, status: Task['status'], startedAt: number): Task => ({ id, agentId: 'a', kind: 'subagent', title: id, status, startedAt, result: `result ${id}` })
  const rows = subagentRows([t('old', 'done', 1), t('run', 'running', 3), t('mid', 'failed', 2), { ...t('shell', 'running', 9), kind: 'shell' }], 1)
  assert.deepEqual(rows.map((r) => r.id), ['run', 'mid'])
  const tasks = [t('Long report', 'done', 1_000)]
  const simple = renderToStaticMarkup(createElement(SubagentList, { tasks, tweaker: false, now: 61_000 }))
  assert.match(simple, /Long report/)
  assert.match(simple, /done/)
  assert.match(simple, /1m 0s/)
  assert.doesNotMatch(simple, /task-result|aria-expanded|result Long/)
  const tweaker = renderToStaticMarkup(createElement(SubagentList, { tasks, tweaker: true, now: 61_000 }))
  assert.match(tweaker, /aria-expanded="false"/)
  assert.doesNotMatch(tweaker, /result Long/)
})

test('Coding sessions list shows the row and opens a Claude Code session on click', () => {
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
