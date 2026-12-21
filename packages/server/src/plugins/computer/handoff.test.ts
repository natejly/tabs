import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { widgetPoster } from '../../toolpipeline.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { Control, controlFor } from './control.js'
import { notify } from './handoff.js'
import computer from './index.js'
import { useSandbox, type Sandbox } from './sandbox.js'

const tool = computer.tools.find((t) => t.name === 'request_handoff')!

function setup(shot: () => Promise<{ jpegBase64: string; width: number; height: number }> = async () => ({ jpegBase64: '', width: 1, height: 1 })) {
  const m = makeCtx(new FakeClaude([]))
  const sb = { exec: async () => ({ output: '', exitCode: 0 }), display: { size: { width: 1280, height: 800 }, ensure: async () => 'ready' as const, status: async () => 'ready' as const, screenshot: shot, input: async () => {}, view: async () => ({ kind: 'url' as const, url: 'x' }) } } as unknown as Sandbox
  useSandbox(m.ctx, sb)
  const agent = m.ctx.agents.ensureMain()
  const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
  const t = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  const c = { ctx: m.ctx, t, signal: new AbortController().signal, toolUseId: 'u', toolEntryId: '', authorizedBy: 'standing', tail() {}, attach() {}, source: 'user', isChild: false, turn, widget: widgetPoster(m.ctx, 'computer', t, turn, 'u') } as unknown as ToolCtx
  return { ...m, agent, c }
}

test('request_handoff: card, push, pause until handback; the note reaches the next turn and not the audit log', async () => {
  const sent: { click?: string; message: string }[] = []
  const orig = notify.send
  notify.send = async (_ctx, _id, m) => { sent.push(m); return 'sent' }
  const s = setup()
  try {
    const p = tool.run({ reason: '2fa', message: 'Type the code from your phone' }, s.c)
    await waitFor(() => s.ctx.tx.page(s.agent.id).some((e) => e.body.kind === 'widget' && e.body.type === 'computer.handoff'))
    const w = s.ctx.tx.page(s.agent.id).find((e) => e.body.kind === 'widget')!
    assert.ok(w.body.kind === 'widget' && w.body.data && (w.body.data as { reason: string }).reason === '2fa')
    await waitFor(() => sent.length > 0)
    assert.equal(sent[0]?.click, `boathouse://screen/${s.agent.id}`)
    assert.equal(controlFor(s.ctx).blocksBot(s.agent.id), true)
    const asked = s.ctx.audit.list().find((e) => e.kind === 'display_handoff')!
    assert.equal((asked.data as { messageChars: number }).messageChars, 'Type the code from your phone'.length)
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes('Type the code'))
    controlFor(s.ctx).start(s.agent.id)
    controlFor(s.ctx).stop(s.agent.id, 'code is 000000')
    assert.match(await p, /code is 000000/)
    assert.match(String(computer.context!(s.ctx, s.agent, () => true)), /code is 000000/)
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes('000000'))
  } finally { notify.send = orig; s.cleanup() }
})

test('request_handoff: cancel ends the wait and the card', async () => {
  const orig = notify.send
  notify.send = async () => 'unconfigured'
  const s = setup()
  const token = ensureToken(s.ctx.cfg.dataRoot)
  const app = createApp(s.ctx, token)
  try {
    const p = tool.run({ reason: 'help', message: 'The page wants a human' }, s.c)
    await waitFor(() => s.ctx.tx.page(s.agent.id).some((e) => e.body.kind === 'widget'))
    const id = s.ctx.tx.page(s.agent.id).find((e) => e.body.kind === 'widget')!.entryId
    const res = await app.request(`/api/widgets/${id}/action`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'cancel' }) })
    assert.equal(res.status, 200)
    assert.match(await p, /cancelled/)
    assert.equal(controlFor(s.ctx).blocksBot(s.agent.id), false)
  } finally { notify.send = orig; s.cleanup() }
})

test('request_handoff: the push never carries a screenshot, for any reason (E25)', async () => {
  const sent: { message: string; image?: Buffer }[] = []
  const orig = notify.send
  notify.send = async (_ctx, _id, m) => { sent.push(m); return 'sent' }
  let shots = 0
  const s = setup(async () => { shots++; return { jpegBase64: Buffer.from('jpeg').toString('base64'), width: 1, height: 1 } })
  const handoff = async (reason: string) => {
    const n = sent.length
    const p = tool.run({ reason, message: `Need ${reason}` }, s.c)
    await waitFor(() => sent.length > n)
    controlFor(s.ctx).start(s.agent.id)
    controlFor(s.ctx).stop(s.agent.id)
    await p
    return sent[n]!
  }
  try {
    for (const r of ['login', '2fa', 'payment', 'captcha', 'help']) assert.equal((await handoff(r)).image, undefined)
    assert.equal(shots, 0)
    assert.equal(sent[sent.length - 1]!.message, 'Need help')
  } finally { notify.send = orig; s.cleanup() }
})

test('request_handoff: a quiet (routine) run returns at once with no card, nothing pending', async () => {
  const s = setup()
  const turn: TurnState = { quiet: true, tainted: false, sources: new Set(), source: 'routine' }
  const c = { ...s.c, turn, source: 'routine', widget: widgetPoster(s.ctx, 'computer', s.c.t, turn, 'u') } as unknown as ToolCtx
  try {
    const t0 = Date.now()
    const r = await tool.run({ reason: 'captcha', message: 'solve the captcha' }, c)
    assert.ok(Date.now() - t0 < 1000)
    assert.match(String(r), /^No owner view here/)
    assert.equal(s.ctx.tx.page(s.agent.id).filter((e) => e.body.kind === 'widget').length, 0)
    assert.equal(controlFor(s.ctx).handoffPending(s.agent.id), false)
    assert.equal(controlFor(s.ctx).blocksBot(s.agent.id), false)
  } finally { s.cleanup() }
})

test('waitHandoff: times out, releasing the Bot; Stop still cancels', async () => {
  const ctl = new Control()
  const r = await ctl.waitHandoff('a', new AbortController().signal, 20)
  assert.deepEqual(r, { kind: 'timeout' })
  assert.equal(ctl.handoffPending('a'), false)
  assert.equal(ctl.blocksBot('a'), false)
  const ac = new AbortController()
  const p = ctl.waitHandoff('a', ac.signal, 60_000)
  ac.abort()
  assert.deepEqual(await p, { kind: 'cancel' })
})

test('request_handoff: an attended handoff that times out tells the Bot and closes the card', async () => {
  const orig = notify.send
  notify.send = async () => 'unconfigured'
  const s = setup()
  const ctl = controlFor(s.ctx)
  const wait = ctl.waitHandoff.bind(ctl)
  ctl.waitHandoff = (id, sig) => wait(id, sig, 30)
  try {
    const r = await tool.run({ reason: 'help', message: 'stuck' }, s.c)
    assert.match(String(r), /did not answer/)
    const w = s.ctx.tx.page(s.agent.id).find((e) => e.body.kind === 'widget')!
    assert.equal((w.body as { state: string }).state, 'done')
    assert.equal(ctl.blocksBot(s.agent.id), false)
  } finally { notify.send = orig; s.cleanup() }
})

const cardState = (s: ReturnType<typeof setup>) => { const e = s.ctx.tx.page(s.agent.id).find((x) => x.body.kind === 'widget')!; return e.body.kind === 'widget' ? e.body.state : undefined }

test('request_handoff: a hand-back and Stop settle the card, not only timeout and Cancel', async () => {
  const orig = notify.send
  notify.send = async () => 'unconfigured'
  try {
    const s = setup()
    const p = tool.run({ reason: 'help', message: 'x' }, s.c)
    await waitFor(() => s.ctx.tx.page(s.agent.id).some((e) => e.body.kind === 'widget'))
    assert.equal(cardState(s), 'active')
    controlFor(s.ctx).start(s.agent.id); controlFor(s.ctx).stop(s.agent.id)
    await p
    assert.equal(cardState(s), 'done', 'hand-back')
    s.cleanup()
    const s2 = setup()
    const ac = new AbortController()
    const p2 = tool.run({ reason: 'help', message: 'x' }, { ...s2.c, signal: ac.signal } as ToolCtx)
    await waitFor(() => s2.ctx.tx.page(s2.agent.id).some((e) => e.body.kind === 'widget'))
    ac.abort()
    await p2
    assert.equal(cardState(s2), 'done', 'Stop')
    s2.cleanup()
  } finally { notify.send = orig }
})

test('boot closes a handoff card left active by a restart', () => {
  const s = setup()
  try {
    s.c.widget('computer.handoff', { agentId: s.agent.id, reason: 'help', message: 'x' }, 'x')
    assert.equal(cardState(s), 'active')
    computer.start!(s.ctx)
    assert.equal(cardState(s), 'done')
  } finally { s.cleanup() }
})

test('an owner hold with no input lapses like a hand-back; touch and a live viewer keep it; no idleMs means never', () => {
  let t = 0
  const mk = (idleMs?: number) => { const c = new Control(idleMs); c.now = () => t; return c }
  const lapsed: string[] = []
  const c = mk(1000); c.onLapse = (id) => lapsed.push(id)
  c.start('a'); t += 900; c.touch('a'); t += 900
  assert.equal(c.active('a'), true, 'touched inside the window')
  t += 1000
  assert.equal(c.blocksBot('a'), true, 'released, but the hand-back grace still holds the Bot')
  assert.equal(c.active('a'), false)
  assert.deepEqual(lapsed, ['a'])
  t += 11_000
  assert.equal(c.blocksBot('a'), false)
  c.start('b'); const unpin = c.pin('b'); t += 5000
  assert.equal(c.active('b'), true, 'a live viewer socket keeps the hold')
  unpin(); t += 500
  assert.equal(c.active('b'), true)
  const k = mk(); k.start('tab'); t += 3_600_000
  assert.equal(k.active('tab'), true, 'take-over (no idleMs) never expires')
})

test('request_handoff stays available on the Claude plan (every Bot\'s default, which keeps the plugin\'s full tool list) and on the swapped lists of other providers', () => {
  assert.deepEqual(computer.forProvider!('claude-cli', {} as never, {} as never), {})
  assert.ok(computer.tools.some((t) => t.name === 'request_handoff'))
  for (const p of ['codex-cli', 'local']) assert.ok((computer.forProvider!(p as never, {} as never, {} as never).tools ?? computer.tools).some((t) => t.name === 'request_handoff'), p)
})
