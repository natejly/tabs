import { collectNotices } from './notices.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import Anthropic from '@anthropic-ai/sdk'
import { checkImage, imageSize } from './image.js'
import { IMAGE_STUB } from './transcript.js'
import { FakeClaude, makeCtx, text } from './testutil.js'
import type { ClaudeClient } from './claude.js'
import { PlanImageRejected, PlanStop, PLAN_STOPPED } from './plugins/chatgpt/pay.js'
import { NO_OPENAI_KEY } from './providers/openai.js'

const png = (w: number, h: number) => {
  const b = Buffer.alloc(33)
  b.writeUInt32BE(0x89504e47, 0)
  b.writeUInt32BE(w, 16)
  b.writeUInt32BE(h, 20)
  return b
}
const jpeg = (w: number, h: number) => {
  const b = Buffer.alloc(30)
  b.set([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8])
  b.writeUInt16BE(h, 13)
  b.writeUInt16BE(w, 15)
  return b
}

test('imageSize reads PNG and JPEG headers', () => {
  assert.deepEqual(imageSize(png(9000, 100)), { w: 9000, h: 100 })
  assert.deepEqual(imageSize(jpeg(640, 480)), { w: 640, h: 480 })
  assert.equal(imageSize(Buffer.from('GIF89a')), undefined)
})

test('checkImage rejects oversized bytes and dimensions', () => {
  const im = (b: Buffer) => ({ mediaType: 'image/png', dataBase64: b.toString('base64') })
  checkImage(im(png(2000, 2000)))
  assert.throws(() => checkImage(im(png(9000, 100))), /8000 px/)
  assert.throws(() => checkImage(im(jpeg(100, 8001))), /8000 px/)
  assert.throws(() => checkImage({ mediaType: 'image/png', dataBase64: 'A'.repeat(7_000_000) }), /max 5 MB/)
})

test('loop: an image 400 strips images from history, adds a notice and retries once', async () => {
  const fake = new FakeClaude([[text('ok')]])
  let thrown = false
  const claude: ClaudeClient = {
    review: fake.review.bind(fake),
    async stream(req, h) {
      if (!thrown) {
        thrown = true
        throw new Anthropic.BadRequestError(400, undefined, 'messages.0.content.1.image.source.base64.data: At least one of the image dimensions exceed max allowed size: 8000 pixels', new Headers())
      }
      return fake.stream(req, h)
    },
  }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    const heard = collectNotices(ctx.hub)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'look', images: [{ mediaType: 'image/png', dataBase64: png(100, 100).toString('base64') }] })
    await ctx.loop.idle(main.id)
    assert.match(JSON.stringify(fake.calls[0].messages), new RegExp(IMAGE_STUB.replace(/[[\]]/g, '\\$&')))
    assert.doesNotMatch(JSON.stringify(fake.calls[0].messages), /"image"/)
    const bodies = ctx.tx.page(main.id).map((e) => e.body)
    assert.ok(heard.some((t) => /removed from this conversation/.test(t)))
    assert.ok(!bodies.some((b) => b.kind === 'notice' && /removed from this conversation/.test(b.text)), 'a toast, not a chat row')
    assert.ok(bodies.some((b) => b.kind === 'assistant_text'))
    assert.ok(!bodies.some((b) => b.kind === 'error'))
  } finally {
    cleanup()
  }
})

test('loop: a plan image rejection strips the images and the retry succeeds', async () => {
  const fake = new FakeClaude([[text('ok')]])
  let thrown = false
  const claude: ClaudeClient = { review: fake.review.bind(fake), async stream(req, h) { if (!thrown) { thrown = true; throw new PlanImageRejected() } return fake.stream(req, h) } }
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'look', images: [{ mediaType: 'image/png', dataBase64: png(100, 100).toString('base64') }] })
    await ctx.loop.idle(main.id)
    const bodies = ctx.tx.page(main.id).map((e) => e.body)
    assert.ok(bodies.some((b) => b.kind === 'assistant_text'))
    assert.ok(!bodies.some((b) => b.kind === 'error'))
  } finally { cleanup() }
})

test('loop: an owner-readable stop reaches the error entry with its own text, raw errors stay hidden', async () => {
  for (const [err, message, code] of [
    [new PlanStop(NO_OPENAI_KEY, 'config'), NO_OPENAI_KEY, 'config'],
    [new PlanStop(PLAN_STOPPED), PLAN_STOPPED, 'plan_limit'],
    [new Error('socket 10.0.0.1 exploded'), 'Something went wrong; try again', 'internal'],
  ] as const) {
    const { ctx, cleanup } = makeCtx({ review: async () => ({}), stream: async () => { throw err } } as ClaudeClient)
    try {
      const main = ctx.agents.ensureMain()
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'hi' })
      await ctx.loop.idle(main.id)
      const e = ctx.tx.page(main.id).map((x) => x.body).find((b) => b.kind === 'error')
      assert.deepEqual(e && { message: e.message, code: e.code }, { message, code })
    } finally { cleanup() }
  }
})
