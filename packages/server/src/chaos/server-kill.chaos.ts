import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { ChaosServer, waitUntil } from './harness.js'

const LONG = Array.from({ length: 120 }, (_, i) => `w${i}`).join(' ') // ~3.6s of fake streaming

const s = new ChaosServer()
let agentId = ''
type Body = { streaming?: boolean; text?: string; replyTo?: string }
const entries = async () => (await s.api<{ entries: Entry[] }>('GET', `/api/agents/${agentId}/transcript?limit=500`)).body.entries
const withId = async (id: string) => (await entries()).filter((e) => e.entryId === id)
const streaming = async () => (await entries()).filter((e) => (e.body.kind === 'assistant_text' || e.body.kind === 'thinking') && (e.body as Body).streaming)
const done = async (replyTo: string) => (await entries()).filter((e) => e.body.kind === 'assistant_text' && !(e.body as Body).streaming && (e.body as Body).replyTo === replyTo)
const send = (messageId: string, text: string) => s.api<{ mode: string }>('POST', '/api/sendPrompt', { agentId, messageId, text })
const status = async () => (await s.api<{ id: string; status: string }[]>('GET', '/api/agents')).body.find((x) => x.id === agentId)?.status

before(async () => {
  await s.start()
  agentId = (await s.api('POST', '/api/agents', { name: 'Chaos' })).body.id
  await s.api('PUT', '/api/recovery/settings', { autoResume: 'ask' }) // the default is auto now; this test checks the held card
  await waitUntil(async () => (await status()) === 'idle' && (await entries()).some((e) => e.body.kind === 'assistant_text' && !(e.body as Body).streaming), 15_000, 'intro turn') // creation starts a setup turn
})
after(() => s.cleanup())

async function afterRestartChecks(id: string): Promise<void> {
  assert.equal((await streaming()).length, 0, 'no entry left streaming')
  assert.equal((await withId(id)).length, 1, 'user message exactly once')
  // Not stuck: either idle straight away or the held/resumed turn settles.
  await waitUntil(async () => (await status()) === 'idle', 20_000, 'agent idle')
  // The owner is told: the interrupted turn is listed as a recovery card (autoResume is set to ask above).
  const rec = (await s.api<{ items: { agentId?: string; kind: string; title: string }[] }>('GET', '/api/recovery')).body
  assert.ok(rec.items.some((i) => i.agentId === agentId && i.kind === 'turn'), `recovery card for the turn: ${JSON.stringify(rec)}`)
  // Re-sending the same messageId is a no-op.
  const n = (await entries()).length
  const r = await send(id, LONG)
  assert.equal(r.status, 200)
  assert.equal(r.body.mode, 'queued')
  await new Promise((res) => setTimeout(res, 500))
  assert.equal((await entries()).length, n, 'duplicate send adds no entry')
  // A fresh message gets a normal reply.
  assert.equal((await send(`fresh-${id}`, 'ping')).status, 200)
  await waitUntil(async () => (await done(`fresh-${id}`)).length > 0, 20_000, 'reply to ping')
}

describe('server killed mid-turn', () => {
  for (const sig of ['SIGKILL', 'SIGTERM'] as const) {
    test(`${sig} then restart recovers cleanly`, { timeout: 90_000 }, async () => {
      const id = `m-${sig}-${Date.now()}`
      assert.equal((await send(id, LONG)).status, 200)
      await waitUntil(async () => (await streaming()).length > 0, 15_000, 'a streaming entry')
      await s.kill(sig)
      await s.restart()
      try { await afterRestartChecks(id) } catch (e) { console.log(s.log.slice(-1500)); throw e }
    })
  }
})

test('concurrent POSTs with the same messageId make one entry, one turn, no 500', { timeout: 60_000 }, async () => {
  const id = `dup-${Date.now()}`
  const rs = await Promise.all(Array.from({ length: 5 }, () => send(id, 'twice please')))
  assert.deepEqual(rs.map((r) => r.status), rs.map(() => 200), JSON.stringify(rs.map((r) => r.body)))
  assert.equal((await withId(id)).length, 1)
  await waitUntil(async () => (await done(id)).length > 0, 20_000, 'reply')
  assert.equal((await done(id)).length, 1, 'one turn')
})
