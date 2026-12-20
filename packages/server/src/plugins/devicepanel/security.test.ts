import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { backendFor, runner, sources } from './backends.js'
import { deviceRoutes } from './routes.js'
import { hooks, type Source } from './sources.js'
import { deviceTools } from './tools.js'

const U = '11111111-2222-3333-4444-555555555555'
const ssh: Source = { id: 's1', kind: 'ssh', name: 'Mini', host: 'mini.local', user: 'me', createdAt: 0 }
const SIMS = JSON.stringify({ devices: { 'com.apple.CoreSimulator.SimRuntime.iOS-18-2': [{ udid: U, name: 'iPhone 16', state: 'Booted', isAvailable: true }] } })

function setup() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  ctx.plugins.start() // declares the plugins' collections
  ctx.settings.put({ plugins: { devicepanel: { useDevices: true, remoteSources: true, phoneDevices: true } } } as never, 'owner')
  sources(ctx).put(ssh)
  return { ctx, cleanup }
}

test('sec-4-06: a Bot device tool on an SSH source never installs helpers; the owner routes do', async () => {
  const { ctx, cleanup } = setup()
  const scripts: string[] = []
  hooks.ssh = async (argv) => { scripts.push(argv.at(-1)!); return { code: 0, stdout: Buffer.from(SIMS), stderr: '' } }
  try {
    const list = deviceTools.find((t) => t.name === 'device_list')!
    await list.run({ source: 's1' }, { ctx } as never)
    await backendFor(ctx, 's1').list()
    assert.ok(!scripts.some((s) => /brew install|pipx|command -v idb/.test(s)), 'tool path ran no install or helper probe')
    await backendFor(ctx, 's1', true).list() // the owner route
    assert.ok(scripts.some((s) => /command -v idb/.test(s)), 'the owner path checks for the helpers')
  } finally { delete hooks.ssh; cleanup() }
})

test('sec-4-07: a paired phone input is audited without its text and rate limited per device; the owner input is not', async () => {
  const { ctx, cleanup } = setup()
  const was = runner.run
  runner.run = async (_c, a) => Buffer.from(a[0] === 'describe' ? JSON.stringify({ screen_dimensions: { width_points: 400, height_points: 800 } }) : a[0] === 'simctl' ? SIMS : '')
  const app = new Hono()
  let kind: 'owner' | 'device' = 'device'
  app.use('*', async (c, next) => { c.set('principal' as never, (kind === 'owner' ? { kind: 'owner' } : { kind: 'device', deviceId: 'phone1' }) as never); await next() })
  ctx.store<{ id: string; platform: string }>('devices').put({ id: 'phone1', platform: 'ios' } as never)
  deviceRoutes(app, ctx)
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  try {
    const r = await post(`/api/devicepanel/phone/sims/${U}/input`, { t: 'text', text: 'hunter2-secret' })
    assert.equal(r.status, 200)
    const rows = ctx.audit.list({ limit: 50 }).filter((e) => e.kind === 'device_phone_input')
    assert.equal(rows.length, 1)
    assert.equal(JSON.stringify(rows[0]).includes('hunter2'), false, 'the typed text is never audited')
    assert.deepEqual([rows[0]!.data.kind, rows[0]!.data.udid, rows[0]!.data.length], ['text', U, 14])
    for (let i = 1; i < 30; i++) assert.equal((await post(`/api/devicepanel/phone/sims/${U}/input`, { t: 'home' })).status, 200)
    assert.equal((await post(`/api/devicepanel/phone/sims/${U}/input`, { t: 'home' })).status, 429, 'the 31st input in the window is refused')
    kind = 'owner'
    for (let i = 0; i < 40; i++) assert.equal((await post(`/api/devicepanel/sims/${U}/input`, { t: 'home' })).status, 200, 'owner panel input is not limited')
  } finally { runner.run = was; cleanup() }
})
