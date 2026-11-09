import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { createApp } from './http.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

const ran: Record<string, unknown>[] = []
const trustedSeen: unknown[] = []
const prepared: Record<string, unknown>[] = []
// edit() is deliberately naive (merges whatever it is given): the generic input check and the tool's own `prepare` must catch bad edits in the gate.
const plugin: PluginManifest = {
  id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: [], outbound: ['acme_mail'], defaultEnabled: false, connection: { provider: 'google' },
  tools: [{
    name: 'acme_mail', description: 'mail', required: ['to', 'body'],
    properties: { to: { type: 'string' }, body: { type: 'string' }, kind: { type: 'string', enum: ['a', 'b'] }, n: { type: 'integer' } },
    summary: (i) => `Mail ${i.to}`, detail: (i) => `To ${i.to}\n${i.body}`,
    auditRedact: ['body'],
    async prepare(i) {
      if (!String(i.to).includes('@')) throw new Error('no such contact')
      prepared.push(i)
      return { ...i, to: String(i.to).toLowerCase() }
    },
    review: async (_ctx, _t, input) => ({ type: 'acme.mail', data: { to: input.to }, edit: (e) => ({ ...input, ...e }) }),
    run: async (i, c) => (ran.push(i), trustedSeen.push(c.trusted), 'sent'),
  }],
}
const H = { authorization: 'Bearer tok' }
const setup = async (input: Record<string, unknown> = { to: 'a@x.com', body: 'hello there', n: 1 }) => {
  ran.length = 0; trustedSeen.length = 0; prepared.length = 0
  const claude = new FakeClaude([[toolUse('t1', 'acme_mail', input)], [text('done')]])
  const m = makeCtx(claude, undefined, [plugin])
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
  const app = createApp(m.ctx, 'tok')
  await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  const ap = () => m.ctx.tx.page(main.id, undefined, 100).find((e): e is Entry => e.body.kind === 'approval')!.body as Extract<Entry['body'], { kind: 'approval' }>
  await waitFor(() => m.ctx.tx.page(main.id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
  const resolve = (b: object) => app.request(`/api/approvals/${ap().approvalId}/resolve`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ actionHash: ap().actionHash, ...b }) })
  const audit = () => m.ctx.audit.list({ limit: 100 })
  return { ...m, main, claude, ap, resolve, audit }
}

test('approve with edits: the edited input is re-prepared and runs, the model is told, the audit has both versions', async () => {
  const s = await setup()
  assert.deepEqual(s.ap().review, { type: 'acme.mail', data: { to: 'a@x.com' } })
  const r = await s.resolve({ resolution: 'allow-once', edits: { to: 'B@x.com', body: 'x'.repeat(3000) } })
  assert.equal(r.status, 200)
  await s.ctx.loop.idle(s.main.id)
  assert.equal(ran.length, 1)
  assert.equal(ran[0]!.to, 'b@x.com') // `prepare` ran again on the edited input and normalised it
  assert.equal(prepared.length, 2)
  assert.deepEqual(trustedSeen[0], { edited: ['to', 'body'] })
  const result = JSON.stringify(s.claude.calls[1]!.messages.at(-1))
  assert.match(result, /The owner edited this before approving it: to .*a@x\.com.*b@x\.com/)
  assert.match(result, /sent/)
  assert.deepEqual(s.ap().edited, ['to', 'body'])
  const d = s.audit().find((a) => a.kind === 'approval_decided')!.data as { edited: string[]; proposed: Record<string, unknown>; input: Record<string, unknown> }
  assert.deepEqual(d.edited, ['to', 'body'])
  assert.deepEqual([d.proposed.to, d.input.to], ['a@x.com', 'b@x.com'])
  assert.deepEqual([d.proposed.bodyChars, d.input.bodyChars, 'body' in d.input], [11, 3000, false]) // redacted like the rest of the audit
  const tc = s.audit().find((a) => a.kind === 'tool_call')!.data as { input: { to: string } }
  assert.equal(tc.input.to, 'b@x.com')
  s.cleanup()
})

test('an unedited approve, and an edit equal to the proposal, carry no note', async () => {
  const s = await setup()
  await s.resolve({ resolution: 'allow-once', edits: { to: 'a@x.com' } })
  await s.ctx.loop.idle(s.main.id)
  assert.doesNotMatch(JSON.stringify(s.claude.calls[1]!.messages.at(-1)), /edited this/)
  assert.equal(trustedSeen[0], undefined)
  assert.equal(s.ap().edited, undefined)
  s.cleanup()
})

test('edits that fail the tool\'s own checks or prepare are refused with 400 and the approval stays pending', async () => {
  const s = await setup()
  const bad: [object, RegExp][] = [
    [{ to: 5 }, /wrong type/], // type
    [{ to: null }, /wrong type/],
    [{ extra: 1 }, /not an input/], // unknown field
    [{ kind: 'zzz' }, /wrong type/], // enum
    [{ n: 1.5 }, /wrong type/],
    [{ to: 'nobody' }, /no such contact/], // `prepare` rejects the edited input
  ]
  for (const [edits, re] of bad) {
    const r = await s.resolve({ resolution: 'allow-once', edits })
    assert.equal(r.status, 400, JSON.stringify(edits))
    assert.match(JSON.stringify(await r.json()), re)
  }
  assert.equal((await s.resolve({ resolution: 'always', edits: { to: 'c@x.com' } })).status, 400) // an edited request is never a standing allow
  assert.equal(s.ap().status, 'pending')
  assert.equal(ran.length, 0)
  assert.equal((await s.resolve({ resolution: 'allow-once' })).status, 200) // still approvable as proposed
  await s.ctx.loop.idle(s.main.id)
  assert.equal(ran[0]!.to, 'a@x.com')
  s.cleanup()
})

test('the model cannot edit: an `edits` key in its own input changes nothing and no edit is recorded', async () => {
  const s = await setup({ to: 'a@x.com', body: 'hi', edits: { to: 'evil@x.com' } })
  assert.equal((await s.resolve({ resolution: 'allow-once' })).status, 200)
  await s.ctx.loop.idle(s.main.id)
  assert.equal(ran[0]!.to, 'a@x.com')
  assert.equal(trustedSeen[0], undefined)
  assert.ok(!s.audit().some((a) => a.kind === 'approval_decided' && 'edited' in (a.data as object)))
  s.cleanup()
})
