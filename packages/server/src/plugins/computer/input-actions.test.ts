import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'
import type { Thumb } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ExecArgvOpts } from '../../slots.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { toolSurface } from '../../tools/types.js'
import { controlFor } from './control.js'
import type { DockerFn } from './docker.js'
import { createDockerDisplay, releaseArgs, xdotoolArgs, xdotoolSteps } from './docker-display.js'
import computer from './index.js'
import { useSandbox, type DisplayAction, type Sandbox } from './sandbox.js'
import { MAX_ACTIONS_PER_TURN, MAX_CLIPBOARD_CHARS, keyTypesText, probes, timing, toDisplayAction } from './tool.js'

const tool = computer.tools.find((t) => t.name === 'computer')!
timing.settleMs = 0
timing.sleep = async () => {}

// ---- display: xdotool argv and docker calls ----

const ok = { stdout: '', stderr: '', combined: '', code: 0 }
function display(reply: (a: string[]) => Partial<typeof ok> = () => ({})) {
  const calls: string[][] = []
  const run: DockerFn = async (a) => (calls.push(a), { ...ok, ...reply(a) })
  const box = { exec: async () => ({ output: '', exitCode: 0 }), state: async () => 'running' } as unknown as Sandbox
  const spawn = (() => Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), kill() {} })) as never
  return { calls, d: createDockerDisplay({ box, run, name: (i) => `box-${i}`, spawn }) }
}
const xd = (calls: string[][]) => calls.filter((c) => c.includes('xdotool')).map((c) => c.slice(c.indexOf('xdotool') + 1))

test('xdotoolArgs: key down, key up, hold, button down and up', () => {
  assert.deepEqual(xdotoolArgs({ type: 'keydown', key: 'shift' }), ['keydown', 'shift'])
  assert.deepEqual(xdotoolArgs({ type: 'keyup', key: 'shift' }), ['keyup', 'shift'])
  assert.deepEqual(xdotoolArgs({ type: 'hold', key: 'w', seconds: 0.5 }), ['keydown', 'w', 'sleep', '0.5', 'keyup', 'w'])
  assert.deepEqual(xdotoolArgs({ type: 'mousedown', button: 'right' }), ['mousedown', '3'])
  assert.deepEqual(xdotoolArgs({ type: 'mouseup', x: 4, y: 5 }), ['mousemove', '4', '5', 'mouseup', '1'])
})

test('xdotoolArgs: modifiers wrap a click or a scroll in one call; drag takes a button and a path', () => {
  assert.deepEqual(xdotoolArgs({ type: 'click', x: 1, y: 2, modifiers: ['shift'] }), ['keydown', 'shift', 'mousemove', '1', '2', 'click', '--repeat', '1', '--delay', '60', '1', 'keyup', 'shift'])
  assert.deepEqual(xdotoolArgs({ type: 'scroll', x: 1, y: 2, dir: 'up', amount: 2, modifiers: ['ctrl', 'alt'] }), ['keydown', 'ctrl', 'alt', 'mousemove', '1', '2', 'click', '--repeat', '2', '4', 'keyup', 'ctrl', 'alt'])
  assert.deepEqual(xdotoolArgs({ type: 'drag', x: 1, y: 2, toX: 7, toY: 8, button: 'right' }), ['mousemove', '1', '2', 'mousedown', '3', 'mousemove', '7', '8', 'mouseup', '3'])
  assert.deepEqual(xdotoolArgs({ type: 'drag', x: 1, y: 2, path: [{ x: 3, y: 4 }, { x: 5, y: 6 }] }), ['mousemove', '1', '2', 'mousedown', '1', 'mousemove', '3', '4', 'mousemove', '5', '6', 'mouseup', '1'])
})

test('xdotoolArgs: bad keys, modifiers, seconds, paths and coordinates throw', () => {
  for (const key of ['a b', 'a;b', 'ctrl+c', '', '$(x)', 'x'.repeat(41)]) assert.throws(() => xdotoolArgs({ type: 'keydown', key }), /key must be/, key)
  assert.throws(() => xdotoolArgs({ type: 'hold', key: 'a', seconds: 0.05 }))
  assert.throws(() => xdotoolArgs({ type: 'hold', key: 'a', seconds: 11 }))
  assert.throws(() => xdotoolArgs({ type: 'hold', key: 'a', seconds: NaN }))
  assert.throws(() => xdotoolArgs({ type: 'click', x: 1, y: 2, modifiers: ['meta'] }), /modifiers/)
  assert.throws(() => xdotoolArgs({ type: 'click', x: 1, y: 2, modifiers: ['ctrl', 'ctrl'] }), /modifiers/)
  assert.throws(() => xdotoolArgs({ type: 'scroll', x: 1, y: 2, dir: 'up', amount: 1, modifiers: ['a; id'] }), /modifiers/)
  assert.throws(() => xdotoolArgs({ type: 'drag', x: 1, y: 2, button: 'back' as never, toX: 3, toY: 4 }), /button/)
  assert.throws(() => xdotoolArgs({ type: 'drag', x: 1, y: 2, path: Array.from({ length: 21 }, () => ({ x: 1, y: 1 })) }), /path/)
  assert.throws(() => xdotoolArgs({ type: 'drag', x: 1, y: 2, path: [{ x: 1.5, y: 1 }] }))
  assert.throws(() => xdotoolArgs({ type: 'drag', x: 1, y: 2, path: [{ x: 5000, y: 1 }] }))
  assert.throws(() => xdotoolArgs({ type: 'mousedown', x: 1 }), /both x and y/)
  assert.throws(() => xdotoolArgs({ type: 'click', x: 1.5, y: 2 }))
})

test('input: a bad new action throws before any exec', async () => {
  const s = display()
  for (const a of [{ type: 'keydown', key: 'a b' }, { type: 'hold', key: 'a', seconds: 99 }, { type: 'click', x: 1, y: 1, modifiers: ['x'] }, { type: 'mousedown', button: 'x' }] as DisplayAction[]) await assert.rejects(s.d.input('a', a))
  assert.equal(s.calls.length, 0)
})

test('input: a failed hold runs a second keyup so no key stays down', async () => {
  let n = 0
  const s = display((a) => (a.includes('xdotool') ? (n++, n === 1 ? { code: 1, stderr: 'boom' } : {}) : {}))
  await assert.rejects(s.d.input('a', { type: 'hold', key: 'w', seconds: 1 }), /Input failed/)
  assert.deepEqual(xd(s.calls), [['keydown', 'w'], ['keyup', 'w']])
})

test('input: a stopped (thrown) hold or modified click is released too; a drag gets a mouseup', async () => {
  let first = true
  const boom = display((a) => { if (a.includes('xdotool') && first) { first = false; throw new Error('stopped') } return {} })
  await assert.rejects(boom.d.input('a', { type: 'click', x: 1, y: 1, modifiers: ['ctrl', 'shift'] }), /stopped/)
  assert.deepEqual(xd(boom.calls).at(-1), ['keyup', 'ctrl', 'shift'])
  const drag = display((a) => (a.includes('xdotool') && a.includes('mousedown') ? { code: 1, stderr: 'x' } : {}))
  await assert.rejects(drag.d.input('a', { type: 'drag', x: 1, y: 1, toX: 2, toY: 2, button: 'middle' }))
  assert.deepEqual(xd(drag.calls).at(-1), ['mouseup', '2'])
  assert.equal(releaseArgs({ type: 'type', text: 'x' }), undefined)
  assert.equal(releaseArgs({ type: 'click', x: 1, y: 1 }), undefined)
  const fine = display()
  await fine.d.input('a', { type: 'hold', key: 'w', seconds: 1 })
  assert.equal(xd(fine.calls).length, 3) // keydown, sleep, keyup; no extra release call on success
})

test('zoom: the five integers are positional parameters of sh -c, never inside the script', async () => {
  const s = display((a) => (a.includes('sh') ? { stdout: 'QUJD' } : {}))
  const z = await s.d.zoom!('a', { x: 100, y: 200, width: 300, height: 150 }, { maxWidth: 200 })
  assert.deepEqual(z, { jpegBase64: 'QUJD', width: 200, height: 100 })
  const c = s.calls.find((x) => x.includes('sh'))!
  const at = c.indexOf('-c')
  assert.deepEqual(c.slice(at + 1), [c[at + 1], 'sh', '100', '200', '300', '150', '200'])
  assert.ok(!/\d{3}/.test(c[at + 1].replace(/\${\d}/g, '').replace(/s\.XXXXXX/, '')), 'no number is baked into the script')
  assert.ok(c[at + 1].includes('-crop "${3}x${4}+${1}+${2}"'))
  const small = await s.d.zoom!('a', { x: 0, y: 0, width: 100, height: 50 })
  assert.deepEqual([small.width, small.height], [100, 50]) // never scaled up
})

test('zoom: a region outside the screen, too small, or not whole numbers throws before any exec', async () => {
  const s = display()
  for (const r of [{ x: 1200, y: 0, width: 100, height: 50 }, { x: 0, y: 790, width: 50, height: 20 }, { x: 0, y: 0, width: 15, height: 50 }, { x: 0, y: 0, width: 50, height: 15 }, { x: -1, y: 0, width: 50, height: 50 }, { x: 0.5, y: 0, width: 50, height: 50 }, { x: 0, y: 0, width: 2000, height: 50 }]) await assert.rejects(s.d.zoom!('a', r), /must be/, JSON.stringify(r))
  await assert.rejects(s.d.zoom!('a', { x: 0, y: 0, width: 50, height: 50 }, { maxWidth: 4000 }))
  assert.equal(s.calls.length, 0)
})

test('screenshot: maxWidth 640 gives a 640-wide frame', async () => {
  const s = display((a) => (a.includes('sh') ? { stdout: 'QUJD' } : {}))
  const shot = await s.d.screenshot('a', { maxWidth: 640 })
  assert.deepEqual([shot.width, shot.height], [640, 400])
  assert.equal(s.calls.find((x) => x.includes('sh'))!.at(-1), '640')
})

// ---- tool ----

function fake(over: Partial<NonNullable<Sandbox['display']>> = {}, argv?: (argv: string[], o: ExecArgvOpts | undefined) => { output: string; exitCode: number | null }) {
  const inputs: DisplayAction[] = []
  const zooms: { region: unknown; maxWidth?: number }[] = []
  const shots: number[] = []
  const argvCalls: { argv: string[]; o?: ExecArgvOpts }[] = []
  const sb = {
    exec: async () => ({ output: 'X=12\nY=34\n', exitCode: 0 }),
    // The password guard also asks the accessibility helper which control has focus: here, nothing native is focused (those calls are not counted).
    execArgv: argv ? async (_i: string, a: string[], o?: ExecArgvOpts) => (a[0] === 'box-a11y' ? { output: '{"a11y":false}', exitCode: 0 } : (argvCalls.push({ argv: a, o }), argv(a, o))) : undefined,
    display: {
      size: { width: 1280, height: 800 }, ensure: async () => 'ready' as const, status: async () => 'ready' as const,
      screenshot: async (_i: string, o?: { maxWidth?: number }) => (shots.push(o?.maxWidth ?? 1280), { jpegBase64: 'QUJD', width: o?.maxWidth ?? 1280, height: 10 }),
      zoom: async (_i: string, region: unknown, o?: { maxWidth?: number }) => (zooms.push({ region, maxWidth: o?.maxWidth }), { jpegBase64: 'WlpB', width: 300, height: 150 }),
      input: async (_i: string, a: DisplayAction) => void inputs.push(a), view: async () => ({ kind: 'url' as const, url: 'x' }), ...over,
    },
  } as unknown as Sandbox
  return { sb, inputs, zooms, shots, argvCalls }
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
const withGuard = async <T>(g: 'password' | 'clear' | 'unknown', f: () => Promise<T>): Promise<T> => {
  const orig = probes.passwordGuard
  probes.passwordGuard = async () => g
  try { return await f() } finally { probes.passwordGuard = orig }
}

test('toDisplayAction: the new actions map to the right DisplayAction', () => {
  assert.deepEqual(toDisplayAction({ action: 'key_down', text: 'shift' }), { type: 'keydown', key: 'shift' })
  assert.deepEqual(toDisplayAction({ action: 'key_up', text: 'shift' }), { type: 'keyup', key: 'shift' })
  assert.deepEqual(toDisplayAction({ action: 'hold_key', text: 'shift', duration: 2 }), { type: 'hold', key: 'shift', seconds: 2 })
  assert.deepEqual(toDisplayAction({ action: 'hold_key', text: 'shift' }), { type: 'hold', key: 'shift', seconds: 1 })
  assert.deepEqual(toDisplayAction({ action: 'mouse_down', button: 'right' }), { type: 'mousedown', button: 'right' })
  assert.deepEqual(toDisplayAction({ action: 'mouse_up', coordinate: [3, 4] }), { type: 'mouseup', x: 3, y: 4 })
  assert.deepEqual(toDisplayAction({ action: 'left_click', coordinate: [1, 2], modifiers: ['ctrl'] }), { type: 'click', x: 1, y: 2, modifiers: ['ctrl'] })
  assert.deepEqual(toDisplayAction({ action: 'scroll', coordinate: [1, 2], scroll_direction: 'up', scroll_amount: 5, modifiers: ['ctrl'] }), { type: 'scroll', x: 1, y: 2, dir: 'up', amount: 5, modifiers: ['ctrl'] })
  assert.deepEqual(toDisplayAction({ action: 'left_click_drag', start_coordinate: [1, 2], coordinate: [3, 4], button: 'right' }), { type: 'drag', x: 1, y: 2, toX: 3, toY: 4, button: 'right' })
  assert.deepEqual(toDisplayAction({ action: 'left_click_drag', start_coordinate: [1, 2], path: [[3, 4], [5, 6]] }), { type: 'drag', x: 1, y: 2, path: [{ x: 3, y: 4 }, { x: 5, y: 6 }] })
  assert.deepEqual(toDisplayAction({ action: 'left_click', coordinate: [100, 50], modifiers: [] }, 2), { type: 'click', x: 200, y: 100 })
  assert.equal(toDisplayAction({ action: 'zoom', region: [0, 0, 20, 20] }), undefined)
  assert.equal(toDisplayAction({ action: 'clipboard_read' }), undefined)
  assert.throws(() => toDisplayAction({ action: 'left_click', coordinate: [1, 2], modifiers: ['meta'] }), /modifiers/)
  assert.throws(() => toDisplayAction({ action: 'left_click_drag', start_coordinate: [1, 2], coordinate: [3, 4], button: 'back' }), /button/)
  assert.throws(() => toDisplayAction({ action: 'left_click_drag', start_coordinate: [1, 2], path: Array.from({ length: 21 }, () => [1, 1]) }), /path/)
})

test('scroll_amount: the schema says integer 1 to 50, and a fraction is refused with a clear message', () => {
  const props = tool.properties as Record<string, Record<string, unknown>>
  assert.deepEqual({ ...props.scroll_amount, description: undefined }, { type: 'integer', minimum: 1, maximum: 50, description: undefined })
  for (const bad of [2.5, 0, 51, '3']) assert.throws(() => toDisplayAction({ action: 'scroll', coordinate: [1, 1], scroll_direction: 'down', scroll_amount: bad }), /whole number from 1 to 50/)
  assert.equal((toDisplayAction({ action: 'scroll', coordinate: [1, 1], scroll_direction: 'down' }) as { amount: number }).amount, 3)
  assert.equal(props.max_width.maximum, 1280)
  assert.equal(props.modifiers.maxItems, 4)
  assert.equal(props.path.maxItems, 20)
})

test('run: each new input action reaches display.input, with a fresh screenshot after', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    const cases: [Record<string, unknown>, DisplayAction][] = [
      [{ action: 'key_down', text: 'shift' }, { type: 'keydown', key: 'shift' }],
      [{ action: 'key_up', text: 'shift' }, { type: 'keyup', key: 'shift' }],
      [{ action: 'hold_key', text: 'shift', duration: 2 }, { type: 'hold', key: 'shift', seconds: 2 }],
      [{ action: 'mouse_down', coordinate: [5, 6] }, { type: 'mousedown', x: 5, y: 6 }],
      [{ action: 'mouse_up', button: 'middle' }, { type: 'mouseup', button: 'middle' }],
      [{ action: 'left_click', coordinate: [5, 6], modifiers: ['shift'] }, { type: 'click', x: 5, y: 6, modifiers: ['shift'] }],
      [{ action: 'scroll', coordinate: [5, 6], scroll_direction: 'up', scroll_amount: 2, modifiers: ['ctrl'] }, { type: 'scroll', x: 5, y: 6, dir: 'up', amount: 2, modifiers: ['ctrl'] }],
      [{ action: 'left_click_drag', start_coordinate: [1, 2], coordinate: [3, 4], button: 'right' }, { type: 'drag', x: 1, y: 2, toX: 3, toY: 4, button: 'right' }],
    ]
    for (const [input, want] of cases) {
      const before = f.inputs.length
      const out = await tool.run(input, s.c)
      assert.match(out, /A fresh screenshot is attached/, String(input.action))
      assert.deepEqual(f.inputs.slice(before), [want], String(input.action))
    }
    assert.equal(s.attached.length, cases.length)
  } finally { s.cleanup() }
})

test('screenshot: max_width asks for a small frame and a bad one is refused', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tool.run({ action: 'screenshot', max_width: 640 }, s.c)
    assert.equal(f.shots[0], 640)
    await assert.rejects(tool.run({ action: 'screenshot', max_width: 15 }, s.c), /max_width/)
    await assert.rejects(tool.run({ action: 'screenshot', max_width: 2000 }, s.c), /max_width/)
    await assert.rejects(tool.run({ action: 'screenshot', max_width: 640.5 }, s.c), /max_width/)
  } finally { s.cleanup() }
})

test('zoom: silent (no card, not counted, no input), attaches one image, passes region and max_width', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    assert.equal(toolSurface(tool, { action: 'zoom', region: [0, 0, 50, 50] }), undefined)
    for (let n = 0; n < MAX_ACTIONS_PER_TURN + 2; n++) assert.match(await tool.run({ action: 'zoom', region: [10, 20, 300, 150], max_width: 400 }, s.c), /Zoomed picture attached \(300x150\)/)
    assert.deepEqual(f.zooms[0], { region: { x: 10, y: 20, width: 300, height: 150 }, maxWidth: 400 })
    assert.equal(f.inputs.length, 0)
    assert.equal(s.attached.length, MAX_ACTIONS_PER_TURN + 2)
    assert.match(await tool.run({ action: 'left_click', coordinate: [1, 1] }, s.c), /Done/) // the cap was never touched
    await assert.rejects(tool.run({ action: 'zoom', region: [1, 2, 3] }, s.c), /region/)
    await assert.rejects(tool.run({ action: 'zoom' }, s.c), /region/)
  } finally { s.cleanup() }
  const none = fake({ zoom: undefined })
  const n = setup(none.sb)
  try { await assert.rejects(tool.run({ action: 'zoom', region: [0, 0, 50, 50] }, n.c), /not available/) } finally { n.cleanup() }
})

test('zoom: nothing is attached while the owner holds the screen', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    controlFor(s.ctx).start(s.agent.id)
    assert.match(await tool.run({ action: 'zoom', region: [0, 0, 50, 50] }, s.c), /owner is controlling/)
    assert.equal(s.attached.length, 0)
    assert.equal(f.zooms.length, 0)
  } finally { s.cleanup() }
})

test('cap: the new acting actions count against the per-turn limit and are audited without their text', async () => {
  const f = fake({}, () => ({ output: '', exitCode: 0 }))
  const s = setup(f.sb)
  try {
    for (let n = 0; n < MAX_ACTIONS_PER_TURN; n++) await tool.run({ action: 'key_down', text: 'shift' }, s.c)
    assert.match(await tool.run({ action: 'hold_key', text: 'shift' }, s.c), /Action limit reached/)
    assert.match(await tool.run({ action: 'mouse_down' }, s.c), /Action limit reached/)
    assert.match(await tool.run({ action: 'clipboard_write', text: 'x' }, s.c), /Action limit reached/)
    assert.equal(f.inputs.length, MAX_ACTIONS_PER_TURN)
    const rows = s.ctx.audit.list().filter((e) => e.kind === 'computer_action')
    assert.equal(rows.length, MAX_ACTIONS_PER_TURN)
  } finally { s.cleanup() }
  const g = setup(fake({}, () => ({ output: 'secret clip', exitCode: 0 })).sb)
  try {
    await tool.run({ action: 'clipboard_write', text: 'secret clip' }, g.c)
    const row = g.ctx.audit.list().find((e) => e.kind === 'computer_action')!
    assert.deepEqual(row.data, { agentId: g.agent.id, action: 'clipboard_write', textLen: 11 })
    assert.ok(tool.auditRedact!.includes('text'))
  } finally { g.cleanup() }
})

test('password guard: a printable key held or pressed down, and clipboard_write, are refused; shift is not; nothing runs on a refusal', async () => {
  const f = fake({}, () => ({ output: '', exitCode: 0 }))
  const s = setup(f.sb)
  try {
    for (const g of ['password', 'unknown'] as const) {
      for (const input of [{ action: 'hold_key', text: 'a' }, { action: 'key_down', text: 'a' }, { action: 'key_down', text: 'exclam' }, { action: 'clipboard_write', text: 'hunter2' }, { action: 'key', text: 'ctrl+v' }]) {
        assert.match(await withGuard(g, () => tool.run(input, s.c)), /request_handoff/, `${g} ${JSON.stringify(input)}`)
      }
    }
    assert.equal(f.inputs.length, 0)
    assert.equal(f.argvCalls.length, 0)
    assert.match(await withGuard('password', () => tool.run({ action: 'hold_key', text: 'shift' }, s.c)), /Done/)
    assert.match(await withGuard('password', () => tool.run({ action: 'key_up', text: 'a' }, s.c)), /Done/) // releasing types nothing
    assert.equal(f.inputs.length, 2)
  } finally { s.cleanup() }
})

test('password guard: a held shift or ctrl makes the next key a chord (shift+Insert, ctrl+v paste), so it is refused', async () => {
  const f = fake({}, () => ({ output: '', exitCode: 0 }))
  const s = setup(f.sb)
  try {
    await withGuard('password', async () => {
      assert.match(await tool.run({ action: 'key_down', text: 'shift' }, s.c), /Done/)
      for (const input of [{ action: 'hold_key', text: 'Insert', duration: 0.2 }, { action: 'key_down', text: 'Insert' }, { action: 'key', text: 'Insert' }]) {
        assert.match(await tool.run(input, s.c), /request_handoff/, JSON.stringify(input))
      }
      assert.match(await tool.run({ action: 'key_up', text: 'shift' }, s.c), /Done/)
      assert.match(await tool.run({ action: 'key_down', text: 'ctrl' }, s.c), /Done/)
      assert.match(await tool.run({ action: 'hold_key', text: 'v', duration: 0.2 }, s.c), /request_handoff/)
      assert.match(await tool.run({ action: 'key_up', text: 'ctrl' }, s.c), /Done/)
      // released: Insert alone is not a paste, and is allowed again
      assert.match(await tool.run({ action: 'hold_key', text: 'Insert', duration: 0.2 }, s.c), /Done/)
    })
    assert.deepEqual(f.inputs.map((x) => x.type), ['keydown', 'keyup', 'keydown', 'keyup', 'hold'])
  } finally { s.cleanup() }
})

test('password guard: left/right modifier keysyms are the same modifiers (Shift_L/Shift_R + Insert, Control_L + v)', async () => {
  for (const k of ['Shift_L+Insert', 'Shift_R+Insert', 'SHIFT_L+KP_Insert', 'shift+KP_Insert', 'Control_L+v', 'Control_R+V', 'Control_L+Shift_R+Insert']) assert.equal(keyTypesText(k), true, k)
  for (const k of ['Shift_L', 'Control_L+c', 'Shift_R+Tab', 'KP_Insert', 'Insert']) assert.equal(keyTypesText(k), false, k)
  const f = fake({}, () => ({ output: '', exitCode: 0 }))
  const s = setup(f.sb)
  try {
    await withGuard('password', async () => {
      for (const [mod, ctrl] of [['Shift_L', 'Control_L'], ['Shift_R', 'Control_R']]) {
        assert.match(await tool.run({ action: 'key_down', text: mod }, s.c), /Done/)
        assert.match(await tool.run({ action: 'hold_key', text: 'Insert', duration: 0.2 }, s.c), /request_handoff/, mod)
        assert.match(await tool.run({ action: 'hold_key', text: 'KP_Insert', duration: 0.2 }, s.c), /request_handoff/, mod)
        assert.match(await tool.run({ action: 'key_up', text: mod }, s.c), /Done/)
        assert.match(await tool.run({ action: 'key_down', text: ctrl }, s.c), /Done/)
        assert.match(await tool.run({ action: 'hold_key', text: 'v', duration: 0.2 }, s.c), /request_handoff/, ctrl)
        assert.match(await tool.run({ action: 'key_up', text: ctrl }, s.c), /Done/)
      }
    })
    assert.deepEqual(f.inputs.map((x) => x.type), ['keydown', 'keyup', 'keydown', 'keyup', 'keydown', 'keyup', 'keydown', 'keyup'])
  } finally { s.cleanup() }
})

test('password guard: a key_down that throws after the key went down still counts as held', async () => {
  const f = fake({ input: async (_i: string, a: DisplayAction) => { f.inputs.push(a); if (a.type === 'keydown') throw new Error('stopped after xdotool ran') } }, () => ({ output: '', exitCode: 0 }))
  const s = setup(f.sb)
  try {
    await withGuard('password', async () => {
      await assert.rejects(tool.run({ action: 'key_down', text: 'shift' }, s.c))
      assert.match(await tool.run({ action: 'hold_key', text: 'Insert', duration: 0.2 }, s.c), /request_handoff/)
    })
    assert.deepEqual(f.inputs.map((x) => x.type), ['keydown'])
  } finally { s.cleanup() }
})

test('xdotoolSteps: key commands never share a call with other commands', async () => {
  assert.deepEqual(xdotoolSteps({ type: 'hold', key: 'w', seconds: 0.5 }), [['keydown', 'w'], ['sleep', '0.5'], ['keyup', 'w']])
  assert.deepEqual(xdotoolSteps({ type: 'click', x: 1, y: 2, modifiers: ['ctrl', 'shift'] }), [['keydown', 'ctrl', 'shift'], ['mousemove', '1', '2', 'click', '--repeat', '1', '--delay', '60', '1'], ['keyup', 'ctrl', 'shift']])
  assert.deepEqual(xdotoolSteps({ type: 'scroll', x: 1, y: 2, dir: 'up', amount: 2, modifiers: ['alt'] }), [['keydown', 'alt'], ['mousemove', '1', '2', 'click', '--repeat', '2', '4'], ['keyup', 'alt']])
  assert.deepEqual(xdotoolSteps({ type: 'key', keys: 'ctrl+l' }), [['key', '--clearmodifiers', '--', 'ctrl+l']])
  for (const a of [{ type: 'hold', key: 'w', seconds: 1 }, { type: 'click', x: 1, y: 2, modifiers: ['ctrl'] }] as DisplayAction[]) assert.deepEqual(xdotoolSteps(a).flat(), xdotoolArgs(a))
  const f = display()
  await f.d.input('a', { type: 'hold', key: 'w', seconds: 1 })
  assert.deepEqual(xd(f.calls), [['keydown', 'w'], ['sleep', '1'], ['keyup', 'w']])
})

test('clipboard_read: redacted, capped, and a taint source (the tool is untrusted)', async () => {
  const token = `sk-${'a1B2c3D4e5'.repeat(4)}`
  const f = fake({}, () => ({ output: `note ${token} end`, exitCode: 0 }))
  const s = setup(f.sb)
  try {
    const out = await tool.run({ action: 'clipboard_read' }, s.c)
    assert.ok(!out.includes(token))
    assert.match(out, /^note .* end$/)
    assert.deepEqual(f.argvCalls[0].argv, ['xclip', '-selection', 'clipboard', '-o'])
    assert.equal(f.argvCalls[0].o?.as, 'bot')
    assert.equal(toolSurface(tool, { action: 'clipboard_read' }), undefined)
  } finally { s.cleanup() }
  const big = fake({}, () => ({ output: 'word '.repeat(40_000), exitCode: 0 }))
  const b = setup(big.sb)
  try {
    const out = await tool.run({ action: 'clipboard_read' }, b.c)
    assert.ok(out.length < MAX_CLIPBOARD_CHARS + 200 && out.length > MAX_CLIPBOARD_CHARS - 20, String(out.length))
    assert.match(out, /\[cut: the clipboard holds more than 100000 characters\]$/)
  } finally { b.cleanup() }
  const none = setup(fake({}, () => ({ output: 'exec: "xclip": executable file not found', exitCode: 127 })).sb)
  try { assert.match(await tool.run({ action: 'clipboard_read' }, none.c), /pnpm box:build/) } finally { none.cleanup() }
  const noArgv = setup(fake().sb)
  try { assert.match(await tool.run({ action: 'clipboard_read' }, noArgv.c), /not available on this computer/) } finally { noArgv.cleanup() }
})

test('clipboard_write: text only on stdin, read back, over the cap refused', async () => {
  let held = ''
  const text = '$(touch /tmp/x) "q" ; line\nline two'
  const f = fake({}, (a, o) => { if (a.includes('-i')) { held = o?.input ?? ''; return { output: '', exitCode: 0 } } return { output: held, exitCode: 0 } })
  const s = setup(f.sb)
  try {
    assert.equal(toolSurface(tool, { action: 'clipboard_write', text }), 'computer')
    assert.match(await tool.run({ action: 'clipboard_write', text }, s.c), /Copied 35 characters/)
    assert.deepEqual(f.argvCalls[0].argv, ['xclip', '-selection', 'clipboard', '-i'])
    assert.equal(f.argvCalls[0].o?.input, text)
    assert.equal(f.argvCalls[0].o?.as, 'bot')
    assert.ok(f.argvCalls.every((c) => c.argv.every((a) => !a.includes('touch'))))
    const n = f.argvCalls.length
    assert.match(await tool.run({ action: 'clipboard_write', text: 'x'.repeat(MAX_CLIPBOARD_CHARS + 1) }, s.c), /too long/)
    assert.equal(f.argvCalls.length, n)
    assert.match(await tool.run({ action: 'clipboard_write', text: 'x'.repeat(MAX_CLIPBOARD_CHARS) }, s.c), /Copied 100000/)
    await assert.rejects(tool.run({ action: 'clipboard_write', text: '' }, s.c), /text/)
  } finally { s.cleanup() }
  const stuck = setup(fake({}, (a) => ({ output: a.includes('-i') ? '' : 'something else', exitCode: 0 })).sb)
  try { assert.match(await tool.run({ action: 'clipboard_write', text: 'abc' }, stuck.c), /did not take/) } finally { stuck.cleanup() }
})

test('image :2 (no xclip): clipboard_write answers with the rebuild text, never a crash or a false success', async () => {
  const f = fake({}, () => ({ output: 'exec: "xclip": executable file not found in $PATH', exitCode: 127 }))
  const s = setup(f.sb)
  try {
    const out = await tool.run({ action: 'clipboard_write', text: 'abc' }, s.c)
    assert.match(out, /may need a rebuild/)
    assert.match(out, /pnpm box:build/)
    assert.doesNotMatch(out, /Copied/)
    assert.equal(f.argvCalls.length, 1) // no read-back after the missing program
  } finally { s.cleanup() }
})

test('blocksBot: every new action stops while the owner holds the screen, and nothing runs', async () => {
  const f = fake({}, () => ({ output: '', exitCode: 0 }))
  const s = setup(f.sb)
  try {
    controlFor(s.ctx).start(s.agent.id)
    const all: Record<string, unknown>[] = [
      { action: 'key_down', text: 'shift' }, { action: 'key_up', text: 'shift' }, { action: 'hold_key', text: 'shift' }, { action: 'mouse_down' }, { action: 'mouse_up' },
      { action: 'zoom', region: [0, 0, 50, 50] }, { action: 'clipboard_read' }, { action: 'clipboard_write', text: 'x' },
      { action: 'left_click', coordinate: [1, 1], modifiers: ['ctrl'] }, { action: 'scroll', coordinate: [1, 1], scroll_direction: 'up', modifiers: ['ctrl'] },
    ]
    for (const i of all) assert.match(await tool.run(i, s.c), /owner is controlling/, String(i.action))
    assert.equal(f.inputs.length + f.zooms.length + f.argvCalls.length, 0)
  } finally { s.cleanup() }
})
