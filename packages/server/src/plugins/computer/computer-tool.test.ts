import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Thumb } from '@boathouse/protocol'
import { buildSnapshot } from '../../snapshot.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { toolSurface } from '../../tools/types.js'
import { auditView } from '../../toolpipeline.js'
import { controlFor, HANDBACK_GRACE_MS } from './control.js'
import computer from './index.js'
import { useSandbox, type DisplayAction, type Sandbox } from './sandbox.js'
import { classifyControl } from './password.js'
import { rememberElements } from './pagemap.js'
import { MAX_ACTIONS_PER_TURN, probes, timing, toDisplayAction } from './tool.js'

const tool = computer.tools.find((t) => t.name === 'computer')!
timing.settleMs = 0
timing.sleep = async () => {}

function fake(over: Partial<NonNullable<Sandbox['display']>> = {}) {
  const inputs: DisplayAction[] = []
  const shots: number[] = []
  const sb = {
    exec: async () => ({ output: "X=12\nY=34\nSCREEN=0\n", exitCode: 0 }),
    display: {
      size: { width: 1280, height: 800 }, ensure: async () => 'ready' as const, status: async () => 'ready' as const,
      screenshot: async (_i: string, o?: { maxWidth?: number }) => (shots.push(o?.maxWidth ?? 1280), { jpegBase64: 'QUJD', width: o?.maxWidth ?? 1280, height: 10 }),
      input: async (_i: string, a: DisplayAction) => void inputs.push(a), view: async () => ({ kind: 'url' as const, url: 'x' }), ...over,
    },
  } as unknown as Sandbox
  return { sb, inputs, shots }
}
function setup(sb: Sandbox) {
  const m = makeCtx(new FakeClaude([]))
  useSandbox(m.ctx, sb)
  const agent = m.ctx.agents.ensureMain()
  const attached: { n: number; thumb?: Thumb }[] = []
  const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
  const c = { ctx: m.ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, signal: new AbortController().signal, toolUseId: 'u', toolEntryId: '', authorizedBy: 'standing', tail() {}, attach: (i: unknown[], thumb?: Thumb) => void attached.push({ n: i.length, thumb }), source: 'user', isChild: false, turn, widget: () => '' } as unknown as ToolCtx
  return { ...m, agent, c, attached, turn }
}

test('toDisplayAction: each action maps to the right DisplayAction; coordinates scale back', () => {
  assert.deepEqual(toDisplayAction({ action: 'left_click', coordinate: [10, 20] }), { type: 'click', x: 10, y: 20 })
  assert.deepEqual(toDisplayAction({ action: 'double_click', coordinate: [1, 2] }), { type: 'click', x: 1, y: 2, count: 2 })
  assert.deepEqual(toDisplayAction({ action: 'right_click', coordinate: [1, 2] }), { type: 'click', x: 1, y: 2, button: 'right' })
  assert.deepEqual(toDisplayAction({ action: 'left_click_drag', start_coordinate: [1, 2], coordinate: [3, 4] }), { type: 'drag', x: 1, y: 2, toX: 3, toY: 4 })
  assert.deepEqual(toDisplayAction({ action: 'type', text: 'hi' }), { type: 'type', text: 'hi' })
  assert.deepEqual(toDisplayAction({ action: 'key', text: 'ctrl+l' }), { type: 'key', keys: 'ctrl+l' })
  assert.deepEqual(toDisplayAction({ action: 'scroll', coordinate: [5, 6], scroll_direction: 'down' }), { type: 'scroll', x: 5, y: 6, dir: 'down', amount: 3 })
  assert.deepEqual(toDisplayAction({ action: 'left_click', coordinate: [320, 200] }, 4), { type: 'click', x: 1280, y: 800 })
  assert.equal(toDisplayAction({ action: 'screenshot' }), undefined)
  assert.throws(() => toDisplayAction({ action: 'left_click', coordinate: [1.5, 2] }))
  assert.throws(() => toDisplayAction({ action: 'left_click' }))
})

test('surface: acting actions are on the computer surface; looking is ungated', () => {
  for (const a of ['left_click', 'type', 'key', 'scroll', 'left_click_drag', 'double_click']) assert.equal(toolSurface(tool, { action: a }), 'computer', a)
  for (const a of ['screenshot', 'wait', 'cursor_position', 'mouse_move']) assert.equal(toolSurface(tool, { action: a }), undefined, a)
})

test('run: an acting action inputs, then attaches a full screenshot plus a small thumb', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    const out = await tool.run({ action: 'left_click', coordinate: [640, 412] }, s.c)
    assert.match(out, /Click \(640, 412\)/)
    assert.deepEqual(f.inputs, [{ type: 'click', x: 640, y: 412 }])
    assert.deepEqual(f.shots, [1280, 320])
    assert.equal(s.attached.length, 1)
    assert.equal(s.attached[0].thumb?.width, 320)
    const row = s.ctx.audit.list().find((e) => e.kind === 'computer_action')!
    assert.deepEqual(row.data, { agentId: s.agent.id, action: 'left_click', coordinate: [640, 412] })
  } finally { s.cleanup() }
})

test('run: screenshot attaches without input; mouse_move and wait do not screenshot; cursor_position reads xdotool', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    assert.match(await tool.run({ action: 'screenshot' }, s.c), /attached/)
    assert.equal(s.attached.length, 1)
    await tool.run({ action: 'mouse_move', coordinate: [1, 2] }, s.c)
    assert.match(await tool.run({ action: 'wait', duration: 99 }, s.c), /Waited 10s/)
    assert.equal(s.attached.length, 1)
    assert.equal(f.inputs.length, 1)
    assert.match(await tool.run({ action: 'cursor_position' }, s.c), /\[12, 34\]/)
  } finally { s.cleanup() }
})

test('run: typed text never reaches the audit log, only its length', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tool.run({ action: 'type', text: 'hunter2-secret' }, s.c)
    const rows = JSON.stringify(s.ctx.audit.list())
    assert.ok(!rows.includes('hunter2'))
    assert.ok(rows.includes('"textLen":14'))
    assert.deepEqual(auditView(tool.auditRedact, { action: 'type', text: 'hunter2-secret' }), { action: 'type', textChars: 14 })
    assert.deepEqual(auditView(tool.auditRedact, { action: 'left_click', coordinate: [1, 2] }), { action: 'left_click', coordinate: [1, 2] }) // nothing else dropped
  } finally { s.cleanup() }
})

test('run: 60 acting actions per turn, then a stop message; a new turn starts fresh', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    for (let n = 0; n < MAX_ACTIONS_PER_TURN; n++) await tool.run({ action: 'key', text: 'Return' }, s.c)
    assert.match(await tool.run({ action: 'key', text: 'Return' }, s.c), /Action limit reached/)
    assert.equal(f.inputs.length, MAX_ACTIONS_PER_TURN)
    await tool.run({ action: 'screenshot' }, s.c) // looking is not capped
    s.c.turn = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
    assert.match(await tool.run({ action: 'key', text: 'Return' }, s.c), /Done/)
  } finally { s.cleanup() }
})

test('owner takeover: refused while in control and for 10 s after; the next turn is told', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    const ctl = controlFor(s.ctx)
    let now = 1_000_000
    ctl.now = () => now
    ctl.start(s.agent.id)
    assert.match(await tool.run({ action: 'left_click', coordinate: [1, 1] }, s.c), /owner is controlling/)
    assert.match(await tool.run({ action: 'screenshot' }, s.c), /owner is controlling/)
    assert.equal(f.inputs.length, 0)
    assert.match(computer.context!(s.ctx, s.agent, () => true) as string, /took control/)
    ctl.stop(s.agent.id)
    now += HANDBACK_GRACE_MS - 1
    assert.match(await tool.run({ action: 'left_click', coordinate: [1, 1] }, s.c), /owner is controlling/)
    now += 2
    assert.match(await tool.run({ action: 'left_click', coordinate: [1, 1] }, s.c), /Done/)
    assert.equal(computer.context!(s.ctx, s.agent, () => true), undefined) // the Bot acted since: no more nag
  } finally { s.cleanup() }
})

test('run: no screen, or no display image, is a clear error', async () => {
  const none = setup({ exec: async () => ({ output: '', exitCode: 0 }) } as unknown as Sandbox)
  try { await assert.rejects(tool.run({ action: 'screenshot' }, none.c), /no screen/) } finally { none.cleanup() }
  const unbuilt = setup(fake({ ensure: async () => 'unavailable' }).sb)
  try { await assert.rejects(unbuilt.c.ctx && tool.run({ action: 'screenshot' }, unbuilt.c), /pnpm box:build/) } finally { unbuilt.cleanup() }
})

test('provider: computer is offered to Claude only; screenshots taint the turn', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const names = (p: 'anthropic' | 'openai') => buildSnapshot(ctx, main, { provider: p }).defs.map((d) => d.name)
    assert.ok(names('anthropic').includes('computer'))
    assert.ok(!names('openai').includes('computer'))
    assert.ok(names('openai').includes('box_shell'))
    assert.ok(buildSnapshot(ctx, main).untrusted.has('computer'))
  } finally { cleanup() }
})

test('loop: an approved click runs; the tool_call audit row has no typed text', async () => {
  const f = fake()
  const claude = new FakeClaude([[toolUse('t1', 'computer', { action: 'type', text: 'topsecret' })], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    useSandbox(ctx, f.sb)
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { computer: 'always-allow' } as never })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    await ctx.loop.idle(main.id)
    assert.deepEqual(f.inputs, [{ type: 'type', text: 'topsecret' }])
    assert.ok(!JSON.stringify(ctx.audit.list()).includes('topsecret'))
    const res = (claude.calls[1].messages.at(-1)!.content as { content: { type: string }[] }[])[0].content
    assert.deepEqual(res.map((b) => b.type), ['text', 'image'])
  } finally { cleanup() }
})

test('loop: after a screenshot taints the turn, a click asks the owner even under always-allow', async () => {
  const f = fake()
  const claude = new FakeClaude([[toolUse('t1', 'computer', { action: 'screenshot' })], [toolUse('t2', 'computer', { action: 'left_click', coordinate: [5, 5] })], [text('done')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    useSandbox(ctx, f.sb)
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { approvalModes: { computer: 'always-allow' } as never })
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
    const pending = () => ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'approval' && b.status === 'pending')
    const end = Date.now() + 3000
    while (!pending() && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
    const ap = pending()!
    assert.ok(ap.kind === 'approval' && ap.surface === 'computer' && /Click \(5, 5\)/.test(ap.summary))
    assert.equal(f.inputs.length, 0)
    ctx.approvals.resolve(ap.kind === 'approval' ? ap.approvalId : '', 'deny')
    await ctx.loop.idle(main.id)
  } finally { cleanup() }
})

test('run: the owner taking control while the screen is still starting stops the action before any input', async () => {
  let release!: () => void
  const f = fake({ ensure: () => new Promise<'ready'>((r) => (release = () => r('ready'))) })
  const s = setup(f.sb)
  try {
    const p = tool.run({ action: 'left_click', coordinate: [1, 2] }, s.c)
    controlFor(s.ctx).start(s.agent.id)
    release()
    assert.match(await p, /owner is controlling/)
    assert.equal(f.inputs.length, 0)
    assert.equal(f.shots.length, 0)
  } finally { s.cleanup() }
})

test('password field: while the owner holds the screen a type is refused and nothing is sent', async () => {
  const f = fake()
  const s = setup(f.sb)
  const orig = probes.password
  probes.password = async () => true
  try {
    controlFor(s.ctx).start(s.agent.id)
    assert.match(await tool.run({ action: 'type', text: 'hunter2' }, s.c), /password field/)
    assert.equal(f.inputs.length, 0)
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes('hunter2'))
  } finally { probes.password = orig; s.cleanup() }
})

test('screenshot overlapping a takeover is not attached', async () => {
  let entered = false
  let release!: (v: { jpegBase64: string; width: number; height: number }) => void
  const f = fake({ screenshot: () => { entered = true; return new Promise((r) => { release = r }) } })
  const s = setup(f.sb)
  try {
    const p = tool.run({ action: 'screenshot' }, s.c)
    await waitFor(() => entered)
    controlFor(s.ctx).start(s.agent.id)
    release({ jpegBase64: 'QUJD', width: 8, height: 8 })
    assert.match(await p, /owner is controlling/)
    assert.equal(s.attached.length, 0)
  } finally { s.cleanup() }
})

test('click_element and type_element click the page-map center, and that point is still classified', async () => {
  const f = fake()
  const s = setup(f.sb)
  rememberElements(s.agent.id, [{ n: 2, bbox: [10, 20, 30, 40] }])
  const orig = probes.targetKind
  let seen: unknown
  probes.targetKind = async (_c, _id, input) => { seen = input.coordinate; return 'payment' }
  const prep = { ctx: s.ctx, t: s.c.t, turn: s.turn, signal: s.c.signal }
  try {
    const click = await tool.prepare!({ action: 'click_element', element: 2 }, prep)
    assert.deepEqual(click.coordinate, [25, 40])
    assert.equal(click._sensitive, 'payment')
    assert.deepEqual(seen, [25, 40])
    const typed = await tool.prepare!({ action: 'type_element', element: 2, text: 'hi' }, prep)
    assert.deepEqual(typed.coordinate, [25, 40])
    assert.equal(typed._sensitive, 'payment')
    assert.match(await tool.run({ action: 'click_element', element: 2 }, s.c), /Click element \[2\]/)
    assert.deepEqual(f.inputs[0], { type: 'click', x: 25, y: 40 })
    rememberElements(s.agent.id, [{ n: 2, bbox: [10, 20, 30, 40] }])
    await tool.run({ action: 'type_element', element: 2, text: 'hi' }, s.c)
    assert.deepEqual(f.inputs.slice(1), [{ type: 'click', x: 25, y: 40 }, { type: 'type', text: 'hi' }])
    await assert.rejects(tool.run({ action: 'click_element', element: 9 }, s.c), /No element \[9\]/)
  } finally { probes.targetKind = orig; s.cleanup() }
})

test('login, payment and send clicks stay an approval even under always-allow', async () => {
  assert.equal(classifyControl('Sign in'), 'login')
  assert.equal(classifyControl('Pay now'), 'payment')
  assert.equal(classifyControl('Send'), 'send')
  assert.equal(classifyControl('Next'), undefined)
  assert.equal(tool.destructive?.({ action: 'left_click' }), false)
  for (const kind of ['login', 'payment', 'send'] as const) assert.equal(tool.destructive?.({ action: 'left_click', _sensitive: kind }), true, kind)
  const f = fake()
  const s = setup(f.sb)
  const orig = probes.targetKind
  probes.targetKind = async () => 'payment'
  try {
    const prepared = await tool.prepare!({ action: 'left_click', coordinate: [10, 20] }, { ctx: s.ctx, t: s.c.t, turn: s.turn, signal: s.c.signal })
    assert.equal(prepared._sensitive, 'payment')
    assert.equal(tool.destructive?.(prepared), true)
    assert.equal(toolSurface(tool, { action: 'left_click' }), 'computer')
  } finally { probes.targetKind = orig; s.cleanup() }
})

test('box_shell: refused while the owner controls the screen and during the handback grace, then runs again', async () => {
  const s = setup(fake().sb)
  const shell = computer.tools.find((t) => t.name === 'box_shell')!
  try {
    const control = controlFor(s.ctx)
    let now = 1_000
    control.now = () => now
    control.start(s.agent.id)
    assert.match(await shell.run({ command: 'ls' }, s.c), /The owner is controlling the screen/)
    assert.match(await shell.run({ command: 'ls', background: true }, s.c), /The owner is controlling the screen/)
    control.stop(s.agent.id)
    assert.match(await shell.run({ command: 'ls' }, s.c), /The owner is controlling the screen/)
    now += HANDBACK_GRACE_MS + 1
    assert.match(await shell.run({ command: 'ls' }, s.c), /exit code: 0/)
  } finally { s.cleanup() }
})

// Step feedback: a stubbed screen whose window title is what the "browser" shows.
function titled(titles: string[]) {
  let n = 0
  const f = fake()
  ;(f.sb as unknown as { exec: unknown }).exec = async () => ({ output: `XTerm\n${titles[Math.min(n++, titles.length - 1)]}`, exitCode: 0 })
  return f
}

test('feedback: every acting action returns a fresh screenshot and what changed since the last look', async () => {
  const f = titled(['Home', 'Checkout'])
  const s = setup(f.sb)
  await tool.run({ action: 'screenshot' }, s.c)
  const r = await tool.run({ action: 'left_click', coordinate: [5, 5], expect: 'the checkout page opens' }, s.c) as string
  assert.match(r, /fresh screenshot is attached/)
  assert.match(r, /What changed:\nTitle: "Home" → "Checkout"/)
  assert.match(r, /You expected: "the checkout page opens"/)
  assert.equal(s.attached.length, 2)
})

test('feedback: done is refused without on-screen evidence and accepted with it', async () => {
  const s = setup(titled(['Order placed - Shop']).sb)
  const no = await tool.run({ action: 'done', evidence: 'Thank you for your order' }, s.c) as string
  assert.match(no, /^Not done:/)
  assert.match(await tool.run({ action: 'done', evidence: '' }, s.c) as string, /^Not done:/)
  assert.match(await tool.run({ action: 'done', evidence: 'Order placed' }, s.c) as string, /^Confirmed/)
})

test('feedback: repeating an action that changes nothing is flagged as a stall, then capped', async () => {
  const s = setup(titled(['Same']).sb)
  await tool.run({ action: 'screenshot' }, s.c)
  const a = { action: 'left_click', coordinate: [9, 9] }
  assert.doesNotMatch(await tool.run(a, s.c) as string, /STALLED/)
  assert.match(await tool.run(a, s.c) as string, /STALLED: the same action ran 2 times/)
  await tool.run(a, s.c)
  assert.match(await tool.run(a, s.c) as string, /Retry limit reached/)
  assert.doesNotMatch(await tool.run({ action: 'key', text: 'ctrl+l' }, s.c) as string, /STALLED/)
})
