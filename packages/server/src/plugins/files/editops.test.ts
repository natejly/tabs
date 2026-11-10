import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { createFile, files } from './tools.js'

function withCtx(fn: (x: { ctx: Ctx; a: string }) => Promise<void> | void): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  return Promise.resolve(fn({ ctx, a: ctx.agents.ensureMain().id })).finally(cleanup)
}
const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
const edit = (ctx: Ctx, a: string, input: Record<string, unknown>) =>
  ctx.plugins.get('files')!.tools.find((x) => x.name === 'file_edit')!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: turn() } as never)
const textOf = (ctx: Ctx, path: string) => [...files(ctx).list()].find((f) => f.name === path)!.text

test('file_edit: op shapes models send (type key, op-as-key wrapper) all apply', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'n.md', 'alpha beta gamma', 'owner')
  await edit(ctx, a, { path: 'n.md', baseVersion: 1, ops: [{ type: 'str_replace', old: 'alpha', new: 'one' }] })
  await edit(ctx, a, { path: 'n.md', baseVersion: 2, ops: [{ str_replace: { old: 'beta', new: 'two' } }] })
  await edit(ctx, a, { path: 'n.md', baseVersion: 3, ops: [{ old: 'gamma', new: 'three' }] })
  assert.equal(textOf(ctx, 'n.md'), 'one two three')
}))

test('file_edit: old with different indentation still applies when it matches exactly one place, new is re-indented', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'c.py', 'def f():\n    if x:\n        run()\n    return 1\n', 'owner')
  await edit(ctx, a, { path: 'c.py', baseVersion: 1, ops: [{ op: 'str_replace', old: 'if x:\n    run()', new: 'if x:\n    go()\n    stop()' }] })
  assert.equal(textOf(ctx, 'c.py'), 'def f():\n    if x:\n        go()\n        stop()\n    return 1\n')
}))

test('file_edit: CRLF files match an LF old and keep their line endings', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'w.md', 'one\r\ntwo\r\nthree\r\n', 'owner')
  await edit(ctx, a, { path: 'w.md', baseVersion: 1, ops: [{ op: 'str_replace', old: 'one\ntwo', new: 'uno\ndos' }] })
  assert.equal(textOf(ctx, 'w.md'), 'uno\r\ndos\r\nthree\r\n')
}))

test('file_edit: a whitespace-only match that is not unique stays an error', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'd.md', '  same line\n\tsame line\n', 'owner')
  await assert.rejects(edit(ctx, a, { path: 'd.md', baseVersion: 1, ops: [{ op: 'str_replace', old: 'same line ', new: 'x' }] }), /not found/)
  await assert.rejects(edit(ctx, a, { path: 'd.md', baseVersion: 1, ops: [{ op: 'str_replace', old: 'same line\n', new: 'x\n' }] }), /matches 2 times|not found/)
}))

test('file_edit: a near miss names the line where its first line appears', () => withCtx(async ({ ctx, a }) => {
  createFile(ctx, a, 'm.md', 'intro\nstart here\nreal middle\nend\n', 'owner')
  await assert.rejects(
    edit(ctx, a, { path: 'm.md', baseVersion: 1, ops: [{ op: 'str_replace', old: 'start here\nwrong middle', new: 'x' }] }),
    /not found.*line 2/s)
}))
