import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import type { ChromeCookie, ChromeGrant, ChromeImportResult, RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { BridgeTimeoutError } from '../../bridge.js'
import { createApp } from '../../http.js'
import type { Browser, CdpClient } from '../../slots.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import chromeimport, { reconcile, sweep } from './index.js'

const SENTINEL = 'SENTINEL_COOKIE_VALUE'
const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const ck = (host: string, name: string, over: Partial<ChromeCookie> = {}): ChromeCookie => ({ host, name, value: `${SENTINEL}-${name}`, path: '/', secure: true, httpOnly: true, sameSite: 'Lax', expires: 2_000_000_000, ...over })

/** An in-memory cookie jar behind the CDP calls the plugin uses. An already-expired cookie is a delete, like Chromium. */
function jar() {
  const cookies: { name: string; value: string; domain: string; path: string; [k: string]: unknown }[] = []
  const calls: { method: string; params: any }[] = []
  let failSet: Error | undefined
  const client = (): CdpClient => ({
    close() {},
    async send(method, params: any = {}) {
      calls.push({ method, params })
      if (method === 'Target.createTarget') return { targetId: 't1' }
      if (method === 'Storage.getCookies') return { cookies: cookies.map((c) => ({ ...c })) }
      if (method === 'Storage.setCookies') {
        if (failSet) throw failSet
        for (const c of params.cookies) {
          const i = cookies.findIndex((x) => x.name === c.name && x.domain === c.domain && x.path === c.path)
          if (i >= 0) cookies.splice(i, 1)
          if (!(c.expires !== undefined && c.expires < 100)) cookies.push({ ...c })
        }
        return {}
      }
      throw new Error(`unexpected ${method}`)
    },
  })
  return { cookies, calls, client, failWith: (e?: Error) => { failSet = e } }
}

function setup(o: { daemon?: Partial<{ cookies: ChromeCookie[]; refuse: string; timeout: boolean; origins: unknown[] }>; darwin?: boolean } = {}) {
  const j = jar()
  const state = { running: true, ensure: 'ready' as 'ready' | 'unavailable' }
  const listeners = new Set<() => void>()
  const browser: Browser = {
    ensure: async () => state.ensure,
    cdp: async () => (state.running ? j.client() : null),
    onStart: (_id, cb) => (listeners.add(cb), () => void listeners.delete(cb)),
  }
  const fake: PluginManifest = {
    id: 'fakebrowser', name: 'Fake browser', icon: 'x', version: '1', description: 'x', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: false,
    provides: [{ slot: 'browser', id: 'fakeb', label: 'Fake', impl: browser }],
  }
  const m = makeCtx(new FakeClaude([]), undefined, [fake], { browser: 'fakeb' })
  const { ctx } = m
  if (o.darwin !== false) ctx.bridge.hello('m1', { label: 'My Mac', localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, chrome: true }, platform: 'darwin' })
  const frames: RequestFrame[] = []
  const daemon = { cookies: [] as ChromeCookie[], ...o.daemon }
  ctx.bridge.request = async (frame: RequestFrame): Promise<ResponseFrame> => {
    frames.push(frame)
    if (daemon.timeout) throw new BridgeTimeoutError()
    if (daemon.refuse) return { type: 'refused', requestId: (frame as any).requestId, reason: daemon.refuse }
    if (frame.type === 'chrome_origins') return { type: 'chrome', requestId: frame.requestId, profiles: [{ dir: 'Default', name: 'Me' }], origins: (daemon.origins as never) ?? [{ site: 'github.com', cookies: 2, lastUsed: 1, hosts: ['github.com'] }] }
    if (frame.type === 'chrome_cookies') return { type: 'chrome', requestId: frame.requestId, cookies: daemon.cookies.map((c) => ({ ...c })), skipped: { 'github.com': 1 } }
    throw new Error('unexpected frame')
  }
  const events: unknown[] = []
  ctx.hub.subscribe((ch, p) => void events.push([ch, p]))
  const app = createApp(ctx, 'tok')
  const bot = ctx.agents.create({ name: 'Bot' })
  const post = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: H, body: JSON.stringify(body) })
  const get = (path: string) => app.request(path, { headers: H })
  const imp = (sites: string[], over: Record<string, unknown> = {}) => post('/api/chromeimport/import', { agentId: bot.id, sites, ...over })
  const grants = async () => (await (await get(`/api/chromeimport/grants?agentId=${bot.id}`)).json()) as ChromeGrant[]
  return { ...m, ...j, jar: j, events, state, listeners, frames, daemon, app, bot, post, get, imp, grants }
}
const GH = [ck('.github.com', 'sess'), ck('api.github.com', 'tok', { sameSite: 'None', expires: undefined }), ck('github.com', 'x', { sameSite: 'unspecified', secure: false })]

/** Everything the plugin could have written anywhere. */
function leaks(s: ReturnType<typeof setup>, logged: string[]): string[] {
  const tables = (s.ctx.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name)
  const dump = JSON.stringify([
    tables.map((t) => s.ctx.db.prepare(`SELECT * FROM ${t}`).all()), // the whole database
    s.ctx.audit.list(), logged, s.events, s.frames.filter((f) => f.type !== 'chrome_cookies'),
  ])
  return dump.includes(SENTINEL) ? [dump.slice(Math.max(0, dump.indexOf(SENTINEL) - 80), dump.indexOf(SENTINEL) + 80)] : []
}
async function captured<T>(fn: () => Promise<T>): Promise<{ r: T; logged: string[] }> {
  const logged: string[] = []
  const orig = { e: console.error, l: console.log, w: console.warn }
  console.error = console.log = console.warn = (...a: unknown[]) => void logged.push(a.map((x) => (x instanceof Error ? `${x.message}\n${x.stack}` : typeof x === 'string' ? x : JSON.stringify(x))).join(' '))
  try { return { r: await fn(), logged } } finally { Object.assign(console, { error: orig.e, log: orig.l, warn: orig.w }) }
}

test('the plugin registers no tools and has no model path; the core files hold no chrome code', () => {
  assert.deepEqual(chromeimport.tools, [])
  assert.deepEqual(chromeimport.outbound, [])
})

test('core files hold no chrome code (plugin hooks only)', () => {
  for (const f of ['http.ts', 'db.ts', 'prompt.ts', 'loop.ts', 'ctx.ts', 'snapshot.ts', 'toolpipeline.ts', 'agents.ts', 'approvals.ts', 'plugins/types.ts', 'plugins/registry.ts']) {
    const hit = /chrome/i.exec(fs.readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8'))
    assert.equal(hit, null, `${f} mentions "${hit?.[0]}"`)
  }
})

test('import injects exactly the returned cookies with their attributes, records origins and counts only, and leaks no value anywhere', async () => {
  const s = setup({ daemon: { cookies: GH } })
  const { r, logged } = await captured(async () => s.imp(['github.com']))
  try {
    assert.equal(r.status, 200)
    const res = (await r.json()) as ChromeImportResult
    assert.deepEqual(res.imported, { 'github.com': 3 })
    assert.deepEqual(res.skipped, { 'github.com': 1 })
    assert.deepEqual(s.cookies.map((c) => [c.name, c.domain, c.sameSite, c.secure, c.httpOnly, c.expires]).sort(), [
      ['sess', '.github.com', 'Lax', true, true, 2_000_000_000], ['tok', 'api.github.com', 'None', true, true, undefined], ['x', 'github.com', undefined, false, true, 2_000_000_000],
    ])
    const rows = await s.grants()
    assert.equal(rows.length, 1)
    assert.deepEqual({ site: rows[0]!.site, cookieCount: rows[0]!.cookieCount, status: rows[0]!.status, machine: rows[0]!.machine }, { site: 'github.com', cookieCount: 3, status: 'active', machine: 'My Mac' })
    assert.ok(!Object.keys(rows[0]!).some((k) => /value|cookie$/i.test(k)))
    assert.deepEqual(leaks(s, logged), [])
    assert.deepEqual(s.frames.map((f) => f.type), ['chrome_cookies'])
    assert.equal((s.frames[0] as any).authorizedBy, 'approval')
    const audit = s.ctx.audit.list().find((e) => e.kind === 'chrome_import')!
    assert.deepEqual(audit.data, { agentId: s.bot.id, sites: ['github.com'], counts: { 'github.com': 3 }, skipped: { 'github.com': 1 }, expiry: '7d', nowAsking: ['box_shell'] })
  } finally { s.cleanup() }
})

test('SameSite=None without Secure is sent unspecified (CDP would reject the whole batch)', async () => {
  const s = setup({ daemon: { cookies: [ck('.a.com', 'n', { sameSite: 'None', secure: false })] } })
  try {
    assert.equal((await s.imp(['a.com'])).status, 200)
    assert.equal(s.cookies[0]!.sameSite, undefined)
  } finally { s.cleanup() }
})

test('a daemon reply with an unrequested host is dropped before it reaches the browser', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.evil.com', 'steal'), ck('evil-github.com', 'near'), ck('notgithub.com', 'near2')] } })
  try {
    assert.equal((await s.imp(['github.com'])).status, 200)
    assert.deepEqual(s.cookies.map((c) => c.name).sort(), ['sess', 'tok', 'x'])
  } finally { s.cleanup() }
})

test('invalid sites are 400: scheme, path, uppercase, wildcard, empty, none, too many', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    for (const bad of [['https://github.com'], ['github.com/x'], ['GitHub.com'], ['*'], ['*.github.com'], [''], [], Array.from({ length: 51 }, (_, i) => `s${i}.com`), ['a b.com'], ['a'.repeat(254)]]) {
      assert.equal((await s.imp(bad)).status, 400, JSON.stringify(bad).slice(0, 40))
    }
    assert.equal((await s.post('/api/chromeimport/import', { agentId: 'nope', sites: ['a.com'] })).status, 404)
    assert.deepEqual(s.frames, [])
  } finally { s.cleanup() }
})

test('errors: no Mac 409, no browser 409 (before any Keychain prompt), timeout 504, Keychain refusal 409; none leave a grant', async () => {
  const none = setup({ darwin: false, daemon: { cookies: GH } })
  const a = await none.imp(['github.com'])
  assert.equal(a.status, 409)
  assert.equal(((await a.json()) as { code: string }).code, 'unavailable')
  assert.equal((await none.get('/api/chromeimport/origins')).status, 409)
  none.cleanup()

  const s = setup({ daemon: { cookies: GH } })
  try {
    s.state.running = false
    const b = await s.imp(['github.com'])
    assert.equal(b.status, 409)
    assert.equal(((await b.json()) as { code: string }).code, 'no_browser')
    s.state.running = true
    s.state.ensure = 'unavailable'
    assert.equal(((await (await s.imp(['github.com'])).json()) as { code: string }).code, 'no_browser')
    assert.deepEqual(s.frames, [], 'the owner was never asked for the Keychain')
    s.state.ensure = 'ready'
    s.daemon.timeout = true
    const t = await s.imp(['github.com'])
    assert.equal(t.status, 504)
    assert.equal(((await t.json()) as { code: string }).code, 'timeout')
    s.daemon.timeout = false
    s.daemon.refuse = 'Keychain access was denied.'
    const k = await s.imp(['github.com'])
    assert.equal(k.status, 409)
    assert.deepEqual(await k.json(), { error: 'Keychain access was denied.', code: 'refused' })
    assert.deepEqual(await s.grants(), [])
    assert.deepEqual(s.cookies, [])
  } finally { s.cleanup() }
})

test('a CDP failure fails the whole import: no grant row, nothing half-recorded, and no value in the error, the response or the logs', async () => {
  const s = setup({ daemon: { cookies: GH } })
  s.failWith(new Error(`Invalid cookie fields ${SENTINEL}`))
  const { r, logged } = await captured(async () => s.imp(['github.com']))
  try {
    assert.equal(r.status, 502)
    const text = JSON.stringify(await r.json())
    assert.ok(!text.includes(SENTINEL))
    assert.deepEqual(await s.grants(), [])
    assert.deepEqual(leaks(s, logged), [])
    assert.ok(!logged.join('\n').includes(SENTINEL))
  } finally { s.cleanup() }
})

test('a daemon error carrying a value never reaches logs or the response (rewrapped, not rethrown)', async () => {
  const s = setup({ daemon: { cookies: GH } })
  s.ctx.bridge.request = async () => { throw new Error(`boom ${SENTINEL}`) }
  const { r, logged } = await captured(async () => s.imp(['github.com']))
  try {
    assert.equal(r.status, 409)
    assert.ok(!JSON.stringify(await r.json()).includes(SENTINEL))
    assert.ok(!logged.join('\n').includes(SENTINEL))
  } finally { s.cleanup() }
})

test('re-import replaces a site (a stale cookie is overwritten, one the browser no longer sends is gone) and keeps one grant', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    await s.imp(['github.com'])
    s.cookies.push({ name: 'botmade', value: 'b', domain: 'gist.github.com', path: '/' })
    s.daemon.cookies = [ck('.github.com', 'sess', { value: 'FRESH' })]
    const r = await s.imp(['github.com'])
    assert.deepEqual(((await r.json()) as ChromeImportResult).imported, { 'github.com': 1 })
    assert.deepEqual(s.cookies.map((c) => [c.name, c.value]), [['sess', 'FRESH']])
    const rows = await s.grants()
    assert.equal(rows.length, 1)
    assert.equal(rows[0]!.cookieCount, 1)
  } finally { s.cleanup() }
})

test('revoke deletes the site and its subdomains (including ones the Bot added) and the row; other sites stay', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
  try {
    await s.imp(['github.com', 'notion.so'])
    s.cookies.push({ name: 'botmade', value: 'b', domain: 'gist.github.com', path: '/' })
    const [gh] = (await s.grants()).filter((g) => g.site === 'github.com')
    const r = await s.app.request(`/api/chromeimport/grants/${gh!.id}`, { method: 'DELETE', headers: H })
    assert.deepEqual(await r.json(), { status: 'removed' })
    assert.deepEqual(s.cookies.map((c) => c.name), ['n'])
    assert.deepEqual((await s.grants()).map((g) => g.site), ['notion.so'])
  } finally { s.cleanup() }
})

test('with the browser down, revoke becomes `revoking` and finishes when the browser starts', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    await s.imp(['github.com'])
    s.state.running = false
    const [g] = await s.grants()
    const r = await s.app.request(`/api/chromeimport/grants/${g!.id}`, { method: 'DELETE', headers: H })
    assert.deepEqual(await r.json(), { status: 'pending' })
    assert.equal((await s.grants())[0]!.status, 'revoking')
    assert.equal(s.cookies.length, 3)
    assert.ok(s.listeners.size > 0, 'subscribed to the browser start')
    s.state.running = true
    for (const cb of [...s.listeners]) cb()
    await new Promise((r) => setTimeout(r, 50))
    assert.deepEqual(s.cookies, [])
    assert.deepEqual(await s.grants(), [])
  } finally { s.cleanup() }
})

test('Forget imported sessions removes every grant and cookie of that Bot only', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
  try {
    await s.imp(['github.com', 'notion.so'])
    const other = s.ctx.agents.create({ name: 'Other' })
    s.ctx.store<ChromeGrant>('chromeimport_grants').put({ id: 'o1', agentId: other.id, site: 'x.com', importedAt: 1, cookieCount: 1, status: 'active', machine: 'm' })
    const r = await s.post('/api/chromeimport/forget', { agentId: s.bot.id })
    assert.deepEqual(await r.json(), { status: 'removed', count: 2 })
    assert.deepEqual(s.cookies, [])
    assert.deepEqual(await s.grants(), [])
    assert.equal(s.ctx.store<ChromeGrant>('chromeimport_grants').list(other.id).length, 1)
  } finally { s.cleanup() }
})

test('after a computer reset (empty profile): grants are marked missing on the next start, revoke is a no-op success, Re-import restores', async () => {
  const s = setup({ daemon: { cookies: GH } })
  const box = withSeal(s)
  try {
    await s.imp(['github.com'])
    s.cookies.length = 0; box.file = undefined // box.reset wiped the profile and the volume
    await reconcile(s.ctx, s.bot.id)
    assert.equal((await s.grants())[0]!.status, 'missing')
    assert.equal((await s.imp(['github.com'])).status, 200)
    assert.equal((await s.grants())[0]!.status, 'active')
    assert.equal(s.cookies.length, 3)
    s.cookies.length = 0
    const [g] = await s.grants()
    assert.deepEqual(await (await s.app.request(`/api/chromeimport/grants/${g!.id}`, { method: 'DELETE', headers: H })).json(), { status: 'removed' })
  } finally { s.cleanup() }
})

test('deleting the Bot clears its grants', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    await s.imp(['github.com'])
    await chromeimport.onAgentDelete!(s.ctx, s.bot.id)
    assert.equal(s.ctx.store<ChromeGrant>('chromeimport_grants').list(s.bot.id).length, 0)
  } finally { s.cleanup() }
})

test('the model sees the signed-in site names and nothing from a cookie; no grants, no line; revoking rows are omitted', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
  try {
    assert.equal(await chromeimport.context!(s.ctx, s.bot, () => false), undefined)
    await s.imp(['github.com', 'notion.so'])
    const line = String(await chromeimport.context!(s.ctx, s.bot, () => false))
    assert.match(line, /signed in as the owner on: github\.com, notion\.so/)
    assert.ok(!line.includes(SENTINEL))
    const gh = (await s.grants()).find((g) => g.site === 'github.com')!
    s.ctx.store<ChromeGrant>('chromeimport_grants').put({ ...gh, status: 'revoking' })
    assert.match(String(await chromeimport.context!(s.ctx, s.bot, () => false)), /on: notion\.so \(/)
  } finally { s.cleanup() }
})

test('imported sessions make the Bot ask before acting on its screen, whatever mode the owner had', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    s.ctx.agents.update(s.bot.id, { approvalModes: { computer: 'always-allow' } as never })
    const res = (await (await s.imp(['github.com'])).json()) as ChromeImportResult
    assert.equal(res.asking, true)
    assert.equal(s.ctx.settings.modeFor(s.ctx.agents.get(s.bot.id)!, 'computer'), 'needs-approval')
    assert.equal(((await (await s.imp(['github.com'])).json()) as ChromeImportResult).asking, false)
  } finally { s.cleanup() }
})

test('imported sessions also make the Bot ask before every shell command; the owner can turn that off per Bot and a later import does not undo it', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    const modes = () => (['computer', 'box_shell'] as const).map((x) => s.ctx.settings.modeFor(s.ctx.agents.get(s.bot.id)!, x))
    assert.deepEqual(modes(), ['needs-approval', 'auto-review'], 'the defaults before any import')
    s.ctx.agents.update(s.bot.id, { approvalModes: { box_shell: 'always-allow' } as never })
    assert.equal(((await (await s.imp(['github.com'])).json()) as ChromeImportResult).asking, true)
    assert.deepEqual(modes(), ['needs-approval', 'needs-approval'])
    s.ctx.agents.update(s.bot.id, { approvalModes: { ...s.ctx.agents.get(s.bot.id)!.approvalModes, box_shell: 'always-allow' } })
    await s.imp(['github.com'])
    assert.equal(modes()[1], 'always-allow', "the owner's choice stands")
    // the shell really asks: the box_shell surface is what box_shell and box_write_file are gated on
    const { boxTools } = await import('../computer/tools.js')
    assert.deepEqual(boxTools.filter((t) => t.surface === 'box_shell').map((t) => t.name), ['box_shell', 'box_write_file', 'box_edit_file'])
  } finally { s.cleanup() }
})

test('a shared domain is no site: github.io, co.uk and s3.amazonaws.com are refused before anything is asked of the Mac', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    for (const site of ['github.io', 'co.uk', 's3.amazonaws.com']) assert.equal((await s.imp([site])).status, 400, site)
    assert.equal((await s.imp(['alice.github.io'])).status, 200)
    assert.equal(s.frames.filter((f) => f.type === 'chrome_cookies').length, 1)
  } finally { s.cleanup() }
})

test('pending removals survive a server restart: a fresh start() listens again and finishes them, now if the browser is already up', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    await s.imp(['github.com'])
    s.state.running = false
    const [g] = await s.grants()
    await s.app.request(`/api/chromeimport/grants/${g!.id}`, { method: 'DELETE', headers: H })
    assert.equal((await s.grants())[0]!.status, 'revoking')
    // "restart": the in-memory watch is gone, the stored row is not
    const listening = s.listeners.size
    const stop = (await Promise.resolve(chromeimport.start!(s.ctx))) as () => void
    assert.ok(s.listeners.size >= listening, 'listening again')
    s.state.running = true
    for (const cb of [...s.listeners]) cb()
    await new Promise((r) => setTimeout(r, 50))
    assert.deepEqual(s.cookies, [])
    assert.deepEqual(await s.grants(), [])
    // and when the browser is already running at startup, nothing waits for another start
    s.state.running = true
    await s.imp(['github.com'])
    s.state.running = false
    const [g2] = await s.grants()
    await s.app.request(`/api/chromeimport/grants/${g2!.id}`, { method: 'DELETE', headers: H })
    s.state.running = true
    chromeimport.start!(s.ctx)
    await new Promise((r) => setTimeout(r, 100))
    assert.deepEqual(await s.grants(), [])
    stop()
  } finally { s.cleanup() }
})

test('no tool and no Bot-reachable route can start an import or read the Keychain: the login source is used only by this plugin, and every route is owner-only', () => {
  const root = new URL('../../', import.meta.url)
  const walk = (d: URL): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(new URL(`${e.name}/`, d)) : [new URL(e.name, d).pathname]))
  const users = walk(root).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && /browser-logins|chrome_cookies|chrome_origins/.test(fs.readFileSync(f, 'utf8'))).map((f) => f.slice(root.pathname.length))
  assert.deepEqual(users.sort(), ['plugins/builtin.ts', 'plugins/chromeimport/index.ts', 'plugins/chromeimport/logins.ts', 'slots.ts'].sort())
  const hit = /chromeimport/.exec(fs.readFileSync(new URL('plugins/builtin.ts', root), 'utf8'))
  assert.ok(hit, 'registered as a plugin without tools')
})

test('origins: lists what Chrome has (no values) with the Mac name; status says available on a Mac and why not elsewhere', async () => {
  const s = setup()
  try {
    const r = (await (await s.get('/api/chromeimport/origins')).json()) as { machine: string; profiles: unknown[]; origins: { site: string }[] }
    assert.equal(r.machine, 'My Mac')
    assert.deepEqual(r.origins.map((o) => o.site), ['github.com'])
    assert.deepEqual(await (await s.get('/api/chromeimport/status')).json(), { available: true, label: 'Chrome on macOS' })
  } finally { s.cleanup() }
  const lin = setup({ darwin: false })
  try {
    lin.ctx.bridge.hello('l1', { label: 'Linux', localRoot: '/', supervised: false, localToolPermission: 'ask', capabilities: { shell: true, read: true, ls: true, upload: true, download: true }, platform: 'linux' })
    const st = (await (await lin.get('/api/chromeimport/status')).json()) as { available: boolean; hint: string }
    assert.equal(st.available, false)
    assert.match(st.hint, /no computer of that kind is paired/)
  } finally { lin.cleanup() }
})

test('a Linux home plus a Mac that is not home: logins come from the Mac, the request is pinned to it; Linux alone gives the need-a-Mac message; an old daemon still works', async () => {
  const s = setup({ darwin: false })
  try {
    const hello = (id: string, platform: 'linux' | 'darwin', home: boolean, capabilities?: object) =>
      s.ctx.bridge.hello(id, { label: id, localRoot: '/', supervised: false, localToolPermission: 'ask', platform, ...(capabilities ? { capabilities } : {}) } as never, home)
    const pinned: (string | undefined)[] = []
    const inner = s.ctx.bridge.request
    s.ctx.bridge.request = ((f: RequestFrame, o: { machineId?: string }) => (pinned.push(o.machineId), (inner as Function).call(s.ctx.bridge, f, o))) as never
    hello('srv', 'linux', true, { shell: true })
    assert.equal((await s.get('/api/chromeimport/origins')).status, 409) // Linux only: needs a Mac
    hello('mac', 'darwin', false) // old daemon, no capabilities
    const r = (await (await s.get('/api/chromeimport/origins')).json()) as { machine: string }
    assert.equal(r.machine, 'mac')
    assert.deepEqual(pinned.at(-1), 'mac')
  } finally { s.cleanup() }
})

test('the routes are owner-only', async () => {
  const s = setup()
  try {
    for (const [m, p] of [['GET', '/api/chromeimport/origins'], ['POST', '/api/chromeimport/import'], ['GET', '/api/chromeimport/grants'], ['POST', '/api/chromeimport/forget'], ['DELETE', '/api/chromeimport/grants/x']]) {
      assert.equal((await s.app.request(p!, { method: m })).status, 401, p)
    }
  } finally { s.cleanup() }
})

// ---- grant expiry, sensitive sites, logged-out notice, approval note ----
const DAY = 86_400_000
const store = (s: ReturnType<typeof setup>) => s.ctx.store<ChromeGrant>('chromeimport_grants')
const lapse = (s: ReturnType<typeof setup>, site = 'github.com') => { const g = store(s).list(s.bot.id).find((x) => x.site === site)!; store(s).put({ ...g, expiresAt: Date.now() - 1000 }) }

test('imports default to 7 days and record where they came from; the choices are 1d, 7d, 30d, cookies; anything else is 400', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    const t0 = Date.now()
    await s.imp(['github.com'])
    const [g] = await s.grants()
    assert.equal(g!.source, 'chrome')
    assert.ok(Math.abs(g!.expiresAt! - (t0 + 7 * DAY)) < 5000)
    await s.imp(['github.com'], { expiry: '1d' })
    assert.ok(Math.abs((await s.grants())[0]!.expiresAt! - (Date.now() + DAY)) < 5000)
    await s.imp(['github.com'], { expiry: '30d' })
    assert.ok(Math.abs((await s.grants())[0]!.expiresAt! - (Date.now() + 30 * DAY)) < 5000)
    assert.equal((await s.imp(['github.com'], { expiry: '3d' })).status, 400)
  } finally { s.cleanup() }
})

test("'until the cookies expire' follows the latest cookie; session-only and very long-lived cookies cap at 30 days", async () => {
  const soon = Math.floor(Date.now() / 1000) + 3600
  const s = setup({ daemon: { cookies: [ck('.a.com', 'one', { expires: soon - 100 }), ck('.a.com', 'two', { expires: soon }), ck('.b.com', 's', { expires: undefined }), ck('.c.com', 'long')] } })
  try {
    await s.imp(['a.com', 'b.com', 'c.com'], { expiry: 'cookies' })
    const at = Object.fromEntries((await s.grants()).map((g) => [g.site, g.expiresAt!]))
    assert.equal(at['a.com'], soon * 1000)
    assert.ok(Math.abs(at['b.com']! - (Date.now() + 30 * DAY)) < 5000)
    assert.ok(Math.abs(at['c.com']! - (Date.now() + 30 * DAY)) < 5000)
  } finally { s.cleanup() }
})

test('a lapsed grant is removed through CDP, kept as `expired` (for Renew), audited with sites only, and hidden from the model; Renew is a re-import', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
  const { r, logged } = await captured(async () => {
    await s.imp(['github.com', 'notion.so'])
    lapse(s)
    await sweep(s.ctx)
    return true
  })
  try {
    assert.ok(r)
    assert.deepEqual(s.cookies.map((c) => c.name), ['n'], 'only the lapsed site lost its cookies')
    const rows = await s.grants()
    assert.equal(rows.find((g) => g.site === 'github.com')!.status, 'expired')
    assert.equal(rows.find((g) => g.site === 'notion.so')!.status, 'active')
    const line = String(await chromeimport.context!(s.ctx, s.bot, () => false))
    assert.match(line, /on: notion\.so \(/)
    assert.ok(!line.includes('github.com'))
    const ev = s.ctx.audit.list().filter((e) => e.kind === 'chrome_grant_expired')
    assert.equal(ev.length, 1)
    assert.deepEqual(ev[0]!.data, { agentId: s.bot.id, sites: ['github.com'] })
    await sweep(s.ctx)
    assert.equal(s.ctx.audit.list().filter((e) => e.kind === 'chrome_grant_expired').length, 1, 'once')
    assert.deepEqual(leaks(s, logged), [])
    // Renew
    assert.equal((await s.imp(['github.com'])).status, 200)
    const gh = (await s.grants()).find((g) => g.site === 'github.com')!
    assert.equal(gh.status, 'active')
    assert.ok(gh.expiresAt! > Date.now())
  } finally { s.cleanup() }
})

test('an expired grant is never announced to the model or on a card even if the timer never ran', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    await s.imp(['github.com'])
    assert.match(String(await chromeimport.context!(s.ctx, s.bot, () => false)), /github\.com/)
    lapse(s)
    assert.equal(await chromeimport.context!(s.ctx, s.bot, () => false), undefined)
    assert.equal(chromeimport.approvalNote!(s.ctx, s.bot, 'computer'), undefined)
    assert.equal((await s.grants())[0]!.status, 'active', 'the row is still active: no sweep ran')
    // reconcile (browser start) also catches it
    await reconcile(s.ctx, s.bot.id)
    assert.equal((await s.grants())[0]!.status, 'expired')
    assert.deepEqual(s.cookies, [])
  } finally { s.cleanup() }
})

test('start() sweeps lapsed grants at once and its timer is unref\'d (stopping it is clean)', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    await s.imp(['github.com'])
    lapse(s)
    const stop = chromeimport.start!(s.ctx)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal((await s.grants())[0]!.status, 'expired')
    stop()
  } finally { s.cleanup() }
})

test('expiry with the browser down: the row becomes expired now, the cookies go when the browser starts', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    await s.imp(['github.com'])
    s.state.running = false
    lapse(s)
    await sweep(s.ctx)
    assert.equal((await s.grants())[0]!.status, 'expired')
    assert.equal(s.cookies.length, 3)
    assert.ok(s.listeners.size > 0)
    s.state.running = true
    for (const cb of [...s.listeners]) cb()
    await new Promise((r) => setTimeout(r, 50))
    assert.deepEqual(s.cookies, [])
    assert.equal((await s.grants())[0]!.status, 'expired', 'kept for Renew')
  } finally { s.cleanup() }
})

test('migration: grants from before expiry get now + 7 days and source chrome; it is idempotent and leaves set values alone', async () => {
  const s = setup()
  try {
    const t0 = Date.now()
    store(s).put({ id: 'old', agentId: s.bot.id, site: 'x.com', importedAt: 1, cookieCount: 1, status: 'active', machine: 'm' })
    store(s).put({ id: 'new', agentId: s.bot.id, site: 'y.com', importedAt: 1, cookieCount: 1, status: 'active', machine: 'm', expiresAt: 42, source: 'box-signin' })
    await chromeimport.migrate!(s.ctx)
    const old = store(s).get('old')!
    assert.ok(Math.abs(old.expiresAt! - (t0 + 7 * DAY)) < 5000)
    assert.equal(old.source, 'chrome')
    assert.deepEqual([store(s).get('new')!.expiresAt, store(s).get('new')!.source], [42, 'box-signin'])
    const first = old.expiresAt
    await new Promise((r) => setTimeout(r, 5))
    await chromeimport.migrate!(s.ctx)
    assert.equal(store(s).get('old')!.expiresAt, first)
  } finally { s.cleanup() }
})

test('sensitive sites: 400 without the typed override (before the Mac is asked), allowed with it but capped at 24h; google.com is not sensitive', async () => {
  const s = setup({ daemon: { cookies: [ck('.chase.com', 'c'), ck('.google.com', 'g'), ck('.mybank.io', 'b'), ck('.github.com', 'sess')] } })
  try {
    for (const site of ['chase.com', 'mybank.io']) {
      const r = await s.imp([site])
      assert.equal(r.status, 400, site)
      assert.match(((await r.json()) as { error: string }).error, new RegExp(site.replace('.', '\\.')))
    }
    assert.equal((await s.imp(['github.com', 'chase.com'], { allowSensitive: ['github.com'] })).status, 400, 'the override must name the sensitive site')
    assert.deepEqual(s.frames, [], 'the owner was never asked for the Keychain')
    const t0 = Date.now()
    assert.equal((await s.imp(['chase.com', 'github.com', 'google.com'], { allowSensitive: ['chase.com'], expiry: '30d' })).status, 200)
    const at = Object.fromEntries((await s.grants()).map((g) => [g.site, g.expiresAt!]))
    assert.ok(at['chase.com']! <= t0 + DAY + 5000, 'capped at 24h')
    assert.ok(Math.abs(at['github.com']! - (t0 + 30 * DAY)) < 5000, 'others keep their choice')
    assert.ok(at['google.com'] !== undefined)
    assert.deepEqual((s.ctx.audit.list().find((e) => e.kind === 'chrome_import')!.data as { sensitive?: string[] }).sensitive, ['chase.com'])
  } finally { s.cleanup() }
})

test('when the site logs the Bot out (active -> missing) the owner gets exactly one quiet notice, no card, and no value', async () => {
  const s = setup({ daemon: { cookies: GH } })
  const box = withSeal(s)
  const { logged } = await captured(async () => {
    await s.imp(['github.com'])
    const before = s.ctx.inbox.list().length
    s.cookies.length = 0; box.file = undefined
    await reconcile(s.ctx, s.bot.id)
    await reconcile(s.ctx, s.bot.id)
    await reconcile(s.ctx, s.bot.id)
    return before
  })
  try {
    const items = s.ctx.inbox.list().filter((i) => i.pluginId === 'chromeimport')
    assert.equal(items.length, 1)
    assert.equal(items[0]!.summary, "github.com signed the Bot out. Re-import or sign in on the Bot's computer.")
    assert.equal(items[0]!.kind, 'info')
    assert.equal(items[0]!.actionable, false)
    assert.deepEqual(leaks(s, logged), [])
    // an expiry is not a logout
    await s.imp(['github.com'])
    lapse(s)
    await reconcile(s.ctx, s.bot.id)
    assert.equal(s.ctx.inbox.list().filter((i) => i.pluginId === 'chromeimport').length, 1)
  } finally { s.cleanup() }
})

test('approval cards for computer and box_shell get a "Signed in as you on ..." note only while active, unexpired grants exist; other tools get none', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
  try {
    assert.equal(chromeimport.approvalNote!(s.ctx, s.bot, 'computer'), undefined)
    await s.imp(['github.com', 'notion.so'])
    for (const tool of ['computer', 'box_shell']) assert.equal(chromeimport.approvalNote!(s.ctx, s.bot, tool), 'Signed in as you on github.com, notion.so')
    assert.equal(chromeimport.approvalNote!(s.ctx, s.bot, 'web_fetch'), undefined)
    lapse(s)
    assert.equal(chromeimport.approvalNote!(s.ctx, s.bot, 'box_shell'), 'Signed in as you on notion.so')
    lapse(s, 'notion.so')
    assert.equal(chromeimport.approvalNote!(s.ctx, s.bot, 'box_shell'), undefined)
    assert.ok(!String(chromeimport.approvalNote!(s.ctx, s.bot, 'computer')).includes(SENTINEL))
  } finally { s.cleanup() }
})

test('the gate puts a plugin approvalNote on the card (the card was already going to be shown)', async () => {
  const s = setup({ daemon: { cookies: GH } })
  try {
    await s.imp(['github.com'])
    const agent = s.ctx.agents.get(s.bot.id)!
    const t = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
    const te = s.ctx.tx.add(agent.id, t.tSessionId, { kind: 'tool_call', toolUseId: 'tu', name: 'box_shell', input: {}, status: 'running', startedAt: 0 })
    const ctl = new AbortController()
    const p = s.ctx.approvals.gate({ t, surface: 'box_shell', toolName: 'box_shell', toolUseId: 'tu', toolEntryId: te.entryId, input: { command: 'ls' }, summary: '$ ls', detail: 'ls', signal: ctl.signal, source: 'user' })
    await new Promise((r) => setTimeout(r, 50))
    const card = s.ctx.tx.page(agent.id).find((e) => e.body.kind === 'approval')!.body as { status: string; note?: string }
    assert.equal(card.status, 'pending')
    assert.equal(card.note, 'Signed in as you on github.com')
    ctl.abort()
    await p
  } finally { s.cleanup() }
})

// ---- PR 2: cookies at rest (sealed copy, key off the box), scrubbing ----
import { HIDDEN } from '@boathouse/protocol'
import { useSandbox } from '../computer/sandbox.js'
import { feed, held, scrubText } from './scrub.js'
import { BLOB, persist as sealPersist, prune as sealPrune, restore as sealRestore, wrap } from './sealed.js'
wrap.ok = () => true // the Keychain is not available under test

/** A box that keeps the one sealed file and records every command and stdin it was given. */
function sealBox() {
  const b = { file: undefined as string | undefined, seen: [] as { command: string; input?: string; as?: string }[], st: 'running' as 'running' | 'stopped', failRead: false, cutRead: false, after: '', failWrite: false, delayWrite: 0, state: async () => b.st,
    label: () => 'seal-box',
    async exec(_a: string, command: string, o: { input?: string; as?: string } = {}) {
      b.seen.push({ command, input: o.input, as: o.as })
      if (command.includes(`cat > ${BLOB}.tmp`)) { if (b.delayWrite) await new Promise((r) => setTimeout(r, b.delayWrite)); if (b.failWrite) return { output: '', exitCode: 1 }; b.file = o.input; return { output: '', exitCode: 0 } }
      if (command.includes(`cat ${BLOB}`)) { if (b.failRead) throw new Error('box unreachable'); return b.file === undefined ? { output: 'none\n', exitCode: 0 } : { output: b.file + b.after, exitCode: 0, ...(b.cutRead ? { cut: true } : {}) } }
      if (command.startsWith('rm -f')) { b.file = undefined; return { output: '', exitCode: 0 } }
      return { output: '', exitCode: 0 }
    } }
  return b
}
const withSeal = (s: ReturnType<typeof setup>) => { const b = sealBox(); useSandbox(s.ctx, b as never); return b }
const keyRows = (s: ReturnType<typeof setup>) => s.ctx.store<{ id: string; k: string }>('chromeimport_keys').list()
const shape = (cs: { name: string; value: string; domain: string; [k: string]: unknown }[]) => cs.map((c) => JSON.stringify([c.name, c.value, c.domain, c.path, c.secure, c.httpOnly, c.sameSite, c.expires])).sort()
const signedOut = (s: ReturnType<typeof setup>) => s.ctx.inbox.list().filter((i) => i.pluginId === 'chromeimport')

test('persist then restore: a wiped browser gets the same cookies back before reconcile looks, so no false signed-out notice; the value is nowhere on the box side, in argv, logs or the DB', async () => {
  const s = setup({ daemon: { cookies: GH } })
  const box = withSeal(s)
  const { logged } = await captured(async () => {
    await s.imp(['github.com'])
    return true
  })
  try {
    const before = shape(s.cookies)
    assert.equal(box.seen.filter((x) => x.input).length, 1, 'one sealed write, bytes on stdin')
    assert.ok(box.seen.every((x) => x.as === 'screen' && !x.command.includes(SENTINEL) && !x.command.includes(box.file!)), 'argv carries neither value nor ciphertext')
    assert.ok(box.file!.startsWith('b1:') && !box.file!.includes(SENTINEL) && !Buffer.from(box.file!.slice(3), 'base64').toString('latin1').includes(SENTINEL))
    assert.equal(keyRows(s).length, 1)
    assert.ok(!JSON.stringify(keyRows(s)).includes(SENTINEL))
    assert.deepEqual(leaks(s, logged), [])
    // the computer stopped: RAM store gone. Next start: restore, then reconcile.
    s.cookies.length = 0
    const r = await captured(async () => reconcile(s.ctx, s.bot.id))
    assert.deepEqual(shape(s.cookies), before)
    assert.equal((await s.grants())[0]!.status, 'active')
    assert.equal(signedOut(s).length, 0, 'no false signed-out notice')
    assert.deepEqual(leaks(s, r.logged), [])
    // the other order would have raised it: no sealed copy -> missing -> one notice
    s.cookies.length = 0; box.file = undefined
    await reconcile(s.ctx, s.bot.id)
    assert.equal(signedOut(s).length, 1)
  } finally { s.cleanup() }
})

test('every write uses a fresh key: an old blob does not open with the current key', async () => {
  const s = setup({ daemon: { cookies: GH } })
  const box = withSeal(s)
  try {
    await s.imp(['github.com'])
    const old = box.file!, k1 = keyRows(s)[0]!.k
    await s.imp(['github.com'])
    assert.notEqual(keyRows(s)[0]!.k, k1)
    assert.notEqual(box.file, old)
    box.file = old; s.cookies.length = 0
    await reconcile(s.ctx, s.bot.id)
    assert.deepEqual(s.cookies, [], 'old copy + new key: nothing restored')
    assert.equal((await s.grants())[0]!.status, 'active', 'unreadable is not the same as gone: no verdict this pass')
    assert.equal(signedOut(s).length, 0)
  } finally { s.cleanup() }
})

test('a missing key row, a corrupt blob or a missing blob mean no cookies, never an error', async () => {
  const s = setup({ daemon: { cookies: GH } })
  const box = withSeal(s)
  try {
    await s.imp(['github.com'])
    const blob = box.file!
    for (const bad of [() => { box.file = `${blob.slice(0, -6)}AAAAAA` }, () => { box.file = 'garbage' }, () => { box.file = undefined }, () => { box.file = blob; s.ctx.store('chromeimport_keys').delByAgent(s.bot.id) }]) {
      bad(); s.cookies.length = 0
      await reconcile(s.ctx, s.bot.id)
      assert.deepEqual(s.cookies, [])
    }
  } finally { s.cleanup() }
})

test('revoking the last grant deletes the key row and the blob; a partial revoke re-seals without that site (new key)', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
  const box = withSeal(s)
  try {
    await s.imp(['github.com', 'notion.so'])
    const k1 = keyRows(s)[0]!.k
    const gh = (await s.grants()).find((g) => g.site === 'github.com')!
    await s.app.request(`/api/chromeimport/grants/${gh.id}`, { method: 'DELETE', headers: H })
    assert.notEqual(keyRows(s)[0]!.k, k1, 'rotated')
    s.cookies.length = 0
    await reconcile(s.ctx, s.bot.id)
    assert.deepEqual(s.cookies.map((c) => c.name), ['n'], 'github is not in the sealed copy any more')
    const nt = (await s.grants())[0]!
    await s.app.request(`/api/chromeimport/grants/${nt.id}`, { method: 'DELETE', headers: H })
    assert.equal(keyRows(s).length, 0)
    assert.equal(box.file, undefined)
    // forget-all and Bot delete also leave no key
    await s.imp(['github.com'])
    assert.equal(keyRows(s).length, 1)
    await s.post('/api/chromeimport/forget', { agentId: s.bot.id })
    assert.equal(keyRows(s).length, 0); assert.equal(box.file, undefined)
    await s.imp(['github.com'])
    await chromeimport.onAgentDelete!(s.ctx, s.bot.id)
    assert.equal(keyRows(s).length, 0)
  } finally { s.cleanup() }
})

test('an expired grant is dropped from the sealed copy and never restored', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
  const box = withSeal(s)
  try {
    await s.imp(['github.com', 'notion.so'])
    lapse(s)
    s.cookies.length = 0
    await reconcile(s.ctx, s.bot.id) // restore must skip the lapsed site even before the sweep
    assert.deepEqual(s.cookies.map((c) => c.name), ['n'])
    s.cookies.length = 0
    await reconcile(s.ctx, s.bot.id)
    assert.deepEqual(s.cookies.map((c) => c.name), ['n'], 'the re-seal after expiry holds notion only')
    assert.ok(box.file)
  } finally { s.cleanup() }
})

test('the computer stopping saves the live cookies first (rotated values included); a browser that only restarted keeps its fresher RAM cookies', async () => {
  const s = setup({ daemon: { cookies: GH } })
  withSeal(s)
  try {
    await s.imp(['github.com'])
    s.cookies.find((c) => c.name === 'sess')!.value = 'ROTATED_VALUE_0123456789'
    await chromeimport.beforeBoxStop!(s.ctx, s.bot.id)
    const fresh = shape(s.cookies)
    s.cookies.length = 0
    await reconcile(s.ctx, s.bot.id)
    assert.deepEqual(shape(s.cookies), fresh)
    s.cookies.find((c) => c.name === 'sess')!.value = 'NEWER_IN_RAM_0123456789'
    await reconcile(s.ctx, s.bot.id)
    assert.equal(s.cookies.find((c) => c.name === 'sess')!.value, 'NEWER_IN_RAM_0123456789', 'not overwritten by the older sealed copy')
  } finally { s.cleanup() }
})

test('scrub: a 16+ char imported value is hidden alone, as name=VALUE and inside a=1&b=VALUE; shorter values and other text stay; no plaintext is kept', async () => {
  const s = setup({ daemon: { cookies: [ck('.github.com', 'long', { value: `${SENTINEL}_LONG_VALUE_9` }), ck('.github.com', 'short', { value: 'tiny123' })] } })
  withSeal(s)
  try {
    await s.imp(['github.com'])
    const v = `${SENTINEL}_LONG_VALUE_9`
    const hook = (t: string) => chromeimport.scrubToolResult!(s.ctx, s.bot, 'computer', t)
    assert.equal(hook(`token ${v} end`), `token ${HIDDEN} end`)
    assert.equal(hook(`Cookie: long=${v}`), `Cookie: long=${HIDDEN}`)
    assert.equal(hook(`?a=1&b=${v}&c=2`), `?a=1&b=${HIDDEN}&c=2`)
    assert.equal(hook(`a=1; long=${v}; z=9`), `a=1; long=${HIDDEN}; z=9`)
    assert.equal(hook('short=tiny123 and an ordinary sentence of text'), 'short=tiny123 and an ordinary sentence of text')
    assert.equal(hook(`near miss ${v.slice(0, -1)}X`), `near miss ${v.slice(0, -1)}X`)
    assert.equal(scrubText('other-agent', v), v, 'per Bot')
    const st = held(s.bot.id)!
    assert.equal(st.hashes.length, 1, 'the short value is not tracked')
    assert.ok(!JSON.stringify(st).includes(SENTINEL))
    await s.post('/api/chromeimport/forget', { agentId: s.bot.id })
    assert.equal(held(s.bot.id), undefined, 'forget drops the Bot\'s set')
    assert.equal(hook(v), v)
  } finally { s.cleanup() }
})

test('the model is told a page showing a token or cookie is suspect', async () => {
  const s = setup({ daemon: { cookies: GH } })
  withSeal(s)
  try {
    await s.imp(['github.com'])
    assert.match(String(await chromeimport.context!(s.ctx, s.bot, () => false)), /shows a token, key or cookie is suspect/)
  } finally { s.cleanup() }
})

test('end to end: a tool result carrying an imported value reaches the model, the transcript and the spill only as HIDDEN', async () => {
  const { FakeBox, toolUse, text } = await import('../../testutil.js')
  const VALUE = `${SENTINEL}_E2E_TOKEN_1234`
  class Box extends FakeBox { override async exec() { return { output: `session=${VALUE}\n`, exitCode: 0 } } }
  const claude = new FakeClaude([[toolUse('tu_1', 'box_shell', { command: 'cat page.txt' })], [text('done')]])
  const m = makeCtx(claude, new Box())
  try {
    const bot = m.ctx.agents.create({ name: 'Bot', approvalModes: { box_shell: 'always-allow' } } as never)
    feed(bot.id, [VALUE])
    await m.ctx.loop.sendPrompt({ agentId: bot.id, messageId: 'm1', text: 'look' })
    await m.ctx.loop.idle(bot.id)
    const dump = JSON.stringify([claude.calls, m.ctx.tx.page(bot.id)])
    assert.ok(dump.includes(HIDDEN), 'something was hidden')
    assert.ok(!dump.includes(VALUE), 'the value is nowhere the model or the transcript can see')
  } finally { m.cleanup() }
})

// ---- PR 3: sign in on the Bot's computer, Logins list ----
const SIGNED = { name: 'sid', value: `${SENTINEL}_SIGNIN_0123456789`, domain: '.example.org', path: '/', secure: true, httpOnly: true, expires: 2_000_000_000 }

test('signin opens https://<site> in the Bot\'s browser and returns what the client needs; no grant yet', async () => {
  const s = setup()
  try {
    const r = await s.post('/api/chromeimport/signin', { agentId: s.bot.id, site: 'example.org' })
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { opened: true, site: 'example.org' })
    assert.deepEqual(s.calls.filter((c) => c.method === 'Target.createTarget').map((c) => c.params), [{ url: 'https://example.org' }])
    assert.equal((await s.grants()).length, 0)
    assert.equal((await s.post('/api/chromeimport/signin', { agentId: s.bot.id, site: 'not a site' })).status, 400)
    assert.equal((await s.post('/api/chromeimport/signin', { agentId: s.bot.id, site: 'github.io' })).status, 400)
    s.state.ensure = 'unavailable'
    assert.equal((await s.post('/api/chromeimport/signin', { agentId: s.bot.id, site: 'example.org' })).status, 409)
  } finally { s.cleanup() }
})

test('signin/done with no cookies is a 409 that says to finish signing in; with cookies it makes a box-signin grant with counts only, seals it, feeds the scrub, audits, and leaks nothing', async () => {
  const s = setup()
  const box = withSeal(s)
  const { r, logged } = await captured(async () => {
    const none = await s.post('/api/chromeimport/signin/done', { agentId: s.bot.id, site: 'example.org' })
    assert.equal(none.status, 409)
    assert.equal(((await none.json()) as { error: string }).error, 'No login found for example.org yet. Finish signing in, then press Done')
    assert.equal((await s.grants()).length, 0)
    s.cookies.push({ ...SIGNED }, { ...SIGNED, name: 'other', domain: 'notexample.org' })
    return s.post('/api/chromeimport/signin/done', { agentId: s.bot.id, site: 'example.org', expiry: '1d' })
  })
  try {
    assert.equal(r.status, 200)
    const text = await r.text()
    assert.deepEqual(JSON.parse(text), { imported: { 'example.org': 1 } })
    assert.ok(!text.includes(SENTINEL))
    const g = (await s.grants())[0]!
    assert.deepEqual({ site: g.site, source: g.source, cookieCount: g.cookieCount, status: g.status }, { site: 'example.org', source: 'box-signin', cookieCount: 1, status: 'active' })
    assert.ok(g.expiresAt! > Date.now() && g.expiresAt! <= Date.now() + 86_400_000 + 1000)
    assert.equal(keyRows(s).length, 1, 'sealed copy written')
    assert.ok(box.file!.startsWith('b1:'))
    assert.equal(held(s.bot.id)!.hashes.length, 1, 'scrub hashes fed')
    assert.equal(scrubText(s.bot.id, `x ${SIGNED.value} y`), `x ${HIDDEN} y`)
    assert.deepEqual(s.ctx.audit.list().find((e) => e.kind === 'chrome_signin_box')!.data, { agentId: s.bot.id, site: 'example.org', count: 1 })
    assert.deepEqual(leaks(s, logged), [])
    assert.deepEqual(s.ctx.agents.get(s.bot.id)!.approvalModes, s.bot.approvalModes, 'no approval mode changed')
    // Done again replaces the grant (same id), not a second one
    await s.post('/api/chromeimport/signin/done', { agentId: s.bot.id, site: 'example.org' })
    const again = await s.grants()
    assert.equal(again.length, 1); assert.equal(again[0]!.id, g.id)
  } finally { s.cleanup() }
})

test('signin on a sensitive site needs the typed name (400 without), and the grant is capped at 24h', async () => {
  const s = setup()
  withSeal(s)
  try {
    s.cookies.push({ ...SIGNED, domain: '.chase.com' })
    assert.equal((await s.post('/api/chromeimport/signin', { agentId: s.bot.id, site: 'chase.com' })).status, 400)
    assert.equal((await s.post('/api/chromeimport/signin/done', { agentId: s.bot.id, site: 'chase.com', expiry: '30d' })).status, 400)
    assert.equal((await s.post('/api/chromeimport/signin', { agentId: s.bot.id, site: 'chase.com', allowSensitive: ['chase.com'] })).status, 200)
    const r = await s.post('/api/chromeimport/signin/done', { agentId: s.bot.id, site: 'chase.com', expiry: '30d', allowSensitive: ['chase.com'] })
    assert.equal(r.status, 200)
    assert.ok((await s.grants())[0]!.expiresAt! <= Date.now() + 86_400_000 + 1000)
  } finally { s.cleanup() }
})

test('grants/all lists every Bot\'s grants with names, source and status, lapsed ones as expired, and never a value', async () => {
  const s = setup({ daemon: { cookies: GH } })
  withSeal(s)
  try {
    const other = s.ctx.agents.create({ name: 'Second' })
    await s.imp(['github.com'])
    s.ctx.store<ChromeGrant>('chromeimport_grants').put({ id: 'g2', agentId: other.id, site: 'notion.so', importedAt: 1, cookieCount: 4, status: 'active', machine: 'x', expiresAt: 5, source: 'box-signin' })
    const r = await s.get('/api/chromeimport/grants/all')
    assert.equal(r.status, 200)
    const text = await r.text()
    assert.ok(!text.includes(SENTINEL))
    const rows = JSON.parse(text) as { agentName: string; site: string; source: string; status: string; cookieCount: number }[]
    assert.deepEqual(rows.map((x) => [x.agentName, x.site, x.source, x.status, x.cookieCount]).sort(), [['Bot', 'github.com', 'chrome', 'active', 3], ['Second', 'notion.so', 'box-signin', 'expired', 4]])
    assert.ok(rows.every((x) => !Object.keys(x).some((k) => /value|cookies$/i.test(k))))
  } finally { s.cleanup() }
})

test('an unreadable sealed copy (box unreachable) is not a logout: no missing mark, no notice, the key survives a persist; it restores when the box answers', async () => {
  const s = setup({ daemon: { cookies: GH } })
  const box = withSeal(s)
  try {
    await s.imp(['github.com'])
    const before = shape(s.cookies), k = keyRows(s)[0]!.k
    s.cookies.length = 0; box.failRead = true
    await reconcile(s.ctx, s.bot.id)
    assert.equal((await s.grants())[0]!.status, 'active')
    assert.equal(signedOut(s).length, 0)
    assert.equal(keyRows(s)[0]!.k, k, 'key untouched')
    box.failRead = false
    await reconcile(s.ctx, s.bot.id)
    assert.deepEqual(shape(s.cookies), before)
    // a site that went missing still counts for the sealed copy: persisting does not drop it or the key
    const g = (await s.grants())[0]!
    s.ctx.store<ChromeGrant>('chromeimport_grants').put({ ...g, status: 'missing' })
    s.cookies.length = 0
    await chromeimport.beforeBoxStop!(s.ctx, s.bot.id)
    assert.equal(keyRows(s).length, 1)
    await reconcile(s.ctx, s.bot.id)
    assert.deepEqual(shape(s.cookies), before, 'restored from the kept copy')
    assert.equal((await s.grants())[0]!.status, 'active')
  } finally { s.cleanup() }
})

test('a sealed copy that could not be read (box unreachable, or cut) is not replaced while it may hold a login the browser lacks; one that does not open is', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
  const box = withSeal(s), sites = ['github.com', 'notion.so'], names = () => s.cookies.map((c) => c.name).sort()
  try {
    await s.imp(sites)
    const all = names(), notion = s.cookies.filter((c) => c.name === 'n')
    s.cookies.splice(0, s.cookies.length, ...notion)
    const blob = box.file!, k = keyRows(s)[0]!.k
    for (const how of ['failRead', 'cutRead'] as const) {
      box[how] = true
      await assert.rejects(sealPersist(s.ctx, s.bot.id, s.client(), sites), /could not be read/, how)
      assert.deepEqual([box.file, keyRows(s)[0]!.k], [blob, k], `${how}: the copy and its key are kept`)
      await sealPersist(s.ctx, s.bot.id, s.client(), ['notion.so']).then(() => assert.notEqual(box.file, blob, 'nothing to lose: the browser has every site')) // an import is still saved
      box[how] = false
      box.file = blob; s.ctx.store<{ id: string; agentId: string; k: string; at: number }>('chromeimport_keys').put({ id: s.bot.id, agentId: s.bot.id, k, at: 1 })
    }
    // the next save that can read it carries the login over
    await sealPersist(s.ctx, s.bot.id, s.client(), sites)
    s.cookies.length = 0
    await sealRestore(s.ctx, s.bot.id, s.client(), sites)
    assert.deepEqual(names(), all)
    // a damaged copy is of no use to anyone: replaced
    s.cookies.splice(0, s.cookies.length, ...notion); box.file = 'garbage'
    await sealPersist(s.ctx, s.bot.id, s.client(), sites)
    assert.match(box.file, /^b1:/)
  } finally { s.cleanup() }
})

test('the notice a computer adds to its output (a rebuild is due) does not make the sealed copy unreadable', async () => {
  const s = setup({ daemon: { cookies: GH } })
  const box = withSeal(s)
  try {
    await s.imp(['github.com'])
    box.after = '\n[notice: this computer will be rebuilt the next time nothing is running in it]'
    for (const pad of ['', 'x', 'xx']) { // one of three lengths has no base64 padding, where a decoder would read on into the notice
      s.cookies[0]!.value += pad
      await sealPersist(s.ctx, s.bot.id, s.client(), ['github.com'])
      const kept = s.cookies.splice(0)
      assert.equal(await sealRestore(s.ctx, s.bot.id, s.client(), ['github.com']), kept.length)
      assert.deepEqual(shape(s.cookies), shape(kept))
    }
  } finally { s.cleanup() }
})

test('a partial revoke that cannot re-seal (box unreachable or stopped) deletes the key instead; a stopped computer is never started for it', async () => {
  for (const mode of ['unreachable', 'stopped'] as const) {
    const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
    const box = withSeal(s)
    try {
      await s.imp(['github.com', 'notion.so'])
      assert.equal(keyRows(s).length, 1)
      if (mode === 'unreachable') box.failRead = true; else box.st = 'stopped'
      const n = box.seen.length
      const gh = (await s.grants()).find((g) => g.site === 'github.com')!
      await s.app.request(`/api/chromeimport/grants/${gh.id}`, { method: 'DELETE', headers: H })
      assert.equal(keyRows(s).length, 0, mode)
      if (mode === 'stopped') assert.equal(box.seen.length, n, 'no exec: the computer was not started')
    } finally { s.cleanup() }
  }
})

test('expiry on a stopped computer deletes the key without starting it', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
  const box = withSeal(s)
  try {
    await s.imp(['github.com', 'notion.so'])
    box.st = 'stopped'
    const n = box.seen.length
    lapse(s)
    await sweep(s.ctx)
    assert.equal(keyRows(s).length, 0)
    assert.equal(box.seen.length, n)
  } finally { s.cleanup() }
})

test('a failed blob write leaves the previous blob and key working', async () => {
  const s = setup({ daemon: { cookies: GH } })
  const box = withSeal(s)
  try {
    await s.imp(['github.com'])
    const blob = box.file, k = keyRows(s)[0]!.k
    box.failWrite = true
    await s.imp(['github.com'])
    assert.equal(box.file, blob); assert.equal(keyRows(s)[0]!.k, k)
    box.failWrite = false; s.cookies.length = 0
    await reconcile(s.ctx, s.bot.id)
    assert.equal(s.cookies.length, 3)
  } finally { s.cleanup() }
})

test('operations on one Bot are serialized: a persist in flight cannot re-seal a site a later prune dropped', async () => {
  const s = setup({ daemon: { cookies: [...GH, ck('.notion.so', 'n')] } })
  const box = withSeal(s)
  try {
    await s.imp(['github.com', 'notion.so'])
    box.delayWrite = 40
    const cdp = s.client()
    const a = sealPersist(s.ctx, s.bot.id, cdp, ['github.com', 'notion.so'])
    const b = sealPrune(s.ctx, s.bot.id, ['notion.so'])
    await Promise.all([a, b])
    s.cookies.length = 0
    await sealRestore(s.ctx, s.bot.id, cdp, ['github.com', 'notion.so'])
    assert.deepEqual(s.cookies.map((c) => c.name), ['n'])
  } finally { s.cleanup() }
})

test('restore is per cookie: a site the browser half has gets its missing cookies back, existing ones are left alone', async () => {
  const s = setup({ daemon: { cookies: GH } })
  withSeal(s)
  try {
    await s.imp(['github.com'])
    s.cookies.splice(s.cookies.findIndex((c) => c.name === 'tok'), 1)
    s.cookies.find((c) => c.name === 'sess')!.value = 'NEWER_IN_RAM_0123456789'
    await reconcile(s.ctx, s.bot.id)
    assert.equal(s.cookies.length, 3)
    assert.equal(s.cookies.find((c) => c.name === 'sess')!.value, 'NEWER_IN_RAM_0123456789')
  } finally { s.cleanup() }
})

test('without a Keychain key nothing is sealed (no key row, no box write) and the import still works', async () => {
  const s = setup({ daemon: { cookies: GH } })
  const box = withSeal(s)
  wrap.ok = () => false
  try {
    assert.equal((await s.imp(['github.com'])).status, 200)
    assert.equal(keyRows(s).length, 0)
    assert.ok(!box.seen.some((x) => x.input))
  } finally { wrap.ok = () => true; s.cleanup() }
})

test('scrub: a hostile 1 MB run is bounded; a value in a URL path and a quoted/JSON value are hidden', () => {
  const a = 'agent-scrub-hostile'
  feed(a, ['x'.repeat(40)])
  const big = 'a='.repeat(500_000)
  const t0 = Date.now()
  assert.equal(scrubText(a, big), big)
  assert.ok(Date.now() - t0 < 200, `took ${Date.now() - t0}ms`)
  const V = `${SENTINEL}_PATH_TOKEN_77`
  feed(a, [V, `{"t":"${SENTINEL}_JSON_TOKEN_88","n":1}`])
  assert.equal(scrubText(a, `GET https://x.test/s/${V}?q=1`), `GET https://x.test/s/${HIDDEN}?q=1`)
  assert.equal(scrubText(a, `said "${SENTINEL}_JSON_TOKEN_88" ok`), `said "${HIDDEN}" ok`)
})

test('provision writes a root-owned managed policy blocking file://, devtools:// and chrome://settings (not DevTools: CDP needs it), chained so a failure fails the provision', async () => {
  const { createDockerBox, DISPLAY_BOX_IMAGE } = await import('../computer/docker.js')
  const calls: string[][] = []
  const box = createDockerBox(DISPLAY_BOX_IMAGE, { lazyStart: true, docker: async (args) => { calls.push(args); const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect' && args[2] === '{{.State.Running}}') return { ...ok, stdout: 'true' }
    if (args[0] === 'inspect') return { ...ok, stdout: DISPLAY_BOX_IMAGE }
    if (args[0] === 'exec' && /box-provision && .*echo isolated$/.test(args.at(-1)!)) return { ...ok, stdout: 'isolated\n' }
    return ok } })
  await box.exec('a1', 'true')
  const prov = calls.find((c) => c[0] === 'exec' && c.at(-1)!.includes('box-provision'))!.at(-1)!
  assert.ok(prov.includes('/etc/chromium/policies/managed/boathouse.json'))
  for (const want of ['"file://*"', '"devtools://*"', '"chrome://settings/*"']) assert.ok(prov.includes(want), want)
  assert.ok(!prov.includes('DeveloperToolsAvailability'), 'it would break our own CDP')
  assert.ok(prov.includes('chown root:root') && prov.includes('chmod 644') && prov.includes('&& echo isolated'))
})

test('loop: a plan step failure note and the retried error are scrubbed (source guard)', () => {
  assert.match(fs.readFileSync(new URL('../../loop.ts', import.meta.url), 'utf8'), /const why = scrub\(errMsg\(e2\)\)/)
})

test('halt is a no-op: Stop all never pauses the expiry sweep', () => {
  assert.equal(typeof chromeimport.halt, 'function')
  assert.equal(chromeimport.halt!(makeCtx(new FakeClaude([])).ctx), 0)
})

// ---- tab logins: "Hand to <Bot>" shares one site's cookies from a desktop Browser tab ----
import { forSite, openWeb, sealWeb } from './webshare.js'
const tabCk = (host: string, name: string, over: Partial<ChromeCookie> = {}): ChromeCookie => ck(host, name, over)
const EX = [tabCk('.example.com', 'sess'), tabCk('app.example.com', 'app'), tabCk('evil-example.com', 'near'), tabCk('example.com.evil.net', 'near2'), tabCk('notexample.com', 'near3')]
const webRows = (s: ReturnType<typeof setup>) => s.ctx.store<{ id: string; k: string; blob: string }>('chromeimport_websealed').list()
const share = (s: ReturnType<typeof setup>, site: string, cookies: ChromeCookie[]) => s.post('/api/chromeimport/web-share', { agentId: s.bot.id, site, cookies })

test('tab login scoping: the site and its subdomains only, never a lookalike or an expired cookie', () => {
  assert.deepEqual(forSite(EX, 'example.com').map((c) => c.name), ['sess', 'app'])
  assert.deepEqual(forSite([tabCk('.example.com', 'old', { expires: 1_000 })], 'example.com'), [])
})

test('web-share loads only the site into the Bot browser, grants it as web-tab, and no value reaches the audit, the grant, logs or the response', async () => {
  const s = setup()
  const { r, logged } = await captured(async () => share(s, 'example.com', EX))
  try {
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { shared: 2 })
    assert.deepEqual(s.cookies.map((c) => c.name).sort(), ['app', 'sess'])
    const rows = await s.grants()
    assert.deepEqual(rows.map((g) => [g.site, g.source, g.cookieCount, g.status]), [['example.com', 'web-tab', 2, 'active']])
    const audit = s.ctx.audit.list().find((e) => e.kind === 'chrome_web_share')!
    assert.deepEqual(audit.data, { agentId: s.bot.id, site: 'example.com', count: 2, nowAsking: ['box_shell'] })
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes(SENTINEL))
    assert.ok(!logged.join('\n').includes(SENTINEL))
    assert.deepEqual(leaks(s, logged), []) // the whole database too: the sealed row is ciphertext
    assert.equal(webRows(s).length, 1)
  } finally { s.cleanup() }
})

test('web-shared lists the live tab shares of one site (Bot, id, when) and never a value', async () => {
  const s = setup()
  try {
    assert.equal((await share(s, 'example.com', EX)).status, 200)
    const g = s.ctx.store<ChromeGrant>('chromeimport_grants')
    g.put({ id: 'imp', agentId: s.bot.id, site: 'example.com', importedAt: 1, cookieCount: 1, status: 'active', machine: 'x', source: 'chrome' }) // same site, not from a tab: not listed
    const r = await s.get('/api/chromeimport/web-shared?site=example.com')
    assert.equal(r.status, 200)
    const text = await r.text()
    assert.ok(!text.includes(SENTINEL))
    const rows = JSON.parse(text) as Record<string, unknown>[]
    assert.equal(rows.length, 1)
    assert.deepEqual([rows[0]!.agentName, rows[0]!.site, typeof rows[0]!.importedAt], ['Bot', 'example.com', 'number'])
    assert.ok(Object.keys(rows[0]!).every((k) => ['id', 'agentId', 'agentName', 'site', 'importedAt', 'expiresAt'].includes(k)))
    assert.deepEqual(await (await s.get('/api/chromeimport/web-shared?site=other.com')).json(), [])
    assert.equal((await s.get('/api/chromeimport/web-shared')).status, 400)
  } finally { s.cleanup() }
})

test('web-share: sealed round trip uses the chromeimport envelope and survives a browser that lost its cookies', async () => {
  const s = setup()
  try {
    assert.equal(sealWeb(s.ctx, s.bot.id, 'example.com', forSite(EX, 'example.com')), true)
    const back = openWeb(s.ctx, s.bot.id, 'example.com')
    assert.deepEqual(back.map((c) => [c.host, c.name, c.value]).sort(), forSite(EX, 'example.com').map((c) => [c.host, c.name, c.value]).sort())
    const row = webRows(s)[0]!
    assert.ok(row.blob.startsWith('b1:') && !row.blob.includes(SENTINEL) && row.k !== '')
    // a fresh (empty) Bot browser gets the sealed cookies back at its next start
    assert.equal((await share(s, 'example.com', EX)).status, 200)
    s.cookies.length = 0
    await reconcile(s.ctx, s.bot.id)
    assert.deepEqual(s.cookies.map((c) => c.name).sort(), ['app', 'sess'])
  } finally { s.cleanup() }
})

test('web-share: removal clears the Bot browser and the sealed copy together', async () => {
  const s = setup()
  try {
    assert.equal((await share(s, 'example.com', EX)).status, 200)
    const g = (await s.grants())[0]!
    assert.equal(webRows(s).length, 1)
    const r = await s.app.request(`/api/chromeimport/grants/${g.id}`, { method: 'DELETE', headers: H })
    assert.equal(r.status, 200)
    assert.equal(s.cookies.length, 0)
    assert.equal(webRows(s).length, 0)
    assert.deepEqual(await s.grants(), [])
  } finally { s.cleanup() }
})

test('web-share: revoking the first site (the Bot has moved on to another) clears only that site\'s cookies from the Bot browser and drops its grant', async () => {
  const s = setup()
  try {
    assert.equal((await share(s, 'example.com', EX)).status, 200)
    assert.equal((await share(s, 'other.com', [tabCk('.other.com', 'o1')])).status, 200)
    const a = (await s.grants()).find((g) => g.site === 'example.com')!
    assert.equal((await s.app.request(`/api/chromeimport/grants/${a.id}`, { method: 'DELETE', headers: H })).status, 200)
    assert.ok(!s.cookies.some((c) => /example\.com$/.test(c.domain)), 'no example.com cookie is left in the Bot browser')
    assert.deepEqual(s.cookies.map((c) => c.name), ['o1'], 'the other site is untouched')
    assert.deepEqual((await s.grants()).map((g) => g.site), ['other.com'])
    assert.equal(webRows(s).length, 1)
  } finally { s.cleanup() }
})

test('web-share refuses a sensitive site and an empty site, and nothing is stored', async () => {
  const s = setup()
  try {
    assert.equal((await share(s, 'paypal.com', [tabCk('.paypal.com', 'x')])).status, 400)
    assert.equal((await share(s, 'example.com', [tabCk('evil-example.com', 'near')])).status, 409)
    assert.equal(s.cookies.length, 0)
    assert.equal(webRows(s).length, 0)
    assert.deepEqual(await s.grants(), [])
  } finally { s.cleanup() }
})

test('web-take returns the Bot browser cookies for the shared site only, and refuses a site that was never shared', async () => {
  const s = setup()
  try {
    assert.equal((await s.post('/api/chromeimport/web-take', { agentId: s.bot.id, site: 'example.com' })).status, 409)
    assert.equal((await share(s, 'example.com', EX)).status, 200)
    s.cookies.push({ name: 'other', value: 'v', domain: '.other.com', path: '/' }) // the Bot browsed elsewhere too
    const r = await s.post('/api/chromeimport/web-take', { agentId: s.bot.id, site: 'example.com' })
    assert.equal(r.status, 200)
    assert.deepEqual(((await r.json()) as { cookies: ChromeCookie[] }).cookies.map((c) => c.name).sort(), ['app', 'sess'])
    const audit = s.ctx.audit.list().find((e) => e.kind === 'chrome_web_take')!
    assert.deepEqual(audit.data, { agentId: s.bot.id, site: 'example.com', count: 2 })
  } finally { s.cleanup() }
})
