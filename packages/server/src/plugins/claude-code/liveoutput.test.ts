import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { LIVE_SHOWN, liveOutput } from './liveoutput.js'
import { codeBus } from './store.js'

const ctx = { vault: { scrubAll: (s: string) => s.replaceAll('hunter2', '***') } } as unknown as Ctx

test('a running call streams a bounded, scrubbed tail, and its result ends it', async () => {
  const got: { id: string; text: string }[] = []
  codeBus.on('output', (sid: string, o: { id: string; text: string }) => { if (sid === 's1') got.push(o) })
  liveOutput(ctx, 's1', 'c1', 'first hunter2\n')
  assert.deepEqual(got, [{ id: 'c1', text: 'first ***\n' }])
  liveOutput(ctx, 's1', 'c1', 'x'.repeat(100_000))
  liveOutput(ctx, 's1', 'c1', 'END')
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(got.length, 2, 'a burst is one update')
  assert.equal(got[1]!.text.length, LIVE_SHOWN)
  assert.ok(got[1]!.text.endsWith('END'))
  await new Promise((r) => setTimeout(r, 200))
  liveOutput(ctx, 's1', 'c1', 'now')
  liveOutput(ctx, 's1', 'c1', 'pending') // held by the throttle
  codeBus.emit('event', 's1', { kind: 'tool_result', toolUseId: 'c1' })
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(got.length, 3, 'nothing after the result')
})
