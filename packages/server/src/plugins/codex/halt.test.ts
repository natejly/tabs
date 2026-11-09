import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import codex from './index.js'
import cursor from '../cursor/index.js'

const setup = () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [codex, cursor])
  const a = ctx.agents.ensureMain()
  const b = ctx.agents.create({ name: 'B' })
  const run = (id: string, handle: string) => ctx.tasks.start(id, 'cli', handle, undefined, { handle })
  return { ctx, a, b, run, cleanup }
}

for (const [name, m] of [['codex', codex], ['cursor', cursor]] as const) {
  const other = name === 'codex' ? 'cursor' : 'codex'
  test(`${name}.haltAgent cancels only that Bot's running ${name} runs`, () => {
    const { ctx, a, b, run, cleanup } = setup()
    try {
      const mine = run(a.id, `${name}:1`), theirs = run(b.id, `${name}:2`), foreign = run(a.id, `${other}:3`)
      const done = run(a.id, `${name}:4`); ctx.tasks.finish(done.task.id, 'done', 'ok', false)
      assert.equal(m.haltAgent!(ctx, a.id), 1)
      assert.equal(ctx.tasks.get(mine.task.id)!.status, 'cancelled')
      assert.equal(ctx.tasks.get(theirs.task.id)!.status, 'running')
      assert.equal(ctx.tasks.get(foreign.task.id)!.status, 'running')
      assert.equal(ctx.tasks.get(done.task.id)!.status, 'done')
    } finally { cleanup() }
  })
  test(`${name}.halt cancels every Bot's ${name} runs, then 0`, () => {
    const { ctx, a, b, run, cleanup } = setup()
    try {
      run(a.id, `${name}:1`); run(b.id, `${name}:2`); const foreign = run(a.id, `${other}:3`)
      assert.equal(m.halt!(ctx), 2)
      assert.equal(m.halt!(ctx), 0)
      assert.equal(ctx.tasks.get(foreign.task.id)!.status, 'running')
    } finally { cleanup() }
  })
}

test('per-Bot interrupt cancels codex and cursor runs through the hook', () => {
  const { ctx, a, b, run, cleanup } = setup()
  try {
    const cx = run(a.id, 'codex:x'), cu = run(a.id, 'cursor:y'), ob = run(b.id, 'codex:z')
    ctx.loop.interrupt(a.id)
    assert.equal(ctx.tasks.get(cx.task.id)!.status, 'cancelled')
    assert.equal(ctx.tasks.get(cu.task.id)!.status, 'cancelled')
    assert.equal(ctx.tasks.get(ob.task.id)!.status, 'running')
  } finally { cleanup() }
})

test('kernel loop.ts has no codex/cursor handle regex', () => {
  const src = fs.readFileSync(new URL('../../loop.ts', import.meta.url), 'utf8')
  assert.ok(!src.includes('/^(codex|cursor):/'))
})
