import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { createApp } from './http.js'
import { ensureToken } from './config.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'
import { runWidgetAction } from './plugins/core/widgets.js'
import { goodFolder } from './fixtures/pkg/zip.js'

const devicePlugin: PluginManifest = {
  id: 'testdev', name: 'Test device', icon: 'terminal', version: '1.0.0', description: 'device tokens', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined),
}

test('H5: a paired device is refused the host-level config, skills and vault routes but keeps chat-level controls', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin])
  const server = serve({ fetch: createApp(ctx, ensureToken(root)).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dev = { authorization: 'Bearer dev-token', 'content-type': 'application/json' }
  const main = ctx.agents.ensureMain().id
  try {
    const hit = (method: string, p: string, body: unknown = {}) => fetch(base + p, { method, headers: dev, body: JSON.stringify(body) }).then((r) => r.status)
    assert.equal(await hit('PUT', '/api/claude-code/config'), 403)
    assert.equal(await hit('POST', '/api/skills/install', { path: '/tmp/x' }), 403)
    assert.equal(await hit('POST', '/api/vault', { name: 'a', value: 'b' }), 403)
    assert.equal(await hit('PATCH', '/api/vault/x', { value: 'b' }), 403)
    assert.equal(await hit('DELETE', '/api/vault/x'), 403)
    // E22 tightened the autonomy and terminal-input routes (covered below); PUT of the page back stays open.
    assert.equal(await hit('PUT', '/api/settings', {}), 200)
  } finally { server.close(); cleanup() }
})

test('E22/E26/E29: a device cannot raise autonomy or lift the kill switch, but can stop, rename and manage routines (principal recorded); resume re-offers only Stop-all routines', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin])
  const server = serve({ fetch: createApp(ctx, ensureToken(root)).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const H = (tok: string) => ({ authorization: `Bearer ${tok}`, 'content-type': 'application/json' })
  const main = ctx.agents.ensureMain().id
  const audit = (kind: string) => (ctx.db.prepare('SELECT data FROM audit WHERE kind=? ORDER BY rowid').all(kind) as { data: string }[]).map((r) => JSON.parse(r.data) as Record<string, unknown>)
  try {
    const hit = (tok: string, method: string, p: string, body: unknown = {}) => fetch(base + p, { method, headers: H(tok), body: JSON.stringify(body) })
    const dev = (m: string, p: string, b?: unknown) => hit('dev-token', m, p, b)
    const own = (m: string, p: string, b?: unknown) => hit(ensureToken(root), m, p, b)
    const s = ctx.settings.get()
    for (const body of [{ skipPermissions: true }, { autoMode: true }, { allowTools: ['bash'] }, { approvalModes: { host_shell: 'allow' } }, { autonomy: 'high' }, { autonomyOverride: true }]) assert.equal((await dev('PATCH', `/api/agents/${main}`, body)).status, 403, JSON.stringify(body))
    assert.equal(ctx.agents.get(main)?.skipPermissions ?? false, false)
    assert.equal((await dev('PATCH', `/api/agents/${main}`, { name: 'Renamed' })).status, 200)
    for (const body of [{ ...s, trustedDomains: ['evil.example'] }, { ...s, assistant: { ...s.assistant, danger: [] } }, { ...s, assistant: { ...s.assistant, decide: !s.assistant.decide } }, { ...s, toolPolicy: { bash: 'allow' } }]) assert.equal((await dev('PUT', '/api/settings', body)).status, 403)
    assert.equal((await dev('PUT', '/api/settings', s)).status, 200) // the whole page back, unchanged
    assert.equal((await dev('POST', '/api/resume')).status, 403)
    assert.notEqual((await dev('POST', '/api/approvals/nope/resolve', { decision: 'approve' })).status, 403)

    // routines: a device creates and pauses one; the audit rows carry who
    const mk = async (tok: string, name: string) => ((await (await hit(tok, 'POST', '/api/routines', { agentId: main, name, prompt: 'p', trigger: { kind: 'cron', cron: '0 9 * * *' } })).json()) as { id: string }).id
    const byDev = await mk('dev-token', 'phone one')
    const a = await mk(ensureToken(root), 'running')
    const b = await mk(ensureToken(root), 'owner paused')
    assert.equal((await dev('PATCH', `/api/routines/${byDev}`, { paused: true })).status, 200)
    assert.equal((await dev('PATCH', `/api/routines/${byDev}`, { paused: false })).status, 200)
    assert.equal((await own('PATCH', `/api/routines/${b}`, { paused: true })).status, 200)
    const created = audit('routine_created')
    assert.deepEqual([created[0]!.principal, created[0]!.deviceId, created[1]!.principal, created[1]!.deviceId], ['device', 'phone', 'owner', undefined])
    assert.ok(audit('routine_updated').some((r) => r.principal === 'device' && r.deviceId === 'phone'))

    // stop-all is open to a device; halt-paused routines are tagged and re-offered, the owner-paused one is not
    const stop = (await (await dev('POST', '/api/stop-all')).json()) as { halted: boolean; pausedRoutines: number }
    assert.equal(stop.halted, true)
    assert.equal(stop.pausedRoutines, 2)
    assert.deepEqual([audit('kill_switch')[0]!.principal, audit('kill_switch')[0]!.deviceId], ['device', 'phone'])
    const r1 = (await (await own('POST', '/api/resume')).json()) as { haltPausedRoutineIds: string[] }
    assert.deepEqual([...r1.haltPausedRoutineIds].sort(), [byDev, a].sort())
    assert.equal(ctx.scheduler.get(a)!.paused, true) // plain resume leaves them paused
    const r2 = (await (await own('POST', '/api/resume', { resumeHaltPaused: true })).json()) as { pausedRoutineIds: string[] }
    assert.deepEqual(r2.pausedRoutineIds, [b])
    assert.equal(ctx.scheduler.get(a)!.paused, false)
    assert.equal(ctx.scheduler.get(b)!.paused, true)
    assert.equal(audit('kill_switch').at(-1)!.principal, 'owner')
  } finally { server.close(); cleanup() }
})

test('F2: a device cannot change halted/autoReview/disabledPlugins/toolPolicy (PUT /api/settings) or hit the policy-writing routes; owner can', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin])
  const server = serve({ fetch: createApp(ctx, ensureToken(root)).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const hit = (tok: string, method: string, p: string, body: unknown = {}) => fetch(base + p, { method, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body) }).then((r) => r.status)
  const own = ensureToken(root)
  try {
    const s = ctx.settings.get()
    const changes: Record<string, unknown>[] = [{ halted: !s.halted }, { autoReview: { ...s.autoReview, isEnabled: !s.autoReview.isEnabled } }, { disabledPlugins: ['chromectl'] }, { toolPolicy: { bash: 'allow' } }]
    for (const c of changes) assert.equal(await hit('dev-token', 'PUT', '/api/settings', { ...s, ...c }), 403, JSON.stringify(c))
    assert.equal(await hit('dev-token', 'GET', '/api/settings'), 200)
    assert.equal(await hit('dev-token', 'PUT', '/api/settings', s), 200) // unchanged page back
    assert.equal(await hit('dev-token', 'POST', '/api/approvals/x/rule', { actionHash: 'a'.repeat(64) }), 403)
    assert.equal(await hit('dev-token', 'PUT', '/api/apps/chromectl/tools/chrome', { policy: 'allow' }), 403)
    assert.equal(await hit('dev-token', 'PUT', '/api/plugins/chromectl/enabled', { enabled: false }), 403)
    assert.equal(await hit('dev-token', 'PUT', '/api/chromectl/sites', { sites: ['evil.com'] }), 403)
    assert.equal(await hit('dev-token', 'GET', '/api/chromectl/status'), 403) // chromectl API is owner-only, extension reads over its socket
    // owner passes the gate on each (a missing target is 404/other, never 403)
    for (const c of changes) assert.equal(await hit(own, 'PUT', '/api/settings', { ...ctx.settings.get(), ...c }), 200, JSON.stringify(c))
    assert.notEqual(await hit(own, 'POST', '/api/approvals/x/rule', { actionHash: 'a'.repeat(64) }), 403)
    assert.notEqual(await hit(own, 'PUT', '/api/apps/chromectl/tools/chrome', { policy: 'allow' }), 403)
    assert.notEqual(await hit(own, 'PUT', '/api/plugins/chromectl/enabled', { enabled: true }), 403)
    assert.equal(await hit(own, 'PUT', '/api/chromectl/sites', { sites: ['ok.com'] }), 200)
  } finally { server.close(); cleanup() }
})

test('tighten: a device is refused app disconnect, package remove and box setup; the owner is not; nothing changes', async () => {
  let disc = 0
  const acme: PluginManifest = { id: 'acme', name: 'Acme', icon: 'x', version: '1', description: 'acme', hot: [], outbound: [], defaultEnabled: false, connection: { provider: 'google' }, tools: [], disconnect: async () => void disc++ }
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin, acme])
  const server = serve({ fetch: createApp(ctx, ensureToken(root)).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const hit = (tok: string, method: string, p: string, body?: unknown) => fetch(base + p, { method, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const own = ensureToken(root)
  try {
    const st = await (await hit(own, 'POST', '/api/pkgs/stage', { files: goodFolder(), name: 'good' })).json() as { token: string; preview: { sha256: string } }
    const inst = await hit(own, 'POST', `/api/pkgs/stage/${st.token}/install`, { sha256: st.preview.sha256 })
    assert.equal(inst.status, 201)
    const id = ((await inst.json()) as { id: string }).id.replace(/^pkg:/, '') // AppRow id is the plugin id; the route takes the package id
    const pkgs = () => (hit(own, 'GET', `/api/pkgs/${encodeURIComponent(id)}`).then((r) => r.status))
    const box0 = JSON.stringify((await (await hit('dev-token', 'GET', '/api/setup/box')).json() as { install: unknown }).install) // GET stays open
    assert.equal((await hit('dev-token', 'GET', '/api/setup/box')).status, 200)

    assert.equal((await hit('dev-token', 'POST', '/api/apps/acme/disconnect')).status, 403)
    assert.equal(disc, 0)
    assert.equal((await hit('dev-token', 'DELETE', `/api/pkgs/${encodeURIComponent(id)}`)).status, 403)
    assert.equal(await pkgs(), 200) // still installed
    for (const a of ['start', 'install', 'image']) assert.equal((await hit('dev-token', 'POST', `/api/setup/box/${a}`)).status, 403, a)
    assert.equal(JSON.stringify(((await (await hit('dev-token', 'GET', '/api/setup/box')).json()) as { install: unknown }).install), box0) // no install started

    // owner passes the gate. Box routes are not driven: they would detect/start/install real runtimes.
    assert.equal((await hit(own, 'POST', '/api/apps/acme/disconnect')).status, 200)
    assert.equal(disc, 1)
    assert.equal((await hit(own, 'DELETE', `/api/pkgs/${encodeURIComponent(id)}`)).status, 200)
    assert.equal(await pkgs(), 404)
  } finally { server.close(); cleanup() }
})

test('tighten: onboarding confirm is owner-only through the generic ownerOnly widget hook', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]), undefined, [devicePlugin])
  const server = serve({ fetch: createApp(ctx, ensureToken(root)).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const hit = (tok: string, p: string, body: unknown = {}) => fetch(base + p, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const own = ensureToken(root)
  const act = (tok: string, id: string, action: string) => hit(tok, `/api/widgets/${id}/action`, { action })
  try {
    const { entryId } = (await (await hit(own, '/api/onboarding/start', {})).json()) as { entryId: string }
    for (let i = 0; i < 5; i++) assert.equal((await act(own, entryId, 'skip')).status, 200) // gmail..claude, model, now on defaults
    const step = () => (ctx.tx.get(entryId)!.body as { data: { step: string } }).data.step
    assert.equal(step(), 'defaults')
    ctx.settings.put({ autonomyOverride: true, autonomy: 'careful' })
    const before = JSON.stringify(ctx.settings.get())
    const d = await act('dev-token', entryId, 'confirm')
    assert.equal(d.status, 403)
    assert.equal(JSON.stringify(ctx.settings.get()), before) // autonomy and the rest unchanged
    assert.equal(step(), 'defaults')
    assert.equal((ctx.tx.get(entryId)!.body as { note?: string }).note, undefined) // refusal leaves no note on the card
    assert.equal((await act(own, entryId, 'confirm')).status, 200)
    assert.equal(step(), 'templates')
    assert.equal(ctx.settings.get().autonomy, 'high')
    assert.equal((await act('dev-token', entryId, 'skip')).status, 200) // other onboarding actions stay open to a device (reported)
  } finally { server.close(); cleanup() }
})

test('tighten: a widget action marked ownerOnly is refused with no principal (inbox path) and for a device, allowed for the owner', async () => {
  let ran = 0
  const own: PluginManifest = {
    id: 'ownw', name: 'Own', icon: 'x', version: '1.0.0', description: 'w', tools: [], hot: [], outbound: [], defaultEnabled: true,
    widgets: { 'ownw.card': { parse: (d) => d, actions: { go: { ownerOnly: true, run: async () => (ran++, { state: 'done', note: 'ok' }) } } } },
  }
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [own])
  try {
    const main = ctx.agents.ensureMain()
    const w = ctx.tx.add(main.id, main.currentSessionId, { kind: 'widget', pluginId: 'ownw', type: 'ownw.card', data: {}, fallback: 'fb', state: 'active' })
    await assert.rejects(runWidgetAction(ctx, w.entryId, 'go'), (e: { status?: number }) => e.status === 403)
    await assert.rejects(runWidgetAction(ctx, w.entryId, 'go', undefined, { kind: 'device', deviceId: 'phone' }), (e: { status?: number }) => e.status === 403)
    assert.equal(ran, 0)
    const after = ctx.tx.get(w.entryId)!.body as { state: string; note?: string }
    assert.deepEqual([after.state, after.note], ['active', undefined])
    await runWidgetAction(ctx, w.entryId, 'go', undefined, { kind: 'owner' })
    assert.equal(ran, 1)
  } finally { cleanup() }
})
