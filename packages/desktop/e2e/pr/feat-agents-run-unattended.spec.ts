import { expect, test } from '../fixtures'
import { readFileSync, writeFileSync } from 'node:fs'

// A routine's gated call is vetted by the Auto classifier instead of becoming a card nobody answers. The fake provider allows an unattended
// auto-mode check only when the call carries the marker "e2e-auto-ok" (providers/fake.ts), so every other spec keeps its cards.
let before = ''
test.beforeEach(async ({ env }) => {
  before = readFileSync(env.fakeScript, 'utf8')
  const entries = { 'unattended auto routine': { match: 'unattended auto routine', tool: 'box_shell', input: { command: 'echo e2e-auto-ok' } } }
  writeFileSync(env.fakeScript, JSON.stringify({ ...entries, ...JSON.parse(before) }, null, 2))
})
test.afterEach(async ({ env }) => { writeFileSync(env.fakeScript, before) })

test('a routine whose gated call the classifier allows completes with no approval card; the audit row names its source', async ({ env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const api = async <T,>(path: string, init?: RequestInit) => (await (await fetch(`${env.url}${path}`, { ...init, headers: h })).json()) as T
  // The seeded Throwaway Bot has the computer on. With "decide" off and the shell on Ask, a routine's shell call would be a card, so the classifier is what runs.
  const id = env.throwaway
  const prev = await api<{ assistant: { decide: boolean }; approvalModes: Record<string, string> }>('/api/settings')
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ assistant: { decide: false }, approvalModes: { ...prev.approvalModes, box_shell: 'needs-approval' } }) })
  const r = await api<{ id: string }>('/api/routines', { method: 'POST', body: JSON.stringify({ agentId: id, name: 'Unattended auto', prompt: 'unattended auto routine', trigger: { kind: 'cron', cron: '0 4 1 1 *' } }) })
  await api(`/api/routines/${r.id}/run`, { method: 'POST' })
  type Row = { kind: string; data: Record<string, unknown> }
  let verdict: Row | undefined
  await expect.poll(async () => {
    const rows = await api<Row[]>(`/api/audit?agentId=${id}&limit=200`)
    verdict = rows.find((x) => x.kind === 'auto_mode_verdict' && x.data.source === 'routine')
    return !!verdict
  }, { timeout: 30_000 }).toBe(true)
  await api('/api/settings', { method: 'PUT', body: JSON.stringify({ assistant: { decide: prev.assistant.decide }, approvalModes: prev.approvalModes }) })
  expect(verdict!.data.verdict).toBe('allow')
  await expect.poll(async () => (await api<Row[]>(`/api/audit?agentId=${id}&limit=200`)).some((x) => x.kind === 'tool_call' && x.data.tool === 'box_shell' && x.data.authorizedBy === 'auto-mode' && x.data.source === 'routine'), { timeout: 15_000 }).toBe(true)
  expect(await api<unknown[]>('/api/approvals')).toEqual([]) // nobody was asked
})
