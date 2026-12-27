// A pending owner approval card across a SIGKILL + restart: the card comes back, allow-once runs the call exactly once, a second resolve is refused.
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { ChaosServer, waitUntil } from './harness.js'

const dir = mkdtempSync(join(tmpdir(), 'boathouse-chaos-script-'))
const script = join(dir, 'script.json')
// routine_create is loaded on demand, so the scripted model searches for it first, as the real one does.
writeFileSync(script, JSON.stringify({ doc: { match: 'make the routine', steps: [{ tool: 'tool_search', input: { query: 'routine_create' } }, { tool: 'routine_create', input: { name: 'chaos side effect', cron: '0 9 * * *', prompt: 'x' } }] } }))
const s = new ChaosServer({ fakeScript: script })
after(() => s.cleanup())

type Card = { kind: 'approval'; approvalId: string; status: string }
const entries = async (id: string) => (await s.api<{ entries: Entry[] }>('GET', `/api/agents/${id}/transcript?limit=500`)).body.entries
const card = async (id: string) => (await entries(id)).map((e) => e.body).find((b): b is Entry['body'] & Card => b.kind === 'approval')
const routines = async (id: string) => (await s.api<{ name: string }[]>('GET', `/api/routines?agentId=${id}`)).body

test('pending approval + SIGKILL + restart: card restored, allow-once runs the tool once, second resolve refused, agent not stuck', { timeout: 60_000 }, async () => {
  await s.start()
  // Production defaults let a model "decide" reversible calls (routine_create has an undo); turn that off so the owner is always asked.
  assert.equal((await s.api('PUT', '/api/settings', { autonomyOverride: true, assistant: { decide: false } })).status, 200)
  const id = (await s.api('POST', '/api/agents', { name: 'Chaos' })).body.id as string
  assert.equal((await s.api('PATCH', `/api/agents/${id}`, { approvalModes: { automation_write: 'needs-approval' } })).status, 200)
  await waitUntil(async () => (await s.api<{ id: string; status: string }[]>('GET', '/api/agents')).body.find((a) => a.id === id)?.status === 'idle', 15_000, 'setup turn')

  assert.equal((await s.api('POST', '/api/sendPrompt', { agentId: id, messageId: 'm1', text: 'please make the routine' })).status, 200)
  const pending = await waitUntil(async () => (await s.api<{ approvalId: string; actionHash: string }[]>('GET', '/api/approvals')).body[0], 15_000, 'pending approval')
  assert.equal((await card(id))?.status, 'pending')
  assert.equal((await routines(id)).length, 0)

  await s.restart('SIGKILL')

  // An owner-turn card is restored: same id, pending, tool not run yet.
  const back = await waitUntil(async () => (await s.api<{ approvalId: string; actionHash: string }[]>('GET', '/api/approvals')).body.find((p) => p.approvalId === pending.approvalId), 15_000, 'card restored')
  assert.equal(back.actionHash, pending.actionHash)
  assert.equal((await card(id))?.status, 'pending')
  assert.equal((await routines(id)).length, 0)

  const ok = await s.api('POST', `/api/approvals/${pending.approvalId}/resolve`, { resolution: 'allow-once', actionHash: pending.actionHash })
  assert.equal(ok.status, 200)
  await waitUntil(async () => (await routines(id)).length === 1, 20_000, 'routine created once')
  await waitUntil(async () => (await entries(id)).map((e) => e.body).some((b) => b.kind === 'tool_call' && b.status === 'done'), 20_000, 'tool done')
  const again = await s.api('POST', `/api/approvals/${pending.approvalId}/resolve`, { resolution: 'allow-once', actionHash: pending.actionHash })
  assert.equal(again.status, 404, 'a second resolve of the same id must be refused')
  await new Promise((r) => setTimeout(r, 1000))
  assert.equal((await routines(id)).length, 1, 'the gated routine ran exactly once')

  await waitUntil(async () => (await s.api<{ id: string; status: string }[]>('GET', '/api/agents')).body.find((a) => a.id === id)?.status === 'idle', 20_000, 'agent idle after restart')
  assert.equal((await s.api('POST', '/api/sendPrompt', { agentId: id, messageId: 'm2', text: 'hello again' })).status, 200)
  await waitUntil(async () => (await entries(id)).some((e) => e.body.kind === 'assistant_text' && !(e.body as { streaming?: boolean }).streaming && (e.body as { replyTo?: string }).replyTo === 'm2'), 20_000, 'reply after restart')
})
