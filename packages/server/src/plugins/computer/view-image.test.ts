import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeBox, FakeClaude, makeCtx } from '../../testutil.js'
import { targetOf } from '../../toolpipeline.js'
import type { ToolCtx } from '../../tools/types.js'
import { boxTools } from './tools.js'

const viewImage = boxTools.find((t) => t.name === 'box_view_image')!
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(200_000, 1)]) // bigger than the exec output cap
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

function setup(copyOut?: FakeBox['copyOut']) {
  const box = new FakeBox()
  const calls: { path: string; maxBytes?: number }[] = []
  if (copyOut) box.copyOut = async (a, p, o) => (calls.push({ path: p, maxBytes: o?.maxBytes }), copyOut(a, p, o))
  else (box as { copyOut?: unknown }).copyOut = undefined
  const m = makeCtx(new FakeClaude([]), box)
  const main = m.ctx.agents.ensureMain()
  const t = targetOf(m.ctx, { agentId: main.id, sessionId: main.currentSessionId })
  const shown: { mediaType: string; dataBase64: string }[] = []
  const c = { ctx: m.ctx, t, signal: new AbortController().signal, attach: (i: typeof shown) => shown.push(...i) } as unknown as ToolCtx
  return { ...m, shown, calls, run: (path: string) => viewImage.run({ path }, c) }
}

test('box_view_image attaches a large png byte-for-byte with a 5 MB cap', async () => {
  const s = setup(async () => PNG)
  assert.equal(await s.run('/home/box/slide-01.png'), 'Showing /home/box/slide-01.png')
  assert.equal(Buffer.from(s.shown[0]!.dataBase64, 'base64').equals(PNG), true)
  assert.equal(s.shown[0]!.mediaType, 'image/png')
  assert.equal(s.calls[0]!.maxBytes, 5 * 1024 * 1024)
  s.cleanup()
})

test('box_view_image: jpg ok; wrong extension, magic mismatch, copyOut error and no copyOut are refused', async () => {
  const jpg = setup(async () => JPG)
  await jpg.run('a.JPG')
  assert.equal(jpg.shown[0]!.mediaType, 'image/jpeg')
  jpg.cleanup()
  const ext = setup(async () => PNG)
  await assert.rejects(ext.run('/home/box/x.pdf'), /Only .png/)
  assert.equal(ext.calls.length, 0)
  ext.cleanup()
  const bad = setup(async () => Buffer.from('<html>not an image'))
  await assert.rejects(bad.run('fake.png'), /not a real PNG/)
  assert.equal(bad.shown.length, 0)
  bad.cleanup()
  const swapped = setup(async () => JPG)
  await assert.rejects(swapped.run('jpg-as.png'), /not a real PNG/)
  swapped.cleanup()
  const err = setup(async () => { throw new Error('is a symlink') })
  await assert.rejects(err.run('l.png'), /is a symlink/)
  err.cleanup()
  const none = setup()
  await assert.rejects(none.run('a.png'), /cannot read images/)
  none.cleanup()
})
