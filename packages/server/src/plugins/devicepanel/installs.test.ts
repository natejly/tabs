import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { runner, sources } from './backends.js'
import { PHONE_INPUTS_PER_MINUTE } from './routes.js'
import { hooks, type Source } from './sources.js'
import { deviceTools } from './tools.js'
import devicepanel from './index.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const UDID = '11111111-2222-3333-4444-555555555555'
const ssh: Source = { id: 's1', kind: 'ssh', name: 'Mini', host: 'mini.local', user: 'me', createdAt: 0 }
const saved = { run: runner.run }
afterEach(() => { delete hooks.ssh; runner.run = saved.run })

function setup(extra: Record<string, boolean> = {}) {
  const m = makeCtx(new FakeClaude([]), undefined, [devicepanel])
  m.ctx.settings.put({ plugins: { devicepanel: { useDevices: true, agentDevices: true, remoteSources: true, ...extra } } } as never, 'owner')
  sources(m.ctx).put(ssh)
  const scripts: string[] = []
  hooks.ssh = async (argv) => {
    const script = argv.at(-1) ?? ''
    scripts.push(script)
    if (script.includes('command -v idb')) return { code: 0, stdout: Buffer.from('no\n'), stderr: '' }
    if (script.includes('brew install')) return { code: 0, stdout: Buffer.alloc(0), stderr: '' }
    return { code: 0, stdout: Buffer.from(JSON.stringify({ devices: {} })), stderr: '' }
  }
  return { ...m, scripts, installs: () => scripts.filter((s) => s.includes('brew install')).length }
}

test('a Bot calling device_list on an SSH source never installs helpers on the remote Mac', async () => {
  const s = setup()
  try {
    const list = deviceTools.find((t) => t.name === 'device_list')!
    await list.run({ source: 's1' }, { ctx: s.ctx } as never)
    await list.run({ source: 's1' }, { ctx: s.ctx } as never)
    assert.equal(s.installs(), 0, 'no brew or pipx')
    assert.equal(s.scripts.some((x) => x.includes('command -v idb')), false, 'not even the probe')
    assert.ok(s.scripts.some((x) => x.includes('simctl')), 'the listing itself still ran')
  } finally { s.cleanup() }
})

test('the owner opening the source in the panel does install the helpers, once', async () => {
  const s = setup()
  try {
    const app = createApp(s.ctx, 'tok')
    assert.equal((await app.request('/api/devicepanel/sims?source=s1', { headers: H })).status, 200)
    assert.equal((await app.request('/api/devicepanel/sims?source=s1', { headers: H })).status, 200)
    assert.equal(s.installs(), 1)
  } finally { s.cleanup() }
})

test('phone input is audited without the typed text, and rate limited per device', async () => {
  const s = setup({ phoneDevices: true })
  try {
    runner.run = async () => Buffer.alloc(0)
    const app = createApp(s.ctx, 'tok')
    const send = (body: unknown) => app.request(`/api/devicepanel/phone/sims/${UDID}/input`, { method: 'POST', headers: H, body: JSON.stringify(body) })
    const first = await send({ t: 'text', text: 'hunter2' })
    assert.notEqual(first.status, 429)
    const rows = s.ctx.audit.list({ kinds: ['device_phone_input'] })
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.data.input, 'text')
    assert.equal(rows[0]!.data.chars, 7)
    assert.ok(!JSON.stringify(rows[0]!.data).includes('hunter2'), 'typed text is not logged')
    let limited = 0
    for (let i = 0; i < PHONE_INPUTS_PER_MINUTE + 5; i++) if ((await send({ t: 'home' })).status === 429) limited++
    assert.ok(limited >= 5, 'over the limit is refused')
    assert.ok(s.ctx.audit.list({ kinds: ['device_phone_input'] }).length <= PHONE_INPUTS_PER_MINUTE, 'a refused call is not driven or logged as input')
  } finally { s.cleanup() }
})
