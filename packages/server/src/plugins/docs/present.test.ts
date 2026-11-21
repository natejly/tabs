import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createFile } from '../files/tools.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { documentTools } from '../../tools/documents.js'

const write = documentTools.find((t) => t.name === 'write_document')!

test('write_document: new document shows its lines; revising shows a diff; unknown id is shown', async () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    const { ctx } = m
    const o = { agent: ctx.agents.ensureMain() }
    const n = await write.present!(ctx, { title: 'Report', format: 'markdown', content: '# Hi\nbody' }, o)
    assert.equal(n.title, 'Save document Report?')
    assert.equal(n.fields!.find((f) => f.label === 'Change')!.value, '+# Hi\n+body')
    const f = createFile(ctx, o.agent.id, 'Old.md', 'a\nb', 'agent')
    const r = await write.present!(ctx, { title: 'Old', format: 'markdown', content: 'a\nc', documentId: f.id }, o)
    assert.equal(r.title, 'Replace document Old.md?')
    assert.equal(r.fields!.find((f) => f.label === 'Change')!.value, '-b\n+c')
    const g = await write.present!(ctx, { title: 'X', format: 'markdown', content: 'z', documentId: 'ghost' }, o)
    assert.equal(g.title, "Details unavailable for 1 document?")
    assert.match(g.fields![0]!.value, /ghost/)
  } finally { m.cleanup() }
})
