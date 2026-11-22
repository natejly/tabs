import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import fs from 'node:fs'
import { createApp } from '../../http.js'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import type { TurnState } from '../../tools/types.js'
import { brokerFor } from './broker.js'
import { FakeExt, FakeWeb } from './fake-ext.js'
import chromectl from './index.js'
import { presentChrome } from './tool.js'
import { clearGrants, grantCovers, grantSite, hasGrant } from './policy.js'
import { chromeTool, prepareChrome } from './tool.js'

const cleanups: (() => unknown)[] = []
afterEach(async () => { for (const c of cleanups.splice(0)) await c() })

const HOST = 'app.example.com'
const HOME = `https://${HOST}/home`
const APPROVE_TEXT = `For this task only, it can also scroll, read, open pages and use navigation keys on ${HOST}. Clicks, sends, submits, purchases and form typing still ask. Ends with the task or Stop all.`
const page = (els: ConstructorParameters<typeof FakeWeb>[0][string]['els'] = []) => ({ title: 'T', text: 't', els })
const ELS = [
  { ref: 't1', role: 'textbox', name: 'Search' }, { ref: 'r1', role: 'radio', name: 'Plan A' }, { ref: 'sel', role: 'select-one', name: 'Size' },
  { ref: 'snd', role: 'button', name: 'Send' }, { ref: 'pw', role: 'textbox', name: 'Password', password: true }, { ref: 'b1', role: 'button', name: 'Open' },
]
const anchor = { action: 'navigate', url: HOME }

async function mk(script: ConstructorParameters<typeof FakeClaude>[0]) {
  const m = makeCtx(new FakeClaude(script))
  cleanups.push(m.cleanup)
  const app = createApp(m.ctx, 'tok')
  const token = ((await (await app.request('/api/capture/token', { method: 'POST', headers: { authorization: 'Bearer tok' } })).json()) as { token: string }).token
  const web = new FakeWeb({ [HOME]: page(ELS), [`https://${HOST}/other`]: page(ELS) })
  const ext = new FakeExt()
  brokerFor(m.ctx).attach(ext)
  ext.say({ type: 'hello', token })
  ext.handle = web.handle
  return { ...m, app, web, ext, main: m.ctx.agents.ensureMain() }
}
type M = Awaited<ReturnType<typeof mk>>

const rounds = (calls: Record<string, unknown>[]) => [...calls.map((c, i) => [toolUse(`c${i}`, 'chrome', c)]), [text('done')]]
const cards = (ctx: Ctx, id: string) => ctx.tx.page(id).map((e) => e.body).filter((b) => b.kind === 'approval') as any[]
const taskGrants = (ctx: Ctx) => ctx.audit.list({ limit: 500 }).filter((a) => a.kind === 'approval_skipped' && (a.data as any).reason === 'task-grant').length

/** Sends one turn and answers every card with `ans(n)` (n counts cards in this drive). Returns the summaries asked, in order. */
async function drive(m: M, o: { initiator?: 'user' | 'task'; ans?: (n: number) => 'allow-once' | 'deny' } = {}): Promise<{ asks: string[]; texts: (string | undefined)[] }> {
  const id = m.main.id
  const ans = o.ans ?? (() => 'allow-once')
  await m.ctx.loop.sendPrompt({ agentId: id, messageId: 'm' + Math.random(), text: 'go', initiator: o.initiator ?? 'user' })
  let done = false
  void m.ctx.loop.idle(id).then(() => { done = true })
  const asks: string[] = [], texts: (string | undefined)[] = [], seen = new Set<string>()
  while (!done) {
    for (const c of cards(m.ctx, id)) if (c.status === 'pending' && !seen.has(c.approvalId)) {
      seen.add(c.approvalId);
      asks.push(c.summary)
      texts.push(c.presentation?.fields?.find((f: any) => f.label === 'If approved')?.value)
      m.ctx.approvals.resolve(c.approvalId, ans(asks.length - 1))
    }
    await new Promise((r) => setTimeout(r, 10))
  }
  return { asks, texts }
}
/** anchor (asked, approved) then `calls`; later asks are denied so nothing else mints a grant. */
async function after(calls: Record<string, unknown>[], o: { prep?: (m: M) => void } = {}) {
  const m = await mk(rounds([anchor, ...calls]))
  o.prep?.(m)
  const r = await drive(m, { ans: (n) => (n === 0 ? 'allow-once' : 'deny') })
  return { m, ...r }
}

test('policy: grantCovers is deny by default', () => {
  const ok = (a: string, o: Parameters<typeof grantCovers>[1] = {}) => grantCovers(a, o)
  assert.equal(ok('scroll'), true)
  assert.equal(ok('navigate', { url: 'https://a.com/x?q=1' }), true)
  assert.equal(ok('tab_new', { url: 'https://a.com/' }), true)
  assert.equal(ok('tab_new'), false)
  for (const a of ['click', 'type', 'tab_close', 'tab_switch', 'handoff', 'weird']) assert.equal(ok(a), false, a)
  for (const u of ['https://a.com/logout', 'https://a.com/account/sign-out', 'https://a.com/cart/checkout', 'https://a.com/x?do=delete', 'https://a.com/a/pay', 'https://a.com/unsubscribe/42', 'https://a.com/?action=transfer', 'https://a.com/donate', 'https://a.com/Order/1', 'https://a.com/send', 'https://a.com/x?do=submit', 'https://a.com/publish/1']) assert.equal(ok('navigate', { url: u }), false, u)
  assert.equal(ok('navigate', { url: 'https://a.com/payments-history' }), true) // word-ish, not substring: documented ceiling
  assert.equal(ok('navigate', { url: 'not a url' }), false)
  for (const k of ['PageDown', 'pageup', 'Home', 'End', 'Tab', 'shift+Tab', 'Escape', 'ArrowDown', 'ArrowUp', 'shift+ArrowDown', 'ctrl+End', 'cmd+f', 'Meta+g', 'ctrl+a']) assert.equal(ok('key', { keys: k }), true, k)
  for (const k of ['Enter', 'Return', 'Space', ' ', 'a', 'Backspace', 'Delete', 'ctrl+v', 'ctrl+x', 'ctrl+z', 'ctrl+c', 'alt+left', 'cmd+left', 'Tab Enter', 'Tab+Enter', 'shift+enter', ' Down', 'Down ', 'up', 'down', 'left', 'right', 'esc', 'shift+down', 'command+a', 'Down',  'ctrl+Enter', '']) assert.equal(ok('key', { keys: k }), false, JSON.stringify(k))
  for (const type of ['radio', 'checkbox', 'range', 'number', 'date', 'time', 'datetime-local', 'month', 'week', 'color', 'select-one', 'select-multiple']) assert.equal(ok('key', { keys: 'ArrowDown', target: { type } }), false, type)
  assert.equal(ok('key', { keys: 'ArrowDown', target: { type: 'textbox', inForm: true } }), true) // caret in a text field
  assert.equal(ok('key', { keys: 'ArrowDown', target: { isPassword: true } }), false)
})

test('grants: keyed by turn, exact host, cleared by clearGrants', () => {
  const t1 = { sources: new Set() } as unknown as TurnState, t2 = { sources: new Set() } as unknown as TurnState
  grantSite(t1, 'docs.google.com')
  assert.equal(hasGrant(t1, 'docs.google.com'), true)
  assert.equal(hasGrant(t1, 'mail.google.com'), false)
  assert.equal(hasGrant(t1, 'google.com'), false)
  assert.equal(hasGrant(t1, 'docs.google.com:8443'), false)
  assert.equal(hasGrant(t2, 'docs.google.com'), false)
  clearGrants()
  assert.equal(hasGrant(t1, 'docs.google.com'), false)
})

test('one approval covers scroll, open, navigation keys on that host; no card, audited as task-grant', async () => {
  const { m, asks, texts } = await after([
    { action: 'scroll', direction: 'down' }, { action: 'read_page' }, { action: 'navigate', url: `https://${HOST}/other` }, { action: 'tab_new', url: `https://${HOST}/home` },
    { action: 'key', keys: 'PageDown' }, { action: 'key', keys: 'ArrowDown', ref: 't1' }, { action: 'key', keys: 'ctrl+End' },
  ])
  assert.equal(asks.length, 1, 'only the first action on the site asked')
  assert.match(asks[0], /Open https:\/\/app\.example\.com/)
  assert.equal(texts[0], APPROVE_TEXT)
  assert.equal(taskGrants(m.ctx), 6) // every gated follow-up; read_page is never gated
  assert.deepEqual(m.web.log.filter((l) => l.startsWith('key')), ['key PageDown', 'key ArrowDown', 'key ctrl+End'])
  for (const s of m.ext.sent) for (const k of ['_granted', '_host', '_site', '_allowed', '_sensitive']) assert.equal(k in s.args, false, `${s.cmd} leaked ${k}`)
})

/** anchor, then each call followed by a granted scroll (resets the denial streak): every call must ask, the scrolls must not. */
const allAsk = async (calls: Record<string, unknown>[], o?: Parameters<typeof after>[1]) => {
  const { asks, m } = await after(calls.flatMap((c) => [c, { action: 'scroll' }]), o)
  assert.equal(asks.length, 1 + calls.length, `asked for: ${asks.join(' | ')}`)
  assert.equal(taskGrants(m.ctx), calls.length)
}

test('other host, subdomain, port, cross-site, side-effect URLs ask', async () => {
  const urls = ['https://mail.example.com/', 'https://example.com/', `https://${HOST}:8443/home`, 'https://evil.test/', `https://${HOST}/logout`, `https://${HOST}/cart/checkout`, `https://${HOST}/x?action=delete`]
  await allAsk(urls.map((url) => ({ action: 'navigate', url })))
  await allAsk(urls.map((url) => ({ action: 'tab_new', url })))
})

test('click, type and tab_new without a URL always ask', async () => {
  await allAsk([{ action: 'click', ref: 'b1' }, { action: 'type', ref: 't1', text: 'hi' }, { action: 'tab_new' }])
})

test('keys that act (Enter, Space, letters, delete, paste, chords) ask', async () => {
  const k = (keys: string[]) => keys.map((keys) => ({ action: 'key', keys, ref: 't1' })) // a run is capped in tool rounds
  await allAsk(k(['Enter', 'Space', 'a', 'up', 'down', 'esc', 'shift+down']))
  await allAsk(k(['command+a', 'Backspace', 'Delete', 'ctrl+v', 'ctrl+x']))
  await allAsk(k(['ctrl+z', 'alt+left', 'cmd+left', 'Tab Enter', 'Tab+Enter', 'shift+enter']))
})

test('arrows on value controls, a Send control and a password field ask', async () => {
  await allAsk(['r1', 'sel', 'snd', 'pw'].map((ref) => ({ action: 'key', keys: 'ArrowDown', ref })))
})

test('a sensitive approval mints nothing (and its card promises nothing)', async () => {
  const m = await mk(rounds([{ action: 'click', ref: 'snd' }, { action: 'scroll', direction: 'down' }]))
  m.web.url = HOME
  const { asks, texts } = await drive(m)
  assert.equal(asks.length, 2)
  assert.equal(texts[0], undefined)
  assert.equal(taskGrants(m.ctx), 0)
})

test('a new turn asks again', async () => {
  const m = await mk([...rounds([anchor, { action: 'scroll' }]), ...rounds([{ action: 'scroll' }])])
  assert.equal((await drive(m)).asks.length, 1)
  assert.equal((await drive(m, { ans: () => 'deny' })).asks.length, 1)
})

test('workers: own card, own grant, nothing inherited either way', async () => {
  // parent run, then a child run (source task) on the same Bot; each is its own TurnState.
  const m = await mk([...rounds([anchor, { action: 'scroll' }]), ...rounds([{ action: 'scroll' }, { action: 'navigate', url: `https://${HOST}/other` }, { action: 'scroll' }]), ...rounds([{ action: 'scroll' }])])
  assert.equal((await drive(m)).asks.length, 1)
  assert.equal(taskGrants(m.ctx), 1)
  const t = { agent: m.main, tAgentId: m.main.id, tSessionId: m.main.currentSessionId, mSessionId: m.main.currentSessionId }
  const child = async () => {
    m.ctx.msgs.append(t.mSessionId, { role: 'user', content: [{ type: 'text', text: 'work' }] })
    let done = false
    const p = m.ctx.loop.runConversation({ t, signal: new AbortController().signal, child: true, quiet: true, source: 'task' }).then(() => { done = true })
    const asks: string[] = []
    while (!done) {
      for (const c of cards(m.ctx, m.main.id)) if (c.status === 'pending') { asks.push(c.summary); m.ctx.approvals.resolve(c.approvalId, 'allow-once') }
      await new Promise((r) => setTimeout(r, 10))
    }
    await p
    return asks
  }
  const asks = await child()
  assert.equal(asks.length, 1, "the child's first scroll asked (the parent's grant is not inherited)")
  assert.match(asks[0], /Scroll/)
  assert.equal(taskGrants(m.ctx), 3, "that approval then covered the child's own open and scroll")
  assert.equal((await drive(m, { ans: () => 'deny' })).asks.length, 1, "the child's grant is not the parent's")
})

test('Ask policy is still honoured', async () => {
  const m = await mk(rounds([anchor, { action: 'scroll' }]))
  m.ctx.settings.put({ toolPolicy: { chrome: 'ask' } })
  const { asks, texts } = await drive(m)
  assert.equal(asks.length, 2)
  assert.equal(texts[0], undefined, 'no promise under Ask')
  assert.equal(taskGrants(m.ctx), 0)
})

test('a blocked surface still refuses', async () => {
  const b = await mk(rounds([anchor, { action: 'scroll' }]))
  b.ctx.agents.update(b.main.id, { approvalModes: { browser: 'blocked' } })
  assert.equal((await drive(b)).asks.length, 0)
  assert.deepEqual(b.web.log, [])
})

test('Stop all (plugin halt) and the extension Stop clear grants', async () => {
  const m = await mk([])
  const turn = { sources: new Set() } as unknown as TurnState
  grantSite(turn, HOST)
  await chromectl.halt!(m.ctx)
  assert.equal(hasGrant(turn, HOST), false)
  grantSite(turn, HOST)
  m.ext.say({ type: 'state', stopped: true })
  assert.equal(hasGrant(turn, HOST), false)
})

test('prepare: _granted and _host are always computed here, never taken from the model; MCP (no turn) is never granted', async () => {
  const m = await mk([])
  m.web.url = HOME
  const turn = { sources: new Set() } as unknown as TurnState
  const c = { ctx: m.ctx, t: { agent: m.main, tAgentId: m.main.id, tSessionId: m.main.currentSessionId, mSessionId: m.main.currentSessionId }, turn, signal: new AbortController().signal }
  const forged = { action: 'scroll', _granted: true, _host: 'evil.test', _allowed: true }
  const p0 = await chromeTool.prepare!(forged, c)
  assert.deepEqual([p0._granted, p0._host, p0._allowed], [false, HOST, false])
  assert.equal(chromeTool.destructive!(p0), true)
  assert.equal(chromeTool.taskGrant!(p0), false)
  grantSite(turn, HOST)
  const p1 = await chromeTool.prepare!({ action: 'scroll', _host: 'evil.test' }, c)
  assert.deepEqual([p1._granted, p1._host], [true, HOST])
  assert.equal(chromeTool.destructive!(p1), false)
  assert.equal(chromeTool.taskGrant!(p1), true)
  assert.equal((await prepareChrome(m.ctx, { action: 'scroll' }, undefined, undefined))._granted, false) // MCP path
  assert.equal((await chromeTool.prepare!({ action: 'key', keys: 'Enter', ref: 't1' }, c))._granted, false)
  // a different tab on another host: not covered
  m.web.url = 'https://mail.example.com/'
  assert.equal((await chromeTool.prepare!({ action: 'scroll' }, c))._granted, false)
})

test('the allowlist cannot drift from control.js KEYS: every plain allowlisted name is a KEYS name', () => {
  const src = fs.readFileSync(new URL('../../../../../clients/browser-extension/control.js', import.meta.url), 'utf8')
  const names = [...src.match(/const KEYS = \{([^}]*)\}/)![1].matchAll(/(\w+): \[/g)].map((x) => x[1].toLowerCase())
  assert.ok(names.length > 10)
  const keys = ['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'tab', 'pageup', 'pagedown', 'home', 'end', 'escape']
  for (const k of keys) assert.ok(names.includes(k), k)
  for (const k of ['up', 'down', 'left', 'right', 'esc', 'command']) assert.equal(grantCovers('key', { keys: k }) || grantCovers('key', { keys: `${k}+a` }), false, k)
  // every other bare name the allowlist accepts must be a KEYS name
  for (const k of [...names, 'a', 'b', 'up', 'down', 'esc', 'f1']) if (grantCovers('key', { keys: k })) assert.ok(names.includes(k), k)
})

/** A run that is not the owner's chat turn (routine/heartbeat), on the main Bot, answering every card. */
async function runAs(m: M, source: 'routine' | 'heartbeat') {
  const t = { agent: m.main, tAgentId: m.main.id, tSessionId: m.main.currentSessionId, mSessionId: m.main.currentSessionId }
  m.ctx.msgs.append(t.mSessionId, { role: 'user', content: [{ type: 'text', text: 'work' }] })
  let done = false
  const p = m.ctx.loop.runConversation({ t, signal: new AbortController().signal, quiet: true, source }).then(() => { done = true })
  const asks: string[] = []
  while (!done) {
    for (const c of cards(m.ctx, m.main.id)) if (c.status === 'pending') { asks.push(c.summary); m.ctx.approvals.resolve(c.approvalId, 'allow-once') }
    await new Promise((r) => setTimeout(r, 10))
  }
  await p
  return asks
}
const decideOn = (m: M) => m.ctx.settings.put({ assistant: { ...m.ctx.settings.get().assistant, decide: true } })

test('a routine run mints nothing, even with decide on', async () => {
  const m = await mk(rounds([anchor, { action: 'scroll' }]))
  decideOn(m)
  const asks = await runAs(m, 'routine')
  assert.equal(asks.length, 2, `asked for: ${asks.join(' | ')}`)
  assert.equal(taskGrants(m.ctx), 0)
})

test('with decide on, an ungranted action on an unallowed site and a sensitive one after a grant still ask', async () => {
  const m = await mk(rounds([anchor, { action: 'scroll' }, { action: 'click', ref: 'snd' }]))
  m.web.url = HOME
  decideOn(m)
  const { asks } = await drive(m)
  assert.equal(asks.length, 2, `asked for: ${asks.join(' | ')}`)
  assert.match(asks[0], /Open/)
  assert.match(asks[1], /Click/)
})

test('the real Stop all (interruptAll) clears grants through the plugin halt hook', async () => {
  const m = await mk([])
  const turn = { sources: new Set() } as unknown as TurnState
  grantSite(turn, HOST)
  m.ctx.loop.interruptAll()
  assert.equal(hasGrant(turn, HOST), false)
})

test('the approval card promise plus warning stays short and says what still asks', () => {
  const p = presentChrome({ action: 'navigate', _host: HOST, _site: HOST, _allowed: false }, { taskGrantable: true })
  const text = `${p.fields!.find((f) => f.label === 'If approved')!.value} ${p.warning}`
  assert.ok(text.split(/\s+/).length < 60, text)
  for (const part of ['this task only', HOST, 'Clicks, sends, submits, purchases', 'form typing', 'still ask', 'Stop all']) assert.ok(text.includes(part), part)
  assert.ok(!/Always allow/.test(text))
})
