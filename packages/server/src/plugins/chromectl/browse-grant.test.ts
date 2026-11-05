import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createApp } from '../../http.js'
import type { Ctx } from '../../ctx.js'
import { dangerHit, skipFloor } from '../../feel.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import { taskGrantLimits } from '../../toolpipeline.js'
import type { TurnState } from '../../tools/types.js'
import { brokerFor } from './broker.js'
import { browseTool, runBrowse, runCall, type BrowseOpts } from './decisions-browser.js'
import { FakeExt, FakeWeb, mkChrome } from './fake-ext.js'
import { clearGrants, grantCovers, grantHost, grantSite, hasGrant, isRootUrl, setSites } from './policy.js'
import { prepareChrome } from './tool.js'
import { runUltrafast } from './ultrafast-browser.js'

const KEY = 'sk-test-SECRET-1234567890'
const HOST = 'app.example.com'
const H = `https://${HOST}`
const WWW = 'www.app.example.com'
const cleanups: (() => unknown)[] = []
const origFetch = globalThis.fetch
afterEach(async () => { globalThis.fetch = origFetch; delete process.env.OPENAI_API_KEY; clearGrants(); for (const c of cleanups.splice(0)) await c() })

const PAGE = { title: 'T', text: 'page text', els: [{ ref: 'b1', role: 'button', name: 'Open' }, { ref: 't1', role: 'textbox', name: 'Search' }, { ref: 'snd', role: 'button', name: 'Send' }] }
const taskGrants = (ctx: Ctx) => ctx.audit.list({ limit: 500 }).filter((a) => a.kind === 'approval_skipped' && (a.data as any).reason === 'task-grant').length
const promise = (g: any) => g.presentation?.fields?.find((f: any) => f.label === 'If approved')?.value as string | undefined

/** A chrome ctx whose gate records calls and answers `v.cur` (null = the real gate). */
async function setup(pages: Record<string, any> = { [`${H}/`]: PAGE }) {
  const web = new FakeWeb(pages)
  web.url = `${H}/`
  const c = await mkChrome(web)
  cleanups.push(c.cleanup)
  process.env.OPENAI_API_KEY = KEY
  const gates: any[] = []
  const v: { cur: any } = { cur: { ok: true, authorizedBy: 'approval' } }
  const real = c.ctx.approvals.gate.bind(c.ctx.approvals)
  c.ctx.approvals.gate = async (p: any) => (gates.push(p), v.cur ?? real(p))
  const turn = { quiet: true, tainted: false, sources: new Set(), source: 'user' } as unknown as TurnState
  const opts = (x: Partial<BrowseOpts> = {}): BrowseOpts => ({ ctx: c.ctx, t: c.t, task: 'look around', source: 'user', quiet: true, grant: { turn, tainted: false, seen: new Set<string>() }, ...x })
  const go = (o: BrowseOpts, m: string, a: Record<string, unknown> = {}) => runCall(o, m, JSON.stringify({ tab_id: null, ...a }), 'c1')
  const deny = () => (v.cur = { ok: false, reason: 'Denied by the owner' })
  /** Run a step that must card: denied, so nothing else mints. Returns the gate call. */
  const asks = async (o: BrowseOpts, m: string, a: Record<string, unknown> = {}) => {
    const before = gates.length, was = v.cur
    deny()
    await assert.rejects(go(o, m, a), /denied by owner/)
    v.cur = was
    assert.equal(gates.length, before + 1, `${m} ${JSON.stringify(a)} should card`)
    return gates.at(-1)
  }
  /** A step that must run with no card, audited as task-grant. */
  const quiet = async (o: BrowseOpts, m: string, a: Record<string, unknown> = {}) => {
    const g = gates.length, n = taskGrants(c.ctx)
    const r = await go(o, m, a)
    assert.equal(gates.length, g, `${m} ${JSON.stringify(a)} should not card`)
    assert.equal(taskGrants(c.ctx), n + 1)
    return r
  }
  /** One approved root navigate: mints the grant when it holds. */
  const mint = async (o: BrowseOpts = opts()) => { await go(o, 'navigate', { url: `${H}/` }); return gates.at(-1) }
  return { ...c, web, gates, v, turn, opts, go, deny, asks, quiet, mint }
}
type S = Awaited<ReturnType<typeof setup>>

test('mint only from a real click: approval mints; standing, auto-mode and auto-review do not', async () => {
  for (const [by, minted] of [['approval', true], ['standing', false], ['auto-mode', false], ['auto-review', false]] as const) {
    const s = await setup()
    s.v.cur = { ok: true, authorizedBy: by }
    const g = await s.mint()
    assert.equal(promise(g), 'For this task only, this Bot can also scroll, read, open the home page and press navigation keys on app.example.com without asking. Clicks, sends, submits, purchases and typing into forms still ask every time. This ends when the task ends or you press Stop all.')
    assert.equal(hasGrant(s.turn, HOST), minted, by)
  }
})

test('real gate: Skip permissions runs the step but mints nothing, and the next scroll cards once Skip is off', async () => {
  const s = await setup()
  s.v.cur = null
  s.ctx.agents.update(s.main.id, { skipPermissions: true })
  await s.mint() // real gate: Skip waives the card, authorizedBy 'standing'
  assert.equal(s.web.url, `${H}/`)
  assert.ok(s.ext.sent.some((m) => m.cmd === 'navigate'), 'the step ran')
  assert.equal(hasGrant(s.turn, HOST), false)
  s.ctx.agents.update(s.main.id, { skipPermissions: false })
  const p = s.go(s.opts(), 'scroll', { direction: 'down', amount: 1 })
  for (let i = 0; i < 300 && !s.ctx.approvals.pending().length; i++) await new Promise((r) => setTimeout(r, 10))
  assert.equal(s.ctx.approvals.pending().length, 1, 'a pending card')
  s.ctx.approvals.resolve(s.ctx.approvals.pending()[0]!.approvalId, 'deny')
  await assert.rejects(p)
})

test('after a grant: scroll, nav key and the bare root run with no gate call', async () => {
  const s = await setup()
  await s.mint()
  assert.equal(s.gates.length, 1)
  const o = s.opts()
  await s.quiet(o, 'scroll', { direction: 'down', amount: 1 })
  await s.quiet(o, 'key', { keys: ['PageDown'] })
  await s.quiet(o, 'navigate', { url: `${H}/` })
  await s.quiet(o, 'new_tab', { url: `${H}/` })
  for (const m of s.ext.sent) for (const k of ['_granted', '_host', '_site', '_allowed', '_sensitive']) assert.equal(k in m.args, false, `${m.cmd} leaked ${k}`)
})

test('after a grant these still card with force: click, type, Enter, invented or task-named path, root with query or hash, /logout, other host, subdomain, port', async () => {
  const s = await setup()
  const o = s.opts({ task: `open ${H}/docs/page and ${H}/logout` }) // a URL the task names is no more trusted than an invented one
  await s.mint(o)
  assert.equal(hasGrant(s.turn, HOST), true)
  const cases: [string, Record<string, unknown>][] = [
    ['click', { target: 'b1' }], ['type', { text: 'hi', target: 't1' }], ['key', { keys: ['Enter'] }],
    ['navigate', { url: `${H}/settings/deactivate` }], ['navigate', { url: `${H}/docs/page` }], ['navigate', { url: `${H}/logout` }], ['navigate', { url: `${H}/?x=1` }], ['navigate', { url: `${H}/#/home` }],
    ['navigate', { url: 'https://other.test/' }], ['navigate', { url: 'https://mail.app.example.com/' }], ['navigate', { url: `${H}:8443/` }], ['navigate', { url: `https://${WWW}/` }],
  ]
  for (const [m, a] of cases) {
    const g = await s.asks(o, m, a)
    assert.equal(g.force, true, `${m} ${JSON.stringify(a)}`)
  }
  for (const m of s.ext.sent) assert.equal('_granted' in m.args, false)
})

const conds: [string, (s: S) => Partial<BrowseOpts> | void][] = [
  ['Ask on chrome', (s) => void s.ctx.settings.put({ toolPolicy: { chrome: 'ask' } })],
  ['Ask on browse', (s) => void s.ctx.settings.put({ toolPolicy: { browse: 'ask' } })],
  ['Ask on browser_scroll and browser_navigate', (s) => void s.ctx.settings.put({ toolPolicy: { browser_scroll: 'ask', browser_navigate: 'ask' } })],
  ['tainted', (s) => ({ grant: { turn: s.turn, tainted: true, seen: new Set<string>() } })],
  ['autoMode', (s) => void s.ctx.agents.update(s.main.id, { autoMode: true })],
  ['auto-review', (s) => void s.ctx.agents.update(s.main.id, { approvalModes: { browser: 'auto-review' } })],
]
test('Ask, taint, Auto and auto-review keep the card: no promise, nothing minted, a live grant is not honoured', async () => {
  for (const [name, apply] of conds) {
    // nothing minted, no promise
    const a = await setup()
    const ex = apply(a)
    const g = await a.mint(a.opts(ex || {}))
    assert.equal(a.gates.length, 1, name)
    assert.equal(promise(g), undefined, name)
    assert.equal(hasGrant(a.turn, HOST), false, name)
    // a live grant minted earlier is dropped
    const b = await setup()
    await b.mint()
    assert.equal(hasGrant(b.turn, HOST), true)
    const ex2 = apply(b)
    const g2 = await b.asks(b.opts(ex2 || {}), 'scroll', { direction: 'down', amount: 1 })
    assert.equal(promise(g2), undefined, name)
    assert.equal(taskGrants(b.ctx), 0, name)
  }
})

test('a sensitive control (Send) cards with force, promises nothing and mints nothing', async () => {
  const s = await setup()
  const g = await s.mint(s.opts()) // anchor so the page is known; then click Send on an ungranted run
  const t2 = { quiet: true, tainted: false, sources: new Set(), source: 'user' } as unknown as TurnState
  const o = s.opts({ grant: { turn: t2, tainted: false, seen: new Set<string>() } })
  s.v.cur = { ok: true, authorizedBy: 'approval' }
  await s.go(o, 'click', { target: 'snd' })
  const last = s.gates.at(-1)
  assert.equal(last.force, true)
  assert.equal(promise(last), undefined)
  assert.equal(hasGrant(t2, HOST), false)
  assert.ok(g)
})

test('danger list: the shared limits refuse when the name or input hits it', async () => {
  const s = await setup()
  const input = { action: 'navigate', command: 'rm -rf /etc/hosts' } // delete-outside is a danger rule with no Skip floor, so only the rule can refuse it
  const o = { t: s.t, owner: 'chromectl', names: ['chrome', 'browse', 'browser_navigate'], surface: 'browser' as const, input, source: 'user' as const, tainted: false }
  assert.equal(dangerHit('browse', input, ['delete-outside']), 'delete-outside', 'the input really hits')
  assert.equal(skipFloor('browse', input), undefined)
  assert.equal(s.ctx.gate.taskGrantOk(o), false)
  s.ctx.settings.put({ assistant: { ...s.ctx.settings.get().assistant, danger: [] } })
  assert.equal(s.ctx.gate.taskGrantOk(o), true, 'with the rule off, the same call is grantable')
  // a floor in the input (the control is a Send) refuses too
  assert.equal(s.ctx.gate.taskGrantOk({ ...o, input: { action: 'click', _sensitive: 'send' } }), false)
})

test('a blocked surface: the real gate refuses and nothing runs', async () => {
  const s = await setup()
  await s.mint()
  s.v.cur = null
  s.ctx.agents.update(s.main.id, { approvalModes: { browser: 'blocked' } })
  const sent = s.ext.sent.length
  await assert.rejects(s.go(s.opts(), 'scroll', { direction: 'down', amount: 1 }), /Blocked by your approval/)
  assert.equal(s.ext.sent.slice(sent).some((m) => m.cmd === 'scroll'), false)
})

test('routine and heartbeat honour nothing and mint nothing; a worker (task, child) honours its own grant', async () => {
  for (const source of ['routine', 'heartbeat'] as const) {
    const s = await setup()
    grantSite(s.turn, HOST) // a live grant on the run
    const g = await s.asks(s.opts({ source }), 'scroll', { direction: 'down', amount: 1 })
    assert.equal(promise(g), undefined, source)
    const s2 = await setup()
    await s2.go(s2.opts({ source }), 'navigate', { url: `${H}/` })
    assert.equal(hasGrant(s2.turn, HOST), false, source)
  }
  const w = await setup()
  const o = w.opts({ source: 'task', child: true })
  await w.mint(o)
  assert.equal(hasGrant(w.turn, HOST), true)
  await w.quiet(o, 'scroll', { direction: 'down', amount: 1 })
})

test('grant absent from the opts: never honoured, never minted, never promised', async () => {
  const s = await setup()
  grantSite(s.turn, HOST)
  const o = s.opts({ grant: undefined })
  const g = await s.asks(o, 'scroll', { direction: 'down', amount: 1 })
  assert.equal(promise(g), undefined)
  const s2 = await setup()
  const g2 = await s2.mint(s2.opts({ grant: undefined }))
  assert.equal(promise(g2), undefined)
  assert.equal(hasGrant(s2.turn, HOST), false)
})

/** The extension answers a navigate/key with `url`, as a redirect or a nav key would. */
const landing = (s: S, url: string, body = 'SECRET PAGE TEXT') => { s.ext.handle = (cmd, a) => (cmd === 'navigate' || cmd === 'key' ? { text: body, url, tabId: 1 } : s.web.handle(cmd, a)) }
const closed = (s: S) => s.ext.sent.some((m) => m.cmd === 'tab_close')

test('redirects under a grant: only the exact host stays open', async () => {
  for (const [name, to, sites] of [['apex to www', `https://${WWW}/`, []], ['www on the trusted list', `https://${WWW}/`, [WWW]], ['port change', `${H}:8443/`, []], ['non-http', 'chrome-error://chromewebdata/', []], ['other host', 'https://evil.test/', []]] as [string, string, string[]][]) {
    const s = await setup()
    setSites(s.ctx, sites)
    await s.mint()
    landing(s, to)
    const r = await s.quiet(s.opts(), 'navigate', { url: `${H}/` })
    assert.match(r.text, /redirected to .*closed/, name)
    assert.match(r.text, /not the site approved for this task/, name)
    assert.equal(closed(s), true, name)
    assert.ok(!r.text.includes('SECRET'), name)
  }
})

test('a nav key that stays on the granted host keeps the tab and returns text; one that leaves closes', async () => {
  const s = await setup()
  await s.mint()
  landing(s, `${H}/next`, 'Pressed PageDown.')
  const r = await s.quiet(s.opts(), 'key', { keys: ['PageDown'] })
  assert.match(r.text, /Pressed PageDown/)
  assert.equal(closed(s), false)
  landing(s, 'https://evil.test/')
  const r2 = await s.quiet(s.opts(), 'key', { keys: ['PageDown'] })
  assert.match(r2.text, /redirected to evil\.test.*closed/)
  assert.equal(closed(s), true)
})

test('an approved card apex to www stays open (unchanged) and mints the apex only', async () => {
  const s = await setup()
  landing(s, `https://${WWW}/`, 'WWW TEXT')
  const r = await s.go(s.opts(), 'navigate', { url: `${H}/` })
  assert.match(r.text, /WWW TEXT/)
  assert.equal(closed(s), false)
  assert.equal(hasGrant(s.turn, HOST), true)
  assert.equal(hasGrant(s.turn, WWW), false)
})

test('forged _granted, _host and _allowed are dropped or overwritten', async () => {
  const s = await setup()
  const g = await s.asks(s.opts(), 'navigate', { url: 'https://other.test/', _granted: true, _host: HOST, _allowed: true })
  assert.equal(g.force, true)
  assert.equal(g.input._granted, false)
  assert.equal(g.input._allowed, false)
  assert.equal(g.input._host, 'other.test')
  const turn = { sources: new Set() } as unknown as TurnState
  const p = await prepareChrome(s.ctx, { action: 'scroll', _granted: true, _host: 'evil.test', _allowed: true }, undefined, turn)
  assert.deepEqual([p._granted, p._allowed, p._host], [false, false, HOST])
  for (const m of s.ext.sent) assert.equal('_granted' in m.args, false)
})

test('isRootUrl: only the bare root', () => {
  assert.equal(isRootUrl('https://a.com/'), true)
  for (const u of ['https://a.com/?q=1', 'https://a.com/#/x', 'https://a.com/x', 'not a url', 'https://u:p@a.com/', 'https://u@a.com/']) assert.equal(isRootUrl(u), false, u)
})

test('credentials in the root URL card with force under a live grant', async () => {
  const s = await setup()
  await s.mint()
  assert.equal((await s.asks(s.opts(), 'navigate', { url: `https://u:p@${HOST}/` })).force, true)
})

test('taskGrantLimits: each limit flips the result; only user and task sources', () => {
  const ok = { tainted: false, hit: false, floor: false, policy: 'allow', blocked: false, vault: false, source: 'user' }
  assert.equal(taskGrantLimits(ok), true)
  assert.equal(taskGrantLimits({ ...ok, source: 'task' }), true)
  for (const flip of [{ tainted: true }, { hit: true }, { floor: true }, { policy: 'ask' }, { policy: 'block' }, { blocked: true }, { vault: true }, { source: 'routine' }, { source: 'heartbeat' }, { source: undefined }]) assert.equal(taskGrantLimits({ ...ok, ...flip }), false, JSON.stringify(flip))
})

// ---- the real loop ----

const BR = (name: string, args: Record<string, unknown>, id: string) => ({ type: 'function_call', name: `browser_${name}`, call_id: id, arguments: JSON.stringify({ tab_id: null, ...args }) })
const SAY = [{ type: 'message', content: [{ type: 'output_text', text: 'done' }] }]

async function mkLoop(script: ConstructorParameters<typeof FakeClaude>[0]) {
  const m = makeCtx(new FakeClaude(script))
  cleanups.push(m.cleanup)
  const app = createApp(m.ctx, 'tok')
  const token = ((await (await app.request('/api/capture/token', { method: 'POST', headers: { authorization: 'Bearer tok' } })).json()) as { token: string }).token
  const web = new FakeWeb({ [`${H}/`]: PAGE })
  const ext = new FakeExt()
  brokerFor(m.ctx).attach(ext)
  ext.say({ type: 'hello', token })
  ext.handle = web.handle
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { browserAgent: 'openai-decisions' })
  process.env.OPENAI_API_KEY = KEY
  return { ...m, web, ext, main }
}
const stubResponses = (steps: any[][]) => { let n = 0; globalThis.fetch = (async () => new Response(JSON.stringify({ output: steps[n++] ?? SAY, usage: {} }), { status: 200 })) as unknown as typeof fetch }
const cardsOf = (ctx: Ctx, id: string) => ctx.tx.page(id).map((e) => e.body).filter((b) => b.kind === 'approval') as any[]
async function drive(m: Awaited<ReturnType<typeof mkLoop>>) {
  const id = m.main.id
  await m.ctx.loop.sendPrompt({ agentId: id, messageId: 'm' + Math.random(), text: 'go', initiator: 'user' })
  let done = false
  void m.ctx.loop.idle(id).then(() => { done = true })
  const asked: any[] = [], seen = new Set<string>()
  while (!done) {
    for (const c of cardsOf(m.ctx, id)) if (c.status === 'pending' && !seen.has(c.approvalId)) { seen.add(c.approvalId); asked.push(c); m.ctx.approvals.resolve(c.approvalId, 'allow-once') }
    await new Promise((r) => setTimeout(r, 10))
  }
  return asked
}

test('real loop: a clean turn\'s first browse cards once, then scrolls run under the grant', async () => {
  const m = await mkLoop([[toolUse('b1', 'browse', { task: `check ${H}/` })], [text('done')]])
  stubResponses([[BR('navigate', { url: `${H}/` }, 'c1')], [BR('scroll', { direction: 'down', amount: 1 }, 'c2')], [BR('scroll', { direction: 'down', amount: 1 }, 'c3')], SAY])
  const asked = await drive(m)
  assert.equal(asked.length, 1, `asked: ${asked.map((a) => a.summary).join(' | ')}`)
  assert.match(promise(asked[0]) ?? '', /open the home page/)
  assert.equal(taskGrants(m.ctx), 2)
})

test('real loop: a second browse in the same turn cards its steps and promises nothing', async () => {
  const m = await mkLoop([[toolUse('b1', 'browse', { task: `check ${H}/` })], [toolUse('b2', 'browse', { task: `check ${H}/ again` })], [text('done')]])
  stubResponses([[BR('navigate', { url: `${H}/` }, 'c1')], SAY, [BR('navigate', { url: `${H}/` }, 'c2')], [BR('scroll', { direction: 'down', amount: 1 }, 'c3')], SAY])
  const asked = await drive(m)
  assert.equal(asked.length, 3, `asked: ${asked.map((a) => a.summary).join(' | ')}`)
  assert.notEqual(promise(asked[0]), undefined, 'the first browse promises')
  assert.equal(promise(asked[1]), undefined)
  assert.equal(promise(asked[2]), undefined)
  assert.equal(taskGrants(m.ctx), 0)
})

test('hash routes: a fragment can carry the route, so it counts for side effects and the root rule', async () => {
  assert.equal(grantCovers('navigate', { url: 'https://a.com/#/logout' }), false)
  assert.equal(isRootUrl('https://a.com/#/x'), false)
  const s = await setup()
  const o = s.opts()
  await s.mint(o)
  assert.equal((await s.asks(o, 'navigate', { url: `${H}/#/settings/deactivate` })).force, true)
  assert.equal((await s.asks(o, 'navigate', { url: `${H}/#/logout` })).force, true)
})

test('a browse grant is its own: it neither reaches the chrome tool nor survives Stop all', async () => {
  const s = await setup()
  const turn = { quiet: true, tainted: false, sources: new Set(), source: 'user' } as unknown as TurnState
  const steps = [[BR('navigate', { url: `${H}/` }, 'a')], [BR('scroll', { direction: 'down', amount: 1 }, 'b')], [BR('scroll', { direction: 'down', amount: 1 }, 'c')]]
  let n = 0
  globalThis.fetch = (async () => { if (n === 2) clearGrants(); return new Response(JSON.stringify({ output: steps[n++] ?? SAY, usage: {} }), { status: 200 }) }) as unknown as typeof fetch
  s.ctx.agents.update(s.main.id, { browserAgent: 'openai-decisions' })
  await browseTool.run({ task: 'look' }, { ctx: s.ctx, t: { ...s.t, agent: s.ctx.agents.get(s.main.id)! }, signal: new AbortController().signal, source: 'user', isChild: false, turn, readBefore: false } as any)
  assert.equal(hasGrant(turn, HOST), false, 'the real turn holds nothing')
  assert.equal(s.gates.length, 2, 'navigate cards; the first scroll rides the grant; after Stop all the next scroll cards')
  assert.equal(taskGrants(s.ctx), 1)
})

test('real loop: after a browse grant, a chrome navigate to an invented path on the host still cards', async () => {
  const m = await mkLoop([[toolUse('b1', 'browse', { task: `check ${H}/` })], [toolUse('s1', 'tool_search', { query: 'chrome' })], [toolUse('c1', 'chrome', { action: 'navigate', url: `${H}/settings/deactivate` })], [text('done')]])
  stubResponses([[BR('navigate', { url: `${H}/` }, 'c1')], SAY])
  const asked = await drive(m)
  assert.equal(asked.length, 2, `asked: ${asked.map((a) => a.summary).join(' | ')}`)
  assert.equal(m.ctx.audit.list({ limit: 200 }).filter((a) => a.kind === 'approval_requested' && (a.data as any).toolName === 'chrome').length, 1, 'the chrome navigate carded')
})

test('nav keys are an allowlist: arrows, paging and Home/End only with no target or a text-like one', () => {
  for (const type of ['div', 'button', 'submit', 'a', 'select-one', 'radio', 'span']) for (const keys of ['ArrowDown', 'PageDown', 'Home', 'ctrl+End']) assert.equal(grantCovers('key', { keys, target: { type } }), false, `${keys} on ${type}`)
  for (const type of ['text', 'search', 'textarea', 'textbox', 'email', 'url', 'tel', 'TEXT']) for (const keys of ['ArrowDown', 'PageDown', 'Home']) assert.equal(grantCovers('key', { keys, target: { type } }), true, `${keys} on ${type}`)
  for (const keys of ['ArrowDown', 'PageDown', 'Home', 'End']) assert.equal(grantCovers('key', { keys }), true, `${keys} no target`)
  for (const keys of ['Tab', 'shift+Tab', 'Escape', 'ctrl+f']) assert.equal(grantCovers('key', { keys, target: { type: 'div' } }), true, keys)
  assert.equal(grantCovers('key', { keys: 'Tab', target: { type: 'password', isPassword: true } }), false)
})

test('scheme: an https grant does not cover http on the same host, and the reverse', async () => {
  assert.equal(grantHost('https://a.com/x'), 'a.com')
  assert.equal(grantHost('http://a.com/x'), 'http://a.com')
  assert.equal(grantHost('https://a.com:8443/'), 'a.com:8443')
  const s = await setup()
  await s.mint()
  assert.equal((await s.asks(s.opts(), 'navigate', { url: `http://${HOST}/` })).force, true)
  const r = await setup()
  await r.mint()
  landing(r, `http://${HOST}/`)
  assert.match((await r.quiet(r.opts(), 'navigate', { url: `${H}/` })).text, /closed/)
  assert.equal(closed(r), true)
  const h = await setup()
  await h.go(h.opts({ task: '' }), 'navigate', { url: `http://${HOST}/` })
  assert.equal(hasGrant(h.turn, `http://${HOST}`), true)
  assert.equal((await h.asks(h.opts(), 'navigate', { url: `${H}/` })).force, true)
})

test('more side-effect words: deactivate, sign_out, log_out; camelCase stays a documented miss', () => {
  for (const u of ['https://a.com/deactivate', 'https://a.com/account/deactivate', 'https://a.com/sign_out', 'https://a.com/log_out', 'https://a.com/log-out', 'https://a.com/x?do=deactivate']) assert.equal(grantCovers('navigate', { url: u }), false, u)
  assert.equal(grantCovers('navigate', { url: 'https://a.com/deleteAccount' }), true, 'documented miss: camelCase is one word to the regex')
})

test('a navigate-type answer with no url closes under a grant (fails closed)', async () => {
  const s = await setup()
  await s.mint()
  s.ext.handle = (cmd, a) => (cmd === 'navigate' ? { text: 'SECRET', tabId: 1 } : s.web.handle(cmd, a))
  const r = await s.quiet(s.opts(), 'navigate', { url: `${H}/` })
  assert.match(r.text, /closed/)
  assert.equal(closed(s), true)
})

// ---- the read guard: after a card-less step, every read is judged on the page it really hit ----

const EVIL = 'https://evil.test/'
const LEFT = /left the site approved/
/** A granted run that has taken one quiet step (scroll), on a fake web with an evil page to be moved to. */
async function quietRun(pages: Record<string, any> = {}) {
  const s = await setup({ [`${H}/`]: PAGE, [EVIL]: { title: 'E', text: 'SECRET Found', els: [{ ref: 'b1', role: 'button', name: 'Open' }] }, 'blob:https://app.example.com/u': { title: 'B', text: 'SECRET', els: [] }, ...pages })
  const o = s.opts({ pollMs: 1 })
  await s.mint(o)
  await s.quiet(o, 'scroll', { direction: 'down', amount: 1 })
  assert.equal(o.grant!.quietStep, true)
  const popup = (url = EVIL) => { s.web.url = url }
  return { ...s, o, popup }
}
const tabCloses = (s: { ext: FakeExt }) => s.ext.sent.filter((m) => m.cmd === 'tab_close').length

test('guard: a popup after a quiet step is refused, current tab or explicit tab id, and nothing is closed', async () => {
  const s = await quietRun()
  s.popup()
  const g = s.gates.length
  await assert.rejects(s.go(s.o, 'get_page_text'), LEFT)
  await assert.rejects(s.go(s.o, 'read_page', { tab_id: 1, filter: 'all' }), LEFT)
  await assert.rejects(s.go(s.o, 'find', { query: 'x' }), LEFT)
  await assert.rejects(s.go(s.o, 'screenshot'), LEFT)
  assert.equal(s.ext.sent.some((m) => m.cmd === 'get_text' || m.cmd === 'read_page' || m.cmd === 'screenshot'), false, 'nothing was read')
  assert.equal(tabCloses(s), 0)
  assert.equal(s.gates.length, g)
})

test('guard: an approved click on the granted host does not lift it (sticky)', async () => {
  const s = await quietRun()
  await s.go(s.o, 'click', { target: 'b1' }) // approved card on HOST
  assert.equal(s.o.grant!.seen.has(HOST), true)
  s.popup()
  await assert.rejects(s.go(s.o, 'get_page_text'), LEFT)
  await assert.rejects(s.go(s.o, 'get_page_text', { tab_id: 1 }), LEFT)
})

test('guard: the page moving between the check and the read returns no text', async () => {
  const s = await quietRun()
  s.ext.handle = (cmd, a) => { if (cmd === 'get_text') { s.popup(); return { text: 'SECRET LEAK' } } return s.web.handle(cmd, a) }
  await assert.rejects(s.go(s.o, 'get_page_text'), (e: Error) => LEFT.test(e.message) && !e.message.includes('SECRET'))
})

test('guard: a screenshot taken after the page moved is not returned', async () => {
  const s = await quietRun()
  s.ext.handle = (cmd, a) => { if (cmd === 'screenshot') { s.popup(); return { text: 'shot', jpegBase64: 'QUJD' } } return s.web.handle(cmd, a) }
  await assert.rejects(s.go(s.o, 'screenshot'), LEFT)
})

test('guard: wait_for stops when the page leaves mid-poll and never says Found', async () => {
  const s = await quietRun()
  let n = 0
  s.ext.handle = (cmd, a) => { if (cmd === 'get_text' && n++ === 0) { const r = { text: 'not yet' }; s.popup(); return r } return s.web.handle(cmd, a) }
  await assert.rejects(s.go(s.o, 'wait_for', { text: 'Found', timeout_ms: 5000 }), LEFT)
})

test('guard: a blob: page after a quiet step is refused; tabs_list stays allowed', async () => {
  const s = await quietRun()
  s.popup('blob:https://app.example.com/u')
  await assert.rejects(s.go(s.o, 'get_page_text'), LEFT)
  assert.match((await s.go(s.o, 'list_tabs')).text, /blob:/)
})

test('guard: a trusted host, a granted host and a host shown on a card may be read', async () => {
  const t = await quietRun()
  setSites(t.ctx, ['evil.test'])
  t.popup()
  assert.match((await t.go(t.o, 'get_page_text')).text, /SECRET/)
  const u = await quietRun()
  u.ctx.settings.put({ toolPolicy: { browse: 'ask' } }) // the click's card mints nothing, so only `seen` can let the read through
  u.popup()
  await u.go(u.o, 'click', { target: 'b1' })
  assert.ok(u.o.grant!.seen.has('evil.test') && !hasGrant(u.turn, 'evil.test'))
  assert.match((await u.go(u.o, 'get_page_text')).text, /SECRET/)
  const v = await quietRun()
  assert.match((await v.go(v.o, 'get_page_text')).text, /page text/) // still on the granted host
})

test('guard: with no quiet step a read sends exactly the commands it always did', async () => {
  const s = await setup()
  const o = s.opts()
  s.ext.sent.length = 0
  await s.go(o, 'get_page_text')
  assert.deepEqual(s.ext.sent.map((m) => m.cmd), ['info', 'get_text'])
})

test('folded cards (run + coalesce) keep the mint rules: only a real click mints, Skip permissions mints nothing', async () => {
  const answer = async (s: S, p: Promise<unknown>) => { let done = false; void p.finally(() => { done = true }); while (!done) { for (const a of s.ctx.approvals.pending()) s.ctx.approvals.resolve(a.approvalId, 'allow-once'); await new Promise((r) => setTimeout(r, 10)) } await p }
  const steps = (s: S, o: BrowseOpts) => (async () => { await s.go(o, 'navigate', { url: `${H}/` }); await s.go(o, 'navigate', { url: `${H}/` }) })()
  const a = await setup()
  a.v.cur = null
  const oa = a.opts({ run: 'r1', quiet: false })
  await answer(a, a.go(oa, 'navigate', { url: `${H}/` }))
  assert.equal(a.gates.at(-1).coalesce, 'chrome/app.example.com')
  assert.equal(hasGrant(a.turn, HOST), true, 'an allow-once click mints')
  const b = await setup()
  b.v.cur = null
  b.ctx.agents.update(b.main.id, { skipPermissions: true })
  const ob = b.opts({ run: 'r1', quiet: false })
  await steps(b, ob)
  assert.equal(b.gates.length, 2)
  assert.equal(b.gates.every((g) => g.run === 'r1' && g.coalesce === 'chrome/app.example.com'), true)
  assert.equal(hasGrant(b.turn, HOST), false, 'Skip permissions (standing) mints nothing, folded or not')
})
