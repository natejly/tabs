import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { getSites, grantSite, hasGrant, setSites } from './policy.js'
import { browseTool, browserTools, MAX_STEPS, NO_KEY, PROMPT, readV1, runBrowse, SKIPPED, sleep } from './decisions-browser.js'
import { RULES } from './ultrafast-browser.js'
import { chromeTool } from './tool.js'
import { getEventListeners } from 'node:events'
import { FakeWeb, mkChrome } from './fake-ext.js'
import { waitFor } from '../../testutil.js'
import { ntfyNotifier } from '../notify/push.js'

const KEY = 'sk-test-SECRET-1234567890'
const cleanups: (() => unknown)[] = []
afterEach(async () => { delete process.env.OPENAI_API_KEY; for (const c of cleanups.splice(0)) await c() })

const SHOP: Record<string, any> = {
  'https://shop.example.com/': { title: 'Shop', text: 'Welcome to the shop', els: [{ ref: '1', role: 'link', name: 'Widgets', go: 'https://shop.example.com/widgets' }, { ref: '2', role: 'button', name: 'Buy now' }] },
  'https://shop.example.com/widgets': { title: 'Widgets', text: 'Widget costs $5', els: [] },
}
const fc = (name: string, args: Record<string, unknown>, id: string) => ({ type: 'function_call', name: `browser_${name}`, call_id: id, arguments: JSON.stringify(args) })
const say = (t: string) => ({ type: 'message', content: [{ type: 'output_text', text: t }] })
const T = (o: Record<string, unknown> = {}) => ({ tab_id: null, ...o })

/** A scripted Responses endpoint: each entry is an output list, or { status, body } for an HTTP failure. */
function scripted(steps: (any[] | { status: number; body: unknown } | Error)[]) {
  const reqs: { url: string; headers: Headers; body: any }[] = []
  const fetch = (async (url: string, init: RequestInit) => {
    reqs.push({ url, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) })
    const s = steps[reqs.length - 1]
    if (!s) throw new Error('script exhausted')
    if (s instanceof Error) throw s
    if (Array.isArray(s)) return new Response(JSON.stringify({ output: s, usage: { input_tokens: 10, output_tokens: 2 } }), { status: 200 })
    return new Response(JSON.stringify(s.body), { status: s.status })
  }) as unknown as typeof globalThis.fetch
  return { fetch, reqs }
}
const outputs = (body: any) => body.input.filter((i: any) => i.type === 'function_call_output').map((i: any) => ({ id: i.call_id, ...JSON.parse(i.output[0].text), parts: i.output }))

async function setup(pages = SHOP, start = 'https://shop.example.com/') {
  const web = new FakeWeb(pages)
  web.url = start
  const c = await mkChrome(web)
  cleanups.push(c.cleanup)
  process.env.OPENAI_API_KEY = KEY
  const gates: any[] = []
  let verdict: any = { ok: true, authorizedBy: 'approval' }
  c.ctx.approvals.gate = async (p: any) => (gates.push(p), verdict)
  return { ...c, web, gates, deny: (reason = 'Denied by the owner') => (verdict = { ok: false, reason }) }
}

test('tool schema: strict, every key required, optional keys nullable', () => {
  const tools = browserTools()
  assert.deepEqual(tools.map((t) => t.name), ['navigate', 'read_page', 'get_page_text', 'find', 'click', 'type', 'key', 'scroll', 'wait_for', 'screenshot', 'new_tab', 'switch_tab', 'close_tab', 'list_tabs'].map((n) => `browser_${n}`))
  for (const t of tools) {
    assert.equal(t.strict, true)
    assert.equal(t.parameters.additionalProperties, false)
    assert.deepEqual(t.parameters.required, Object.keys(t.parameters.properties))
  }
  const click = tools.find((t) => t.name === 'browser_click')!
  assert.deepEqual(click.parameters.required, ['target', 'tab_id'])
  assert.deepEqual((click.parameters.properties as any).tab_id.type, ['string', 'null'])
  assert.deepEqual((tools.find((t) => t.name === 'browser_type')!.parameters.properties as any).target.type, ['string', 'null'])
  assert.deepEqual(tools.find((t) => t.name === 'browser_list_tabs')!.parameters.required, [])
})

test('read_page lines parse into BrowserReadV1', () => {
  const r = readV1('Shop\nhttps://shop.example.com/\n[1] link "Widgets"\n[e2] textbox "Search, \\"x\\""\n[3] checkbox\nnot an element')
  assert.equal(r.version, 1)
  assert.deepEqual(r.elements.map((e) => [e.ref, e.role, e.label]), [['1', 'link', 'Widgets'], ['e2', 'textbox', 'Search, \\"x\\"'], ['3', 'checkbox', '']])
  assert.deepEqual(r.omitted, [])
})

test('navigate, read, click on a trusted site runs end to end without asking', async () => {
  const s = await setup()
  setSites(s.ctx, ['shop.example.com'])
  const { fetch, reqs } = scripted([[fc('navigate', { url: 'https://shop.example.com/', tab_id: null }, 'c1'), fc('read_page', T({ filter: 'all' }), 'c2')], [fc('click', T({ target: '1' }), 'c3')], [fc('get_page_text', T(), 'c4')], [say('The widget costs $5.')]])
  const r = await runBrowse({ ctx: s.ctx, t: s.t, task: 'How much is a widget?', fetch, source: 'user' })
  assert.deepEqual([r.text, r.steps, r.error], ['The widget costs $5.', 4, undefined])
  assert.equal(r.model, 'gpt-6-luna')
  assert.equal(s.gates.length, 0) // allowed site, nothing sensitive: the chrome tool's rule
  assert.equal(s.web.url, 'https://shop.example.com/widgets')
  // request shape: Responses, no server state, full input resent, key only in the header
  assert.equal(reqs[0]!.url, 'https://api.openai.com/v1/responses')
  assert.equal(reqs[0]!.body.store, false)
  assert.equal(reqs[0]!.body.previous_response_id, undefined)
  assert.equal(reqs[0]!.headers.get('authorization'), `Bearer ${KEY}`)
  assert.ok(!JSON.stringify(reqs.map((q) => q.body)).includes(KEY))
  assert.ok(reqs[3]!.body.input.length > reqs[1]!.body.input.length)
  const o1 = outputs(reqs[1]!.body)
  assert.deepEqual(o1.map((o: any) => o.id), ['c1', 'c2'])
  assert.equal(o1[1].ok, true)
  assert.deepEqual(o1[1].result.elements.map((e: any) => e.ref), ['1', '2'])
  assert.deepEqual(o1[1].parts.map((p: any) => p.type), ['input_text'])
  assert.equal(outputs(reqs[3]!.body).at(-1).result.text, 'Widget costs $5')
  assert.ok(ctxCall(s, 'navigate')) // went through the extension's navigate
})
const ctxCall = (s: { ext: { sent: { cmd: string }[] } }, cmd: string) => s.ext.sent.some((m) => m.cmd === cmd)

test('approval: an unallowed site and a sensitive control force the card; a denial is an error output and the loop continues', async () => {
  const s = await setup()
  // untrusted: click asks, forced, surface browser
  s.deny()
  const a = scripted([[fc('click', T({ target: '1' }), 'c1')], [say('I was not allowed.')]])
  const r = await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: a.fetch, source: 'user' })
  assert.equal(r.text, 'I was not allowed.')
  assert.equal(s.gates.length, 1)
  assert.deepEqual([s.gates[0].surface, s.gates[0].force, s.gates[0].toolName], ['browser', true, 'browser_click'])
  assert.match(s.gates[0].presentation.fields.map((f: any) => f.value).join(' '), /Click "Widgets"/)
  assert.deepEqual(outputs(a.reqs[1]!.body)[0].error, 'denied by owner')
  assert.equal(ctxCall(s, 'click'), false) // never reached the page
  assert.equal(s.web.log.length, 0)

  // trusted site, but "Buy now" is a payment control: still forced
  setSites(s.ctx, ['shop.example.com'])
  const b = scripted([[fc('click', T({ target: '2' }), 'c1')], [say('done')]])
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: b.fetch, source: 'user' })
  assert.equal(s.gates.at(-1).force, true)
  // trusted and plain: no card for an attended owner turn; an unattended one asks (not forced)
  const c = scripted([[fc('click', T({ target: '1' }), 'c1')], [say('ok')]])
  s.web.url = 'https://shop.example.com/'
  const n = s.gates.length
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: c.fetch, source: 'user' })
  assert.equal(s.gates.length, n)
  s.web.url = 'https://shop.example.com/'
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: scripted([[fc('click', T({ target: '1' }), 'c1')], [say('ok')]]).fetch, source: 'routine' })
  assert.deepEqual([s.gates.length, s.gates.at(-1).force], [n + 1, false])
  // "Always allow <site>" on a card trusts it
  setSites(s.ctx, [])
  ;(s.ctx.approvals as any).gate = async (p: any) => (s.gates.push(p), { ok: true, authorizedBy: 'approval', always: true, ownerAlways: true })
  s.web.url = 'https://shop.example.com/'
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: scripted([[fc('click', T({ target: '1' }), 'c1')], [say('ok')]]).fetch, source: 'user' })
  assert.deepEqual(getSites(s.ctx), ['shop.example.com'])
})

test('Bot Skip permissions: the gate gets skip=true, and a payment control is a payment input', async () => {
  const s = await setup()
  setSites(s.ctx, ['shop.example.com'])
  s.ctx.agents.update(s.t.agent.id, { skipPermissions: true })
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: scripted([[fc('click', T({ target: '2' }), 'c1')], [say('done')]]).fetch, source: 'user' })
  assert.equal(s.gates.at(-1).skip, true)
  assert.equal(s.gates.at(-1).input._sensitive, 'payment') // gate derives the payment floor from the input
})

test('typed text never reaches the audit input of the card', async () => {
  const s = await setup()
  const f = scripted([[fc('type', { text: 'hunter2', target: '1', tab_id: null }, 'c1')], [say('typed')]])
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: f.fetch, source: 'user' })
  assert.deepEqual(s.gates[0].auditInput.textChars, 7)
  assert.equal(JSON.stringify(s.gates[0].auditInput).includes('hunter2'), false)
})

test('model access error falls back once; a second failure is a graceful error', async () => {
  for (const status of [403, 404]) {
    const s = await setup()
    const f = scripted([{ status, body: { error: { message: 'The model `gpt-6-luna` does not exist or you do not have access', code: 'model_not_found' } } }, [say('hi')]])
    const r = await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: f.fetch, fallbackModel: 'gpt-6.1-sol' })
    assert.deepEqual([r.text, r.model, r.error], ['hi', 'gpt-6.1-sol', undefined])
    assert.match(r.note!, /gpt-6-luna was not available.*gpt-6\.1-sol was used/)
    assert.deepEqual(f.reqs.map((q) => q.body.model), ['gpt-6-luna', 'gpt-6.1-sol'])
  }
  const s = await setup()
  const body = { error: { message: `Incorrect API key provided: ${KEY}`, code: 'invalid_api_key' } }
  const f = scripted([{ status: 401, body }, { status: 401, body }])
  const r = await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: f.fetch })
  assert.match(r.error!, /OpenAI request failed \(401\).*after falling back/)
  assert.equal(f.reqs.length, 2)
  assert.ok(!JSON.stringify(r).includes(KEY), 'the key must not appear in the result')
  // the tool turns that into a thrown error: it must be clean too
  await assert.rejects(browseTool.run({ task: 't' }, { ctx: s.ctx, t: { ...s.t, agent: { ...s.t.agent, browserAgent: 'openai-decisions' } }, signal: new AbortController().signal, source: 'user', isChild: false, turn: { quiet: true } } as any), (e: Error) => !e.message.includes(KEY) || assert.fail('key leaked'))
})

test('a network error carrying the key is scrubbed', async () => {
  const s = await setup()
  const r = await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: scripted([new Error(`socket hang up while sending Bearer ${KEY}`)]).fetch })
  assert.ok(r.error && !r.error.includes(KEY))
})

test('no OpenAI key: a clear error and no request', async () => {
  const s = await setup()
  delete process.env.OPENAI_API_KEY
  const f = scripted([[say('x')]])
  const r = await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: f.fetch })
  assert.equal(r.error, NO_KEY)
  assert.equal(f.reqs.length, 0)
})

test('after one failed call in a step the rest are skipped', async () => {
  const s = await setup()
  setSites(s.ctx, ['shop.example.com'])
  const f = scripted([[fc('click', T({ target: '99' }), 'c1'), fc('read_page', T({ filter: 'all' }), 'c2'), fc('list_tabs', {}, 'c3')], [say('recovered')]])
  const r = await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: f.fetch, source: 'user' })
  assert.equal(r.text, 'recovered')
  const o = outputs(f.reqs[1]!.body)
  assert.deepEqual(o.map((x: any) => x.ok), [false, false, false])
  assert.match(o[0].error, /No element \[99\]/)
  assert.deepEqual([o[1].error, o[2].error], [SKIPPED, SKIPPED])
  assert.equal(ctxCall(s, 'read_page'), false)
})

test('screenshot returns an input_image part', async () => {
  const s = await setup()
  const f = scripted([[fc('screenshot', T(), 'c1')], [say('seen')]])
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: f.fetch, source: 'user' })
  const [o] = outputs(f.reqs[1]!.body)
  assert.equal(o.ok, true)
  assert.equal(o.result, undefined)
  assert.deepEqual(o.parts[1], { type: 'input_image', image_url: 'data:image/jpeg;base64,QUJD' })
})

test('wait_for polls the page text; bad arguments are errors, not crashes', async () => {
  const s = await setup()
  let n = 0
  const base = s.ext.handle
  s.ext.handle = (cmd, a) => (cmd === 'get_text' ? { text: ++n >= 3 ? 'Loaded: ready' : 'Loading' } : base(cmd, a))
  const f = scripted([[fc('wait_for', T({ text: 'ready', timeout_ms: 5000 }), 'c1')], [fc('wait_for', T({ text: 'never', timeout_ms: 1 }), 'c2'), fc('click', { target: '1' }, 'c3')], [say('done')]])
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: f.fetch, source: 'user', pollMs: 1 })
  assert.equal(outputs(f.reqs[1]!.body)[0].result, 'Found.')
  const o = outputs(f.reqs[2]!.body).slice(-2)
  assert.match(o[0].result, /Timed out/)
  assert.match(o[1].error, /Missing argument "tab_id"/)
})

test('the step limit ends the loop, and the last request cannot call tools', async () => {
  const s = await setup()
  setSites(s.ctx, ['shop.example.com'])
  const f = scripted(Array.from({ length: MAX_STEPS }, (_, i) => [fc('list_tabs', {}, `c${i}`)]))
  const r = await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: f.fetch, source: 'user' })
  assert.equal(r.steps, MAX_STEPS)
  assert.match(r.text, /step limit/)
  assert.deepEqual([f.reqs.length, f.reqs.at(-1)!.body.tool_choice, f.reqs[0]!.body.tool_choice], [MAX_STEPS, 'none', 'auto'])
})

test('browse is offered to explicit Ultrafast and Decisions Bots only: the default is the Bot\'s own model, keyed or not', async () => {
  const s = await setup()
  assert.equal(browseTool.when!(s.ctx, s.main), false) // keyed, but a cheap model must not act on untrusted pages by default
  assert.equal(browseTool.when!(s.ctx, { ...s.main, browserAgent: 'default' }), false)
  assert.equal(browseTool.when!(s.ctx, { ...s.main, browserAgent: 'model' }), false)
  assert.equal(browseTool.when!(s.ctx, { ...s.main, browserAgent: 'openai-decisions' }), true)
  assert.equal(browseTool.when!(s.ctx, { ...s.main, browserAgent: 'openai-ultrafast' }), true)
  delete process.env.OPENAI_API_KEY
  assert.equal(browseTool.when!(s.ctx, s.main), false)
  assert.equal(browseTool.when!(s.ctx, { ...s.main, browserAgent: 'openai-decisions' }), true)
})

const gone = { status: 404, body: { error: { message: 'The model does not exist or you do not have access', code: 'model_not_found' } } }
const runTool = (s: any, f: any) => browseTool.run({ task: 't' }, { ctx: s.ctx, t: s.t, signal: new AbortController().signal, source: 'user', isChild: false, turn: { quiet: true } } as any)

test('unavailable: no key, or no reachable model', async () => {
  const s = await setup()
  delete process.env.OPENAI_API_KEY
  assert.equal((await runBrowse({ ctx: s.ctx, t: s.t, task: 't' })).unavailable, true)
  process.env.OPENAI_API_KEY = KEY
  const r = await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: scripted([gone, gone]).fetch, fallbackModel: 'gpt-6.1-sol' })
  assert.equal(r.unavailable, true)
})

test('browse run: explicit Ultrafast and Decisions Bots throw when no model is reachable', async () => {
  const s = await setup()
  const orig = globalThis.fetch
  try {
    s.t.agent = { ...s.t.agent, browserAgent: 'openai-ultrafast' }
    globalThis.fetch = scripted([gone, gone, gone]).fetch // Ultrafast: its Decisions 404, then the Responses loop's two
    await assert.rejects(runTool(s, null))
    s.t.agent = { ...s.t.agent, browserAgent: 'openai-decisions' }
    globalThis.fetch = scripted([gone, gone]).fetch
    await assert.rejects(runTool(s, null))
  } finally { globalThis.fetch = orig }
})

test('an implicit-default Bot still gets an approval gate on a non-allowed site', async () => {
  const s = await setup()
  const f = scripted([[fc('click', T({ target: '1' }), 'c1')], [say('ok')]])
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: f.fetch, source: 'user' })
  assert.equal(s.gates.length, 1)
})

test('runBrowse keeps only the last 2 page observations in full; earlier ones become a stub', async () => {
  const s = await setup()
  setSites(s.ctx, ['shop.example.com'])
  const rp = (id: string) => fc('read_page', T({ filter: 'all' }), id)
  const { fetch, reqs } = scripted([[rp('c1')], [rp('c2')], [rp('c3')], [rp('c4')], [say('done')]])
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch, source: 'user' })
  const outs = reqs[4]!.body.input.filter((i: any) => i.type === 'function_call_output')
  assert.deepEqual(outs.map((o: any) => o.call_id), ['c1', 'c2', 'c3', 'c4'])
  assert.deepEqual(outs.map((o: any) => o.output === '[earlier page observation omitted]'), [true, true, false, false])
  assert.ok(!JSON.stringify(reqs[4]!.body.input).includes('Buy now') || outs[3].output[0].text.includes('Buy now'))
})

test('runBrowse: a Chrome disconnect ends the run at once, without another model request', async () => {
  const s = await setup()
  setSites(s.ctx, ['shop.example.com'])
  const send = s.ext.send.bind(s.ext)
  s.ext.send = (d: string) => { if (JSON.parse(d).cmd === 'navigate') s.ext.close(); else send(d) } // socket dies mid-command
  const a = scripted([[fc('navigate', T({ url: 'https://shop.example.com/widgets' }), 'c1')], [say('should never be asked')]])
  const r = await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: a.fetch, source: 'user' })
  assert.match(r.error!, /Chrome disconnected/)
  assert.equal(a.reqs.length, 1)
})

test('browse run: an implicit agent shows the fallback note in the tool text, with the key scrubbed', async () => {
  const s = await setup()
  const orig = globalThis.fetch
  globalThis.fetch = scripted([{ status: 404, body: { error: { message: `no access for ${KEY}`, code: 'model_not_found' } } }, [say('answer')]]).fetch
  try {
    const out = String(await runTool(s, null))
    assert.match(out, /ultrafast fell back to the slower browser agent/)
    assert.ok(!out.includes(KEY), 'key leaked')
  } finally { globalThis.fetch = orig }
})

// Real approval gate (setup() stubs it): cards fold per run + site, and `run` is what enables folding and the one-per-run push.
async function real(source: 'user' | 'routine' = 'user') {
  const web = new FakeWeb(SHOP); web.url = 'https://shop.example.com/'
  const c = await mkChrome(web)
  cleanups.push(c.cleanup)
  process.env.OPENAI_API_KEY = KEY
  const cards = () => c.ctx.tx.page(c.main.id).filter((e) => e.body.kind === 'approval')
  const seen: string[] = []
  const next = async (i: number) => { // wait for a NEW pending card; resolve gets its id
    await waitFor(() => cards().some((e) => e.body.kind === 'approval' && e.body.status === 'pending' && !seen.includes(e.body.approvalId)))
    const b = cards().map((e) => e.body).find((x) => x.kind === 'approval' && x.status === 'pending')! as any
    seen.push(b.approvalId); return { id: b.approvalId as string, body: b, ran: c.ext.sent.filter((m) => m.cmd === 'scroll' || m.cmd === 'key').length, i }
  }
  const go = (steps: any[], run?: string) => runBrowse({ ctx: c.ctx, t: c.t, task: 't', fetch: scripted(steps).fetch, source, run })
  return { ...c, web, cards, next, go, seen }
}
const scroll = (id: string) => fc('scroll', T({ direction: 'down', amount: 1 }), id)
const keyp = (id: string) => fc('key', T({ keys: ['Escape'] }), id)

test('browse with run folds same-site cards into one entry; each call still waits for its own approval and no grant is honored', async () => {
  const s = await real()
  const p = s.go([[scroll('c1')], [scroll('c2')], [keyp('c3')], [say('done')]], 'r1')
  const ids: string[] = []
  for (let i = 0; i < 3; i++) {
    const n = await s.next(i)
    assert.equal(n.ran, i, 'the call has not run before its own approval') // an honored grant would have run it without a new pending card
    ids.push(n.id)
    assert.equal(s.ctx.approvals.resolve(n.id, 'allow-once'), true)
  }
  assert.equal((await p).text, 'done')
  assert.equal(new Set(ids).size, 3)
  assert.equal(s.cards().length, 1)
  assert.equal((s.cards()[0]!.body as any).history.length, 2)
  assert.equal(s.ext.sent.filter((m) => m.cmd === 'scroll' || m.cmd === 'key').length, 3)
  assert.deepEqual(getSites(s.ctx), [])
})

test('browse without run: every card stands alone', async () => {
  const s = await real()
  const p = s.go([[scroll('c1')], [scroll('c2')], [keyp('c3')], [say('done')]])
  for (let i = 0; i < 3; i++) assert.equal(s.ctx.approvals.resolve((await s.next(i)).id, 'allow-once'), true)
  await p
  assert.equal(s.cards().length, 3)
})

test('gate gets run and the chrome fold key but no grant or chat rule, and the input is not granted', async () => {
  const s = await setup()
  await runBrowse({ ctx: s.ctx, t: s.t, task: 't', fetch: scripted([[fc('scroll', T({ direction: 'down', amount: 1 }), 'c1')], [say('ok')]]).fetch, source: 'user', run: 'r1' })
  const g = s.gates[0]
  assert.deepEqual([g.run, g.coalesce, g.grant, g.chatRule, g.input._granted], ['r1', 'chrome/shop.example.com', undefined, undefined, false])
})

test('a sensitive action still asks after folded approvals, and a denial never reaches the page', async () => {
  const s = await real()
  const p = s.go([[scroll('c1')], [fc('click', T({ target: '2' }), 'c2')], [say('done')]], 'r1')
  const a = await s.next(0)
  assert.match(a.body.remember, /Always allow shop.example.com/) // the first card is rememberable
  s.ctx.approvals.resolve(a.id, 'allow-once')
  const b = await s.next(1) // Buy now: forced, a new pending card even though the site's card was just approved
  assert.equal(s.ctx.approvals.resolve(b.id, 'deny'), true)
  await p
  assert.equal(s.web.log.includes('click Buy now'), false)
  assert.deepEqual(getSites(s.ctx), [])
})

test('unattended: one live "needs you" push per run, a new one once the previous cleared, none without a run id', async () => {
  const orig = ntfyNotifier.push
  const pushes: unknown[] = []
  ntfyNotifier.push = (async (_c: unknown, _a: string, m: unknown) => (pushes.push(m), 'sent')) as never
  try {
    for (const run of ['rA', undefined]) {
      const s = await real('routine')
      s.ctx.approvals.ttlMs = 30 // nobody answers: the card expires and the call is denied
      pushes.length = 0
      await s.go([[scroll('c1')], [keyp('c2')], [say('done')]], run)
      assert.equal(s.cards().length, 2)
      // c1's card expires before c2's arrives, so the run's push cleared and c2 gets a fresh one (#627)
      assert.equal(pushes.length, run ? 2 : 0, String(run))
    }
  } finally { ntfyNotifier.push = orig }
})

test('browseTool.run forwards the tool ctx turnId as the gate run', async () => {
  const s = await setup()
  const orig = globalThis.fetch
  globalThis.fetch = scripted([[fc('click', T({ target: '1' }), 'c1')], [say('ok')]]).fetch
  try {
    await browseTool.run({ task: 't' }, { ctx: s.ctx, t: { ...s.t, agent: { ...s.t.agent, browserAgent: 'openai-decisions' } }, signal: new AbortController().signal, source: 'user', isChild: false, turn: { quiet: true }, turnId: 'tX' } as any)
  } finally { globalThis.fetch = orig }
  assert.equal(s.gates[0].run, 'tX')
})

test('browse neither honors nor mints a chrome task grant', async () => {
  const s = await real()
  const inputs: any[] = []
  const gate = s.ctx.approvals.gate.bind(s.ctx.approvals)
  s.ctx.approvals.gate = ((p: any) => (inputs.push(p.input), gate(p))) as never
  const sent = () => s.ext.sent.filter((m) => m.cmd === 'scroll').length
  const orig = globalThis.fetch
  const browse = (turn: any) => {
    globalThis.fetch = scripted([[scroll('c1')], [say('ok')]]).fetch
    return browseTool.run({ task: 't' }, { ctx: s.ctx, t: { ...s.t, agent: { ...s.t.agent, browserAgent: 'openai-decisions' } }, signal: new AbortController().signal, source: 'user', isChild: false, turn, turnId: 'tG' } as any)
  }
  try {
    const granted = { quiet: true, source: 'user' }
    grantSite(granted as any, 'shop.example.com') // what an approved chrome card leaves on the turn
    assert.equal(hasGrant(granted as any, 'shop.example.com'), true)
    const p1 = browse(granted)
    const n = await s.next(0) // still asks: the grant is not honored
    assert.equal(sent(), 0)
    assert.equal(inputs[0]._granted, false)
    s.ctx.approvals.resolve(n.id, 'deny')
    await p1.catch(() => {})
    const fresh = { quiet: true, source: 'user' }
    const p2 = browse(fresh)
    s.ctx.approvals.resolve((await s.next(1)).id, 'allow-once')
    await p2
    assert.equal(sent(), 1)
    assert.equal(hasGrant(fresh as any, 'shop.example.com'), false) // approving a browse card mints nothing
    assert.deepEqual(getSites(s.ctx), [])
  } finally { globalThis.fetch = orig }
})

test('sub-agent guidance: it has no handoff tool, so it stops and reports; browse and chrome descriptions agree', () => {
  for (const text of [PROMPT, RULES]) {
    assert.doesNotMatch(text, /call chrome handoff|chrome handoff action/i)
    assert.match(text, /needs owner sign-in at <url>/)
  }
  assert.doesNotMatch(browseTool.description, /instead of the chrome tool for any browsing/i)
  assert.match(browseTool.description, /multi-step/i)
  assert.match(browseTool.description, /chrome tool.*single|single.*chrome tool/i)
  assert.match(chromeTool.description, /multi-step.*browse|browse.*multi-step/i)
})

test('sleep leaves no abort listener behind, on a timer fire or an abort', async () => {
  const ac = new AbortController()
  for (let i = 0; i < 5; i++) await sleep(1, ac.signal)
  assert.equal(getEventListeners(ac.signal, 'abort').length, 0)
  const p = sleep(5000, ac.signal)
  ac.abort()
  await p
  assert.equal(getEventListeners(ac.signal, 'abort').length, 0)
})
