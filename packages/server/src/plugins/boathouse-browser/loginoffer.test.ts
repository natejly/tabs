import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { ChromeCookie, ChromeGrant, RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import type { Browser, CdpClient } from '../../slots.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import boathouseBrowser from './index.js'
import { cardOf, offerFor } from './loginoffer.js'
import { relayOf } from './relay.js'
import * as B from './session.js'
import { browserTool } from './tool.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })

const SECRET = 'SENTINEL_COOKIE_VALUE'
const ck = (host: string, name: string): ChromeCookie => ({ host, name, value: SECRET, path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: 2_000_000_000 })

interface Opts { url?: string; desktop?: boolean; tabCookies?: number; chrome?: boolean; shareFails?: boolean }
function setup(o: Opts = {}) {
  const jar: any[] = []
  const reloaded: string[] = []
  const botCdp = (): CdpClient => ({
    close() {},
    async send(method, params: any = {}) {
      if (method === 'Storage.getCookies') return { cookies: jar.map((c) => ({ ...c })) }
      if (method === 'Storage.setCookies') { for (const c of params.cookies) jar.push({ ...c }); return {} }
      return {}
    },
  })
  const browser: Browser = { ensure: async () => 'ready', cdp: async () => botCdp(), onStart: () => () => {} }
  const fakeb: PluginManifest = { id: 'fakebrowser', name: 'F', icon: 'x', version: '1', description: 'x', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false, provides: [{ slot: 'browser', id: 'fakeb', label: 'F', impl: browser }] }
  const m = makeCtx(new FakeClaude([]), undefined, [fakeb, boathouseBrowser], { browser: 'fakeb' })
  cleanups.push(m.cleanup)
  const ctx = m.ctx
  ctx.bridge.hello('m1', { label: 'My Mac', localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, chrome: true }, platform: 'darwin' })
  const chromeCalls: string[] = []
  ctx.bridge.request = async (frame: RequestFrame): Promise<ResponseFrame> => {
    if (frame.type === 'chrome_origins') { chromeCalls.push('origins'); return { type: 'chrome', requestId: frame.requestId, profiles: [], origins: o.chrome ? [{ site: 'github.com', cookies: 3, lastUsed: 0, hosts: ['.github.com'] }] : [] } }
    if (frame.type === 'chrome_cookies') { chromeCalls.push('cookies'); return { type: 'chrome', requestId: frame.requestId, cookies: frame.origins.map((x) => ck(`.${x}`, 'sess')), skipped: {} } }
    throw new Error('unexpected frame')
  }
  const app = createApp(ctx, 'tok')
  const bot = ctx.agents.create({ name: 'Bot' })
  const sent: { method: string; params?: Record<string, unknown> }[] = []
  const relay = relayOf(ctx)
  relay.connected = () => true
  relay.call = async (agentId, method, params) => {
    sent.push({ method, params })
    if (method === 'Boathouse.ownerLogin') return { cookies: o.tabCookies ?? 0 }
    if (method === 'Boathouse.shareLogin') { // desktop main: its own cookies go to the server's web-share route, values never to the Bot
      if (o.shareFails) throw new Error('The Bot\'s browser did not take the login.')
      const r = await app.request('/api/chromeimport/web-share', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify({ agentId, site: params!.site, cookies: [ck(`.${params!.site}`, 'sess')] }) })
      if (r.status !== 200) throw new Error('share failed')
      return { shared: 1 }
    }
    throw new Error(`unexpected relay call ${method}`)
  }
  const cdp = { async send(method: string, params: any) {
    if (method === 'Target.getTargets') return { targetInfos: [{ targetId: 'tA', type: 'page', url: o.url ?? 'https://github.com/login', title: 'Sign in' }] }
    if (method === 'Target.attachToTarget') return { sessionId: `sid-${params.targetId}` }
    if (method === 'Page.navigate') reloaded.push(params.url)
    if (method === 'Runtime.evaluate') return { result: { value: 'complete' } }
    return {}
  } } as any
  const s: B.Session = { agentId: bot.id, l: { desktop: o.desktop ?? true, close() {}, onExit() {}, cdp } as any, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now(), current: 'tA' }
  B.browsersOf(ctx).sessions.set(bot.id, s)
  const grants = () => ctx.store<ChromeGrant>('chromeimport_grants').list(bot.id)
  const itemId = `boathouse-browser-handoff:${bot.id}`
  const handoff = () => browserTool.run({ action: 'handoff', reason: 'login' }, { ctx, t: { agent: { id: bot.id } }, turn: {} as any, signal: new AbortController().signal, attach() {} } as any) as Promise<string>
  const click = (id: string) => boathouseBrowser.inbox!.act!(ctx, ctx.inbox.get(itemId)!, { id, label: id })
  return { ctx, app, bot, s, sent, reloaded, grants, chromeCalls, itemId, handoff, click, jar }
}
const ids = (x: { actions?: { id: string }[] } | undefined) => x?.actions?.map((a) => a.id)

test('offer decision: a login in the Browser tab, else in Chrome, else nothing', async () => {
  let t = setup({ tabCookies: 4 })
  assert.deepEqual(await offerFor(t.ctx, t.s, t.bot.id, 'https://accounts.github.com/login'), { site: 'github.com', from: 'tab' }, 'the registrable domain, tab first')
  assert.deepEqual(t.sent[0]!.params, { site: 'github.com' })
  t = setup({ chrome: true })
  assert.deepEqual(await offerFor(t.ctx, t.s, t.bot.id, 'https://github.com/login'), { site: 'github.com', from: 'chrome' })
  t = setup()
  assert.equal(await offerFor(t.ctx, t.s, t.bot.id, 'https://github.com/login'), undefined)
})

test('offer decision: no offer for a sensitive site, an already-shared site or a headless browser, and nobody is even asked', async () => {
  const sensitive = setup({ tabCookies: 4, chrome: true })
  assert.equal(await offerFor(sensitive.ctx, sensitive.s, sensitive.bot.id, 'https://www.paypal.com/signin'), undefined)
  assert.equal(await offerFor(sensitive.ctx, sensitive.s, sensitive.bot.id, 'https://mybank.example/login'), undefined, 'a name that looks financial')
  assert.equal(sensitive.sent.length + sensitive.chromeCalls.length, 0)

  const granted = setup({ tabCookies: 4, chrome: true })
  granted.ctx.store<ChromeGrant>('chromeimport_grants').put({ id: 'g1', agentId: granted.bot.id, site: 'github.com', importedAt: Date.now(), cookieCount: 2, status: 'active', machine: 'x', expiresAt: Date.now() + 1e6, source: 'web-tab' })
  assert.equal(await offerFor(granted.ctx, granted.s, granted.bot.id, 'https://github.com/login'), undefined)
  assert.equal(granted.sent.length + granted.chromeCalls.length, 0)

  const lapsed = setup({ tabCookies: 4 })
  lapsed.ctx.store<ChromeGrant>('chromeimport_grants').put({ id: 'g2', agentId: lapsed.bot.id, site: 'github.com', importedAt: 1, cookieCount: 2, status: 'active', machine: 'x', expiresAt: 5, source: 'web-tab' })
  assert.deepEqual(await offerFor(lapsed.ctx, lapsed.s, lapsed.bot.id, 'https://github.com/login'), { site: 'github.com', from: 'tab' }, 'an expired grant is no grant')

  const headless = setup({ tabCookies: 4, chrome: true, desktop: false })
  assert.equal(await offerFor(headless.ctx, headless.s, headless.bot.id, 'https://github.com/login'), undefined)
  assert.equal(headless.sent.length + headless.chromeCalls.length, 0)
})

test('card actions: the offer is the primary button and owner-only; without one the card is exactly today\'s', () => {
  const withOffer = cardOf('github.com', { site: 'github.com', from: 'tab' })
  assert.deepEqual(withOffer.actions.map((a) => [a.id, a.label, a.style ?? null, a.ownerOnly ?? false]), [['login', 'Use my github.com login', 'primary', true], ['done', "I'm done", null, false], ['skip', 'Skip', null, false]])
  assert.match(withOffer.summary, /signed in to github\.com in your Tabs browser/)
  assert.match(cardOf('github.com', { site: 'github.com', from: 'chrome' }).summary, /in Chrome/)
  const today = cardOf('github.com')
  assert.deepEqual(today.actions, [{ id: 'done', label: "I'm done", style: 'primary' }, { id: 'skip', label: 'Skip' }])
  assert.equal(today.summary, 'Finish it in the browser window on github.com, then press "I\'m done".')
  assert.match(cardOf('github.com', undefined, 'It broke.').summary, /^It broke\. Finish it/)
})

test('click path (Browser tab): shares through the web-share route, records a web-tab grant, audits, reloads the tab and resolves the handoff', async () => {
  const t = setup({ tabCookies: 4 })
  const run = t.handoff()
  await waitFor(() => !!t.ctx.inbox.get(t.itemId))
  assert.deepEqual(ids(t.ctx.inbox.get(t.itemId)), ['login', 'done', 'skip'])
  await t.click('login')
  assert.equal(await run, 'The owner shared their github.com login. Call read_page before you act.')
  const g = t.grants()
  assert.equal(g.length, 1)
  assert.equal(g[0]!.site, 'github.com'); assert.equal(g[0]!.source, 'web-tab'); assert.equal(g[0]!.status, 'active'); assert.ok(g[0]!.expiresAt! > Date.now())
  assert.deepEqual(t.sent.map((x) => x.method).filter((m) => m !== 'Boathouse.notes'), ['Boathouse.ownerLogin', 'Boathouse.shareLogin']) // every browser action also asks what happened outside it (Boathouse.notes)
  assert.deepEqual(t.reloaded, ['https://github.com/login'], 'the Bot\'s tab loads its page again')
  const log = t.ctx.audit.list().filter((e) => e.kind === 'browser_login_offer')
  assert.deepEqual(log.map((e) => e.data), [{ agentId: t.bot.id, site: 'github.com', from: 'tab', outcome: 'shared' }])
  assert.equal(JSON.stringify(t.ctx.audit.list()).includes(SECRET), false, 'no cookie value reaches the audit')
  assert.equal(t.ctx.inbox.get(t.itemId), undefined, 'the card closes')
  assert.equal(t.ctx.audit.list().some((e) => e.kind === 'chrome_web_share'), true, 'the existing share path ran')
})

test('click path (Chrome): the one-site Chrome import runs, records a chrome grant and resolves the handoff', async () => {
  const t = setup({ chrome: true })
  const run = t.handoff()
  await waitFor(() => !!t.ctx.inbox.get(t.itemId))
  assert.match(t.ctx.inbox.get(t.itemId)!.summary, /in Chrome/)
  await t.click('login')
  assert.equal(await run, 'The owner shared their github.com login. Call read_page before you act.')
  const g = t.grants()
  assert.deepEqual(g.map((x) => [x.site, x.source, x.status]), [['github.com', 'chrome', 'active']])
  assert.deepEqual(t.chromeCalls, ['origins', 'cookies'])
  assert.equal(t.ctx.audit.list().some((e) => e.kind === 'chrome_import'), true)
  assert.equal(t.jar.some((c) => c.name === 'sess'), true, "the cookie landed in the Bot's browser")
})

test('a failed share says why on the card, withdraws the button, keeps the handoff waiting, and "I\'m done" still works', async () => {
  const t = setup({ tabCookies: 4, shareFails: true })
  const run = t.handoff()
  await waitFor(() => !!t.ctx.inbox.get(t.itemId))
  await assert.rejects(t.click('login'), /not shared/)
  const card = t.ctx.inbox.get(t.itemId)!
  assert.deepEqual(ids(card), ['done', 'skip'])
  assert.match(card.summary, /Your login for github\.com was not shared\. .*did not take the login/)
  assert.match(card.summary, /Finish it in the browser window on github\.com/)
  assert.equal(t.grants().length, 0)
  await assert.rejects(t.click('login'), /no longer open/) // no second share: the handoff still waits but the offer is gone
  await t.click('done')
  assert.match(await run, /^The owner handed the browser back\. Their note: I'm done\. Call read_page/)
})

test('no login: the card and the result are exactly today\'s', async () => {
  const t = setup()
  const run = t.handoff()
  await waitFor(() => !!t.ctx.inbox.get(t.itemId))
  const card = t.ctx.inbox.get(t.itemId)!
  assert.deepEqual(card.actions, [{ id: 'done', label: "I'm done", style: 'primary' }, { id: 'skip', label: 'Skip' }])
  assert.equal(card.summary, 'Finish it in the browser window on github.com, then press "I\'m done".')
  await t.click('done')
  assert.match(await run, /^The owner handed the browser back\./)
  assert.equal(t.sent.filter((x) => x.method === 'Boathouse.shareLogin').length, 0)
})

test('a handoff for a captcha or 2FA never looks for a login', async () => {
  const t = setup({ tabCookies: 4, chrome: true })
  const run = browserTool.run({ action: 'handoff', reason: 'captcha' }, { ctx: t.ctx, t: { agent: { id: t.bot.id } }, turn: {} as any, signal: new AbortController().signal, attach() {} } as any) as Promise<string>
  await waitFor(() => !!t.ctx.inbox.get(t.itemId))
  assert.deepEqual(ids(t.ctx.inbox.get(t.itemId)), ['done', 'skip'])
  assert.equal(t.sent.length + t.chromeCalls.length, 0)
  await t.click('done'); await run
})
