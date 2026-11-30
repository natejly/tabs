import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup as html } from 'react-dom/server'
import type { CodeEvent, CodeSession } from '@boathouse/protocol'
import { ActivityStream } from '../renderer/src/plugins/coding/ActivityStream'
import { SessionChrome } from '../renderer/src/plugins/coding/CodeSessionPage'
import { AttachBar, DiffView, diffLines, NewSessionForm, SessionControls, SessionStats, SessionTasks, TodoList } from '../renderer/src/plugins/coding/SessionExtras'

const s = { id: 's', agentId: 'a', repoId: 'r', cwd: '/r', title: 'T', prompt: 'p', source: 'user', state: 'running', live: true, files: [], costUsd: 0.5, costEstimated: true, turns: 1, tokens: { input: 1000, output: 2000, cacheRead: 9000, cacheWrite: 0 }, createdAt: 1, model: 'opus', sdkSessionId: 'x', context: { pct: 42, tokens: 84000, max: 200000 }, tasks: [{ id: 't1', description: 'dev server', status: 'running' }] } as CodeSession

test('A04: the session header has Interrupt only while a turn runs', () => {
  const base = { title: 'T', badge: 'Running', view: 'summary' as const, onView() {} }
  assert.match(html(h(SessionChrome, { ...base, onInterrupt() {} })), />Interrupt</)
  assert.doesNotMatch(html(h(SessionChrome, base)), /Interrupt/)
})

test('S06/S08: edits render as a diff, TodoWrite as a checklist', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nB\nc').map((l) => l.t + l.s), [' a', '-b', '+B', ' c'])
  const d = html(h(DiffView, { name: 'Edit', input: { file_path: 'x.ts', old_string: 'old', new_string: 'new' } }))
  assert.match(d, /diff-del">- old/); assert.match(d, /diff-add">\+ new/)
  const t = html(h(TodoList, { input: { todos: [{ content: 'Write tests', status: 'completed' }, { content: 'Ship', activeForm: 'Shipping', status: 'in_progress' }] } }))
  assert.match(t, /checked=""/); assert.match(t, /<strong>Shipping<\/strong>/)
})

test('C10/C12/C03: model, effort and permission selects come from discovered caps', () => {
  const out = html(h(SessionControls, { s, caps: { models: [{ value: 'opus', label: 'Opus', efforts: ['low', 'high'] }], at: 1 }, onControl() {}, onBranch() {} }))
  assert.match(out, /aria-label="Model"/); assert.match(out, />Opus</)
  assert.match(out, />Effort: high</); assert.doesNotMatch(out, /Effort: max/)
  assert.match(out, /value="plan"/); assert.doesNotMatch(out, /bypass/i)
  assert.match(out, />Branch</); assert.match(out, />Compact</)
})

test('S12-S14/S20: cost (estimated on the terminal), tokens, context % and tasks for every owner', () => {
  const out = html(h(SessionStats, { s }))
  assert.match(out, /\$0\.50 est\./); assert.match(out, /10k in · 2k out/); assert.match(out, /context 42% of 200k/)
  assert.match(html(h(SessionTasks, { s, onStop() {} })), /dev server.*>Stop</)
})

test('A36/A09/A10/S01/S03/S04: attachments, rewind and branch on owner messages, streaming, thinking, tools outside Dev mode', () => {
  assert.match(html(h(AttachBar, { files: [{ name: 'shot.png', mime: 'image/png', data: '' }], onAdd() {}, onRemove() {} })), /Attach<\/button>.*shot\.png/)
  const events: CodeEvent[] = [
    { seq: 1, at: 1, kind: 'note', text: 'Owner: fix it', uuid: 'u-1' },
    { seq: 2, at: 2, kind: 'thinking', text: 'consider' },
    { seq: 3, at: 3, kind: 'tool_use', id: 't', name: 'Edit', input: { file_path: 'a.ts', old_string: 'x', new_string: 'y' } },
  ]
  const out = html(h(ActivityStream, { events, agentId: 'a', sessionId: 's', live: true, partial: 'Streaming now', onRewind() {}, onBranch() {} }))
  assert.match(out, /Rewind to here/); assert.match(out, /Branch from here/); assert.match(out, /Thinking/); assert.match(out, /Streaming now/); assert.match(out, /diff-add">\+ y/)
})

test('A01: the New session form uses selects for repo and Bot', () => {
  const out = html(h(NewSessionForm, { repos: [{ id: 'r1', label: 'Repo' }], bots: [{ id: 'b', name: 'Tabby' }], onStart: async () => {} }))
  assert.match(out, /aria-label="Repo"/); assert.match(out, />Tabby</); assert.match(out, />New session</)
})
