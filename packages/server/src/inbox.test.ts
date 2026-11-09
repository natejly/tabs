import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, InboxItem, SseChannelMap } from '@boathouse/protocol'
import { APPROVAL_CHAT_LABEL } from '@boathouse/protocol'
import { createApp } from './http.js'
import { holdSend, outbox } from './plugins/google/outbox.js'
import { net, resetPushLimits } from './plugins/notify/push.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import { runOwnerTool, targetOf } from './toolpipeline.js'
import type { Target } from './tools/types.js'

const ACCT = { id: 'main', email: 'me@x.co', color: 'blue', refresh: '', connectedAt: 0 } // the account a held send goes out from
const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }

const mk = (script: ConstructorParameters<typeof FakeClaude>[0] = []) => {
  const m = makeCtx(new FakeClaude(script, () => ({ verdict: 'ask', reason: 'unsure' })))
  const main = m.ctx.agents.ensureMain()
  const t: Target = targetOf(m.ctx, { agentId: main.id, sessionId: main.currentSessionId })
  const events: SseChannelMap['inbox'][] = []
  m.ctx.hub.subscribe((ch, p) => ch === 'inbox' && events.push(p as SseChannelMap['inbox']))
  const app = createApp(m.ctx, 'tok')
  const api = (method: string, url: string, body?: unknown) => app.request(url, { method, headers: H, ...(body ? { body: JSON.stringify(body) } : {}) })
  /** Gate one tool call and wait until it shows in the inbox. Resolves with the pending promise and the item. */
  const gate = async (o: { surface?: 'box_shell' | 'host_shell' | 'outbound'; strict?: boolean; force?: boolean; strength?: 'touchid'; source?: 'user' | 'routine'; ttl?: number; chatRule?: boolean } = {}) => {
    if (o.ttl) m.ctx.approvals.ttlMs = o.ttl
    const toolEntry = m.ctx.tx.add(main.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'x', input: {}, status: 'running', startedAt: 0 })
    const n = m.ctx.inbox.list().length
    const p = m.ctx.approvals.gate({
      t, surface: o.surface ?? 'box_shell', toolName: 'x', toolUseId: 'tu', toolEntryId: toolEntry.entryId, input: {}, summary: '$ ls', detail: 'ls',
      signal: new AbortController().signal, source: o.source, strict: o.strict, force: o.force, strength: o.strength, chatRule: o.chatRule, verify: () => true,
    })
    await waitFor(() => m.ctx.inbox.list().length > n)
    return { p, item: m.ctx.inbox.list()[0]! }
  }
  return { ...m, main, t, events, app, api, gate }
}
const pub = (id = 'x:1', extra: object = {}) => ({ id, pluginId: 'core', agentId: 'a1', kind: 'info' as const, title: 't', summary: 's', actionable: false, href: 'chat/a1', ...extra })

test('publish redacts secrets from title and summary', () => {
  const s = mk()
  try {
    const it = s.ctx.inbox.publish(pub('x:s', { summary: 'key sk-ant-api03-abcdefghijklmnopqrstuvwx here' }))
    assert.match(it.summary, /\[secret hidden\]/)
    assert.doesNotMatch(it.summary, /sk-ant/)
  } finally { s.cleanup() }
})

test('publish keeps an https action url and drops any other', () => {
  const s = mk()
  try {
    const it = s.ctx.inbox.publish(pub('x:u', { actions: [{ id: 'a', label: 'A', url: 'https://mail.google.com/x' }, { id: 'b', label: 'B', url: 'http://x.co' }, { id: 'c', label: 'C', url: 'javascript:alert(1)' }, { id: 'd', label: 'D' }] }))
    assert.deepEqual(it.actions!.map((a) => a.url), ['https://mail.google.com/x', undefined, undefined, undefined])
  } finally { s.cleanup() }
})

test('publish keeps a strict in-app navigate and drops anything else', () => {
  const s = mk()
  try {
    const nav = ['connect:google', 'connect:google:a%40x.com', 'javascript:alert(1)', 'connect:google:../x', 'connect:google:a b', 'connect:google:' + 'a'.repeat(201)]
    const it = s.ctx.inbox.publish(pub('x:n', { actions: nav.map((navigate, i) => ({ id: `n${i}`, label: 'N', navigate })) }))
    assert.deepEqual(it.actions!.map((x) => x.navigate), ['connect:google', 'connect:google:a%40x.com', undefined, undefined, undefined, undefined])
  } finally { s.cleanup() }
})

test('publish, republish keeps state, retract, unread, archive, read-all, hub events', () => {
  const s = mk()
  try {
    const a = s.ctx.inbox.publish(pub('x:1', { createdAt: 10 }))
    s.ctx.inbox.publish(pub('x:2', { createdAt: 20 }))
    assert.deepEqual([a.read, a.archived], [false, false])
    assert.deepEqual(s.ctx.inbox.list().map((i) => i.id), ['x:2', 'x:1']) // newest first
    assert.equal(s.ctx.inbox.unread(), 2)
    s.ctx.inbox.markRead('x:1', true)
    const again = s.ctx.inbox.publish(pub('x:1', { title: 'new', createdAt: 99 }))
    assert.deepEqual([again.title, again.read, again.createdAt], ['new', true, 10]) // read + createdAt kept
    assert.equal(s.ctx.inbox.unread(), 1)
    s.ctx.inbox.archive('x:2', true)
    assert.deepEqual(s.ctx.inbox.list().map((i) => i.id), ['x:1'])
    assert.equal(s.ctx.inbox.list({ includeArchived: true }).length, 2)
    assert.equal(s.ctx.inbox.unread(), 0) // archived does not count
    s.ctx.inbox.markRead('x:1', false)
    s.ctx.inbox.markAllRead()
    assert.equal(s.ctx.inbox.list({ includeArchived: true }).every((i) => i.read), true)
    s.events.length = 0
    s.ctx.inbox.retract('x:1')
    s.ctx.inbox.retract('x:1') // no-op
    assert.deepEqual(s.events, [{ type: 'remove', id: 'x:1' }])
    s.ctx.inbox.publish(pub('x:3'))
    assert.equal(s.events.at(-1)!.type, 'upsert')
  } finally { s.cleanup() }
})

test('crewId is filled from the agent; routes list, read, archive, delete', async () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(pub('x:1', { agentId: s.main.id }))
    s.ctx.inbox.publish(pub('x:2', { agentId: 'other' }))
    const list = async (q = ''): Promise<{ items: InboxItem[]; unread: number }> => (await s.api('GET', `/api/inbox${q}`)).json()
    assert.equal((await list()).unread, 2)
    assert.deepEqual((await list(`?agentId=${s.main.id}`)).items.map((i) => i.id), ['x:1'])
    // crewId comes from crew membership: the thread's crew, else the Bot's home crew, else the first crew it is in
    assert.equal(s.ctx.inbox.get('x:1')!.crewId, undefined)
    const crew = (id: string, memberIds: string[]) => s.ctx.store('crews').put({ id, name: id, color: 'blue', collapsed: false, memberIds, instructions: '', threadSessionId: `t-${id}`, createdAt: 1 } as never)
    crew('c1', [s.main.id]); crew('c2', [s.main.id])
    s.ctx.agents.update(s.main.id, { homeCrewId: 'c2' })
    s.ctx.inbox.publish(pub('x:3', { agentId: s.main.id }))
    assert.equal(s.ctx.inbox.get('x:3')!.crewId, 'c2') // home crew
    s.ctx.inbox.publish(pub('x:4', { agentId: s.main.id, href: 'chat/c1?entry=e1' }))
    assert.equal(s.ctx.inbox.get('x:4')!.crewId, 'c1') // raised in that crew's thread
    s.ctx.agents.update(s.main.id, { homeCrewId: null })
    s.ctx.inbox.publish(pub('x:5', { agentId: s.main.id }))
    assert.equal(s.ctx.inbox.get('x:5')!.crewId, 'c1') // first crew it belongs to
    assert.deepEqual((await list('?crewId=c1')).items.map((i) => i.id).sort(), ['x:4', 'x:5'])
    for (const id of ['x:3', 'x:4', 'x:5']) s.ctx.inbox.retract(id)
    assert.equal((await s.api('POST', '/api/inbox/x:1/read', { read: true })).status, 200)
    assert.equal((await s.api('POST', '/api/inbox/nope/read', { read: true })).status, 404)
    assert.equal((await s.api('POST', '/api/inbox/read-all')).status, 200)
    assert.equal((await list()).unread, 0)
    await s.api('POST', '/api/inbox/x:1/archive', { archived: true })
    assert.deepEqual((await list()).items.map((i) => i.id), ['x:2'])
    assert.equal((await list('?includeArchived=1')).items.length, 2)
    assert.equal((await s.api('DELETE', '/api/inbox/x:2')).status, 200)
    assert.equal((await s.app.request('/api/inbox', { headers: {} })).status, 401)
  } finally { s.cleanup() }
})

test('approval: published on gate, inline buttons, retracted on resolve and via the inbox', async () => {
  const s = mk()
  try {
    const a = await s.gate()
    assert.equal(a.item.kind, 'approval')
    assert.deepEqual(a.item.actions!.map((x) => x.id), ['allow-once', 'deny'])
    assert.match(a.item.href, /^chat\/.+\?entry=/)
    s.ctx.approvals.resolve(a.item.id.slice('approval:'.length), 'allow-once')
    assert.deepEqual(await a.p, { ok: true, authorizedBy: 'approval' })
    assert.equal(s.ctx.inbox.list().length, 0)

    const b = await s.gate()
    assert.equal((await s.api('POST', `/api/inbox/${b.item.id}/action`, { action: 'nonsense' })).status, 400)
    assert.equal((await s.api('POST', `/api/inbox/${b.item.id}/action`, { action: 'allow-once' })).status, 200)
    assert.deepEqual(await b.p, { ok: true, authorizedBy: 'approval' })
    assert.equal(s.ctx.inbox.list().length, 0)
    assert.equal((await s.api('POST', `/api/inbox/${b.item.id}/action`, { action: 'deny' })).status, 200) // already handled: idempotent no-op
    assert.equal(((await (await s.api('POST', `/api/inbox/${b.item.id}/action`, { action: 'deny' })).json()) as { already: boolean }).already, true)

    const c = await s.gate()
    await s.api('POST', `/api/inbox/${c.item.id}/action`, { action: 'deny' })
    assert.equal((await c.p).ok, false)
    assert.ok(s.ctx.audit.list({}).some((r) => r.kind === 'inbox_action'))
  } finally { s.cleanup() }
})

test('approval: an owner reply in chat (steer) skips the card and retracts its inbox item', async () => {
  const s = mk()
  try {
    const a = await s.gate()
    assert.equal(s.ctx.approvals.steer(s.main.id, { id: 'm1', text: 'do something else' }), 1)
    const g = await a.p
    assert.equal(g.ok, false)
    assert.equal(s.ctx.inbox.list().length, 0)
    assert.equal(s.ctx.inbox.get(a.item.id), undefined)
  } finally { s.cleanup() }
})

test('approval inbox item uses the card\'s presentation title and summary when there is one', async () => {
  const s = mk()
  try {
    const toolEntry = s.ctx.tx.add(s.main.id, s.t.tSessionId, { kind: 'tool_call', toolUseId: 'tu2', name: 'x', input: {}, status: 'running', startedAt: 0 })
    const p = s.ctx.approvals.gate({
      t: s.t, surface: 'box_shell', toolName: 'x', toolUseId: 'tu2', toolEntryId: toolEntry.entryId, input: {}, summary: '$ ls', detail: 'ls',
      presentation: { title: 'List the files in your folder?', summary: 'Look at what is in the Bot folder.' } as never,
      signal: new AbortController().signal, verify: () => true,
    })
    await waitFor(() => s.ctx.inbox.list().length > 0)
    const [item] = s.ctx.inbox.list()
    assert.equal(item!.title, 'List the files in your folder?')
    assert.equal(item!.summary, 'Look at what is in the Bot folder.')
    s.ctx.approvals.denyAll('done')
    await p
  } finally { s.cleanup() }
})

test('approval inbox item names the tool and the Bot, not the generic gate title', async () => {
  const s = mk()
  try {
    const toolEntry = s.ctx.tx.add(s.main.id, s.t.tSessionId, { kind: 'tool_call', toolUseId: 'tu3', name: 'x', input: {}, status: 'running', startedAt: 0 })
    const p = s.ctx.approvals.gate({
      t: s.t, surface: 'box_shell', toolName: 'box_write_file', toolUseId: 'tu3', toolEntryId: toolEntry.entryId, input: {}, summary: 'Write u3.txt', detail: 'u3.txt',
      signal: new AbortController().signal, verify: () => true,
    })
    await waitFor(() => s.ctx.inbox.list().length > 0)
    assert.equal(s.ctx.inbox.list()[0]!.title, `Write a file on ${s.main.name}'s computer`)
    s.ctx.approvals.denyAll('done')
    await p
  } finally { s.cleanup() }
})

test('approval inbox item uses the tool presentation summary, not the acting model\'s own intent', async () => {
  const s = mk()
  try {
    const toolEntry = s.ctx.tx.add(s.main.id, s.t.tSessionId, { kind: 'tool_call', toolUseId: 'tu3', name: 'x', input: {}, status: 'running', startedAt: 0 })
    const p = s.ctx.approvals.gate({
      t: s.t, surface: 'box_shell', toolName: 'x', toolUseId: 'tu3', toolEntryId: toolEntry.entryId, input: {}, summary: '$ ls', detail: 'ls', intent: 'Check the build output.',
      presentation: { title: 'T', summary: 'Look at what is in the Bot folder.' } as never,
      signal: new AbortController().signal, verify: () => true,
    })
    await waitFor(() => s.ctx.inbox.list().length > 0)
    assert.equal(s.ctx.inbox.list()[0]!.summary, 'Look at what is in the Bot folder.')
    s.ctx.approvals.denyAll('done')
    await p
  } finally { s.cleanup() }
})

test('approval retracts on expiry and denyAll', async () => {
  const s = mk()
  try {
    const a = await s.gate({ source: 'routine', ttl: 30 })
    assert.equal((await a.p).ok, false)
    assert.equal(s.ctx.inbox.list().length, 0)
    s.ctx.approvals.ttlMs = 60_000
    const b = await s.gate()
    s.ctx.approvals.denyAll('stop')
    await b.p
    assert.equal(s.ctx.inbox.list().length, 0)
  } finally { s.cleanup() }
})

test("the inbox offers the chat-scope action under the card's own label", async () => {
  const s = mk()
  try {
    const g = await s.gate({ chatRule: true })
    assert.deepEqual(g.item.actions!.map((x) => [x.id, x.label]), [['allow-once', 'Approve'], ['deny', 'Deny'], ['always-chat', APPROVAL_CHAT_LABEL]])
    s.ctx.approvals.denyAll('stop')
    await g.p
  } finally { s.cleanup() }
})

test('strict, forced, touchid and host/outbound approvals have no inline actions and the act path refuses (409)', async () => {
  const s = mk()
  try {
    for (const o of [{ strict: true }, { force: true }, { strength: 'touchid' as const }, { surface: 'host_shell' as const }, { surface: 'outbound' as const }]) {
      const g = await s.gate(o)
      assert.equal(g.item.actions, undefined, JSON.stringify(o))
      // a crafted request: the item has no actions, so fake them in and call the hook directly
      const forged = { ...g.item, actions: [{ id: 'allow-once', label: 'Approve' }] }
      s.ctx.inbox.publish(forged)
      const r = await s.api('POST', `/api/inbox/${g.item.id}/action`, { action: 'allow-once' })
      assert.equal(r.status, 409, JSON.stringify(o))
      assert.equal(s.ctx.approvals.inlineSafe(g.item.id.slice('approval:'.length)), false)
      let settled = false
      void g.p.then(() => (settled = true))
      await new Promise((r) => setTimeout(r, 20))
      assert.equal(settled, false) // still pending
      s.ctx.approvals.denyAll('cleanup')
      await g.p
    }
  } finally { s.cleanup() }
})

test('ask_owner widget: published, retracted when answered via the widget route or via the inbox', async () => {
  const s = mk([[text('ok')], [text('ok')]])
  try {
    s.ctx.plugins.start()
    const ask = (input: object) => runOwnerTool(s.ctx, { t: s.t, plugin: 'core', tool: 'ask_owner', input: { title: 'Which?', ...input } })
    await ask({ options: [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Beta' }] })
    const [item] = s.ctx.inbox.list()
    assert.equal(item!.kind, 'question')
    assert.deepEqual(item!.actions!.map((a) => a.label), ['Alpha', 'Beta'])
    assert.deepEqual(item!.actions![1]!.input, { option: 'b' })
    const entryId = item!.id.slice('widget:'.length)
    const r = await s.api('POST', `/api/widgets/${entryId}/action`, { action: 'answer', input: { option: 'a' } })
    assert.equal(r.status, 200)
    assert.equal(s.ctx.inbox.list().length, 0) // answered elsewhere

    await ask({ confirm: { label: 'Go' } })
    const [c] = s.ctx.inbox.list()
    assert.deepEqual(c!.actions!.map((a) => a.id), ['confirm', 'decline'])
    assert.equal((await s.api('POST', `/api/inbox/${c!.id}/action`, { action: 'confirm' })).status, 200)
    assert.equal(s.ctx.inbox.list().length, 0)
    const w = s.ctx.tx.get(c!.id.slice('widget:'.length))!.body as { state: string }
    assert.equal(w.state, 'done')
  } finally { await s.ctx.loop.idle(s.main.id); s.cleanup() } // the answer wakes the Bot: let that turn end before the db closes
})

test('ask_owner guard: at high autonomy a reversible confirm returns a nudge and posts no card; others still post', async () => {
  const s = mk()
  try {
    s.ctx.plugins.start()
    s.ctx.settings.put({ autonomy: 'high', autonomyOverride: false } as never)
    const ask = (title: string) => runOwnerTool(s.ctx, { t: s.t, plugin: 'core', tool: 'ask_owner', input: { title, confirm: { label: 'Go' } } })
    const r = await ask('Archive these 14 emails?')
    assert.match(String(typeof r === 'string' ? r : JSON.stringify(r)), /Reversible and in scope: do it now/)
    assert.equal(s.ctx.inbox.list().length, 0)
    await ask('Send the invoice to Sam?')
    assert.equal(s.ctx.inbox.list().length, 1)
  } finally { await s.ctx.loop.idle(s.main.id); s.cleanup() }
})

test('held send: published, retracted on cancel via the inbox and via the route', async () => {
  const s = mk()
  try {
    await holdSend({ ctx: s.ctx, t: s.t }, ACCT, { to: ['a@x.com'], subject: 'Hi', body: 'b' })
    await holdSend({ ctx: s.ctx, t: s.t }, ACCT, { to: ['b@x.com'], subject: 'Yo', body: 'b' })
    const items = s.ctx.inbox.list()
    assert.deepEqual(items.map((i) => [i.kind, i.pluginId, i.actions![0]!.label]), [['held', 'google', 'Cancel send'], ['held', 'google', 'Cancel send']])
    const [first, second] = items
    assert.equal((await s.api('POST', `/api/inbox/${first!.id}/action`, { action: 'cancel' })).status, 200)
    assert.equal(outbox(s.ctx).get(first!.id.slice('held:'.length))!.status, 'cancelled')
    assert.deepEqual(s.ctx.inbox.list().map((i) => i.id), [second!.id])
    await s.api('POST', `/api/apps/google/outbox/${second!.id.slice('held:'.length)}/cancel`)
    assert.equal(s.ctx.inbox.list().length, 0)
  } finally { s.cleanup() }
})

test('held send from a crew thread is filed under that crew and links to the crew thread', async () => {
  const s = mk()
  try {
    s.ctx.store('crews').put({ id: 'c9', name: 'Mail crew', color: 'blue', collapsed: false, memberIds: [s.main.id], instructions: '', threadSessionId: 'ts9', createdAt: 1 } as never)
    const crewT: Target = { ...s.t, tAgentId: 'c9' }
    await holdSend({ ctx: s.ctx, t: crewT }, ACCT, { to: ['a@x.com'], subject: 'Hi', body: 'b' })
    const [item] = s.ctx.inbox.list()
    assert.equal(item!.crewId, 'c9')
    assert.equal(item!.href.startsWith('chat/c9?entry='), true)
  } finally { s.cleanup() }
})

test('routine_report publishes a result item and the push carries a click link', async () => {
  const real = net.fetch
  const calls: RequestInit[] = []
  net.fetch = async (_u, init) => (calls.push(init ?? {}), new Response('ok'))
  resetPushLimits()
  const s = mk([[toolUse('r1', 'routine_report', { message: 'Package arrived', notify: true })], [text('ok')]])
  try {
    await s.api('PUT', '/api/apps/notify', { topic: 'my_own-topic1' })
    s.ctx.agents.update(s.main.id, { proactivity: { ...s.main.proactivity!, activeHours: null } })
    const r = s.ctx.scheduler.create(s.main.id, { name: 'W', prompt: 'p', trigger: { kind: 'webhook' } })
    await s.ctx.triggers.fireRoutine(r.id)
    const [item] = s.ctx.inbox.list()
    assert.deepEqual([item!.kind, item!.title, item!.summary, item!.actionable, item!.pluginId], ['result', 'W', 'Package arrived', false, 'routines'])
    assert.equal((calls[0]!.headers as Record<string, string>).Click, `boathouse://inbox/${item!.id}`)
  } finally { net.fetch = real; s.cleanup() }
})

test('suggestion: only Dismiss inline; retracted on dismiss', async () => {
  const s = mk()
  try {
    const sug = await runOwnerTool(s.ctx, { t: s.t, plugin: 'core', tool: 'suggest', input: { kind: 'skill', name: 'tidy', description: 'Tidy up', body: 'Tidy things.', reason: 'handy' } }).catch((e) => String(e))
    const [item] = s.ctx.inbox.list()
    assert.ok(item, String(sug))
    assert.equal(item.id.startsWith('suggestion:'), true)
    assert.deepEqual(item.actions!.map((a) => a.id), ['dismiss'])
    assert.equal((await s.api('POST', `/api/inbox/${item.id}/action`, { action: 'dismiss' })).status, 200)
    assert.equal(s.ctx.inbox.list().length, 0)
  } finally { s.cleanup() }
})

test('inline approve racing the card: one decision, no error, no second run', async () => {
  const s = mk()
  try {
    const a = await s.gate()
    const id = a.item.id
    const rs = await Promise.all([s.api('POST', `/api/inbox/${id}/action`, { action: 'allow-once' }), s.api('POST', `/api/inbox/${id}/action`, { action: 'deny' })])
    assert.deepEqual(rs.map((r) => r.status), [200, 200])
    assert.deepEqual(await a.p, { ok: true, authorizedBy: 'approval' }) // the first click won; the deny after it did nothing
    const b = await s.gate()
    s.ctx.approvals.resolve(b.item.id.slice('approval:'.length), 'deny') // card wins
    assert.equal((await s.api('POST', `/api/inbox/${b.item.id}/action`, { action: 'allow-once' })).status, 200)
    assert.equal((await b.p).ok, false)
  } finally { s.cleanup() }
})

test('reconcile on boot: pending ask_owner, suggestion and held send come back, stale ones go, results stay', async () => {
  const s = mk([[text('ok')]])
  try {
    s.ctx.plugins.start()
    await runOwnerTool(s.ctx, { t: s.t, plugin: 'core', tool: 'ask_owner', input: { title: 'Which?', options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }] } })
    await runOwnerTool(s.ctx, { t: s.t, plugin: 'core', tool: 'suggest', input: { kind: 'skill', name: 'tidy', description: 'Tidy up', body: 'Tidy.', reason: 'handy' } })
    await holdSend({ ctx: s.ctx, t: s.t }, ACCT, { to: ['a@x.com'], subject: 'Hi', body: 'b' })
    s.ctx.inbox.publish(pub('result:1', { pluginId: 'routines' }))
    const before = s.ctx.inbox.list().map((i) => i.id).sort()
    assert.equal(before.length, 4)
    // simulate a restart that lost the live rows, plus stale leftovers
    for (const i of s.ctx.inbox.list()) if (i.actionable) s.ctx.inbox.retract(i.id)
    s.ctx.inbox.publish(pub('approval:gone', { pluginId: 'core', actionable: true, kind: 'approval' })) // approvals never survive a restart
    s.ctx.inbox.publish(pub('held:gone', { pluginId: 'google', actionable: true, kind: 'held' }))
    s.ctx.inbox.publish(pub('widget:answered', { pluginId: 'core', actionable: true, kind: 'question' }))
    s.ctx.inbox.publish(pub('x:orphan', { pluginId: 'removed-plugin', actionable: true }))
    s.ctx.inbox.reconcile()
    assert.deepEqual(s.ctx.inbox.list().map((i) => i.id).sort(), before)
    const w = s.ctx.inbox.list().find((i) => i.id.startsWith('widget:'))!
    assert.deepEqual(w.actions!.map((a) => a.id), ['answer:a', 'answer:b'])
    s.ctx.inbox.reconcile() // idempotent
    assert.equal(s.ctx.inbox.list().length, 4)
    // an answered card is not brought back
    assert.equal((await s.api('POST', `/api/inbox/${w.id}/action`, { action: 'answer:a' })).status, 200)
    s.ctx.inbox.reconcile()
    assert.equal(s.ctx.inbox.list().some((i) => i.id === w.id), false)
  } finally { await s.ctx.loop.idle(s.main.id); s.cleanup() } // the answer wakes the Bot: let that turn end before the db closes
})

test('a throwing reconcile hook leaves that plugin items alone', () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(pub('held:1', { pluginId: 'google', actionable: true, kind: 'held' }))
    const g = s.ctx.plugins.get('google')!
    const keep = g.inbox!.reconcile
    g.inbox!.reconcile = () => { throw new Error('boom') }
    const log = console.error
    console.error = () => {}
    try { s.ctx.inbox.reconcile() } finally { console.error = log; g.inbox!.reconcile = keep }
    assert.ok(s.ctx.inbox.get('held:1'))
  } finally { s.cleanup() }
})

test('untrusted text is one capped plain line; bad hrefs fall back to the Bot chat', () => {
  const s = mk()
  try {
    const i = s.ctx.inbox.publish(pub('x:evil', { title: `Re:\n\u202egnp.exe ${'A'.repeat(500)}`, summary: `<img src=x onerror=alert(1)>\u0000\r\n${'B'.repeat(900)}`, href: 'javascript:alert(1)', actions: [{ id: 'a', label: 'L'.repeat(200) }] }))
    assert.ok(i.title.length <= 120 && !/[\n\u202e]/.test(i.title))
    assert.ok(i.summary.length <= 300 && !/[\r\n\u0000]/.test(i.summary))
    assert.ok(i.summary.startsWith('<img')) // kept as inert text: the UI renders text nodes only
    assert.equal(i.href, 'chat/a1')
    assert.ok(i.actions![0]!.label.length <= 40)
    assert.equal(s.ctx.inbox.publish(pub('x:ok', { href: 'chat/a1?entry=e9' })).href, 'chat/a1?entry=e9')
  } finally { s.cleanup() }
})

test('delete: archive is the default; delete removes finished items but not ones still waiting', async () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(pub('x:done'))
    s.ctx.inbox.publish(pub('x:wait', { actionable: true, kind: 'question' }))
    assert.equal((await s.api('DELETE', '/api/inbox/x:wait')).status, 409)
    assert.equal((await s.api('DELETE', '/api/inbox/x:done')).status, 200)
    assert.equal((await s.api('DELETE', '/api/inbox/x:done')).status, 404)
    assert.deepEqual(s.ctx.inbox.list().map((i) => i.id), ['x:wait'])
  } finally { s.cleanup() }
})

test('revision: same keeps read and position, a different one makes the row unread, unarchived and newest', () => {
  const s = mk()
  try {
    const first = s.ctx.inbox.publish(pub('x:rev', { revision: '1', createdAt: 1000 }))
    assert.equal(first.read, false) // first publish with a revision is unread
    s.ctx.inbox.markRead('x:rev', true)
    s.ctx.inbox.publish(pub('x:newer', { createdAt: 5000 }))
    const same = s.ctx.inbox.publish(pub('x:rev', { revision: '1', title: 'again', createdAt: 9000 }))
    assert.deepEqual([same.read, same.createdAt, same.title], [true, 1000, 'again'])
    s.ctx.inbox.archive('x:rev', true)
    const bumped = s.ctx.inbox.publish(pub('x:rev', { revision: '2', createdAt: 7000 }))
    assert.deepEqual([bumped.read, bumped.archived, bumped.createdAt, bumped.revision], [false, false, 7000, '2'])
    assert.deepEqual(s.ctx.inbox.list().map((i) => i.id), ['x:rev', 'x:newer'])
  } finally { s.cleanup() }
})

test('revision: a re-publish without one keeps the stored revision and never bumps, even with new text', () => {
  const s = mk()
  try {
    s.ctx.inbox.publish(pub('x:nr', { revision: '1', createdAt: 1000 }))
    s.ctx.inbox.markRead('x:nr', true)
    const r = s.ctx.inbox.publish(pub('x:nr', { summary: 'refined intent' }))
    assert.deepEqual([r.read, r.createdAt, r.revision, r.summary], [true, 1000, '1', 'refined intent'])
    const later = s.ctx.inbox.publish(pub('x:nr', { revision: '1' }))
    assert.deepEqual([later.read, later.createdAt], [true, 1000])
  } finally { s.cleanup() }
})

test('ownerOnly action: a paired device gets 403 and nothing runs; the owner runs it; ctx.inbox.act without a principal fails closed', async () => {
  const ran: string[] = []
  const probe = {
    id: 'ownerprobe', name: 'Probe', icon: 'terminal', version: '1.0.0', description: 'x', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
    principal: (_c: unknown, token: string) => (token === 'dev-token' ? { kind: 'device' as const, deviceId: 'phone' } : undefined),
    inbox: { act: async (_c: unknown, _i: unknown, a: { id: string }) => { ran.push(a.id) } },
  }
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [probe as never])
  try {
    const app = createApp(ctx, 'tok')
    const post = (tok: string) => app.request('/api/inbox/x:o/action', { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'go' }) })
    ctx.inbox.publish(pub('x:o', { pluginId: 'ownerprobe', actionable: true, actions: [{ id: 'go', label: 'Go', ownerOnly: true }] }))
    assert.equal(ctx.inbox.get('x:o')!.actions![0]!.ownerOnly, true)
    assert.equal((await post('dev-token')).status, 403)
    assert.deepEqual(ran, [])
    await assert.rejects(ctx.inbox.act('x:o', 'go'), { status: 403 })
    assert.equal((await post('tok')).status, 200)
    assert.deepEqual(ran, ['go'])
  } finally { cleanup() }
})
