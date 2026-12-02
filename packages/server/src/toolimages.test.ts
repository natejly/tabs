import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import type { Msg } from './claude.js'
import { pruneImages, PAGE_KEEP, PAGE_STUB, SCREENSHOT_STUB, stubSuperseded, SUPERSEDED_STUB } from './transcript.js'
import { surfaceOf } from './toolpipeline.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'
import { S, toolSurface, type ToolDef } from './tools/types.js'

const img = (d = 'AAAA') => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/jpeg' as const, data: d } })
const result = (id: string, ...imgs: ReturnType<typeof img>[]): Msg => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: 'ok' }, ...imgs] }] })
const imageCount = (ms: Msg[]) => JSON.stringify(ms).split('"type":"image"').length - 1

test('toolSurface/surfaceOf: a function surface decides per input; undefined falls through to the other rules', () => {
  const def = { surface: (i: Record<string, unknown>) => (i.action === 'screenshot' ? undefined : 'computer') } as ToolDef
  assert.equal(toolSurface(def, { action: 'left_click' }), 'computer')
  assert.equal(toolSurface(def, { action: 'screenshot' }), undefined)
  assert.equal(surfaceOf(def, false, 'allow', { action: 'screenshot' }), undefined)
  assert.equal(surfaceOf(def, true, 'allow', { action: 'screenshot' }), 'outbound')
  assert.equal(surfaceOf({ surface: 'box_shell' } as ToolDef, false, 'allow'), 'box_shell') // a plain surface still works
})

test('pruneImages keeps the latest 2, stubs older ones, leaves user images alone, and returns the same array when nothing changes', () => {
  const user: Msg = { role: 'user', content: [img('USER')] }
  const ms = [user, result('a', img('1')), result('b', img('2')), result('c', img('3'), img('4'))]
  const out = pruneImages(ms)
  assert.equal(imageCount(out), 3) // 2 kept + the user's own
  assert.ok(JSON.stringify(out[1]).includes(SCREENSHOT_STUB) && JSON.stringify(out[2]).includes(SCREENSHOT_STUB))
  assert.equal(out[3], ms[3])
  assert.equal(out[0], user)
  const few = [result('a', img()), result('b', img())]
  assert.equal(pruneImages(few), few)
})

// A turn as the loop stores it: owner message, then (assistant tool_use, tool_result with images) pairs.
const use = (id: string, name: string): Msg => ({ role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] })
const call = (id: string, name: string, ...imgs: ReturnType<typeof img>[]): Msg[] => [use(id, name), result(id, ...imgs)]
const owner = (t: string): Msg => ({ role: 'user', content: t })
const isDoc = (n: string) => n === 'page'
const stubs = (ms: Msg[], stub: string) => JSON.stringify(ms).split(stub).length - 1

test('pruneImages with a doc tool: up to PAGE_KEEP page images of the current turn all survive, older ones get PAGE_STUB', () => {
  const six = [owner('review'), ...[1, 2, 3, 4, 5, 6].flatMap((i) => call(`p${i}`, 'page', img(String(i))))]
  assert.equal(pruneImages(six, 2, isDoc), six)
  const four = [owner('review'), ...call('p', 'page', img('1'), img('2'), img('3'), img('4'))]
  assert.equal(pruneImages(four, 2, isDoc), four)
  const many = [owner('review'), ...Array.from({ length: 14 }, (_, i) => call(`p${i}`, 'page', img(String(i)))).flat()]
  const out = pruneImages(many, 2, isDoc)
  assert.equal(PAGE_KEEP, 12)
  assert.equal(imageCount(out), 12)
  assert.equal(stubs(out, PAGE_STUB), 2)
  assert.ok(JSON.stringify(out[2]).includes(PAGE_STUB) && JSON.stringify(out[4]).includes(PAGE_STUB) && !JSON.stringify(out[6]).includes(PAGE_STUB)) // the oldest two went
})

test('pruneImages with a doc tool: pages from an earlier turn fall back to keep, screenshots keep their own budget', () => {
  const early = [owner('one'), ...[1, 2, 3].flatMap((i) => call(`e${i}`, 'page', img(`e${i}`)))]
  const next = [...early, owner('two')]
  const out = pruneImages(next, 2, isDoc)
  assert.equal(imageCount(out), 2)
  assert.equal(stubs(out, PAGE_STUB), 1)
  const mixed = [...next, ...[1, 2, 3, 4].flatMap((i) => call(`s${i}`, 'peek', img(`s${i}`))), ...[1, 2, 3].flatMap((i) => call(`c${i}`, 'page', img(`c${i}`)))]
  const m = pruneImages(mixed, 2, isDoc)
  assert.equal(imageCount(m), 2 + 3) // 2 latest screenshots (earlier-turn pages count among them) ... plus 3 current pages
  assert.equal(stubs(m, SCREENSHOT_STUB), 2)
  assert.ok(JSON.stringify(m).includes('"data":"c1"') && JSON.stringify(m).includes('"data":"s4"') && JSON.stringify(m).includes('"data":"s3"'))
})

test('pruneImages with a doc tool: a message mixing tool results and steer text starts the turn; user images and no predicate behave as before', () => {
  const steer: Msg = { role: 'user', content: [...(result('p2', img('b')).content as []), { type: 'text', text: 'also check p9' }] }
  const ms = [owner('go'), ...call('p1', 'page', img('a')), use('p2', 'page'), steer]
  const out = pruneImages(ms, 0, isDoc) // keep=0: only the current turn's pages survive, and the steer's own image is in it
  assert.equal(imageCount(out), 1)
  const user: Msg = { role: 'user', content: [img('USER')] }
  const withUser = [user, ...call('p', 'page', img('1')), ...call('q', 'page', img('2')), ...call('r', 'page', img('3'))]
  assert.equal(pruneImages(withUser, 2, isDoc), withUser)
  assert.equal(imageCount(pruneImages(withUser)), 3) // no predicate: 2 tool images + the user's
  assert.equal(stubs(pruneImages(withUser), SCREENSHOT_STUB), 1)
})

const shot = (calls: string[]): PluginManifest => {
  const tool = (name: string, extra: Partial<ToolDef> = {}): ToolDef => ({
    name, description: name, properties: { action: S('a') }, required: [], summary: () => name,
    async run(i, c) { calls.push(`${name}:${String(i.action)}`); c.attach?.([{ mediaType: 'image/jpeg', dataBase64: 'QUJD' }], { dataBase64: 'dGh1bWI=', width: 2, height: 1 }); return 'did it' },
    ...extra,
  })
  return {
    id: 'shot', name: 'Shot', icon: 'x', version: '1', description: '', hot: ['snap', 'peek', 'page'], outbound: [], defaultEnabled: false, untrusted: ['peek'],
    tools: [tool('snap', { surface: (i) => (i.action === 'look' ? undefined : 'computer'), gateWhenTainted: true, auditRedact: ['text'] }), tool('peek'), tool('page', { keepImages: true })],
  }
}

test('loop: attached images ride in the tool_result, the entry keeps text plus a thumb, and plain tools are untouched', async () => {
  const calls: string[] = []
  const claude = new FakeClaude([[toolUse('t1', 'snap', { action: 'look' })], [text('seen')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [shot(calls)])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'shot'] })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'look' })
    await ctx.loop.idle(main.id)
    assert.deepEqual(calls, ['snap:look']) // 'look' is ungated: no approval card
    const res = (claude.calls[1].messages.at(-1)!.content as { content: unknown }[])[0].content as { type: string; text?: string }[]
    assert.deepEqual(res.map((b) => b.type), ['text', 'image'])
    assert.equal(res[0].text, 'did it')
    const tc = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'tool_call')!
    assert.ok(tc.kind === 'tool_call' && tc.output === 'did it' && tc.thumb?.width === 2 && !JSON.stringify(tc).includes('QUJD'))
  } finally { cleanup() }
})

test('loop: only the latest 2 screenshots persist and reach the model; older ones become a stub', async () => {
  const calls: string[] = []
  const claude = new FakeClaude([
    [toolUse('t1', 'peek', { action: '1' })], [toolUse('t2', 'peek', { action: '2' })], [toolUse('t3', 'peek', { action: '3' })], [text('done')],
  ])
  const { ctx, cleanup } = makeCtx(claude, undefined, [shot(calls)])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'shot'] })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    const stored = ctx.msgs.load(main.currentSessionId)
    assert.equal(imageCount(stored), 2)
    assert.equal(JSON.stringify(stored).split(SCREENSHOT_STUB).length - 1, 1)
    assert.equal(imageCount(claude.calls[3].messages), 2)
  } finally { cleanup() }
})

test('loop: images of a keepImages tool all stay for the turn (request and stored history); a plain tool keeps 2', async () => {
  for (const [name, want] of [['page', 6], ['peek', 2]] as const) {
    const claude = new FakeClaude([...[1, 2, 3, 4, 5, 6].map((i) => [toolUse(`t${i}`, name, { action: String(i) })]), [text('done')]])
    const { ctx, cleanup } = makeCtx(claude, undefined, [shot([])])
    try {
      const main = ctx.agents.ensureMain()
      ctx.agents.update(main.id, { plugins: ['core', 'shot'] })
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
      await ctx.loop.idle(main.id)
      assert.equal(imageCount(claude.calls.at(-1)!.messages), want, name)
      assert.equal(imageCount(ctx.msgs.load(main.currentSessionId)), want, name)
    } finally { cleanup() }
  }
})

test('loop: a gateWhenTainted tool asks the owner after untrusted content even under always-allow; before it, always-allow runs', async () => {
  const calls: string[] = []
  const claude = new FakeClaude([[toolUse('t1', 'snap', { action: 'click' })], [toolUse('t2', 'peek', { action: 'x' })], [toolUse('t3', 'snap', { action: 'click' })], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [shot(calls)])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'shot'], approvalModes: { computer: 'always-allow' } as never })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => ctx.tx.page(main.id).some((e: Entry) => e.body.kind === 'approval' && e.body.status === 'pending'))
    assert.deepEqual(calls, ['snap:click', 'peek:x']) // first click ran on the standing allow; the one after reading untrusted content waits
    const ap = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'approval')!
    assert.ok(ap.kind === 'approval' && ap.surface === 'computer')
    ctx.approvals.resolve(ap.kind === 'approval' ? ap.approvalId : '', 'allow-once')
    await ctx.loop.idle(main.id)
    assert.deepEqual(calls, ['snap:click', 'peek:x', 'snap:click'])
  } finally { cleanup() }
})


test('loop: auditRedact keeps the text out of the tool_call and approval audit rows and the approval rule, but keeps every other field', async () => {
  const calls: string[] = []
  const claude = new FakeClaude([[toolUse('t1', 'snap', { action: 'type', text: 'hunter2-secret' })], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude, undefined, [shot(calls)])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'shot'] })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => ctx.tx.page(main.id).some((e: Entry) => e.body.kind === 'approval' && e.body.status === 'pending'))
    const ap = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'approval')!
    ctx.approvals.resolve(ap.kind === 'approval' ? ap.approvalId : '', 'allow-once')
    await ctx.loop.idle(main.id)
    const rows = JSON.stringify(ctx.audit.list())
    assert.ok(!rows.includes('hunter2'))
    assert.ok(rows.includes('"textChars":14') && rows.includes('"action":"type"'))
  } finally { cleanup() }
})

test('loop: the taint that gates a click survives the screenshot trimming (it lives on the turn, not in the history)', async () => {
  const calls: string[] = []
  const claude = new FakeClaude([
    [toolUse('t1', 'peek', { action: '1' })], [toolUse('t2', 'peek', { action: '2' })], [toolUse('t3', 'peek', { action: '3' })], [toolUse('t4', 'snap', { action: 'click' })], [text('done')],
  ])
  const { ctx, cleanup } = makeCtx(claude, undefined, [shot(calls)])
  try {
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: ['core', 'shot'], approvalModes: { computer: 'always-allow' } as never })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await waitFor(() => ctx.tx.page(main.id).some((e: Entry) => e.body.kind === 'approval' && e.body.status === 'pending'))
    assert.equal(imageCount(ctx.msgs.load(main.currentSessionId)), 2) // trimmed: the first screenshot is a stub by now
    assert.ok(!calls.includes('snap:click'))
    assert.ok(ctx.audit.list().some((e) => e.kind === 'taint_forced_approval'))
    const ap = ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'approval')!
    ctx.approvals.resolve(ap.kind === 'approval' ? ap.approvalId : '', 'deny')
    await ctx.loop.idle(main.id)
  } finally { cleanup() }
})

test('stubSuperseded: the newest result per observation key stays whole, older ones are stubbed, pairing and other tools are untouched', () => {
  const big = (t: string): Msg => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: t, content: 'X'.repeat(5000) }] })
  const u = (id: string, name: string, input: Record<string, unknown>): Msg => ({ role: 'assistant', content: [{ type: 'tool_use', id, name, input }] })
  const ms: Msg[] = [
    owner('go'),
    u('a', 'br', { action: 'get_text', tabId: 't1' }), big('a'),
    u('b', 'br', { action: 'get_text', tabId: 't2' }), big('b'),
    u('c', 'br', { action: 'get_text', tabId: 't1' }), big('c'),
    u('d', 'other', { action: 'get_text', tabId: 't1' }), big('d'),
    u('e', 'br', { action: 'click' }), big('e'),
  ]
  const key = (n: string, i: Record<string, unknown>) => (n === 'br' && i.action === 'get_text' ? `${i.action}:${i.tabId}` : undefined)
  const out = stubSuperseded(ms, key)
  const body = (i: number) => JSON.stringify(out[i])
  assert.ok(body(2).includes(SUPERSEDED_STUB) && body(2).includes('"tool_use_id":"a"'), 'older t1 stubbed, id kept')
  for (const i of [4, 6, 8, 10]) assert.ok(!body(i).includes(SUPERSEDED_STUB), `msg ${i} whole`)
  assert.equal(out[1], ms[1]) // assistant messages are the same objects
  assert.ok(JSON.stringify(out).length < JSON.stringify(ms).length - 4000)
  assert.equal(stubSuperseded(out, key), out, 'idempotent')
  assert.equal(stubSuperseded(ms, () => undefined), ms)
})
