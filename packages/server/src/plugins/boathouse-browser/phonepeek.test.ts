import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HttpError } from '../../util.js'
import { readCapped } from './phonepeek.js'

const stream = (chunks: Uint8Array[], onCancel?: () => void, open = false) => new ReadableStream<Uint8Array>({ start(c) { for (const k of chunks) c.enqueue(k); if (!open) c.close() }, cancel: onCancel })

// sec-1-09 / sec-2-08: a chunked upload has no Content-Length, so the cap has to be counted on the stream.
test('readCapped: a body at the cap is read whole, one byte over is refused with 413 and the stream is cancelled', async () => {
  assert.equal((await readCapped(stream([new Uint8Array(6), new Uint8Array(4)]), 10)).length, 10)
  let cancelled = false
  await assert.rejects(readCapped(stream([new Uint8Array(6), new Uint8Array(5)], () => { cancelled = true }, true), 10), (e) => e instanceof HttpError && e.status === 413)
  assert.equal(cancelled, true)
  assert.equal((await readCapped(null, 10)).length, 0)
})

test('readCapped: a source that never ends is cut at the cap, not buffered', async () => {
  let pulled = 0
  const endless = new ReadableStream<Uint8Array>({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024)) } })
  await assert.rejects(readCapped(endless, 8 * 1024), /larger/)
  assert.ok(pulled < 50, `pulled ${pulled} chunks`)
})
