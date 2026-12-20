import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { ChromeCookie, ChromeGrant, RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { createApp } from '../../http.js'
import type { Browser, CdpClient } from '../../slots.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import boathouseBrowser from './index.js'
import { askId, proactiveOffer, shareable, signInUrl } from './loginask.js'
import { relayOf } from './relay.js'
import * as B from './session.js'
import { browserTool } from './tool.js'

const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })

const SECRET = 'SENTINEL_COOKIE_VALUE'
const ck = (host: string, name: string): ChromeCookie => ({ host, name, value: SECRET, path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: 2_000_000_000 })

interface Opts { tabSites?: { site: string; cookies: number }[]; url?: string; desktop?: boolean; tabCookies?: number; chrome?: boolean; shareFails?: boolean }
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
    if (method === 'Boathouse.ownerLogins') return { sites: o.tabSites ?? [] }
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
  const request = (site = 'github.com', why = 'to open your pull requests') => browserTool.run({ action: 'request_login', site, why }, { ctx, t: { agent: { id: bot.id } }, turn: {} as any, signal: new AbortController().signal, attach() {} } as any) as Promise<string>
  const handoff = () => browserTool.run({ action: 'handoff', reason: 'login' }, { ctx, t: { agent: { id: bot.id } }, turn: {} as any, signal: new AbortController().signal, attach() {} } as any) as Promise<string>
  const click = (id: string) => boathouseBrowser.inbox!.act!(ctx, ctx.inbox.get(itemId)!, { id, label: id })
  const ask = askId(bot.id, 'github.com')
  const press = (id: string, item = ask) => boathouseBrowser.inbox!.act!(ctx, ctx.inbox.get(item)!, { id, label: id })
  const api = (m: string, p: string, body?: unknown) => app.request(p, { method: m, headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  return { ctx, app, bot, s, sent, reloaded, grants, chromeCalls, itemId, handoff, click, jar, request, ask, press, api }
}
const ids = (x: { actions?: { id: string }[] } | undefined) => x?.actions?.map((a) => a.id)
const logs = (t: ReturnType<typeof setup>) => t.ctx.audit.list().filter((e) => e.kind === 'browser_login_offer').map((e) => e.data)
const noSecret = (t: ReturnType<typeof setup>) => assert.equal(JSON.stringify(t.ctx.audit.list()).includes(SECRET) || JSON.stringify(t.ctx.inbox.list()).includes(SECRET), false, 'no cookie value in the audit or any card')

test('request_login: the card names the Bot, site and reason, has the three buttons, and Use my login shares and tells the Bot', async () => {
  const t = setup({ tabCookies: 4, url: 'https://github.com/' })
  const run = t.request()
  await waitFor(() => !!t.ctx.inbox.get(t.ask))
  const card = t.ctx.inbox.get(t.ask)!
  assert.deepEqual(card.actions!.map((a) => [a.id, a.label, a.ownerOnly ?? false]), [['use', 'Use my login', true], ['always', 'Always for this site', true], ['later', 'Not now', false]])
  assert.match(card.title, /Bot wants your github\.com login/)
  assert.match(card.summary, /Bot wants to use your github\.com login: to open your pull requests/)
  assert.match(card.summary, /in your Tabs browser/)
  await t.press('use')
  assert.match(await run, /^The owner shared their github\.com login\. Call read_page/)
  assert.deepEqual(t.grants().map((g) => [g.site, g.source, g.status]), [['github.com', 'web-tab', 'active']])
  assert.equal(await t.ctx.plugins.call('chromeimport', 'isAlways', t.bot.id, 'github.com'), false)
  assert.deepEqual(logs(t), [{ agentId: t.bot.id, site: 'github.com', from: 'tab', outcome: 'shared', always: false, via: 'request' }])
  assert.equal(t.ctx.inbox.get(t.ask), undefined, 'the card closes')
  noSecret(t)
})

test('request_login: from Chrome when the Tabs browser has nothing; Always shares now and the next request needs no card', async () => {
  const t = setup({ chrome: true })
  const first = t.request()
  await waitFor(() => !!t.ctx.inbox.get(t.ask))
  assert.match(t.ctx.inbox.get(t.ask)!.summary, /in Chrome/)
  await t.press('always')
  assert.match(await first, /set it to always share/)
  assert.deepEqual(t.grants().map((g) => [g.site, g.source]), [['github.com', 'chrome']])
  assert.equal(await t.ctx.plugins.call('chromeimport', 'isAlways', t.bot.id, 'github.com'), true)
  // the grant lapses; the Bot asks again: no card, shared straight away
  const g = t.grants()[0]!; t.ctx.store<ChromeGrant>('chromeimport_grants').put({ ...g, expiresAt: 5 })
  assert.equal(t.grants()[0]!.expiresAt, 5)
  const again = await t.request()
  assert.match(again, /always share, so their github\.com login was shared/)
  assert.equal(t.ctx.inbox.get(t.ask), undefined, 'no card was posted')
  assert.deepEqual(logs(t).map((d: any) => [d.outcome, d.always, d.auto ?? false]).sort(), [['shared', true, false], ['shared', true, true]])
  // already signed in: told so, nothing runs
  const calls = t.chromeCalls.length
  assert.match(await t.request(), /already signed in on github\.com/)
  assert.equal(t.chromeCalls.length, calls)
  noSecret(t)
})

test('request_login: Not now, a failed share, no login anywhere and a hidden browser each come back as a plain answer', async () => {
  let t = setup({ tabCookies: 2 })
  let run = t.request()
  await waitFor(() => !!t.ctx.inbox.get(t.ask))
  await t.press('later')
  assert.match(await run, /chose not to share their github\.com login/)
  assert.equal(t.grants().length, 0)
  assert.deepEqual(logs(t), [{ agentId: t.bot.id, site: 'github.com', from: 'tab', outcome: 'declined', always: false, via: 'request' }])

  t = setup({ tabCookies: 2, shareFails: true })
  run = t.request()
  await waitFor(() => !!t.ctx.inbox.get(t.ask))
  await assert.rejects(t.press('use'), /was not shared/)
  assert.match(await run, /Your login for github\.com was not shared\..*did not take the login.*handoff/)
  assert.equal(t.ctx.inbox.get(t.ask), undefined)
  assert.equal(logs(t)[0] && (logs(t)[0] as any).outcome, 'failed')

  t = setup()
  assert.match(await t.request(), /no github\.com login to share.*handoff/)
  assert.equal(t.ctx.inbox.get(t.ask), undefined, 'no card when there is nothing to share')
  t = setup({ tabCookies: 3, desktop: false })
  assert.match(await t.request(), /no github\.com login to share/)
  assert.match(await setup().request('not a site'), /Name the website/)
})

test('request_login: a sensitive site is refused with an explaining note, nobody is asked, and nothing is shared', async () => {
  const t = setup({ tabCookies: 4, chrome: true })
  const out = await t.request('https://www.paypal.com/signin', 'to pay')
  assert.match(out, /paypal\.com can move money or reset other accounts.*never shared/)
  assert.equal(t.sent.filter((c) => c.method !== 'Boathouse.notes').length + t.chromeCalls.length, 0)
  const note = t.ctx.inbox.get(`${t.ask.replace('github.com', 'paypal.com')}:refused`)
  assert.ok(note); assert.equal(note!.actionable, false); assert.match(note!.summary, /never shared with a Bot/)
  assert.equal((await t.request('mybank.example')).includes('never shared'), true)
  assert.equal(t.grants().length, 0)
  assert.equal(logs(t)[0] && (logs(t)[0] as any).outcome, 'refused')
})

test('request_login: a second ask for the same site joins the open card; a stale click finds nothing', async () => {
  const t = setup({ tabCookies: 2 })
  const a = t.request(), b = t.request('github.com', 'again')
  await waitFor(() => !!t.ctx.inbox.get(t.ask))
  await t.press('use')
  const [x, y] = await Promise.all([a, b])
  assert.equal(x, y)
  assert.equal(t.sent.filter((c) => c.method === 'Boathouse.shareLogin').length, 1)
  await assert.rejects(boathouseBrowser.inbox!.act!(t.ctx, { id: t.ask, agentId: t.bot.id } as any, { id: 'use', label: 'x' }), /no longer open/)
})

test('proactive offer: a sign-in page with a login to share posts the card once per site per browser session, never beside a pending card or handoff', async () => {
  assert.equal(signInUrl('https://github.com/login'), true)
  assert.equal(signInUrl('https://accounts.example.com/'), true)
  assert.equal(signInUrl('https://example.com/users/sign_in?x=1'), true)
  assert.equal(signInUrl('https://example.com/blog/login-tips-for-cats'), false)
  assert.equal(signInUrl('https://example.com/'), false)

  const t = setup({ tabCookies: 3 })
  await proactiveOffer(t.ctx, t.s, t.bot.id, 'tA', 'https://github.com/login')
  const card = t.ctx.inbox.get(t.ask)!
  assert.ok(card); assert.match(card.summary, /Bot is on a github\.com sign-in page\. You're signed in to github\.com in your Tabs browser/)
  assert.deepEqual(ids(card), ['use', 'always', 'later'])
  const asked = t.sent.length
  await proactiveOffer(t.ctx, t.s, t.bot.id, 'tA', 'https://github.com/login') // pending: nothing new
  assert.equal(t.sent.length, asked)
  await t.press('later')
  await proactiveOffer(t.ctx, t.s, t.bot.id, 'tA', 'https://github.com/login') // declined: not again this session
  assert.equal(t.ctx.inbox.get(t.ask), undefined)
  assert.equal(t.sent.length, asked)
  // a new browser session may offer again
  t.s.offered = undefined
  await proactiveOffer(t.ctx, t.s, t.bot.id, 'tA', 'https://github.com/login')
  assert.ok(t.ctx.inbox.get(t.ask)); await t.press('use')
  assert.equal(t.grants().length, 1)
  assert.equal(t.ctx.audit.list().some((e) => e.kind === 'browser_login_offer' && (e.data as any).via === 'proactive' && (e.data as any).outcome === 'shared'), true)

  const none = setup({ tabCookies: 3, chrome: true })
  await proactiveOffer(none.ctx, none.s, none.bot.id, 'tA', 'https://www.paypal.com/signin')
  await proactiveOffer(none.ctx, none.s, none.bot.id, 'tA', 'about:blank')
  assert.equal(none.sent.length + none.chromeCalls.length, 0, 'a sensitive site and a non-site cost nothing')
  const nologin = setup()
  await proactiveOffer(nologin.ctx, nologin.s, nologin.bot.id, 'tA', 'https://github.com/login')
  assert.equal(nologin.ctx.inbox.get(nologin.ask), undefined, 'nothing to share: no card')

  const hand = setup({ tabCookies: 3 })
  const run = hand.handoff()
  await waitFor(() => !!hand.ctx.inbox.get(hand.itemId))
  await proactiveOffer(hand.ctx, hand.s, hand.bot.id, 'tA', 'https://github.com/login')
  assert.equal(hand.ctx.inbox.get(hand.ask), undefined, 'the handoff card carries its own offer')
  await hand.click('done'); await run
})

test('proactive offer with Always set shares at once, silently audited as auto', async () => {
  const t = setup({ tabCookies: 3 })
  await t.ctx.plugins.call('chromeimport', 'setAlways', t.bot.id, 'github.com')
  await proactiveOffer(t.ctx, t.s, t.bot.id, 'tA', 'https://github.com/login')
  assert.equal(t.ctx.inbox.get(t.ask), undefined)
  assert.equal(t.grants().length, 1)
  assert.deepEqual(t.reloaded, ['https://github.com/login'])
  assert.equal((logs(t)[0] as any).auto, true)
})

test('Details > Logins routes: list, share a picked site, revoke removes the grant and the Always; sensitive and unknown sites are refused', async () => {
  const t = setup({ tabSites: [{ site: 'github.com', cookies: 4 }, { site: 'paypal.com', cookies: 2 }], chrome: true })
  const list = async () => ((await (await t.api('GET', `/api/boathouse-browser/${t.bot.id}/logins`)).json()) as { logins: any[] }).logins
  assert.deepEqual(await list(), [])
  const sites = ((await (await t.api('GET', `/api/boathouse-browser/${t.bot.id}/login-sites`)).json()) as { sites: any[] }).sites
  assert.deepEqual(sites, [{ site: 'github.com', from: 'tab', cookies: 4 }], 'the tab wins over Chrome for the same site; a sensitive site is not listed')
  assert.equal((await t.api('POST', `/api/boathouse-browser/${t.bot.id}/logins`, { site: 'paypal.com' })).status, 400)
  assert.equal((await t.api('POST', `/api/boathouse-browser/${t.bot.id}/logins`, { site: 'unknown.example' })).status, 409)
  assert.equal((await t.api('POST', `/api/boathouse-browser/${t.bot.id}/logins`, { site: 'github.com' })).status, 200)
  await t.ctx.plugins.call('chromeimport', 'setAlways', t.bot.id, 'github.com')
  const rows = await list()
  assert.deepEqual(rows.map((r) => [r.site, r.source, r.status, r.always]), [['github.com', 'web-tab', 'active', true]])
  assert.equal(typeof rows[0].importedAt, 'number')
  assert.equal(JSON.stringify(rows).includes(SECRET), false)
  assert.deepEqual((await shareable(t.ctx, t.bot.id)), [], 'a shared site leaves the list')
  assert.equal(t.ctx.audit.list().some((e) => e.kind === 'browser_login_offer' && (e.data as any).via === 'details'), true)

  const r = await t.api('DELETE', `/api/boathouse-browser/${t.bot.id}/logins/github.com`)
  assert.equal(r.status, 200)
  assert.deepEqual(t.grants(), [])
  assert.deepEqual(await list(), [])
  assert.equal(await t.ctx.plugins.call('chromeimport', 'isAlways', t.bot.id, 'github.com'), false, 'a revoke ends Always')
  // after a revoke the next request asks again
  const run = t.request()
  await waitFor(() => !!t.ctx.inbox.get(t.ask))
  await t.press('later'); await run
  assert.equal(noRoute(await t.api('GET', '/api/boathouse-browser/nobody/logins')), true)
  noSecret(t)
})
const noRoute = (r: Response) => r.status === 404

test('an Always with nothing shared is listed and revocable; revoking from Settings (the chromeimport route) also ends it', async () => {
  const t = setup({ tabCookies: 2 })
  await t.ctx.plugins.call('chromeimport', 'setAlways', t.bot.id, 'github.com')
  const rows = ((await (await t.api('GET', `/api/boathouse-browser/${t.bot.id}/logins`)).json()) as { logins: any[] }).logins
  assert.deepEqual(rows.map((r) => [r.site, r.source, r.status, r.always]), [['github.com', 'always', 'idle', true]])
  const run = t.request(); assert.match(await run, /always share/)
  const g = t.grants()[0]!
  assert.equal((await t.api('DELETE', `/api/chromeimport/grants/${g.id}`)).status, 200)
  assert.equal(await t.ctx.plugins.call('chromeimport', 'isAlways', t.bot.id, 'github.com'), false)
})
