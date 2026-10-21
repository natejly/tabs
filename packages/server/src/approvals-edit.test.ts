import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@grokbot/protocol'
import { createApp } from './http.js'
import type { PluginManifest } from './plugins/types.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'

const ran: Record<string, unknown>[] = []
const trustedSeen: unknown[] = []
const plugin: PluginManifest = {
  id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: [], outbound: ['acme_mail'], defaultEnabled: false, connection: { provider: 'google' },
  tools: [{
    name: 'acme_mail', description: 'mail', required: ['to', 'body'],
    properties: { to: { type: 'string' }, body: { type: 'string' }, kind: { type: 'string', enum: ['a', 'b'] }, n: { type: 'integer' } },
    summary: (i) => `Mail ${i.to}`, detail: (i) => `To ${i.to}\n${i.body}`,
    validate(i) { if (!String(i.to).includes('@')) throw new Error('bad email') },
    run: async (i, c) => (ran.push(i), trustedSeen.push(c.trusted), 'sent'),
  }],
}
const H = { authorization: 'Bearer tok' }
const setup = async (taint = false) => {
  ran.length = 0; trustedSeen.length = 0
  const claude = new FakeClaude([[toolUse('t1', 'acme_mail', { to: 'a@x.com', body: 'hello there', n: 1 })], [text('done')]])
  const m = makeCtx(claude, undefined, [plugin])
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'acme'] })
  if (taint) m.ctx.settings.put({ toolPolicy: { acme_mail: 'ask' } })
  const app = createApp(m.ctx, 'tok')
  await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm', text: 'go' })
  const ap = () => m.ctx.tx.page(main.id, undefined, 100).find((e): e is Entry => e.body.kind === 'approval')!.body as Extract<Entry['body'], { kind: 'approval' }>
  await waitFor(() => m.ctx.tx.page(main.id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
  const resolve = (b: object) => app.request(`/api/approvals/${ap().approvalId}/resolve`, { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(b) })
  return { ...m, main, claude, ap, resolve }
}

test('approve with edits: the edited input runs, the model is told, the audit has both inputs, the card shows the new input', async () => {
  const s = await setup()
  assert.equal(s.ap().editable, true)
  assert.deepEqual(s.ap().input, { to: 'a@x.com', body: 'hello there', n: 1 })
  const r = await s.resolve({ resolution: 'allow-once', editedInput: { to: 'b@x.com', body: 'x'.repeat(3000), n: 1 } })
  assert.equal(r.status, 200)
  await s.ctx.loop.idle(s.main.id)
  assert.equal(ran.length, 1)
  assert.equal(ran[0]!.to, 'b@x.com')
  assert.deepEqual(trustedSeen[0], { edited: ['to', 'body'] })
  const result = JSON.stringify(s.claude.calls[1]!.messages.at(-1))
  assert.match(result, /The owner edited this before approving: changed to \(\\"a@x.com\\" -> \\"b@x.com\\"\), body \(\\\"hello there\\\" -> 3000 chars\)/)
  assert.match(result, /sent/)
  assert.equal(s.ap().summary, 'Mail b@x.com')
  assert.equal(s.ap().edited, true)
  const edit = s.ctx.audit.list({ limit: 100 }).find((a) => a.kind === 'approval_edited')!
  const d = edit.data as { proposed: Record<string, string>; final: Record<string, string> }
  assert.equal(d.proposed.to, 'a@x.com')
  assert.equal(d.final.to, 'b@x.com')
  assert.ok(d.final.body!.length < 600) // truncated
  const tc = s.ctx.audit.list({ limit: 100 }).find((a) => a.kind === 'tool_call')!
  assert.equal((tc.data as { input: { to: string } }).input.to, 'b@x.com')
  s.cleanup()
})

test('an unedited approve, and an edit equal to the proposal, carry no note', async () => {
  const s = await setup()
  await s.resolve({ resolution: 'allow-once', editedInput: { to: 'a@x.com', body: 'hello there', n: 1 } })
  await s.ctx.loop.idle(s.main.id)
  assert.doesNotMatch(JSON.stringify(s.claude.calls[1]!.messages.at(-1)), /edited this/)
  assert.ok(!s.ctx.audit.list({ limit: 100 }).some((a) => a.kind === 'approval_edited'))
  s.cleanup()
})

test('invalid edits are rejected with 400 and the approval stays pending', async () => {
  const s = await setup()
  const bad: object[] = [
    { to: 5, body: 'x' }, // wrong type
    { body: 'x' }, // missing required
    { to: 'a@x.com', body: 'x', extra: 1 }, // unknown field
    { to: 'a@x.com', body: 'x', kind: 'zzz' }, // enum
    { to: 'nobody', body: 'x' }, // validate hook
    { to: 'a@x.com', body: 'x', n: 1.5 },
  ]
  for (const editedInput of bad) assert.equal((await s.resolve({ resolution: 'allow-once', editedInput })).status, 400, JSON.stringify(editedInput))
  assert.equal((await s.resolve({ resolution: 'deny', editedInput: { to: 'a@x.com', body: 'x' } })).status, 400) // only a plain approve carries edits
  assert.equal((await s.resolve({ resolution: 'allow-once', editedInput: 'str' })).status, 400)
  assert.equal(s.ap().status, 'pending')
  assert.equal(ran.length, 0)
  assert.equal((await s.resolve({ resolution: 'allow-once' })).status, 200) // still approvable as proposed
  await s.ctx.loop.idle(s.main.id)
  assert.equal(ran[0]!.to, 'a@x.com')
  s.cleanup()
})

test('policy is re-checked on edit: blocked meanwhile means 403 and still pending; the model cannot edit', async () => {
  const s = await setup(true)
  s.ctx.settings.put({ toolPolicy: { acme_mail: 'block' } })
  assert.equal((await s.resolve({ resolution: 'allow-once', editedInput: { to: 'b@x.com', body: 'x' } })).status, 403)
  assert.equal(s.ap().status, 'pending')
  s.ctx.settings.put({ toolPolicy: { acme_mail: 'ask' } })
  s.ctx.settings.setHalted(true)
  assert.equal((await s.resolve({ resolution: 'allow-once', editedInput: { to: 'b@x.com', body: 'x' } })).status, 403)
  // the model's tool input never reaches this path: tool inputs have no editedInput, and the schema rejects unknown keys
  assert.ok(!('editedInput' in (plugin.tools[0]!.properties as object)))
  s.ctx.settings.setHalted(false)
  await s.resolve({ resolution: 'deny' })
  await s.ctx.loop.idle(s.main.id)
  s.cleanup()
})
