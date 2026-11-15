// H2 (audit 1115): a paired-device token (phone / Chrome extension) must not list the owner's real Chrome login sites or import their cookies into a Bot's browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import type { Browser, CdpClient } from '../../slots.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { PluginManifest } from '../types.js'

test('device token is refused by /api/chromeimport/origins and /import (bank site, allowSensitive self-asserted)', async () => {
  const asked: string[][] = []
  const client = (): CdpClient => ({ close() {}, async send(method: string) { if (method === 'Storage.getCookies') return { cookies: [] }; if (method === 'Target.createTarget') return { targetId: 't' }; return {} } }) as never
  const browser: Browser = { ensure: async () => 'ready', cdp: async () => client(), onStart: () => () => {} } as never
  const fakeLogins = () => ({ label: 'fake', origins: async () => ({ machine: 'Mac', profiles: [], origins: ['chase.com', 'mail.google.com'] }), cookies: async (sites: string[]) => (asked.push(sites), { cookies: sites.map((s) => ({ host: '.' + s, name: 'sess', value: 'v', path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: 2e9 })), skipped: {} }) })
  const fake: PluginManifest = { id: 'fakeb', name: 'F', icon: 'x', version: '1', description: 'x', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, provides: [{ slot: 'browser', id: 'fakeb', label: 'F', impl: browser }] } as never
  const phone: PluginManifest = { id: 'fakephone', name: 'P', icon: 'x', version: '1', description: 'x', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true, principal: (_c, t) => (t === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined) }
  const m = makeCtx(new FakeClaude([]), undefined, [fake, phone], { browser: 'fakeb' })
  m.ctx.bridge.hello('m1', { label: 'My Mac', localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, chrome: true }, platform: 'darwin' } as never)
  m.ctx.bridge.request = (async (f: any) => f.type === 'chrome_origins' ? { type: 'chrome', requestId: f.requestId, origins: ['chase.com', 'mail.google.com'], profiles: [] } : (asked.push([...f.origins, 'authorizedBy=' + f.authorizedBy]), { type: 'chrome', requestId: f.requestId, cookies: f.origins.map((s: string) => ({ host: '.' + s, name: 'sess', value: 'v', path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: 2e9 })), skipped: {} })) as never
  try {
    const app = createApp(m.ctx, 'tok')
    const bot = m.ctx.agents.create({ name: 'Bot' })
    const h = { authorization: 'Bearer dev-token', 'content-type': 'application/json' }
    const o = await app.request('/api/chromeimport/origins', { headers: h })
    const i = await app.request('/api/chromeimport/import', { method: 'POST', headers: h, body: JSON.stringify({ agentId: bot.id, sites: ['chase.com'], allowSensitive: ['chase.com'], expiry: '30d' }) })
    console.log('device origins ->', o.status, (await o.text()).slice(0, 120), '| device import ->', i.status, (await i.text()).slice(0, 160), '| daemon asked for', JSON.stringify(asked))
    assert.equal(o.status, 403)
    assert.equal(i.status, 403)
    assert.deepEqual(asked, [])
  } finally { m.cleanup() }
})
