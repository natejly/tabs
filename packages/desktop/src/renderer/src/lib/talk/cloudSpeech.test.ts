import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cloudWithLocalFallback } from './cloudSpeech'

test('a failed cloud speak falls back to local and stays local', async () => {
  const log: string[] = []
  const say = cloudWithLocalFallback(async (t: string) => { log.push('cloud:' + t); throw new Error('502') }, async (t: string) => { log.push('local:' + t) })
  await say('a', new AbortController().signal); await say('b', new AbortController().signal)
  assert.deepEqual(log, ['cloud:a', 'local:a', 'local:b'])
})

test('an abort is not a fallback', async () => {
  const ac = new AbortController(); ac.abort()
  const say = cloudWithLocalFallback(async () => { throw new Error('aborted') }, async () => { throw new Error('no') })
  await assert.rejects(say('a', ac.signal), /aborted/)
})
