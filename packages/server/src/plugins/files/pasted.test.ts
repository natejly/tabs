import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { ImageInput } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeBox, FakeClaude, holdFirstCall, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { blobPath, disk } from '../../uploads/blobs.js'
import { png } from '../../uploads/fixtures/make-fixtures.js'
import { attachments, boxPath } from './attach.js'
import { filesDir } from './paths.js'

// Pasted or dropped pictures arrive inline; the server turns each into a sent attachment so the Bot's tools can open it.
const jpeg = (n: number): ImageInput => ({ mediaType: 'image/jpeg', dataBase64: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0]), Buffer.from(`photo ${n}`)]).toString('base64') })
const b64 = (b: Buffer): ImageInput => ({ mediaType: 'image/png', dataBase64: b.toString('base64') })
const imgBlocks = (m: unknown) => (JSON.stringify(m).match(/"type":"image"/g) ?? []).length
const lastUser = (r: { messages: unknown[] }) => JSON.stringify(r.messages.at(-1))
const entryOf = (ctx: Ctx, a: string, id: string) => { const b = ctx.tx.page(a).find((e) => e.entryId === id)!.body; assert.equal(b.kind, 'user_message'); return b as Extract<typeof b, { kind: 'user_message' }> }

function withCtx(fn: (x: { ctx: Ctx; a: string; claude: FakeClaude }) => Promise<void>, script: ConstructorParameters<typeof FakeClaude>[0] = [[text('a')], [text('b')]]): Promise<void> {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude)
  return fn({ ctx, a: ctx.agents.ensureMain().id, claude }).finally(cleanup)
}

test('three pasted photos become three sent attachments: rows, blobs, files, one image block each, a note each', () => withCtx(async ({ ctx, a, claude }) => {
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'combine these into a PDF', images: [jpeg(1), jpeg(2), jpeg(3)] })
  await ctx.loop.idle(a)
  const rows = attachments(ctx).list().filter((r) => r.agentId === a)
  assert.deepEqual(rows.map((r) => r.name).sort(), ['pasted-1.jpg', 'pasted-2.jpg', 'pasted-3.jpg'])
  for (const r of rows) {
    assert.ok(r.sentAt && r.sessionId && !r.source, 'owner content: sent already, no taint')
    assert.equal(r.kind, 'image')
    assert.equal(r.mediaType, 'image/jpeg')
    assert.ok(fs.existsSync(blobPath(ctx.cfg.dataRoot, r.blobId!)!))
    assert.ok(fs.existsSync(path.join(filesDir(ctx.cfg.dataRoot, { id: a, shared: false }), '.attachments', r.id, r.name)))
  }
  const sent = lastUser(claude.calls[0]!)
  assert.equal(imgBlocks(claude.calls[0]!.messages.at(-1)), 3, 'each image once this turn')
  for (const r of rows) assert.ok(sent.includes(`id=${r.id}`) && sent.includes(boxPath(r)), 'a note names the id and path')
  // the owner's bubble is unchanged: inline thumbnails, no document cards
  const e = entryOf(ctx, a, 'm1')
  assert.equal(e.images?.length, 3)
  assert.equal(e.attachments, undefined)
  // a later turn: the pictures stay in history exactly as inline images do today (pruneImages), plus the notes
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm2', text: 'and now?' })
  await ctx.loop.idle(a)
  const later = imgBlocks(claude.calls[1]!.messages)
  assert.ok(later > 0)
  for (const r of rows) assert.ok(JSON.stringify(claude.calls[1]!.messages).includes(`id=${r.id}`))
  // parity: with the hook off (what origin/build does) the same sequence keeps the same image blocks
  let base = -1
  await withCtx(async (b) => {
    const m = b.ctx.plugins.get('files') as { claimImages?: unknown } // the manifest is shared by every ctx: put it back
    const hook = m.claimImages
    delete m.claimImages
    await b.ctx.loop.sendPrompt({ agentId: b.a, messageId: 'm1', text: 'x', images: [jpeg(1), jpeg(2), jpeg(3)] })
    await b.ctx.loop.idle(b.a)
    await b.ctx.loop.sendPrompt({ agentId: b.a, messageId: 'm2', text: 'and now?' })
    await b.ctx.loop.idle(b.a)
    base = imgBlocks(b.claude.calls[1]!.messages)
    m.claimImages = hook
  })
  assert.equal(later, base)
  // the Bot can still view one through attachment_read
  const shots: ImageInput[] = []
  await ctx.plugins.get('files')!.tools.find((x) => x.name === 'attachment_read')!.run({ id: rows[0]!.id, image: true }, { ctx, t: { agent: ctx.agents.get(a)!, tAgentId: a, tSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, signal: new AbortController().signal, tail() {}, attach: (i: ImageInput[]) => shots.push(...i) } as never)
  assert.equal(shots.length, 1)
  // attachment_read is offered on the turn the first picture arrives
  assert.ok(claude.calls[0]!.tools?.some((t) => (t as { name?: string }).name === 'attachment_read'))
}))

test('an image that cannot be stored stays inline and the send goes through', () => withCtx(async ({ ctx, a, claude }) => {
  const junk: ImageInput = { mediaType: 'image/png', dataBase64: Buffer.from('not a picture at all, just words').toString('base64') }
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'odd', images: [junk, b64(png())] })
  await ctx.loop.idle(a)
  assert.deepEqual(attachments(ctx).list().map((r) => r.name), ['pasted-2.png'], 'only the real one is stored; names follow message order')
  assert.equal(imgBlocks(claude.calls[0]!.messages.at(-1)), 2, 'both reach the model once')
  assert.equal(entryOf(ctx, a, 'm1').images?.length, 2)
  const free = disk.free
  disk.free = () => 0 // nearly full disk
  try {
    await ctx.loop.sendPrompt({ agentId: a, messageId: 'm2', text: 'again', images: [b64(png())] })
    await ctx.loop.idle(a)
  } finally { disk.free = free }
  assert.equal(attachments(ctx).list().length, 1)
  assert.equal(imgBlocks(claude.calls[1]!.messages.at(-1)), 1)
}))

test('an oversized image is refused exactly as before and stores nothing', () => withCtx(async ({ ctx, a }) => {
  const big: ImageInput = { mediaType: 'image/jpeg', dataBase64: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(6 * 1024 * 1024)]).toString('base64') }
  await assert.rejects(ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'huge', images: [big] }), /too large/)
  assert.equal(attachments(ctx).list().length, 0)
}))

test('the same messageId twice stores the pictures once', () => withCtx(async ({ ctx, a }) => {
  const req = { agentId: a, messageId: 'm1', text: 'pics', images: [jpeg(1), jpeg(2)] }
  await ctx.loop.sendPrompt(req)
  await ctx.loop.sendPrompt(req)
  await ctx.loop.idle(a)
  assert.equal(attachments(ctx).list().length, 2)
}))

test('identical bytes share one blob', () => withCtx(async ({ ctx, a }) => {
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'twins', images: [jpeg(1), jpeg(1)] })
  await ctx.loop.idle(a)
  const rows = attachments(ctx).list()
  assert.equal(rows.length, 2)
  assert.equal(new Set(rows.map((r) => r.blobId)).size, 1)
  assert.equal(new Set(rows.map((r) => r.id)).size, 2)
}))

test('a message from another Bot, or a wrapped payload, is not upgraded to an owner attachment', () => withCtx(async ({ ctx, a, claude }) => {
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'look', initiator: 'agent', from: { agentId: 'other', name: 'Other', hop: 1, exchangeId: 'x' }, images: [jpeg(1)] })
  await ctx.loop.idle(a)
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'm2', text: 'payload', wrapAs: 'email', images: [jpeg(2)] })
  await ctx.loop.idle(a)
  assert.equal(attachments(ctx).list().length, 0)
  assert.equal(imgBlocks(claude.calls[0]!.messages.at(-1)), 1)
  assert.equal(imgBlocks(claude.calls[1]!.messages.at(-1)), 1)
}))

test('queued messages that merge keep every picture, each once, each with its note', () => withCtx(async ({ ctx, a, claude }) => {
  const hold = holdFirstCall(claude)
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'c0', text: 'running' })
  await waitFor(hold.started)
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'c1', text: 'one', images: [jpeg(1)], queue: true })
  await ctx.loop.sendPrompt({ agentId: a, messageId: 'c2', text: 'two', images: [jpeg(2), jpeg(3)], queue: true })
  hold.release()
  await ctx.loop.idle(a)
  const rows = attachments(ctx).list()
  assert.equal(rows.length, 3)
  assert.equal(claude.calls.length, 2, 'the running turn, then one merged turn')
  assert.equal(imgBlocks(claude.calls[1]!.messages.at(-1)), 3)
  for (const r of rows) assert.equal((lastUser(claude.calls[1]!).match(new RegExp(`id=${r.id}`, 'g')) ?? []).length, 1)
}, [[text('a')], [text('b')]]))

test('a picture steered into a running turn reaches the model once, with its note', async () => {
  const claude = new FakeClaude([[toolUse('t1', 'box_shell', { command: 'ls' })], [text('done')]])
  const box = new FakeBox()
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    const a = ctx.agents.ensureMain().id
    ctx.agents.update(a, { approvalModes: { box_shell: 'always-allow' } })
    const exec = box.exec.bind(box)
    box.exec = async (id: string, c: string) => {
      if (c === 'ls') await ctx.loop.sendPrompt({ agentId: a, messageId: 's', text: 'use this one instead', images: [jpeg(9)] })
      return exec(id, c)
    }
    await ctx.loop.sendPrompt({ agentId: a, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(a)
    const [row] = attachments(ctx).list()
    assert.ok(row?.sentAt)
    const second = JSON.stringify(claude.calls[1]!.messages)
    assert.equal(imgBlocks(claude.calls[1]!.messages), 1, 'the steered picture is not doubled by its attachment row')
    assert.equal((second.match(new RegExp(`id=${row!.id}`, 'g')) ?? []).length, 1)
  } finally { cleanup() }
})
