import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { BUILTIN } from '../builtin.js'
import boathouseBrowser from './index.js'
import { relayOf } from './relay.js'
import * as B from './session.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })
const mk = () => { const m = makeCtx(new FakeClaude([])); cleanups.push(m.cleanup); return m }

test('no Chrome extension backend: no chromectl plugin, no chrome or browse tool, no extension routes', async () => {
  assert.ok(!BUILTIN.some((p) => p.id === 'chromectl'))
  const names = BUILTIN.flatMap((p) => p.tools.map((t) => t.name))
  assert.ok(!names.includes('chrome') && !names.includes('browse'))
  assert.equal(names.filter((n) => /browser|chrome|browse/.test(n) && n !== 'boathouse_browser').length, 0, names.join())
  const { ctx } = mk()
  const app = createApp(ctx, 'tok')
  for (const p of ['/api/chromectl/status', '/api/chromectl/sites', '/api/chromectl/pair', '/api/chromectl/mcp']) assert.equal((await app.request(p, { headers: { authorization: 'Bearer tok' } })).status, 404, p)
})

test('router: a Bot browses in an app tab when the desktop is connected, else its own hidden Chromium; never anywhere else', async () => {
  const { ctx } = mk()
  const real = { ...B.launcher }
  const seen: string[] = []
  const fake = () => ({ cdp: { send: async () => ({}), close() {} } as never, close() {}, onExit() {} })
  B.launcher.launchDesktop = () => (seen.push('desktop'), { desktop: true, ...fake() })
  B.launcher.launch = async () => (seen.push('headless'), fake())
  try {
    const relay = relayOf(ctx)
    const b = B.browsersOf(ctx)
    relay.connected = () => true
    await b.get(ctx, 'bot-a')
    relay.connected = () => false
    await b.get(ctx, 'bot-b')
    relay.connected = () => true
    ctx.settings.put({ plugins: { 'boathouse-browser': { backend: 'headless' } } } as never, 'owner')
    await b.get(ctx, 'bot-c')
    assert.deepEqual(seen, ['desktop', 'headless', 'headless'])
  } finally { Object.assign(B.launcher, real); B.browsersOf(ctx).closeAll() }
})

test('Bots that had the Chrome tool browse in the app instead; a Bot without it is left alone; it is on for new Bots', async () => {
  const { ctx } = mk()
  assert.equal(boathouseBrowser.defaultEnabled, true)
  const had = ctx.agents.create({ name: 'Had', plugins: ['core', 'files'] })
  const not = ctx.agents.create({ name: 'Not', plugins: ['core', 'files'] })
  // A Bot saved before the cut: Agents.update now rejects the retired id, so write the row directly.
  const raw = JSON.parse((ctx.db.prepare('SELECT data FROM agents WHERE id = ?').get(had.id) as { data: string }).data) as { plugins: string[] }
  ctx.db.prepare('UPDATE agents SET data = ? WHERE id = ?').run(JSON.stringify({ ...raw, plugins: ['core', 'chromectl', 'files'] }), had.id)
  await boathouseBrowser.migrate!(ctx)
  assert.deepEqual(ctx.agents.get(had.id)!.plugins, ['core', 'files', 'boathouse-browser'])
  assert.deepEqual(ctx.agents.get(not.id)!.plugins, ['core', 'files'])
  await boathouseBrowser.migrate!(ctx) // idempotent
  assert.deepEqual(ctx.agents.get(had.id)!.plugins, ['core', 'files', 'boathouse-browser'])
})

test('the Bot browser slot is the app browser by default, so a shared sign-in lands in the Bot tab, not a Docker Chromium', () => {
  const { ctx } = mk()
  const bot = ctx.agents.create({ name: 'Slot' })
  assert.equal(ctx.slots.chosen('browser', bot), 'host')
  assert.equal(ctx.slots.resolve('browser', { agent: bot }).id, 'host')
})
