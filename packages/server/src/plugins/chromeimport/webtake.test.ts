// H2 (audit 1115): /api/chromeimport/web-take and web-share refuse a paired-device token.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChromeCookie } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import type { Browser, CdpClient } from '../../slots.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { PluginManifest } from '../types.js'

const SENT = 'SENTINEL_VALUE'
function setup() {
  const cookies: any[] = []
  const client = (): CdpClient => ({
    close() {},
    async send(method, params: any = {}) {
      if (method === 'Storage.getCookies') return { cookies: cookies.map((c) => ({ ...c })) }
      if (method === 'Storage.setCookies') {
        for (const c of params.cookies) { const i = cookies.findIndex((x) => x.name === c.name && x.domain === c.domain && x.path === c.path); if (i >= 0) cookies.splice(i, 1); if (!(c.expires !== undefined && c.expires < 100)) cookies.push({ ...c }) }
        return {}
      }
      if (method === 'Target.createTarget') return { targetId: 't1' }
      throw new Error(`unexpected ${method}`)
    },
  })
  const browser: Browser = { ensure: async () => 'ready', cdp: async () => client(), onStart: () => () => {} }
  const fake: PluginManifest = { id: 'fakebrowser', name: 'F', icon: 'x', version: '1', description: 'x', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, provides: [{ slot: 'browser', id: 'fakeb', label: 'F', impl: browser }] }
  const phone: PluginManifest = { id: 'fakephone', name: 'P', icon: 'x', version: '1', description: 'x', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true, principal: (_c, t) => (t === 'dev-token' ? { kind: 'device', deviceId: 'phone' } : undefined) }
  const m = makeCtx(new FakeClaude([]), undefined, [fake, phone], { browser: 'fakeb' })
  const app = createApp(m.ctx, 'tok')
  const bot = m.ctx.agents.create({ name: 'Bot' })
  const post = (tok: string, path: string, body: unknown) => app.request(path, { method: 'POST', headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  return { ...m, app, bot, post }
}
const ck = (host: string, name: string): ChromeCookie => ({ host, name, value: `${SENT}-${name}`, path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: 2_000_000_000 })

test('a paired device token must not read a handed-over login with web-take', async () => {
  const s = setup()
  try {
    assert.equal((await s.post('tok', '/api/chromeimport/web-share', { agentId: s.bot.id, site: 'example.com', cookies: [ck('.example.com', 'sess')] })).status, 200, 'owner shares')
    const r = await s.post('dev-token', '/api/chromeimport/web-take', { agentId: s.bot.id, site: 'example.com' })
    const body = await r.text()
    console.log(`device web-take -> HTTP ${r.status}; carries cookie value: ${body.includes(SENT)}`)
    assert.equal(r.status, 403, 'device token must get 403')
  } finally { s.cleanup() }
})

test('a paired device token must not plant cookies into a Bot browser with web-share', async () => {
  const s = setup()
  try {
    const r = await s.post('dev-token', '/api/chromeimport/web-share', { agentId: s.bot.id, site: 'example.com', cookies: [ck('.example.com', 'fixated')] })
    console.log(`device web-share -> HTTP ${r.status}`)
    assert.equal(r.status, 403)
  } finally { s.cleanup() }
})

test('E22: a device may list and revoke logins (lowers autonomy) but not reach origins or import', async () => {
  const s = setup()
  try {
    assert.equal((await s.post('tok', '/api/chromeimport/web-share', { agentId: s.bot.id, site: 'example.com', cookies: [ck('.example.com', 'sess')] })).status, 200)
    const dev = { authorization: 'Bearer dev-token' }
    const all = await s.app.request('/api/chromeimport/grants/all', { headers: dev })
    assert.equal(all.status, 200)
    const id = ((await all.json()) as { id: string }[])[0]!.id
    assert.equal((await s.app.request(`/api/chromeimport/grants?agentId=${s.bot.id}`, { headers: dev })).status, 200)
    assert.equal((await s.app.request('/api/chromeimport/origins', { headers: dev })).status, 403)
    assert.equal((await s.post('dev-token', '/api/chromeimport/import', { agentId: s.bot.id, sites: ['example.com'] })).status, 403)
    const del = await s.app.request(`/api/chromeimport/grants/${id}`, { method: 'DELETE', headers: dev })
    assert.ok(del.status === 200 || del.status === 204, `revoke -> ${del.status}`)
  } finally { s.cleanup() }
})
