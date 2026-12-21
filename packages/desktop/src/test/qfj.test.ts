import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { startLoopback } from '../main/loopback'
import { createUploadQueue, retryableUpload } from '../renderer/src/plugins/meetings/lib/uploadQueue'

const avatarDir = join(import.meta.dirname, '../renderer/src/plugins/avatar')

test('QF-J 05: the avatars are always on: no stored preference module, no off branch', () => {
  assert.equal(existsSync(join(avatarDir, 'prefs.ts')), false)
  const src = readFileSync(join(avatarDir, 'AvatarPresence.tsx'), 'utf8')
  assert.doesNotMatch(src, /useAvatarPref|\.\/prefs|localStorage/)
})

test('QF-J 09: a callback with the wrong state is answered 400 and ignored; the right state then resolves', async () => {
  const l = await startLoopback(10_000, 'good')
  assert.equal((await fetch(`${l.redirectUri}?code=evil&state=bad`)).status, 400)
  assert.equal((await fetch(`${l.redirectUri}?error=x`)).status, 400)
  assert.equal((await fetch(`${l.redirectUri}?code=ok&state=good`)).status, 200)
  assert.deepEqual(await l.result, { code: 'ok', state: 'good' })
})

test('QF-J 09: expectState set after start applies too', async () => {
  const l = await startLoopback(10_000)
  l.expectState('good')
  assert.equal((await fetch(`${l.redirectUri}?code=evil&state=bad`)).status, 400)
  await fetch(`${l.redirectUri}?code=ok&state=good`)
  assert.equal((await l.result).code, 'ok')
})

const err = (status: number) => Object.assign(new Error('x'), { status })

test('QF-J 11: a 4xx drops the chunk at once and marks lost; 500, 429 and 408 still retry', async () => {
  const run = async (e: Error) => {
    let calls = 0
    const q = createUploadQueue<number>({ send: async () => { calls++; if (calls === 1) throw e }, wait: async () => {}, retryable: retryableUpload })
    q.push(1)
    await q.flush()
    return { calls, lost: q.lost }
  }
  assert.deepEqual(await run(err(413)), { calls: 1, lost: true })
  assert.deepEqual(await run(err(404)), { calls: 1, lost: true })
  assert.deepEqual(await run(err(500)), { calls: 2, lost: false })
  assert.deepEqual(await run(err(429)), { calls: 2, lost: false })
  assert.deepEqual(await run(err(408)), { calls: 2, lost: false })
  assert.deepEqual(await run(new Error('net')), { calls: 2, lost: false })
})

test('QF-J 11: after a non-retryable chunk the next item still goes out', async () => {
  const sent: number[] = []
  const q = createUploadQueue<number>({ send: async (n) => { if (n === 1) throw err(413); sent.push(n) }, wait: async () => {}, retryable: retryableUpload })
  q.push(1)
  q.push(2)
  await q.flush()
  assert.deepEqual(sent, [2])
})
