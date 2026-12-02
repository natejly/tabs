import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { changeField } from './change.js'
import { createFile, fileTools } from './tools.js'

const tool = (n: string) => fileTools.find((t) => t.name === n)!
const withCtx = async (fn: (x: { ctx: ReturnType<typeof makeCtx>['ctx']; agent: Agent }) => Promise<void>) => {
  const m = makeCtx(new FakeClaude([]))
  try { await fn({ ctx: m.ctx, agent: m.ctx.agents.ensureMain() }) } finally { m.cleanup() }
}

test('changeField: only +/- lines, capped', () => {
  assert.equal(changeField('a\nb\nc', 'a\nB\nc').value, '-b\n+B')
  assert.equal(changeField('x', 'x').value, '(no change)')
  const big = changeField('', Array.from({ length: 30 }, (_, i) => `l${i}`).join('\n')).value.split('\n')
  assert.equal(big.length, 13)
  assert.equal(big[12], '… 18 more lines')
})

test('file_edit shows the file name and a diff of the change', () => withCtx(async ({ ctx, agent }) => {
  const f = createFile(ctx, agent.id, 'notes.md', 'hello\nworld', 'agent')
  const p = await tool('file_edit').present!(ctx, { id: f.id, baseVersion: 1, ops: [{ op: 'str_replace', old: 'world', new: 'there' }] }, { agent })
  assert.equal(p.title, 'Edit notes.md?')
  assert.deepEqual(p.fields!.find((x) => x.label === 'Change'), { label: 'Change', value: '-world\n+there' })
  const r = await tool('file_edit').present!(ctx, { id: f.id, baseVersion: 1, ops: [{ op: 'rename', name: 'new.md' }] }, { agent })
  assert.equal(r.fields!.find((x) => x.label === 'New name')!.value, 'new.md')
}))

test('file_create shows name and the new lines', () => withCtx(async ({ ctx, agent }) => {
  const p = await tool('file_create').present!(ctx, { path: 'a.md', text: 'one\ntwo' }, { agent })
  assert.equal(p.title, 'Create a.md?')
  assert.equal(p.fields!.find((x) => x.label === 'Change')!.value, '+one\n+two')
}))

test('file_edit: unknown id, other Bot\'s file and a bad op are shown with the id, never dropped', () => withCtx(async ({ ctx, agent }) => {
  const none = await tool('file_edit').present!(ctx, { id: 'nope', baseVersion: 1, ops: [] }, { agent })
  assert.equal(none.title, 'Details unavailable for 1 file?')
  assert.match(none.fields![0]!.value, /nope/)
  const f = createFile(ctx, agent.id, 'n.md', 'hello', 'agent')
  const bad = await tool('file_edit').present!(ctx, { id: f.id, baseVersion: 1, ops: [{ op: 'str_replace', old: 'zzz', new: 'y' }] }, { agent })
  assert.equal(bad.title, 'Details unavailable for 1 file?')
  assert.ok(bad.fields![0]!.value.includes(f.id))
  const other = await tool('file_edit').present!(ctx, { id: f.id, baseVersion: 1, ops: [] }, { agent: { ...agent, id: 'someone-else' } })
  assert.equal(other.title, 'Details unavailable for 1 file?')
}))

test('file_edit by path, file_delete and file_move', () => withCtx(async ({ ctx, agent }) => {
  createFile(ctx, agent.id, 'notes/a.md', 'hello', 'agent')
  const e = await tool('file_edit').present!(ctx, { path: 'notes/a.md', baseVersion: 1, ops: [{ op: 'replace_all', text: 'bye' }] }, { agent })
  assert.equal(e.title, 'Edit notes/a.md?')
  const d = await tool('file_delete').present!(ctx, { path: 'notes/a.md' }, { agent })
  assert.equal(d.title, 'Delete notes/a.md?')
  assert.match(d.summary!, /Trash/)
  const gone = await tool('file_delete').present!(ctx, { path: 'nope.md' }, { agent })
  assert.ok(gone.warning)
  const m = await tool('file_move').present!(ctx, { from: 'a.md', to: 'b/c.md' }, { agent })
  assert.deepEqual(m.fields, [{ label: 'From', value: 'a.md' }, { label: 'To', value: 'b/c.md' }])
}))
