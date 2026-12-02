import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { Device, InstanceInfo } from '@boathouse/protocol'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'

test('routes: instance info, rename, per-machine commands, roles and the client machine recorded from a send', async () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([[{ type: 'text', text: 'hi' } as never]]))
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const h = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
  const call = (method: string, path: string, body?: unknown) => fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) })
  try {
    const hello = (id: string, label: string, platform: 'linux' | 'darwin', home = false, app = false) => ctx.bridge.hello(id, { label, localRoot: '/', supervised: app, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, ...(app ? { app: true as const } : {}) }, platform }, home)
    hello('srv', 'box', 'linux', true)
    hello('mac', 'Mac', 'darwin', false, true)
    // the server's name: host name until the owner sets one
    const before = (await (await call('GET', '/api/instance')).json()) as InstanceInfo
    assert.ok(before.name && before.hostname)
    ctx.settings.put({ instanceName: 'sliger-ubuntu' }, 'owner')
    const info = (await (await call('GET', '/api/instance')).json()) as InstanceInfo
    assert.deepEqual([info.name, info.codeRunsOn], ['sliger-ubuntu', process.platform === 'darwin' ? 'mac' : 'box'])
    assert.equal((await fetch(base + '/api/instance')).status, 401)
    // rename
    assert.equal((await call('PUT', '/api/devices/srv/name', { name: 'sliger-ubuntu' })).status, 200)
    assert.equal((await call('PUT', '/api/devices/nope/name', { name: 'x' })).status, 404)
    // commands: validated, audited, applied to the daemon's ask
    assert.equal((await call('PUT', '/api/devices/srv/commands', { setting: 'bogus' })).status, 400)
    assert.equal((await call('PUT', '/api/devices/srv/commands', { setting: 'never' })).status, 200)
    assert.equal(ctx.bridge.askedLevel('srv'), 'never')
    const list = (await (await call('GET', '/api/devices')).json()) as Device[]
    const srv = list.find((d) => d.id === 'srv')!, mac = list.find((d) => d.id === 'mac')!
    assert.deepEqual([srv.label, srv.commands?.setting, srv.commands?.level, srv.cloud, srv.local], ['sliger-ubuntu', 'never', 'never', true, undefined])
    assert.deepEqual([mac.commands?.setting, mac.cloud, mac.local], ['own', undefined, true]) // a Mac with no pick uses its own setting; it has the app open
    await call('PUT', '/api/devices/srv/commands', { setting: null })
    assert.equal(((await (await call('GET', '/api/devices')).json()) as Device[]).find((d) => d.id === 'srv')!.commands?.setting, 'match')
    // an owner message from this machine's own client (owner token over loopback) is recorded against the server's computer
    const a = ctx.agents.ensureMain()
    assert.equal((await call('POST', '/api/sendPrompt', { agentId: a.id, messageId: 'm1', text: 'hi' })).status, 200)
    assert.equal(ctx.bridge.localMachine(a.id, true)?.machineId, 'srv')
    await ctx.loop.idle(a.id)
  } finally { server.close(); cleanup() }
})
