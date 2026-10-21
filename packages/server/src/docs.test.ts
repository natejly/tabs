import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BotFile, Canvas, LibraryDocument } from '@grokbot/protocol'
import type { Ctx } from './ctx.js'
import { migrateDocuments } from './plugins/docs/index.js'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js'

const turn = () => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const })
const write = (ctx: Ctx, a: string, input: Record<string, unknown>) =>
  ctx.plugins.get('docs')!.tools[0]!.run(input, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: turn() } as never) as Promise<string>

test('write_document: markdown becomes a Bot file, html a canvas, documentId revises', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const a = ctx.agents.ensureMain().id
    const r = await write(ctx, a, { title: 'Plan/2026', format: 'markdown', content: '# hi' })
    const id = /document (\S+) /.exec(r)![1]!
    const f = ctx.store<BotFile>('files').get(id)!
    assert.equal(f.agentId, a)
    assert.equal(f.name, 'Plan 2026.md')
    await write(ctx, a, { title: 'Plan', format: 'markdown', content: '# v2', documentId: id })
    assert.equal(ctx.store<BotFile>('files').get(id)!.version, 2)
    assert.equal(ctx.store<BotFile>('files').list().length, 1)
    const c = await write(ctx, a, { title: 'Page', format: 'html', content: '<p>x</p>' })
    assert.ok(ctx.store<Canvas>('canvases').get(/document (\S+) /.exec(c)![1]!))
    assert.equal(ctx.store<LibraryDocument>('documents').list().length, 0)
  } finally { cleanup() }
})

test('migration: legacy documents move to the authoring Bot, cards rewritten, idempotent', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain().id
    const other = ctx.agents.create({ name: 'Writer' }).id
    const docs = ctx.store<LibraryDocument>('documents')
    docs.put({ id: 'd1', title: 'Report', format: 'markdown', content: 'body', createdAt: 5, updatedAt: 6, source: 'web' })
    docs.put({ id: 'd2', title: 'Page', format: 'html', content: '<b>x</b>', createdAt: 5, updatedAt: 6 })
    docs.put({ id: 'd3', title: 'Orphan', format: 'markdown', content: 'o', createdAt: 5, updatedAt: 6 })
    const card = ctx.tx.add(other, 's', { kind: 'document', documentId: 'd1', title: 'Report' })
    ctx.tx.add(other, 's', { kind: 'document', documentId: 'd2', title: 'Page' })
    migrateDocuments(ctx)
    const f = ctx.store<BotFile>('files').get('d1')!
    assert.deepEqual([f.agentId, f.name, f.text, f.source], [other, 'Report.md', 'body', 'web'])
    assert.equal(ctx.store<Canvas>('canvases').get('d2')!.agentId, other)
    assert.equal(ctx.store<BotFile>('files').get('d3')!.agentId, main)
    assert.equal(docs.list().length, 0)
    const b = ctx.tx.get(card.entryId)!.body
    assert.equal(b.kind, 'artifact')
    migrateDocuments(ctx)
    assert.equal(ctx.store<BotFile>('files').get('d1')!.version, 1)
    assert.equal(ctx.store<BotFile>('files').list().length, 2)
  } finally { cleanup() }
})

test('viewing: each user message carries "owner is viewing" in its own block, system prompt untouched', async () => {
  const claude = new FakeClaude([[text('ok')], [text('ok')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const a = ctx.agents.ensureMain().id
    const id = /document (\S+) /.exec(await write(ctx, a, { title: 'Notes', format: 'markdown', content: 'x' }))![1]!
    await ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'shorten it', viewing: { kind: 'file', id } })
    await ctx.loop.idle(a)
    await ctx.loop.sendPrompt({ agentId: a, messageId: 'm2', text: 'thanks', viewing: { kind: 'file', id: 'nope' } })
    await ctx.loop.idle(a)
    const user = (i: number) => JSON.stringify(claude.calls[i]!.messages.filter((m) => m.role === 'user').at(-1))
    assert.match(user(0), new RegExp(`<viewing>owner is viewing file \\\\"Notes.md\\\\" \\(${id}\\) v1</viewing>`))
    assert.doesNotMatch(user(1), /owner is viewing/)
    const note = ctx.plugins.get('files')!.viewing!(ctx, ctx.agents.get(a)!, { kind: 'file', id, version: 0 })
    assert.match(note!, /v0 \(the file is now at v1\)/)
    assert.doesNotMatch(JSON.stringify(claude.calls[0]!.system), /owner is viewing/)
  } finally { cleanup() }
})
