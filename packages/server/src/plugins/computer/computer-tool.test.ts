import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Thumb } from '@boathouse/protocol'
import { buildSnapshot } from '../../snapshot.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { SHELL_FG_MAX_SEC, TOOL_DEADLINE_MS, toolSurface } from '../../tools/types.js'
import { auditView } from '../../toolpipeline.js'
import { controlFor, HANDBACK_GRACE_MS } from './control.js'
import computer from './index.js'
import { useSandbox, type DisplayAction, type Sandbox } from './sandbox.js'
import { blindPress, classifyControl, gestureOf, kindOf, type Facts } from './password.js'
import { FILE_NOTE, rememberElements } from './pagemap.js'
import { judgeEveryPress, MAX_ACTIONS_PER_TURN, probes, timing, toDisplayAction } from './tool.js'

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

test('provider: computer follows the model vision flag; Claude always, cursor and grok never; screenshots taint the turn', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const names = (model?: string) => buildSnapshot(ctx, main, { provider: model ? (model.split(':')[0] as any) : 'anthropic', model }).defs.map((d) => d.name)
    assert.ok(names().includes('computer'))
    assert.ok(names('anthropic:claude-opus-5-5').includes('computer'))
    assert.ok(names('claude-cli:claude-opus-5-5').includes('computer')) // the Claude plan
    assert.ok(buildSnapshot(ctx, main, { provider: 'claude-cli' }).defs.some((d) => d.name === 'computer')) // Claude without a model: unchanged
    assert.ok(buildSnapshot(ctx, main, { provider: 'anthropic' }).defs.some((d) => d.name === 'computer'))
    assert.ok(names('openai:gpt-6.1-terra').includes('computer')) // vision on every OpenAI id
    assert.ok(names('openai:gpt-6.1-terra').includes('box_shell'))
    assert.ok(names('local:llava-1.6').includes('computer'))
    assert.ok(!names('local:default').includes('computer'))
    assert.ok(!names('local:llama-3-8b').includes('computer'))
    assert.ok(!buildSnapshot(ctx, main, { provider: 'openai' }).defs.some((d) => d.name === 'computer')) // no model known: no screen
    assert.ok(!names('cursor:auto').includes('computer'))
    assert.ok(!names('grok:default').includes('computer'))
    assert.ok(names('cursor:auto').includes('box_shell'))
    ctx.settings.put({ modelOverrides: { 'cursor:auto': { vision: true }, 'grok:default': { vision: true }, 'local:llama-3-8b': { vision: true } } }, 'owner')
    assert.ok(!names('cursor:auto').includes('computer')) // an owner override cannot flip them
    assert.ok(!names('grok:default').includes('computer'))
    assert.ok(names('local:llama-3-8b').includes('computer')) // but the owner can correct a local model
    assert.ok(buildSnapshot(ctx, main).untrusted.has('computer'))
  } finally { cleanup() }
})

test('MA-3 9: the computer tool follows capability data (vision and imageResults), never a provider name', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const has = (model: string) => buildSnapshot(ctx, main, { provider: model.split(':')[0] as any, model }).defs.some((d) => d.name === 'computer')
    const ids = ['openai:gpt-5', 'local:llava-1.6', 'local:llama-3-8b', 'cursor:auto', 'grok:default']
    const none = [true, true, false, false, false]
    ids.forEach((m, i) => assert.equal(has(m), none[i], `${m} with no override`))
    const run = (over: Record<string, any>, want: boolean[], label: string) => {
      ctx.settings.put({ modelOverrides: Object.fromEntries(ids.map((m) => [m, over])) }, 'owner')
      ids.forEach((m, i) => assert.equal(has(m), want[i], `${m} ${label}`))
    }
    run({ vision: true }, [true, true, true, false, false], 'vision only')
    run({ vision: true, imageResults: true }, [true, true, true, true, true], 'vision and imageResults (the owner took responsibility)')
    run({ imageResults: false }, [false, false, false, false, false], 'imageResults false')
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

test('box_shell: a foreground timeoutSec is clamped under the loop tool deadline so the command times out first', async () => {
  const seen: (number | undefined)[] = []
  const box = new FakeBox()
  box.exec = (async (_a: string, cmd: string, o?: { timeoutSec?: number }) => { if (/sleep 900|^ls$/.test(cmd)) seen.push(o?.timeoutSec); return { output: 'x', exitCode: 0 } }) as never
  const m = makeCtx(new FakeClaude([]), box)
  const agent = m.ctx.agents.ensureMain()
  const c = { ctx: m.ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, signal: new AbortController().signal, toolUseId: 'u', toolEntryId: '', authorizedBy: 'standing', tail() {}, source: 'user', isChild: false, turn: { quiet: false, tainted: false, sources: new Set(), source: 'user' }, widget: () => '' } as unknown as ToolCtx
  const shell = computer.tools.find((t) => t.name === 'box_shell')!
  try {
    await shell.run({ command: 'sleep 900', timeoutSec: 3600 }, c)
    await shell.run({ command: 'ls', timeoutSec: 30 }, c)
    assert.equal(seen[0], SHELL_FG_MAX_SEC)
    assert.ok(SHELL_FG_MAX_SEC * 1000 < TOOL_DEADLINE_MS)
    assert.equal(seen[1], 30)
    assert.match(shell.description, /background/)
  } finally { m.cleanup() }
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

/** A box whose focused window is Chromium on a page with a file field and nothing else. */
function filePage(over: Partial<Sandbox> = {}) {
  const f = fake()
  const answers: Record<string, unknown> = {
    'Target.getTargets': { targetInfos: [{ targetId: 'p', type: 'page', title: 'Apply', url: 'https://jobs.example/' }] }, 'Target.attachToTarget': { sessionId: 's' },
    'DOM.getDocument': { root: { nodeName: '#document', nodeType: 9, backendNodeId: 1, children: [{ nodeName: 'INPUT', nodeType: 1, backendNodeId: 2, attributes: ['type', 'file'] }] } },
    'DOMSnapshot.captureSnapshot': { strings: [], documents: [] },
  }
  Object.assign(f.sb, {
    isolated: async () => true, state: async () => 'running',
    exec: async (_i: string, cmd: string) => ({ exitCode: 0, output: cmd.includes('getwindowclassname') ? 'Chromium\nApply - Chromium' : '' }),
    pipe: async () => {
      let on = (_b: Buffer): void => {}
      return { send: (b: Buffer) => { const m = JSON.parse(b.toString().slice(0, -1)) as { id: number; method: string }; queueMicrotask(() => on(Buffer.from(`${JSON.stringify({ id: m.id, result: answers[m.method] ?? {} })}\0`))) }, onData: (cb: (b: Buffer) => void) => { on = cb }, onClose: () => {}, close: () => {} }
    },
    ...over,
  })
  return f
}

test('a page with a file field: every look says where files go in, and those words are no evidence for done', async () => {
  const s = setup(filePage().sb)
  assert.ok((await tool.run({ action: 'screenshot' }, s.c) as string).endsWith(FILE_NOTE))
  assert.ok((await tool.run({ action: 'left_click', coordinate: [5, 5] }, s.c) as string).endsWith(FILE_NOTE))
  assert.match(await tool.run({ action: 'done', evidence: 'upload action' }, s.c) as string, /^Not done/)
  assert.match(await tool.run({ action: 'done', evidence: 'Apply' }, s.c) as string, /^Confirmed/)
  for (const t of [FILE_NOTE, tool.description]) assert.match(t, /boathouse_browser and (use )?its upload action/)
  assert.match(tool.description, /Save as and Save as PDF do not work there, so use the page's own download/)
  assert.match(tool.description, /A PDF you filled in or drew on there cannot be saved with your changes: change the file from box_shell/)
})

test('a page with a file field and nothing to number: the browser window is still listed, as on any page without a map', async () => {
  const windows = [{ id: '0/0', app: 'Chromium', title: 'Apply - Chromium', active: true, a11y: true, rect: [0, 0, 1280, 756], nodes: [{ id: '0/0.1', role: 'push button', name: 'Reload', value: '', states: ['focusable'], rect: [80, 50, 20, 20], actions: ['press'] }] }]
  const s = setup(filePage({ execArgv: async (_i, _argv, o) => ({ exitCode: 0, output: JSON.stringify({ v: 1, truncated: false, windows: o?.as === 'screen' ? windows : [] }) }) }).sb)
  try {
    const out = await tool.run({ action: 'screenshot' }, s.c) as string
    assert.ok(out.includes(FILE_NOTE))
    assert.match(out, /Window "Apply - Chromium" \(focused\):\n\[1\] push button "Reload"/)
  } finally { s.cleanup() }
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

// ---- box tool bounds (audit T2/T10/T11) ----
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDockerBox, type DockerFn, type RunOpts } from './docker.js'

function bounded(onExec: (args: string[], o?: RunOpts) => Promise<{ stdout: string; stderr: string; combined: string; code: number | null }>) {
  const calls: { args: string[]; o?: RunOpts }[] = []
  const docker: DockerFn = async (args, o) => {
    calls.push({ args, o })
    const ok = { stdout: '', stderr: '', combined: '', code: 0 }
    if (args[0] === 'inspect') return { ...ok, stdout: 'true' }
    if (args[0] === 'exec' && args.includes('sh') && args.includes('-c') && args.some((a) => a.includes('box-provision'))) return { ...ok, stdout: 'isolated' }
    if (args[0] === 'exec') return onExec(args, o)
    return ok
  }
  return { calls, box: createDockerBox('img', { lazyStart: true, docker }) }
}
const hang = (_a: string[], o?: RunOpts) => new Promise<never>((_, no) => o?.signal?.addEventListener('abort', () => no(new Error('killed'))))

test('box exec: a backend that never answers is bounded (killAfterMs) and Stop aborts it at once', async () => {
  const b = bounded(hang)
  const ac = new AbortController()
  const p = b.box.exec('a1', 'sleep 1', { timeoutSec: 5, signal: ac.signal })
  await waitFor(() => b.calls.some((c) => c.args.includes('bash')))
  const call = b.calls.find((c) => c.args.includes('bash'))!
  assert.equal(call.o?.killAfterMs, 20_000)
  assert.ok(b.calls.some((c) => c.args[2] === '{{.State.Running}}' && c.o?.killAfterMs === 30_000), 'state is bounded')
  ac.abort()
  await assert.rejects(p, /killed/)
})

test('box file ops: bounded with timeout + killAfterMs, cancel on the signal', async () => {
  const b = bounded(hang)
  const ac = new AbortController()
  const p = b.box.readFile('a1', '/home/box/x', { signal: ac.signal })
  await waitFor(() => b.calls.some((c) => c.args.includes('head')))
  const call = b.calls.find((c) => c.args.includes('head'))!
  assert.deepEqual(call.args.slice(call.args.indexOf('timeout'), call.args.indexOf('timeout') + 4), ['timeout', '-k', '5', '60'])
  assert.equal(call.o?.killAfterMs, 75_000)
  ac.abort()
  await assert.rejects(p, /killed/)
  const pre = new AbortController(); pre.abort()
  await assert.rejects(b.box.list('a1', '/home/box', { signal: pre.signal }), /Cancelled|killed/)
})

test('box_read_file: 10 MB comes back as 5 MB plus a truncation note', async () => {
  const b = bounded(async () => ({ stdout: 'a'.repeat(5 * 1_048_576 + 1), stderr: '', combined: '', code: 0 })) // what head -c 5MB+1 yields from a 10 MB file
  const out = await b.box.readFile('a1', 'big.txt')
  const call = b.calls.find((c) => c.args.includes('head'))!
  assert.ok(call.args.includes(String(5 * 1_048_576 + 1)))
  assert.match(out, /\[truncated: only the first 5 MB/)
  assert.equal(out.indexOf('\n[truncated'), 5 * 1_048_576)
  const small = bounded(async () => ({ stdout: 'hi', stderr: '', combined: '', code: 0 }))
  assert.equal(await small.box.readFile('a1', 'x'), 'hi')
})

test('box_write_file: ~/x.md lands in /home/box, written to a tmp file then moved; a kill leaves the old file', async () => {
  const b = bounded(async () => ({ stdout: '', stderr: '', combined: '', code: 0 }))
  await b.box.writeFile('a1', '~/x.md', 'new')
  const args = b.calls.find((c) => c.args.includes('mkdir') || c.args.some((a) => a.includes('mkdir')))!.args
  const i = args.indexOf('sh', args.indexOf('timeout'))
  assert.equal(args.at(-1), '/home/box/x.md')
  const script = args[i + 2]!
  assert.match(script, /cat > "\$t" && \{ \[ \$\(wc -c < "\$t"\) -eq 3 \] \|\| .* && mv -f "\$t" "\$1"$/)
  // Run the same script locally against a temp dir: success replaces the file, a kill mid-write keeps the old one and removes the tmp.
  const dir = mkdtempSync(join(tmpdir(), 'bw-')), target = join(dir, 'f.txt')
  writeFileSync(target, 'old')
  assert.equal(spawnSync('sh', ['-c', script, 'sh', target], { input: 'new' }).status, 0)
  assert.equal(readFileSync(target, 'utf8'), 'new')
  const kid = spawn('sh', ['-c', script, 'sh', target], { stdio: ['pipe', 'ignore', 'ignore'] })
  kid.stdin.write('partial')
  await new Promise((r) => setTimeout(r, 200))
  kid.kill('SIGTERM')
  kid.stdin.end() // the shell handles TERM once cat returns (in the box, docker exec closing stdin does this)
  await new Promise((r) => kid.on('close', r))
  assert.equal(readFileSync(target, 'utf8'), 'new')
  assert.deepEqual(readdirSync(dir), ['f.txt'])
})

test('box_shell description: browsing sentences only where the computer tool is offered', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const desc = (model: string) => buildSnapshot(ctx, main, { provider: model.split(':')[0] as any, model }).defs.find((d) => d.name === 'box_shell')!.description
    assert.match(desc('anthropic:claude-opus-5-5'), /`computer` tool/)
    assert.match(desc('claude-cli:claude-opus-5-5'), /`computer` tool/)
    assert.match(desc('openai:gpt-6.1-terra'), /`computer` tool/) // follows the tool
    assert.match(desc('local:llava-1.6'), /`computer` tool/)
    for (const m of ['local:llama-3-8b', 'cursor:auto']) {
      assert.doesNotMatch(desc(m), /`computer` tool|Chromium|browse/i)
      assert.match(desc(m), /background=true/)
    }
  } finally { cleanup() }
})

test('E14: the box computer tool flags the same send verbs as chromectl', () => {
  for (const t of ['Publish', 'Confirm', 'Place order', 'Book']) assert.ok(classifyControl(t), t)
  assert.equal(classifyControl('Cancel'), undefined)
})

const F = (o: Partial<Facts> = {}): Facts => ({ tag: 'DIV', type: '', role: '', iframe: false, inForm: false, composerNear: false, pointer: false, entry: false, named: true, text: '', ...o })

test('kindOf: a button is judged by where it sits, not its label', () => {
  const btn = (o: Partial<Facts> = {}) => F({ tag: 'BUTTON', text: 'Done', ...o })
  assert.equal(kindOf(btn({ inForm: true }), 'click'), 'send') // mislabelled "Done" in a form
  assert.equal(kindOf(btn({ inForm: true, type: 'button' }), 'click'), 'send')
  assert.equal(kindOf(F({ tag: 'INPUT', type: 'submit', text: 'submit Done' }), 'click'), 'send')
  assert.equal(kindOf(btn({ type: 'submit' }), 'click'), 'send')
  assert.equal(kindOf(F({ role: 'button', text: 'Done', composerNear: true }), 'click'), 'send')
  assert.equal(kindOf(btn({ named: false, text: '' }), 'click'), 'send') // icon button
  assert.equal(kindOf(F({ tag: 'DIV', pointer: true, composerNear: true, text: 'Done' }), 'click'), 'send') // div as send button
  assert.equal(kindOf(F({ iframe: true, tag: 'IFRAME' }), 'click'), 'send')
  assert.equal(kindOf(btn({ text: 'Send' }), 'click'), 'send')
  assert.equal(kindOf(btn(), 'click'), undefined) // plain button, no form, no composer
  assert.equal(kindOf(F({ tag: 'A', pointer: true, text: 'Learn more' }), 'click'), undefined)
  assert.equal(kindOf(F({ tag: 'DIV', pointer: true, text: 'Done' }), 'click'), undefined)
  assert.equal(kindOf(F({ tag: 'TEXTAREA', entry: true, composerNear: true }), 'click'), undefined) // a merely clicked text input
  assert.equal(kindOf(btn({ inForm: true, text: 'Sign in' }), 'click'), 'login') // login and payment beat everything
  assert.equal(kindOf(btn({ inForm: true, text: 'Pay now' }), 'click'), 'payment')
  assert.equal(kindOf(F({ iframe: true, text: 'Pay now' }), 'click'), 'payment')
})

test('kindOf: Enter and Space', () => {
  const ta = F({ tag: 'TEXTAREA', entry: true })
  assert.equal(kindOf(ta, 'enter'), 'send')
  assert.equal(kindOf(F({ tag: 'INPUT', type: 'text', entry: true, inForm: true }), 'enter'), 'send')
  assert.equal(kindOf(ta, 'space'), undefined)
  assert.equal(kindOf(F({ tag: 'BUTTON', inForm: true, text: 'Done' }), 'space'), 'send')
  assert.equal(kindOf(F({ tag: 'BUTTON', inForm: true, text: 'Done' }), 'enter'), 'send')
  assert.equal(kindOf(F({ tag: 'BODY' }), 'enter'), undefined)
  assert.equal(kindOf(F({ tag: 'A', pointer: true, composerNear: true }), 'enter'), undefined)
  assert.equal(kindOf(F({ tag: 'INPUT', type: 'password', entry: true, text: 'password' }), 'enter'), 'login')
  assert.equal(kindOf(F({ tag: 'INPUT', type: 'password', entry: true, text: 'password' }), 'space'), undefined)
})

test('gestureOf: Enter tokens in key combos and sequences, newline in typed text, Space', () => {
  for (const t of ['Return', 'enter', 'KP_Enter', 'ctrl+Return', 'Tab Return', 'shift+KP_Enter']) assert.equal(gestureOf('key', t), 'enter', t)
  for (const t of ['space', 'Space']) assert.equal(gestureOf('key', t), 'space', t)
  for (const t of ['ctrl+l', 'Tab', 'returned', 'ctrl+shift+t']) assert.equal(gestureOf('key', t), undefined, t)
  assert.equal(gestureOf('type', 'a\nb'), 'enter')
  assert.equal(gestureOf('type_element', 'a\r'), 'enter')
  assert.equal(gestureOf('type', 'hello world'), undefined)
  assert.equal(gestureOf('left_click', 'Return'), undefined)
})

test('gestureOf, every press: a typed space and a key held down press a focused button too', () => {
  for (const t of [' ', 'hello world']) assert.equal(gestureOf('type', t, true), 'space', t) // each character is a key press
  assert.equal(gestureOf('type', 'hello', true), undefined)
  assert.equal(gestureOf('type', 'a b\n', true), 'enter')
  for (const a of ['key_down', 'hold_key']) assert.deepEqual([gestureOf(a, 'Return', true), gestureOf(a, 'space', true), gestureOf(a, 'shift', true)], ['enter', 'space', undefined], a)
  assert.deepEqual([gestureOf('key_up', 'space', true), gestureOf('left_click', 'Return', true)], [undefined, undefined])
  for (const [a, t] of [['key_down', 'Return'], ['hold_key', 'space'], ['key', 'KP_Space'], ['key', 'ISO_Enter']] as const) assert.equal(gestureOf(a, t), undefined, `${a} ${t}`) // only when asked for
})

test('blindPress: another key before Space or Enter in one call, and keys given by number', () => {
  for (const t of ['a\t ', '\tb c', 'a\tb\n']) assert.equal(blindPress('type', t), true, JSON.stringify(t))
  for (const t of ['a b', 'a b\tc', '\t', 'a\n']) assert.equal(blindPress('type', t), false, JSON.stringify(t))
  for (const t of ['Tab space', 'Tab+space', 'shift+Tab Return', 'ISO_Left_Tab KP_Enter', 'Escape+space', 'Down Down Return', 'Return Return', '36', 'U0020', '0x20']) assert.equal(blindPress('key', t), true, t)
  for (const t of ['Tab', 'space Tab', 'Return', 'shift+space', 'Control_L+Return', 'ctrl+Tab', 'F5', '5', 'Up', 'u']) assert.equal(blindPress('key', t), false, t)
  assert.equal(blindPress('left_click', '\t '), false)
})

test('prepare, every press judged: whatever presses the left button is a click, at the point where it happens', async () => {
  const f = fake()
  const s = setup(f.sb)
  judgeEveryPress(s.turn)
  const orig = { target: probes.targetKind, focus: probes.focusKind }
  const seen: unknown[] = []
  probes.targetKind = async (_c, _id, i) => { seen.push(i.coordinate); return JSON.stringify(i.coordinate) === '[12,34]' ? 'payment' : undefined }
  probes.focusKind = async () => undefined
  const prep = (i: Record<string, unknown>) => tool.prepare!(i, { ctx: s.ctx, t: s.c.t, turn: s.turn, signal: s.c.signal })
  try {
    // The pointer is at [12, 34] (the fake box says so); the press is pinned there, so a pointer that moves meanwhile changes nothing.
    for (const action of ['mouse_down', 'mouse_up']) {
      assert.deepEqual(await prep({ action }), { action, coordinate: [12, 34], _every: true, _sensitive: 'payment' })
      assert.deepEqual(await prep({ action, coordinate: [1, 2] }), { action, coordinate: [1, 2], _every: true })
    }
    seen.length = 0
    assert.equal((await prep({ action: 'left_click_drag', start_coordinate: [12, 34], coordinate: [90, 90] }))._sensitive, 'payment')
    assert.equal((await prep({ action: 'left_click_drag', start_coordinate: [90, 90], path: [[50, 50], [12, 34]] }))._sensitive, 'payment') // no end point: the path's last
    assert.equal((await prep({ action: 'left_click_drag', start_coordinate: [90, 90], path: [[12, 34]], coordinate: [80, 80] }))._sensitive, undefined)
    assert.deepEqual(seen, [[12, 34], [90, 90], [90, 90], [12, 34], [90, 90], [80, 80]])
    rememberElements(s.agent.id, [{ n: 1, bbox: [2, 24, 20, 20], name: 'Pay now' }])
    assert.deepEqual(await prep({ action: 'focus_element', element: 1 }), { action: 'focus_element', element: 1, coordinate: [12, 34], _every: true, _sensitive: 'payment' }) // a page element is focused by clicking it
    assert.equal((await prep({ action: 'type', text: 'x\t ' }))._sensitive, 'send')
    assert.equal((await prep({ action: 'type', text: 'two words' }))._sensitive, undefined)
  } finally { probes.targetKind = orig.target; probes.focusKind = orig.focus; s.cleanup() }
  const lost = setup({ ...f.sb, exec: async () => { throw new Error('no answer') } } as unknown as Sandbox)
  judgeEveryPress(lost.turn)
  try {
    assert.equal((await tool.prepare!({ action: 'mouse_down' }, { ctx: lost.ctx, t: lost.c.t, turn: lost.turn, signal: lost.c.signal }))._sensitive, 'send')
  } finally { lost.cleanup() }
})

test('loop: a send-like click under Skip with every mode always-allow still asks; an unflagged one runs', async () => {
  const orig = probes.targetKind
  try {
    for (const kind of ['send', undefined] as const) {
      probes.targetKind = async () => kind
      const f = fake()
      const claude = new FakeClaude([[toolUse('t1', 'computer', { action: 'left_click', coordinate: [5, 5] })], [text('done')]])
      const { ctx, cleanup } = makeCtx(claude)
      try {
        useSandbox(ctx, f.sb)
        const main = ctx.agents.ensureMain()
        const modes = { computer: 'always-allow', host_read: 'always-allow', host_shell: 'always-allow', outbound: 'always-allow' } as never
        ctx.agents.update(main.id, { skipPermissions: true, approvalModes: modes })
        ctx.settings.put({ approvalModes: modes, assistant: { decide: true } } as never, 'owner')
        await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'go' })
        const pending = () => ctx.tx.page(main.id).map((e) => e.body).find((b) => b.kind === 'approval' && b.status === 'pending')
        if (kind) {
          const end = Date.now() + 3000
          while (!pending() && Date.now() < end) await new Promise((r) => setTimeout(r, 10))
          const ap = pending()!
          assert.ok(ap && ap.kind === 'approval' && /Click \(5, 5\)/.test(ap.summary))
          assert.equal(f.inputs.length, 0, 'the click ran before the owner answered')
          ctx.approvals.resolve(ap.kind === 'approval' ? ap.approvalId : '', 'deny')
        }
        await ctx.loop.idle(main.id)
        assert.equal(pending(), undefined)
        assert.equal(f.inputs.length, kind ? 0 : 1)
      } finally { cleanup() }
    }
  } finally { probes.targetKind = orig }
})

test('prepare: Enter and Space gestures consult the focus probe; the stricter of click and enter wins', async () => {
  const f = fake()
  const s = setup(f.sb)
  const o = { t: probes.targetKind, f: probes.focusKind }
  const seen: string[] = []
  probes.targetKind = async () => undefined
  probes.focusKind = async (_c, _id, g) => (seen.push(g), 'send')
  const prep = (i: Record<string, unknown>) => tool.prepare!(i, { ctx: s.ctx, t: s.c.t, turn: s.turn, signal: s.c.signal })
  try {
    assert.equal((await prep({ action: 'key', text: 'Return' }))._sensitive, 'send')
    assert.equal((await prep({ action: 'key', text: 'space' }))._sensitive, 'send')
    assert.equal((await prep({ action: 'type', text: 'a\n' }))._sensitive, 'send')
    assert.deepEqual(seen, ['enter', 'space', 'enter'])
    assert.equal((await prep({ action: 'key', text: 'ctrl+l' }))._sensitive, undefined)
    assert.equal((await prep({ action: 'type', text: 'hello' }))._sensitive, undefined)
    // type_element's newline is judged on the clicked element (Enter gesture there), not on the old focus
    seen.length = 0
    probes.targetKind = async () => 'payment'
    assert.equal((await prep({ action: 'type_element', coordinate: [1, 1], text: 'a\n' }))._sensitive, 'payment')
    assert.deepEqual(seen, [])
  } finally { probes.targetKind = o.t; probes.focusKind = o.f; s.cleanup() }
})

test('the picture the model sees has the pointer; change detection uses the one without; a small picture says how to click in it', async () => {
  const asked: { maxWidth?: number; pointer?: boolean }[] = []
  const { sb } = fake({ screenshot: async (_i: string, o?: { maxWidth?: number; pointer?: boolean }) => (asked.push({ ...o }), { jpegBase64: 'QUJD', width: o?.maxWidth ?? 1280, height: 10 }) })
  const { c } = setup(sb)
  const out = await tool.run({ action: 'screenshot', max_width: 640 }, c) as string
  assert.deepEqual(asked, [{ maxWidth: 640, pointer: true }, { maxWidth: 320, pixels: true }])
  assert.match(out, /coordinates are screen pixels \(1280x800\), so multiply positions in this picture by 2\./)
  assert.doesNotMatch(await tool.run({ action: 'screenshot' }, c) as string, /multiply/)
})

test('a change too small for the thumbnail still counts as a change; a pointer that only moved does not', async () => {
  let n = 0, pixels = 'before'
  const { sb } = fake({ screenshot: async (_i: string, o?: { maxWidth?: number; pointer?: boolean }) => ({ jpegBase64: o?.pointer ? `P${n++}` : 'SAME', width: o?.maxWidth ?? 1280, height: 10, ...(o?.pointer ? {} : { pixels }) }) })
  const { c } = setup(sb)
  await tool.run({ action: 'screenshot' }, c)
  assert.match(await tool.run({ action: 'left_click', coordinate: [10, 20] }, c) as string, /nothing visible/)
  pixels = 'ticked'
  assert.match(await tool.run({ action: 'left_click', coordinate: [10, 20] }, c) as string, /The screen changed/)
})
