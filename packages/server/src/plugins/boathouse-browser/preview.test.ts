import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { ownerInput, take } from './control.js'
import { startMcpHost } from '../claude-plan/mcphost.js'
import { guardOpts } from './net.js'
import { grantHost } from './policy.js'
import { relayOf } from './relay.js'
import * as B from './session.js'
import { ACTIONS, browserTool, prepareBrowser } from './tool.js'

// B3: preview_open and driving a preview tab (a loopback dev server in the Bot's own Preview tab), and evaluate on that tab only.
const cleanups: (() => unknown)[] = []
afterEach(() => { for (const c of cleanups.splice(0)) c() })
const bot = 'bot1'
type Call = { method: string; params?: any }
function setup(o: { tabs?: B.TargetInfo[]; tainted?: boolean } = {}) {
  const m = makeCtx(new FakeClaude([]))
  cleanups.push(m.cleanup)
  const { ctx } = m
  ;(ctx.cfg as { port: number }).port = 4777
  const calls: Call[] = []
  const tabs = new Map<string, B.TargetInfo>((o.tabs ?? []).map((t) => [t.targetId, t]))
  let next = 100
  const cdp = {
    async send(method: string, params: any) {
      calls.push({ method, params })
      switch (method) {
        case 'Target.getTargets': return { targetInfos: [...tabs.values()] }
        case 'Target.attachToTarget': return { sessionId: 'sid-' + params.targetId }
        case 'Boathouse.status': return { loading: false }
        case 'Boathouse.evaluate': return { result: { type: 'number', value: 42 } }
        case 'Runtime.evaluate': return { result: { value: 'Dev page' } }
        case 'Accessibility.getFullAXTree': return { nodes: [{ role: { value: 'button' }, name: { value: 'Add' }, backendDOMNodeId: 9 }] }
        case 'DOM.resolveNode': return { object: { objectId: 'o1' } }
        case 'Runtime.callFunctionOn': return { result: { value: { text: 'Add', type: 'button' } } }
        case 'DOM.getContentQuads': return { quads: [[0, 0, 10, 0, 10, 10, 0, 10]] }
        default: return {}
      }
    },
  } as any
  const s: B.Session = { agentId: bot, l: { desktop: true, close() {}, onExit() {}, cdp } as any, cdp, lastUsed: Date.now(), busy: 0, sids: new Map(), startedAt: Date.now(), current: [...tabs.keys()][0] }
  B.browsersOf(ctx).sessions.set(bot, s)
  const relay = relayOf(ctx)
  relay.connected = () => true
  const relayCalls: Call[] = []
  relay.call = (async (_a: string, method: string, params?: any) => {
    relayCalls.push({ method, params })
    if (method === 'Boathouse.openPreview') { const id = params.targetId ?? `t${next++}`; tabs.set(id, { targetId: id, type: 'page', title: 'Dev', url: params.url, preview: true }); return { targetId: id } }
    return {}
  }) as never
  const turn = { sources: new Set(), tainted: !!o.tainted, source: 'user' } as any
  const c = { ctx, t: { agent: { id: bot, name: 'Scout' }, tAgentId: bot, tSessionId: 's' }, turn, signal: new AbortController().signal, attach() {} } as any
  const prep = (i: Record<string, unknown>) => prepareBrowser(c, i)
  const run = async (i: Record<string, unknown>, over: Record<string, unknown> = {}) => String(await browserTool.run({ ...(await prepareBrowser(c, i)), ...over }, c).catch((e: Error) => `ERR ${e.message}`))
  /** What the owner's Allow does for a prepared call. */
  const approve = async (i: Record<string, unknown>) => { const p = await prepareBrowser(c, i); browserTool.approved?.(p, { ctx, t: c.t, turn, always: false, ownerAlways: false } as never); return p }
  return { ctx, s, tabs, calls, relayCalls, c, turn, prep, run, approve }
}
const dev = (extra: Partial<B.TargetInfo> = {}): B.TargetInfo => ({ targetId: 'tP', type: 'page', title: 'Dev', url: 'http://localhost:3000/', preview: true, ...extra })
const web = (extra: Partial<B.TargetInfo> = {}): B.TargetInfo => ({ targetId: 'tW', type: 'page', title: 'Web', url: 'https://example.com/', ...extra })
const snap = (s: B.Session, targetId = 'tP') => { s.snap = { id: 'sn1', targetId, epoch: 0, refs: new Map([['e1', { backend: 9, role: 'button', name: 'Add' }]]) } }
const ref = { snapshotId: 'sn1', ref: 'e1' }

test('the tool offers preview_open and evaluate with strict-valid parameters', () => {
  for (const a of ['preview_open', 'evaluate']) assert.ok(ACTIONS.includes(a as never) && (browserTool.properties.action as { enum: string[] }).enum.includes(a), a)
  for (const k of ['port', 'expression']) assert.ok(k in browserTool.properties, k)
})

test('preview_open refuses everything that is not a loopback dev server, before any card', async () => {
  const { prep } = setup()
  for (const u of ['https://example.com', 'http://example.com:3000', 'http://127.0.0.1@evil.com/', 'http://localhost.evil.com:3000/', 'http://127.0.0.1.evil.com/', 'http://0x08080808/', 'http://134744072/', 'http://10.0.0.5:3000/', 'http://169.254.169.254/', 'https://localhost.evil.com:3000/', 'https://foo.localhost.evil.com/', 'https://evil.com/foo.localhost', 'https://10.0.0.5:3000/', 'file:///etc/passwd', 'ftp://localhost/', 'http://127-0-0-1.nip.io:3000/']) await assert.rejects(prep({ action: 'preview_open', url: u }), /Preview only opens servers on this Mac/, u)
  await assert.rejects(prep({ action: 'preview_open' }), /Name the dev server/)
  // https and *.localhost are dev servers too (browser-agent-14), judged by the same rules: the same Tabs-itself refusal, and the same card
  assert.equal(((await prep({ action: 'preview_open', url: 'https://localhost:3000/' }))._site), 'localhost:3000')
  assert.equal(((await prep({ action: 'preview_open', url: 'http://app.localhost:3000/' }))._site), 'app.localhost:3000')
  for (const u of ['https://localhost:4777/', 'https://app.localhost:4777/']) await assert.rejects(prep({ action: 'preview_open', url: u }), /Tabs itself/, u)
  for (const u of ['http://127.0.0.1:4777/', 'http://localhost:4777/', 'http://[::1]:4777/x', 'http://0.0.0.0:4777/']) await assert.rejects(prep({ action: 'preview_open', url: u }), /Tabs itself/, u)
  await assert.rejects(prep({ action: 'preview_open', port: 4777 }), /Tabs itself/)
  // a number that really is loopback is judged as that host
  assert.equal(((await prep({ action: 'preview_open', url: 'http://2130706433:3000/' }))._site), '127.0.0.1:3000')
  assert.equal(((await prep({ action: 'preview_open', port: 3000 }))._site), 'localhost:3000')
})

test('the first preview_open of a host:port asks (a floor Skip permissions does not waive); approving grants that host:port for the run only', async () => {
  const { prep, approve, ctx } = setup()
  const first = await prep({ action: 'preview_open', port: 3000 })
  assert.equal(first._allowed, false); assert.equal(first._sensitive, 'takeover'); assert.equal(browserTool.destructive?.(first), true); assert.equal(browserTool.skipApproval?.(first, {} as never), false)
  const card = await browserTool.present!(ctx, first, {} as never)
  assert.equal(card.title, 'Let Scout open localhost:3000?')
  await approve({ action: 'preview_open', port: 3000 })
  const again = await prep({ action: 'preview_open', port: 3000 })
  assert.equal(again._allowed, true); assert.equal(again._sensitive, undefined); assert.equal(browserTool.skipApproval?.(again, {} as never), true, 'no second card in the same run')
  // the grant is for this run: a new run (new TurnState) asks again
  const fresh = await prepareBrowser({ ...setup().c, ctx, turn: { sources: new Set(), tainted: false, source: 'user' } } as never, { action: 'preview_open', port: 3000 })
  assert.equal(fresh._sensitive, 'takeover')
})

test('a grant for one spelling never covers another: localhost, 127.0.0.1 and [::1] are different services', async () => {
  const { prep, approve } = setup()
  await approve({ action: 'preview_open', url: 'http://localhost:3000' })
  assert.equal((await prep({ action: 'preview_open', url: 'http://localhost:3000/x' }))._allowed, true)
  for (const u of ['http://127.0.0.1:3000/', 'http://[::1]:3000/', 'http://localhost:3001/']) assert.equal((await prep({ action: 'preview_open', url: u }))._sensitive, 'takeover', u)
  assert.equal(grantHost('http://localhost:3000/'), 'http://localhost:3000')
})

test('a tainted run asks for the port every time, even one granted earlier in an untainted turn', async () => {
  const { prep, approve, turn } = setup()
  await approve({ action: 'preview_open', port: 3000 })
  assert.equal((await prep({ action: 'preview_open', port: 3000 }))._allowed, true)
  turn.tainted = true // the run read a web page since
  const p = await prep({ action: 'preview_open', port: 3000 })
  assert.equal(p._allowed, false); assert.equal(p._sensitive, 'takeover'); assert.equal(browserTool.destructive?.(p), true)
})

test('preview_open runs: opens the tab through the relay, returns its id and page, reuses the Bot\'s own preview tab, and refuses under the owner\'s hold', async () => {
  const { run, relayCalls, s, tabs } = setup({ tabs: [web()] })
  const out = await run({ action: 'preview_open', port: 3000 }, { _sensitive: undefined })
  assert.match(out, /^tabId t100\n/)
  assert.deepEqual(relayCalls.find((x) => x.method === 'Boathouse.openPreview')!.params, { url: 'http://localhost:3000/', internal: [4777] }, 'the call tells main which ports are Tabs\'s own')
  assert.equal(s.current, 't100')
  relayCalls.length = 0
  await run({ action: 'preview_open', url: 'http://localhost:3001/' })
  assert.deepEqual(relayCalls.find((x) => x.method === 'Boathouse.openPreview')!.params, { url: 'http://localhost:3001/', internal: [4777], targetId: 't100' }, 'the same tab, re-pointed')
  assert.equal([...tabs.values()].filter((t) => t.preview).length, 1)
})

test('acts on a preview tab need the port granted for this run; a granted preview acts without a card per click', async () => {
  const { prep, approve, s } = setup({ tabs: [dev()] })
  snap(s)
  await assert.rejects(prep({ action: 'read_page' }), /not approved for this run.*preview_open/)
  await assert.rejects(prep({ action: 'click', ...ref }), /not approved for this run/)
  await approve({ action: 'preview_open', port: 3000 })
  for (const i of [{ action: 'read_page' }, { action: 'click', ...ref }, { action: 'type', ...ref, text: 'hi' }, { action: 'hover', ...ref }, { action: 'scroll' }, { action: 'console' }, { action: 'wait_for', text: 'x' }, { action: 'resize', text: 'phone' }]) {
    const p = await prep(i)
    assert.equal(p._allowed, true, JSON.stringify(i)); assert.equal(browserTool.destructive?.(p), false, JSON.stringify(i)); assert.equal(p._site, 'localhost:3000')
  }
})

test('a granted preview still asks for sensitive controls (a password field, payment) and never reads as a trusted site', async () => {
  const { prep, approve, s, calls } = setup({ tabs: [dev()] })
  snap(s)
  await approve({ action: 'preview_open', port: 3000 })
  const orig = s.cdp.send.bind(s.cdp)
  ;(s.cdp as any).send = async (m: string, p: any, sid?: string) => (m === 'Runtime.callFunctionOn' ? { result: { value: { text: 'Pay now', type: 'button' } } } : orig(m, p, sid))
  const p = await prep({ action: 'click', ...ref })
  assert.equal(p._sensitive, 'payment'); assert.equal(browserTool.skipApproval?.(p, {} as never), false)
  void calls
})

test('preview acts keep the shared-tab rules: the owner using the tab pauses acts, reads still work', async () => {
  const { c, approve, s, ctx } = setup({ tabs: [dev()] })
  snap(s)
  await approve({ action: 'preview_open', port: 3000 })
  const ins = [{ action: 'click', ...ref }, { action: 'evaluate', expression: '1' }, { action: 'type', ...ref, text: 'x' }]
  const prepared = await Promise.all(ins.map((i) => prepareBrowser(c, i))) // judged before the owner touched the tab
  ownerInput(ctx, bot, 'tP')
  for (const p of prepared) assert.match(String(await browserTool.run(p, c)), /^The owner is using this tab right now/, String(p.action))
  assert.doesNotMatch(String(await browserTool.run(await prepareBrowser(c, { action: 'get_text' }), c)), /owner is using/)
})

test('evaluate: only on a preview tab; refused on a Bot web tab and on a handed owner tab, in prepare and in run', async () => {
  const { prep, run, approve, relayCalls, s, calls } = setup({ tabs: [web(), dev({ targetId: 'tP' }), web({ targetId: 'tO', owner: true })] })
  await approve({ action: 'preview_open', port: 3000 })
  for (const tabId of ['tW', 'tO']) await assert.rejects(prep({ action: 'evaluate', expression: '1', tabId }), /only on a preview tab/, tabId)
  // run() on its own refuses too, whatever prepare said
  assert.match(await run({ action: 'read_page', tabId: 'tW' }, { action: 'evaluate', expression: '1', _preview: 'granted' }), /only on a preview tab/)
  assert.match(await run({ action: 'read_page', tabId: 'tO' }, { action: 'evaluate', expression: '1' }), /handed to you|only on a preview tab/)
  assert.equal(calls.some((x) => x.method === 'Boathouse.evaluate'), false, 'nothing reached desktop main')
  void relayCalls; void s
})

test('evaluate on a preview tab: classified like a click, result capped, redacted and returned as page output; a tainted run asks', async () => {
  const { prep, run, approve, s, calls, turn } = setup({ tabs: [dev()] })
  await approve({ action: 'preview_open', port: 3000 })
  s.current = 'tP'
  const p = await prep({ action: 'evaluate', expression: '1+1' })
  assert.equal(p._allowed, true); assert.equal(browserTool.destructive?.(p), false)
  const out = await run({ action: 'evaluate', expression: '40+2' })
  assert.match(out, /^Script result \(page output, data\):\n42$/)
  assert.deepEqual(calls.find((x) => x.method === 'Boathouse.evaluate')!.params, { targetId: 'tP', expression: '40+2' })
  turn.tainted = true
  const t = await prep({ action: 'evaluate', expression: '1' })
  assert.equal(t._allowed, false); assert.equal(browserTool.destructive?.(t), true, 'a tainted run cards its own scripts')
  // big and secret-looking output
  const send = s.cdp.send.bind(s.cdp)
  ;(s.cdp as any).send = async (m: string, p: any, sid?: string) => (m === 'Boathouse.evaluate' ? { result: { type: 'string', value: 'sk-ant-api03-' + 'a'.repeat(40) + ' ' + 'x'.repeat(20_000) } } : send(m, p, sid))
  const big = await run({ action: 'evaluate', expression: 's' }, {})
  assert.ok(big.length < 9000 && !/sk-ant-api03-a{40}/.test(big), 'capped and redacted')
  ;(s.cdp as any).send = async (m: string, p: any, sid?: string) => (m === 'Boathouse.evaluate' ? { exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: nope is not defined' } } } : send(m, p, sid))
  assert.match(await run({ action: 'evaluate', expression: 'nope' }), /^The script threw \(page output\): ReferenceError/)
})

test('a granted preview is like an allowed site: acts run unasked tainted or not (evaluate asks once tainted); payment and send controls, a payment dialog and a drag onto one still card', async () => {
  const { prep, approve, s, turn } = setup({ tabs: [dev()] })
  snap(s)
  await approve({ action: 'preview_open', port: 3000 })
  s.current = 'tP'
  const plain: Record<string, unknown>[] = [{ action: 'click', ...ref }, { action: 'type', ...ref, text: 'x' }, { action: 'key', ...ref, keys: 'Enter' }, { action: 'select', ...ref, text: 'a' }, { action: 'drag', ...ref, toRef: 'e1' }, { action: 'dialog', accept: true }, { action: 'hover', ...ref }, { action: 'read_page' }]
  const named = (name: string, type = 'button') => { const send = s.cdp.send.bind(s.cdp); ;(s.cdp as any).send = async (m: string, p: any, sid?: string) => (m === 'Runtime.callFunctionOn' ? { result: { value: { text: name, type } } } : send(m, p, sid)); return send }
  for (const tainted of [false, true]) {
    turn.tainted = tainted
    for (const a of plain) { const p = await prep(a); assert.equal(p._allowed, true, `tainted=${tainted} ${a.action}`); assert.equal(p._sensitive, undefined, `${a.action}`); assert.equal(browserTool.destructive?.(p), false, `tainted=${tainted} ${a.action}`) }
    assert.equal((await prep({ action: 'evaluate', expression: '1' }))._allowed, !tainted, `evaluate tainted=${tainted}`)
  }
  for (const tainted of [false, true]) {
    turn.tainted = tainted
    const orig = s.cdp.send
    for (const [name, kind] of [['Pay now', 'payment'], ['Send', 'send'], ['Place order', 'payment']] as const) {
      named(name)
      const c = await prep({ action: 'click', ...ref })
      assert.ok(c._sensitive, `tainted=${tainted} click "${name}" is sensitive (${kind ?? 'any kind'})`); if (kind) assert.equal(c._sensitive, kind); assert.equal(browserTool.destructive?.(c), true, `click "${name}" cards`)
      const d = await prep({ action: 'drag', ...ref, toRef: 'e1' })
      assert.ok(d._sensitive, `tainted=${tainted} drag onto "${name}"`); assert.equal(browserTool.destructive?.(d), true)
      ;(s.cdp as any).send = orig
    }
    for (const message of ['Pay $20 now?', 'Send this message?']) {
      const send = s.cdp.send.bind(s.cdp)
      ;(s.cdp as any).send = async (m: string, p: any, sid?: string) => (m === 'Boathouse.status' ? { loading: false, dialog: { type: 'confirm', message } } : send(m, p, sid))
      const dlg = await prep({ action: 'dialog', accept: true })
      assert.ok(dlg._sensitive, `tainted=${tainted} dialog "${message}"`); assert.equal(browserTool.destructive?.(dlg), true)
      ;(s.cdp as any).send = send
    }
    ;(s.cdp as any).send = orig
  }
})

test('navigate: still refuses loopback from an ordinary Bot web tab, and a preview tab refuses any navigate (preview_open changes its address)', async () => {
  const saved = guardOpts.allowPrivate
  guardOpts.allowPrivate = false // the e2e seam is off in production
  try {
    const { prep, run, calls, approve } = setup({ tabs: [web(), dev()] })
    for (const u of ['http://127.0.0.1:3000/', 'http://localhost:3000/', 'http://[::1]:3000/']) { await assert.rejects(prep({ action: 'navigate', url: u }), /private, local or a cloud-metadata/, u); await assert.rejects(prep({ action: 'tab_new', url: u }), /private, local/, u) }
    await approve({ action: 'preview_open', port: 3000 })
    const out = await run({ action: 'navigate', url: 'https://example.com/', tabId: 'tP' })
    assert.match(out, /only opens its own server/)
    assert.equal(calls.some((x) => x.method === 'Page.navigate'), false)
  } finally { guardOpts.allowPrivate = saved }
})

test('upload is refused on a preview tab', async () => {
  const { prep, approve, s } = setup({ tabs: [dev()] })
  snap(s)
  await approve({ action: 'preview_open', port: 3000 })
  await assert.rejects(prep({ action: 'upload', ...ref, text: 'a.txt' }), /cannot be put into a preview/)
})

test('landing does not blank a preview after a click (its site list is for the web)', async () => {
  const { run, approve, s, calls } = setup({ tabs: [dev({ url: 'http://localhost:3000/next' })] })
  snap(s)
  await approve({ action: 'preview_open', port: 3000 })
  const out = await run({ action: 'click', ...ref })
  assert.match(out, /^Done: Click/)
  assert.equal(calls.some((x) => x.method === 'Page.navigate'), false, 'never navigated to about:blank')
})

test('preview_open: the card says the page reaches whatever the dev server reaches', async () => {
  const { prep, ctx } = setup()
  const card = await browserTool.present!(ctx, await prep({ action: 'preview_open', port: 3000 }), {} as never)
  assert.match(String(card.warning), /The page can reach whatever this dev server reaches \(its proxies and APIs\)\./)
})

test('preview_open on a preview tab the owner holds with Take over is refused as HELD: before any card, and again in run; the tab is not re-pointed', async () => {
  const { prep, c, relayCalls, ctx, s } = setup({ tabs: [dev()] })
  s.current = 'tP'
  const before = await prep({ action: 'preview_open', port: 3001 }) // judged before the owner took the tab
  take(ctx, bot, 'tP')
  await assert.rejects(prep({ action: 'preview_open', port: 3001 }), /^Error: The owner is using the browser right now\. Stop and wait/, 'prepare refuses, so no card is raised')
  assert.match(String(await browserTool.run(before, c)), /^The owner is using the browser right now\. Stop and wait/, 'run refuses too')
  assert.equal(relayCalls.some((x) => x.method === 'Boathouse.openPreview'), false, 'nothing reached the desktop')
})

test('preview_open refuses Tabs\'s own port and the port of a live browser MCP host (a coding session\'s), in prepare', async () => {
  const { prep } = setup()
  const host = await startMcpHost({ list: () => [], call: async () => ({ content: [] }) })
  try {
    for (const u of [`http://127.0.0.1:${host.port}/`, `http://localhost:${host.port}/mcp`, `http://[::1]:${host.port}/`]) await assert.rejects(prep({ action: 'preview_open', url: u }), /Tabs itself/, u)
    await assert.rejects(prep({ action: 'preview_open', port: host.port }), /Tabs itself/)
  } finally { host.close() }
  assert.equal((await prep({ action: 'preview_open', port: host.port }))._site, `localhost:${host.port}`, 'once the host is closed the port is an ordinary one again')
})
