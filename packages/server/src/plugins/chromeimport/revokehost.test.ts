import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { ChromeCookie, ChromeGrant } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import type { CdpClient } from '../../slots.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import '../boathouse-browser/index.js'
import { relayOf } from '../boathouse-browser/relay.js'
import * as B from '../boathouse-browser/session.js'

// The Bot's browser is the app's tabs (no sandbox). Its cookie jar outlives a session (`persist:bot-<id>`), so the fake jar is shared across sessions.
const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const cookie = (name: string): ChromeCookie => ({ host: '.example.com', name, value: `value-${name}-0123456789`, path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: 2_000_000_000 })
const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0).reverse()) c() })

function setup() {
  const m = makeCtx(new FakeClaude([])); cleanups.push(m.cleanup)
  const jar: { name: string; domain: string; path: string }[] = []
  const log: string[] = []
  const cdp: CdpClient = {
    close() {},
    async send(method, params: any = {}) {
      log.push(method)
      if (method === 'Storage.getCookies') return { cookies: jar.map((c) => ({ ...c })) }
      if (method === 'Storage.setCookies') {
        for (const c of params.cookies) { const i = jar.findIndex((x) => x.name === c.name && x.domain === c.domain && x.path === c.path); if (i >= 0) jar.splice(i, 1); if (!(c.expires !== undefined && c.expires < 100)) jar.push({ name: c.name, domain: c.domain, path: c.path }) }
        return {}
      }
      return {}
    },
  }
  const real = { ...B.launcher }
  B.launcher.launchDesktop = () => ({ desktop: true, cdp, close() {}, onExit() {} })
  cleanups.push(() => { Object.assign(B.launcher, real); B.browsersOf(m.ctx).closeAll() })
  const relay = relayOf(m.ctx)
  let up = true
  relay.connected = () => up
  const app = createApp(m.ctx, 'tok')
  const bot = m.ctx.agents.create({ name: 'Bot' })
  const grants = async () => (await (await app.request(`/api/chromeimport/grants?agentId=${bot.id}`, { headers: H })).json()) as ChromeGrant[]
  const revoke = async () => (await (await app.request(`/api/chromeimport/grants/${(await grants())[0]!.id}`, { method: 'DELETE', headers: H })).json()) as { status: string }
  const shareLogin = () => app.request('/api/chromeimport/web-share', { method: 'POST', headers: H, body: JSON.stringify({ agentId: bot.id, site: 'example.com', cookies: [cookie('sess')] }) })
  return { ...m, jar, log, relay, bot, grants, revoke, shareLogin, relayUp: (v: boolean) => { up = v } }
}

test('revoke with no browser session and the desktop gone: pending, then the next session start clears the cookies before any navigation', async () => {
  const s = setup()
  await B.browsersOf(s.ctx).get(s.ctx, s.bot.id)
  assert.equal((await s.shareLogin()).status, 200)
  assert.equal(s.jar.length, 1)
  B.browsersOf(s.ctx).close(s.bot.id)
  s.relayUp(false)

  assert.deepEqual(await s.revoke(), { status: 'pending' })
  assert.equal((await s.grants())[0]!.status, 'revoking')
  assert.equal(s.jar.length, 1, 'nothing reachable yet')

  s.log.length = 0
  s.relayUp(true)
  await B.browsersOf(s.ctx).get(s.ctx, s.bot.id) // what every tool call awaits before its first navigation
  assert.equal(s.jar.length, 0, 'cookies are gone by the time the session is handed out')
  assert.ok(!s.log.some((m) => /^(Page|Target)\./.test(m)), `no navigation or tab before the revoke: ${s.log.join()}`)
  assert.deepEqual(await s.grants(), [])
  assert.ok(s.ctx.audit.list().some((e) => e.kind === 'chrome_revoke_applied'))
  assert.ok(s.ctx.audit.list().some((e) => e.kind === 'chrome_revoke'))
})

test('revoke with no session but the desktop connected clears the app jar right away', async () => {
  const s = setup()
  await B.browsersOf(s.ctx).get(s.ctx, s.bot.id)
  assert.equal((await s.shareLogin()).status, 200)
  B.browsersOf(s.ctx).close(s.bot.id)
  assert.deepEqual(await s.revoke(), { status: 'removed' })
  assert.equal(s.jar.length, 0)
  assert.deepEqual(await s.grants(), [])
})
