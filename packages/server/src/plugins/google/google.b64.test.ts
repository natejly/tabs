import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'
import { b64Data } from './client.js'

test('Gmail attachment JSON is decoded as it streams, whatever the chunk boundaries', async () => {
  const bytes = crypto.randomBytes(10_007)
  for (const json of [`{"size":10007,"data":"${bytes.toString('base64url')}"}`, `{"attachmentId":"AB","size": 1, "data" : "${bytes.toString('base64url')}" }`]) {
    for (const n of [1, 2, 3, 5, 7, 64, 4096]) {
      const raw = Buffer.from(json)
      const chunks = (async function* () { for (let i = 0; i < raw.length; i += n) yield raw.subarray(i, i + n) })()
      const out: Buffer[] = []
      for await (const c of b64Data(chunks)) out.push(Buffer.from(c))
      assert.ok(Buffer.concat(out).equals(bytes), `chunk size ${n}`)
    }
  }
})
