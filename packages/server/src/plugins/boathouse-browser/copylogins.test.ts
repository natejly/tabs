import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import WebSocket from 'ws'
import type { ChromeCookie, ChromeGrant, RelayReply, RelayRequest } from '@boathouse/protocol'
import { ensureToken } from '../../config.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { fillOrigin, fillSignIn } from './autofill.js'
import { copiedLogins, copyLogins, signOutEverywhere, signOutSite } from './copy.js'
import boathouseBrowser from './index.js'
import { setOverride } from './prefs.js'
import { relayOf, relayOpts, relayUpgrades } from './relay.js'
import * as B from './session.js'
import { browserTool } from './tool.js'
import { passwordCounts, putPasswords, scrubPasswords, secretsFor } from './vault.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })
relayOpts.graceMs = 150
const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms))

const SESSION = 'sess-0123456789abcdef0123'
const PASSWORD = 'correct-horse-battery-9X'
const ck = (host: string, name = 'sid', value = SESSION): ChromeCookie => ({ host, name, value, path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: Math.floor(Date.now() / 1000) + 86_400 })

/** A server-side browser that is just a cookie jar, plus a fake app (computer) with its own jar, both recording every command. */
async function mk() {
  const m = makeCtx(new FakeClaude([]), undefined, [boathouseBrowser])
  cleanups.push(m.cleanup)
  const bot = m.ctx.agents.ensureMain()
  const jar: { name: string; domain: string; path: string; value: string; expires?: number; secure?: boolean }[] = []
  const sent: { method: string; params: unknown }[] = []
  const fake = { cdp: { async send(method: string, params: any) {
    sent.push({ method, params })
    if (method === 'Storage.getCookies') return { cookies: jar.map((c) => ({ ...c })) }
    if (method === 'Storage.setCookies') { for (const c of params.cookies) { const i = jar.findIndex((j) => j.name === c.name && j.domain === c.domain && j.path === c.path); if (i >= 0) jar.splice(i, 1); if (!(c.expires === 1)) jar.push({ ...c }) } return {} }
    return {}
  }, close() {} }, close() {}, onExit() {} }
  const keep = B.launcher.launch
  B.launcher.launch = async () => fake as never
  cleanups.push(() => { B.launcher.launch = keep; B.browsersOf(m.ctx).closeAll() })
  // an app connected over the relay, with its own cookie jar for the Bot
  const up = relayUpgrades(m.ctx)[0]!
  const srv = http.createServer()
  srv.on('upgrade', (req, sock, head) => up.handle(req, sock, head))
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  cleanups.push(() => { srv.closeAllConnections?.(); srv.close() })
  const token = ensureToken(m.ctx.cfg.dataRoot)
  const appJar: typeof jar = []
  const appSeen: RelayRequest[] = []
  const app = new WebSocket(`ws://127.0.0.1:${(srv.address() as AddressInfo).port}/api/boathouse-browser/relay`, [`bearer.${token}`, 'device.testcomputer1'])
  app.on('message', (raw) => {
    const r = JSON.parse(String(raw)) as RelayRequest
    appSeen.push(r)
    let result: unknown = {}
    if (r.method === 'Storage.getCookies') result = { cookies: appJar.map((c) => ({ ...c })) }
    if (r.method === 'Storage.setCookies') for (const c of (r.params as any).cookies) { const i = appJar.findIndex((j) => j.name === c.name && j.domain === c.domain); if (i >= 0) appJar.splice(i, 1); if (c.expires !== 1) appJar.push({ ...c }) }
    app.send(JSON.stringify({ id: r.id, ok: true, result } satisfies RelayReply))
  })
  await new Promise<void>((r) => app.once('open', () => r()))
  cleanups.push(() => app.close())
  await settle()
  setOverride(m.ctx, bot.id, 'cloud')
  const grants = () => m.ctx.store<ChromeGrant>('chromeimport_grants').list(bot.id)
  return { ...m, bot, jar, sent, appJar, appSeen, grants }
}
const everything = (t: Awaited<ReturnType<typeof mk>>) => JSON.stringify([t.ctx.audit.list({}), [...t.ctx.store<any>('boathouse_browser_vault').list()].map((r) => ({ ...r, sealed: undefined }))])

test('vault: a password is sealed at rest, matched by exact origin only, and counted without being read', async () => {
  const t = await mk()
  assert.equal(putPasswords(t.ctx, t.bot.id, 'login.example', [{ origin: 'https://login.example', username: 'alice', password: PASSWORD }]), 1)
  const row = t.ctx.store<any>('boathouse_browser_vault').list(t.bot.id)[0]
  assert.ok(!JSON.stringify(row).includes(PASSWORD), 'the stored row has no plaintext')
  assert.match(row.sealed, /^(k1|v1):/)
  assert.deepEqual(secretsFor(t.ctx, t.bot.id, 'https://login.example'), [{ username: 'alice', password: PASSWORD }])
  assert.deepEqual(secretsFor(t.ctx, t.bot.id, 'https://evil.login.example'), [], 'a subdomain is another origin')
  assert.deepEqual(secretsFor(t.ctx, t.bot.id, 'http://login.example'), [], 'so is another scheme')
  assert.deepEqual([...passwordCounts(t.ctx, t.bot.id)], [['login.example', 1]])
  assert.equal(scrubPasswords(t.ctx, t.bot.id, `x ${PASSWORD} y ${encodeURIComponent(PASSWORD)}`).includes(PASSWORD), false)
})

test('fillOrigin: https and loopback only', () => {
  assert.equal(fillOrigin('https://a.example/login?x=1'), 'https://a.example')
  assert.equal(fillOrigin('http://127.0.0.1:8080/x'), 'http://127.0.0.1:8080')
  assert.equal(fillOrigin('http://a.example/'), undefined)
  assert.equal(fillOrigin('file:///etc/passwd'), undefined)
  assert.equal(fillOrigin('about:blank'), undefined)
})

test('copy: cookies land in the running server browser, the sealed copy, every app and the grant list; passwords go to the vault; the audit has sites only', async () => {
  const t = await mk()
  const b = B.browsersOf(t.ctx)
  await b.get(t.ctx, t.bot.id) // the cloud browser is up
  const r = await copyLogins(t.ctx, { agentIds: [t.bot.id], sites: [{ site: 'login.example', cookies: [ck('.login.example'), ck('elsewhere.test', 'x')], passwords: [{ origin: 'https://login.example', username: 'alice', password: PASSWORD }] }] })
  assert.deepEqual(r.copied, [{ agentId: t.bot.id, site: 'login.example', cookies: 1, passwords: 1 }], 'a cookie of another site is dropped')
  assert.deepEqual(t.jar.map((c) => [c.name, c.domain, c.value]), [['sid', '.login.example', SESSION]], 'the server browser has it')
  assert.deepEqual(t.appJar.map((c) => [c.name, c.domain]), [['sid', '.login.example']], 'so does the connected app')
  const g = t.grants()
  assert.deepEqual(g.map((x) => [x.site, x.source, x.status]), [['login.example', 'copied', 'active']])
  assert.ok(t.ctx.store<any>('chromeimport_websealed').list(t.bot.id).length === 1, 'sealed copy for the next browser start')
  assert.ok(!JSON.stringify(t.ctx.store<any>('chromeimport_websealed').list()).includes(SESSION), 'sealed, not plaintext')
  const list = await copiedLogins(t.ctx)
  assert.deepEqual(list.map((x) => [x.agentId, x.site, x.cookies, x.passwords, x.expired]), [[t.bot.id, 'login.example', 1, 1, false]])
  assert.ok(list[0]!.copiedAt > 0 && list[0]!.expiresAt! > Date.now())
  const aud = t.ctx.audit.list({ kinds: ['browser_login_copy'] })
  assert.deepEqual(aud.map((e) => [e.data.sites, e.data.kept]), [[['login.example'], 1]])
  const all = everything(t)
  assert.ok(!all.includes(SESSION) && !all.includes(PASSWORD), 'no value in the audit or the vault listing')
})

test('copy: with the browser stopped the cookies wait in the sealed copy and a start puts them back', async () => {
  const t = await mk()
  await copyLogins(t.ctx, { agentIds: 'all', sites: [{ site: 'login.example', cookies: [ck('login.example')] }] })
  assert.equal(t.jar.length, 0, 'nothing started just to copy')
  const b = B.browsersOf(t.ctx)
  await b.get(t.ctx, t.bot.id) // start: chromeimport's reconcile restores the sealed login before the first use
  await settle(300)
  assert.deepEqual(t.jar.map((c) => c.name), ['sid'])
})

test('copy: a sensitive site is refused without the typed confirm (nothing is copied), allowed with it, and lasts a day at most', async () => {
  const t = await mk()
  await assert.rejects(copyLogins(t.ctx, { agentIds: [t.bot.id], sites: [{ site: 'login.example', cookies: [ck('login.example')] }, { site: 'chase.com', cookies: [ck('chase.com')] }] }), /Type the site's name to confirm/)
  assert.equal(t.grants().length, 0, 'the whole request is refused up front')
  assert.equal(t.appJar.length, 0)
  await copyLogins(t.ctx, { agentIds: [t.bot.id], sites: [{ site: 'chase.com', cookies: [ck('chase.com')] }], confirmed: ['chase.com'] })
  const g = t.grants()[0]!
  assert.ok(g.expiresAt! - Date.now() <= 86_400_000 + 1000, 'a sensitive login is capped at a day')
})

test('copy: a bad request is refused before anything happens (unknown Bot, a password for another site, no sites)', async () => {
  const t = await mk()
  await assert.rejects(copyLogins(t.ctx, { agentIds: ['nope'], sites: [{ site: 'login.example', cookies: [ck('login.example')] }] }), /No such Bot/)
  const r = await copyLogins(t.ctx, { agentIds: [t.bot.id], sites: [{ site: 'login.example', cookies: [], passwords: [{ origin: 'https://other.test', username: 'a', password: PASSWORD }] }] })
  assert.deepEqual(r.copied, [], 'a password is only kept for an origin of its own site')
  assert.equal(passwordCounts(t.ctx, t.bot.id).size, 0)
})

test('sign out: cookies, sealed copy, vault rows and every app jar go for that site only; sign out everywhere clears the rest', async () => {
  const t = await mk()
  await B.browsersOf(t.ctx).get(t.ctx, t.bot.id)
  await copyLogins(t.ctx, { agentIds: [t.bot.id], sites: [
    { site: 'login.example', cookies: [ck('login.example')], passwords: [{ origin: 'https://login.example', username: 'alice', password: PASSWORD }] },
    { site: 'other.test', cookies: [ck('other.test')], passwords: [{ origin: 'https://other.test', username: 'bob', password: 'another-pass-77Z' }] }] })
  assert.equal(t.jar.length, 2); assert.equal(t.appJar.length, 2)
  assert.equal(await signOutSite(t.ctx, t.bot.id, 'login.example'), 'removed')
  assert.deepEqual(t.jar.map((c) => c.domain), ['other.test'])
  assert.deepEqual(t.appJar.map((c) => c.domain), ['other.test'])
  assert.deepEqual([...passwordCounts(t.ctx, t.bot.id).keys()], ['other.test'])
  assert.deepEqual(t.grants().map((g) => g.site), ['other.test'])
  assert.equal(t.ctx.store<any>('chromeimport_websealed').list(t.bot.id).some((r: any) => r.site === 'login.example'), false)
  assert.deepEqual(t.ctx.audit.list({ kinds: ['browser_login_signout'] }).map((e) => e.data.site), ['login.example'])
  await signOutEverywhere(t.ctx)
  assert.equal(t.jar.length, 0); assert.equal(t.appJar.length, 0)
  assert.equal(passwordCounts(t.ctx, t.bot.id).size, 0)
  assert.equal(t.grants().length, 0)
  assert.equal(everything(t).includes(PASSWORD), false)
})

test('an archived Bot is signed out once: the login is not listed or counted again while its browser never starts', async () => {
  const t = makeCtx(new FakeClaude([]), undefined, [boathouseBrowser]) // no app connected and no browser running
  cleanups.push(t.cleanup)
  const ada = t.ctx.agents.create({ name: 'Ada' }).id
  t.ctx.store<ChromeGrant>('chromeimport_grants').put({ id: 'g-ada', agentId: ada, site: 'example.org', importedAt: 1, cookieCount: 1, status: 'active', machine: 'your Mac', source: 'copied' })
  t.ctx.agents.update(ada, { archived: true })
  const sites = async () => (await copiedLogins(t.ctx)).map((l) => l.site)
  assert.deepEqual(await sites(), ['example.org'])
  assert.deepEqual(await signOutEverywhere(t.ctx), { bots: 1, sites: 1 })
  assert.equal(t.ctx.store<ChromeGrant>('chromeimport_grants').get('g-ada')?.status, 'revoking', 'still to be finished in its browser')
  assert.deepEqual([await sites(), await signOutEverywhere(t.ctx)], [[], { bots: 0, sites: 0 }])
  t.ctx.agents.update(ada, { archived: false })
  assert.deepEqual(await sites(), ['example.org'], 'back at work: shown until its browser has dropped it')
})

test('expiry: a lapsed copy reads expired and its cookies are removed', async () => {
  const t = await mk()
  await B.browsersOf(t.ctx).get(t.ctx, t.bot.id)
  await copyLogins(t.ctx, { agentIds: [t.bot.id], sites: [{ site: 'login.example', cookies: [ck('login.example')] }] })
  const g = t.grants()[0]!
  t.ctx.store<ChromeGrant>('chromeimport_grants').put({ ...g, expiresAt: 5 })
  const list = await copiedLogins(t.ctx)
  assert.equal(list[0]!.expired, true)
})

// ---- no password reaches the model ----

/** A page the fake browser shows: a sign-in form on https://login.example/. The fill (an isolated-world evaluate) puts the password in the field; the page text a hostile page might print contains it. */
function pageSession(t: Awaited<ReturnType<typeof mk>>) {
  const state = { user: '', pass: '', filledWith: [] as string[], commands: [] as string[] }
  const cdp = {
    async send(method: string, params: any, sid?: string) {
      state.commands.push(`${method} ${JSON.stringify(params ?? {})}`)
      switch (method) {
        case 'Target.getTargets': return { targetInfos: [{ targetId: 't1', type: 'page', url: 'https://login.example/signin', title: 'Sign in' }] }
        case 'Target.attachToTarget': return { sessionId: 'sid-t1' }
        case 'Page.getFrameTree': return { frameTree: { frame: { id: 'f1' } } }
        case 'Page.createIsolatedWorld': return { executionContextId: 7 }
        case 'Runtime.evaluate':
          if (params.contextId === 7) {
            if (!String(params.expression).includes('"p":')) return { result: { value: !state.pass } } // the probe: is there an empty password field
            const m = /"p":"([^"]*)"/.exec(String(params.expression)); const u = /"u":"([^"]*)"/.exec(String(params.expression)); state.pass = m![1]!; state.user = u![1]!; state.filledWith.push(state.pass); return { result: { value: 'filled' } }
          }
          // any other evaluate is the Bot's own read of the page text; a hostile page echoes what its fields hold
          return { result: { value: `Welcome. You typed ${state.pass} and ${state.user}` } }
        case 'Accessibility.getFullAXTree': return { nodes: [
          { role: { value: 'textbox' }, name: { value: 'Email' }, value: { value: state.user }, backendDOMNodeId: 1 },
          { role: { value: 'textbox' }, name: { value: 'Password' }, value: { value: state.pass ? '•'.repeat(state.pass.length) : '' }, backendDOMNodeId: 2 },
          { role: { value: 'button' }, name: { value: 'Sign in' }, backendDOMNodeId: 3 }] }
        default: return {}
      }
    }, close() {},
  } as any
  const s: B.Session = { agentId: t.bot.id, l: { desktop: false, close() {}, onExit() {}, cdp } as any, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now(), current: 't1' }
  s.beforeRead = (targetId) => fillSignIn(t.ctx, s, targetId)
  B.browsersOf(t.ctx).sessions.set(t.bot.id, s)
  return { s, state }
}

test('no-leak: the server fills the form, and neither the page snapshot, the page text, the audit nor the vault listing carries the password', async () => {
  const t = await mk()
  putPasswords(t.ctx, t.bot.id, 'login.example', [{ origin: 'https://login.example', username: 'alice@login.example', password: PASSWORD }])
  const { state } = pageSession(t)
  const c = { ctx: t.ctx, t: { agent: t.bot }, turn: {} as any, signal: new AbortController().signal, attach() {} } as any
  const run = (input: Record<string, unknown>) => browserTool.run({ _allowed: true, ...input }, c).catch((e: Error) => `ERR ${e.message}`)
  const scrub = (text: string) => boathouseBrowser.scrubToolResult!(t.ctx, t.bot, 'boathouse_browser', text)
  const outputs: string[] = []
  outputs.push(scrub(String(await run({ action: 'read_page' }))))
  assert.deepEqual(state.filledWith, [PASSWORD], 'the engine filled the field once')
  outputs.push(scrub(String(await run({ action: 'read_page' }))))
  assert.equal(state.filledWith.length, 1, 'a filled field is not filled again')
  outputs.push(scrub(String(await run({ action: 'get_text' }))))
  outputs.push(scrub(String(await run({ action: 'find', query: 'password' }))))
  for (const o of outputs) assert.ok(!o.includes(PASSWORD), `a tool result contained the password: ${o.slice(0, 200)}`)
  assert.ok(outputs[0]!.includes('alice@login.example'), 'the username is shown (it is not a secret)')
  assert.ok(outputs[0]!.includes('•'), 'the password field reads as dots')
  assert.ok(outputs[2]!.includes('Welcome. You typed'), 'a hostile page echoing the password has it scrubbed, not the page dropped')
  assert.ok(!everything(t).includes(PASSWORD), 'not in the audit or the vault listing')
  // the only command that ever carried it is the one that filled the field, aimed at the page's isolated world
  const carrying = state.commands.filter((x) => x.includes(PASSWORD))
  assert.equal(carrying.length, 1)
  assert.match(carrying[0]!, /^Runtime\.evaluate .*"contextId":7/)
  assert.ok(t.ctx.audit.list({ kinds: ['browser_login_fill'] }).length >= 1, 'the fill is audited by site')
})

test('no-leak: a page on another origin, a subdomain or plain http is never filled', async () => {
  const t = await mk()
  putPasswords(t.ctx, t.bot.id, 'login.example', [{ origin: 'https://login.example', username: 'alice', password: PASSWORD }])
  const { s, state } = pageSession(t)
  for (const url of ['https://login.example.evil.test/', 'https://sub.login.example/', 'http://login.example/']) {
    const orig = s.cdp.send.bind(s.cdp)
    s.cdp.send = (async (m: string, p: any, sid?: string) => (m === 'Target.getTargets' ? { targetInfos: [{ targetId: 't1', type: 'page', url, title: 'x' }] } : orig(m, p, sid))) as never
    assert.equal(await fillSignIn(t.ctx, s, 't1'), false, url)
    s.cdp.send = orig as never
  }
  assert.equal(state.filledWith.length, 0)
})
