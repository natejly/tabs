import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Thumb } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ExecArgvOpts } from '../../slots.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { toolSurface } from '../../tools/types.js'
import { xdotoolArgs } from './docker-display.js'
import computer from './index.js'
import { useSandbox, type DisplayAction, type Sandbox } from './sandbox.js'
import { forgetA11y } from './a11y.js'
import { nativeClickKind, nativeFocusKind, nativePasswordGuard } from './password.js'
import { forgetInput, judgeEveryPress, probes, releaseHeldKeys, timing } from './tool.js'
import { forgetWindows, lastListed } from './windows.js'

const tool = computer.tools.find((t) => t.name === 'computer')!
timing.settleMs = 0
timing.sleep = async () => {}

const node = (id: string, role: string, name: string, o: Record<string, unknown> = {}) => ({ id, role, name, value: '', states: ['focusable'], rect: [10, 10 + Number(id.split('.')[1]) * 40, 80, 30], actions: ['click'], ...o })
const TREE = JSON.stringify({
  v: 1, truncated: false,
  windows: [{ id: '0/0', app: 'pcmanfm', title: 'Files', active: true, a11y: true, rect: [0, 0, 1280, 756], nodes: [
    node('0/0.1', 'push button', 'OK'),
    node('0/0.2', 'text', 'Name', { states: ['editable', 'focusable'], actions: [] }),
    node('0/0.3', 'password text', 'Password', { states: ['editable', 'password'], actions: [], value: 'hunter2' }),
    node('0/0.4', 'push button', 'Log in'),
    node('0/0.5', 'push button', ''),
    node('0/0.6', 'push button', 'Cancel'),
    node('0/0.7', 'push button', 'Pay now'),
  ] }],
})
const EMPTY = JSON.stringify({ v: 1, windows: [], truncated: false })

type Reply = { output: string; exitCode: number | null }
function fake(act: (argv: string[], o?: ExecArgvOpts) => Reply = () => ({ output: '{"ok":true}', exitCode: 0 })) {
  const inputs: DisplayAction[] = []
  const argvCalls: { argv: string[]; o?: ExecArgvOpts }[] = []
  const sb = {
    exec: async () => ({ output: 'X=12\nY=34\nFiles\n', exitCode: 0 }),
    isolated: async () => true,
    execArgv: async (_i: string, argv: string[], o?: ExecArgvOpts): Promise<Reply> => {
      argvCalls.push({ argv, o })
      if (argv[1] === 'snapshot') return { output: o?.as === 'screen' ? EMPTY : TREE, exitCode: 0 }
      return act(argv, o)
    },
    display: {
      size: { width: 1280, height: 800 }, ensure: async () => 'ready' as const, status: async () => 'ready' as const,
      screenshot: async (_i: string, o?: { maxWidth?: number }) => ({ jpegBase64: 'QUJD', width: o?.maxWidth ?? 1280, height: 10 }),
      input: async (_i: string, a: DisplayAction) => void inputs.push(a), view: async () => ({ kind: 'url' as const, url: 'x' }),
    },
  } as unknown as Sandbox
  return { sb, inputs, argvCalls, acts: () => argvCalls.filter((c) => c.argv[1] !== 'snapshot') }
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

test('screenshot: the look lists native elements with a Look number, passwords without their value', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    const out = await tool.run({ action: 'screenshot' }, s.c)
    assert.match(out, /Look #1\nWindow "Files" \(focused\):\n\[1\] push button "OK"/)
    assert.match(out, /\[2\] text "Name" \{editable\}/)
    assert.match(out, /\[3\] password text "Password" \{editable,password\}/)
    assert.ok(!out.includes('hunter2'))
    assert.match(await tool.run({ action: 'screenshot' }, s.c), /Look #2/)
    assert.deepEqual(f.argvCalls.slice(0, 2).map((c) => c.o?.as).sort(), ['bot', 'screen'])
  } finally { s.cleanup() }
})

test('press_element: the box is asked by id, role and name as the Bot; no coordinate click; a new action is on the computer surface', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tool.run({ action: 'screenshot' }, s.c)
    assert.equal(toolSurface(tool, { action: 'press_element', element: 1 }), 'computer')
    const out = await tool.run({ action: 'press_element', element: 1, label: 'OK' }, s.c)
    assert.match(out, /Done: Press element \[1\]/)
    assert.deepEqual(f.acts()[0].argv, ['box-a11y', 'act', '--verb=press', '--id=0/0.1', '--role=push button', '--name=OK'])
    assert.equal(f.acts()[0].o?.as, 'bot')
    assert.deepEqual(f.inputs, [])
    await tool.run({ action: 'click_element', element: 1 }, s.c) // the old action tries the verb first too
    assert.equal(f.acts().length, 2)
    assert.deepEqual(f.inputs, [])
    await tool.run({ action: 'focus_element', element: 2 }, s.c)
    assert.match(f.acts()[2].argv.join(' '), /--verb=focus --id=0\/0\.2 --role=text --name=Name/)
  } finally { s.cleanup() }
})

test('every press judged: the card names the element from the latest list, not from what the model says it is', async () => {
  const s = setup(fake().sb)
  judgeEveryPress(s.turn)
  try {
    await tool.run({ action: 'screenshot' }, s.c)
    const x = { ctx: s.ctx, agent: s.agent }
    const card = async (i: Record<string, unknown>) => tool.summary(await tool.prepare!(i, s.c), x)
    assert.equal(await card({ action: 'press_element', element: 7, label: 'Cancel' }), 'Press element [7] "Pay now" (50, 305)')
    assert.equal(await card({ action: 'type_element', element: 2, text: 'element [2]' }), 'Type "element [2]" into element [2] "Name" (50, 105)')
    assert.equal(await card({ action: 'press_element', element: 5 }), 'Press element [5] (50, 225)') // no name
    assert.equal(await card({ action: 'press_element', element: 99 }), 'Press element [99]')
    assert.deepEqual((await tool.present!(s.ctx, await tool.prepare!({ action: 'click_element', element: 7 }, s.c), { agent: s.agent })).fields, [{ label: 'Action', value: 'Click element [7] "Pay now" (50, 305)' }])
  } finally { s.cleanup() }
})

test('set_text: the text is on stdin only, never in argv or the audit', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tool.run({ action: 'screenshot' }, s.c)
    const text = '$(touch /tmp/x) --verb=press'
    await tool.run({ action: 'set_text', element: 2, text }, s.c)
    const a = f.acts()[0]
    assert.equal(a.o?.input, text)
    assert.ok(a.argv.every((x) => !x.includes('touch')))
    assert.match(a.argv.join(' '), /--verb=set_text/)
    assert.ok(!JSON.stringify(s.ctx.audit.list().map((e) => e.data)).includes('touch'))
  } finally { s.cleanup() }
})

test('a verb the element cannot do falls back to a click at its centre; a stale element stops with a new-look message', async () => {
  const f = fake(() => ({ output: '{"error":"no-action"}', exitCode: 4 }))
  const s = setup(f.sb)
  try {
    await tool.run({ action: 'screenshot' }, s.c)
    await tool.run({ action: 'press_element', element: 1 }, s.c)
    assert.deepEqual(f.inputs, [{ type: 'click', x: 50, y: 65 }])
  } finally { s.cleanup() }
  const g = fake(() => ({ output: '{"error":"stale"}', exitCode: 3 }))
  const t = setup(g.sb)
  try {
    await tool.run({ action: 'screenshot' }, t.c)
    assert.match(await tool.run({ action: 'press_element', element: 1 }, t.c), /changed on screen.*new look/)
    assert.deepEqual(g.inputs, [])
  } finally { t.cleanup() }
})

test('focus_element, every press judged: when the tree cannot move the focus, the click it falls back to is judged first; a button that would be pressed is left alone', async () => {
  const f = fake((argv) => (argv[1] === 'at' ? { output: JSON.stringify({ a11y: true, node: Number(argv[3]) > 280 ? { role: 'push button', name: 'Pay now', states: [], actions: ['click'] } : { role: 'text', name: 'Name', states: ['editable'], actions: [] } }), exitCode: 0 } : { output: '{"ok":false}', exitCode: 4 }))
  const s = setup(f.sb)
  judgeEveryPress(s.turn)
  try {
    await tool.run({ action: 'screenshot' }, s.c)
    const pay = await tool.prepare!({ action: 'focus_element', element: 7 }, s.c)
    assert.equal(pay._sensitive, undefined) // the tree is asked to move the focus, which presses nothing
    assert.equal(tool.summary(pay, { ctx: s.ctx, agent: s.agent }), 'Focus element [7] "Pay now" (50, 305)')
    assert.match(await tool.run(pay, s.c), /cannot take the focus without a click/)
    assert.deepEqual(f.inputs, [])
    await tool.run(await tool.prepare!({ action: 'focus_element', element: 2 }, s.c), s.c)
    assert.deepEqual(f.inputs, [{ type: 'click', x: 50, y: 105 }]) // a text field may be clicked
  } finally { s.cleanup() }
})

test('label: an element number that now means something else is not acted on, and nothing is sent to the box', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tool.run({ action: 'screenshot' }, s.c)
    const out = await tool.run({ action: 'press_element', element: 6, label: 'Save' }, s.c)
    assert.equal(out, 'Element [6] is now "Cancel", not "Save". Take a new look.')
    assert.equal(f.acts().length, 0)
    assert.deepEqual(f.inputs, [])
    await assert.rejects(tool.run({ action: 'press_element', element: 99 }, s.c), /No element \[99\]/)
  } finally { s.cleanup() }
})

test('a password element: set_text and type_element are refused, nothing is sent', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tool.run({ action: 'screenshot' }, s.c)
    for (const action of ['set_text', 'type_element']) assert.match(await tool.run({ action, element: 3, text: 'x' }, s.c), /request_handoff/, action)
    assert.equal(f.acts().length, 0)
    assert.deepEqual(f.inputs, [])
  } finally { s.cleanup() }
  // and if the box itself refuses (exit 5), that is a refusal too, with no fallback typing
  const g = fake(() => ({ output: '{"error":"password"}', exitCode: 5 }))
  const t = setup(g.sb)
  try {
    await tool.run({ action: 'screenshot' }, t.c)
    assert.match(await tool.run({ action: 'set_text', element: 2, text: 'x' }, t.c), /request_handoff/)
    assert.deepEqual(g.inputs, [])
  } finally { t.cleanup() }
})

test('prepare: login, payment and send are classified from the tree; an unlabelled button fails closed to send; a plain button is not sensitive', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tool.run({ action: 'screenshot' }, s.c)
    const kind = async (action: string, element: number) => ((await tool.prepare!({ action, element }, s.c)) as Record<string, unknown>)._sensitive
    assert.equal(await kind('press_element', 4), 'login')
    assert.equal(await kind('click_element', 4), 'login')
    assert.equal(await kind('press_element', 7), 'payment')
    assert.equal(await kind('press_element', 5), 'send')
    assert.equal(await kind('press_element', 6), undefined)
    assert.equal(await kind('press_element', 1), undefined)
    assert.equal(await kind('set_text', 3), 'login') // a password field
    assert.equal(await kind('focus_element', 4), undefined) // focus does not press
    const out = (await tool.prepare!({ action: 'press_element', element: 6 }, s.c)) as Record<string, unknown>
    assert.deepEqual(out.coordinate, [50, 265]) // the centre fallback is set for the run
    assert.equal(f.acts().length, 0)
  } finally { s.cleanup() }
})

test('prepare: a coordinate click on a native window asks the box; if the box cannot answer it fails closed to send', async () => {
  const answer = (name: string): Reply => ({ output: JSON.stringify({ a11y: true, node: { role: 'push button', name, states: [], actions: ['click'] } }), exitCode: 0 })
  const f = fake((argv) => (argv[1] === 'at' ? answer('Pay now') : { output: '{"ok":true}', exitCode: 0 }))
  const s = setup(f.sb)
  try {
    await tool.run({ action: 'screenshot' }, s.c)
    const prep = (await tool.prepare!({ action: 'left_click', coordinate: [20, 20] }, s.c)) as Record<string, unknown>
    assert.equal(prep._sensitive, 'payment')
    assert.deepEqual(f.acts()[0].argv, ['box-a11y', 'at', '20', '20'])
  } finally { s.cleanup() }
  const g = fake((argv) => (argv[1] === 'at' ? { output: 'boom', exitCode: 1 } : { output: '{}', exitCode: 0 }))
  const t = setup(g.sb)
  try {
    await tool.run({ action: 'screenshot' }, t.c)
    assert.equal(((await tool.prepare!({ action: 'left_click', coordinate: [20, 20] }, t.c)) as Record<string, unknown>)._sensitive, 'send')
    // a point outside every known window is still asked, and a box that cannot answer is send
    assert.equal(((await tool.prepare!({ action: 'left_click', coordinate: [1279, 799] }, t.c)) as Record<string, unknown>)._sensitive, 'send')
  } finally { t.cleanup() }
})

test('BC4-5: with no registry (turn start, before the first look) the box is asked anyway and a Log in button is login; truncated with no node is send/unknown', async () => {
  const btn = (name: string) => JSON.stringify({ a11y: true, node: { role: 'push button', name, states: [], actions: ['click'] } })
  const f = fake((argv) => ({ output: argv[1] === 'at' || argv[1] === 'focus' ? btn('Log in') : '{}', exitCode: 0 }))
  const sb = f.sb
  forgetA11y('p1')
  assert.equal(await nativeClickKind(sb, 'p1', { action: 'left_click', coordinate: [100, 100] }), 'login')
  assert.equal(await nativeFocusKind(sb, 'p1', 'enter'), 'login')
  // no tree anywhere at the point (both buses say a11y:false) is not seen
  const g = fake(() => ({ output: '{"a11y":false}', exitCode: 0 }))
  forgetA11y('p1')
  assert.equal(await nativeClickKind(g.sb, 'p1', { action: 'left_click', coordinate: [100, 100] }), undefined)
  // a walk that hit its cap and found no node is not clear
  const t = fake(() => ({ output: '{"a11y":true,"node":null,"truncated":true}', exitCode: 0 }))
  assert.equal(await nativeClickKind(t.sb, 'p1', { action: 'left_click', coordinate: [100, 100] }), 'send')
  assert.equal(await nativeFocusKind(t.sb, 'p1', 'enter'), 'send')
  assert.equal(await nativePasswordGuard(t.sb, 'p1'), 'unknown')
  const n = fake(() => ({ output: '{"a11y":true,"node":null,"truncated":false}', exitCode: 0 }))
  assert.equal(await nativeClickKind(n.sb, 'p1', { action: 'left_click', coordinate: [100, 100] }), undefined)
  assert.equal(await nativePasswordGuard(n.sb, 'p1'), 'clear')
})

test('BC4-6: a found container node with a truncated walk is not clear; a leaf control still is', async () => {
  const reply = (node: Record<string, unknown>, truncated: boolean) => fake(() => ({ output: JSON.stringify({ a11y: true, truncated, node }), exitCode: 0 }))
  const panel = { role: 'panel', name: 'Settings', states: [], actions: [] } // a neutral name: a panel named Sign in is already login (stricter than send)
  const field = { role: 'text', name: 'Name', states: ['editable'], actions: [] }
  const click = { action: 'left_click', coordinate: [5, 5] }
  forgetA11y('pz')
  const p = reply(panel, true)
  assert.equal(await nativeClickKind(p.sb, 'pz', click), 'send')
  assert.equal(await nativeFocusKind(p.sb, 'pz', 'enter'), 'send')
  assert.equal(await nativePasswordGuard(p.sb, 'pz'), 'unknown')
  // the same panel with a complete walk is clear
  const q = reply(panel, false)
  assert.equal(await nativeClickKind(q.sb, 'pz', click), undefined)
  assert.equal(await nativeFocusKind(q.sb, 'pz', 'enter'), undefined)
  assert.equal(await nativePasswordGuard(q.sb, 'pz'), 'clear')
  // a leaf entry is trusted even when the walk was capped
  const l = reply(field, true)
  assert.equal(await nativeFocusKind(l.sb, 'pz', 'enter'), await nativeFocusKind(reply(field, false).sb, 'pz', 'enter'))
  assert.equal(await nativeClickKind(l.sb, 'pz', click), undefined)
})

test('passwordGuard through the tree: typing into a native password field is refused, and so is a box that cannot answer', async () => {
  const focus = (r: Reply) => fake((argv) => (argv[1] === 'focus' ? r : { output: '{}', exitCode: 0 }))
  const pw = focus({ output: JSON.stringify({ a11y: true, node: { role: 'password text', name: 'Password', states: ['password', 'focused'], actions: [] } }), exitCode: 0 })
  const s = setup(pw.sb)
  try {
    assert.match(await tool.run({ action: 'type', text: 'abc' }, s.c), /request_handoff/)
    assert.match(await tool.run({ action: 'clipboard_write', text: 'abc' }, s.c), /request_handoff/)
    assert.deepEqual(pw.inputs, [])
  } finally { s.cleanup() }
  const dead = focus({ output: 'boom', exitCode: 1 })
  const t = setup(dead.sb)
  try {
    assert.match(await tool.run({ action: 'type', text: 'abc' }, t.c), /request_handoff/)
    assert.deepEqual(dead.inputs, [])
  } finally { t.cleanup() }
  const ok = focus({ output: JSON.stringify({ a11y: true, node: { role: 'text', name: 'Name', states: ['editable'], actions: [] } }), exitCode: 0 })
  const u = setup(ok.sb)
  try {
    assert.match(await tool.run({ action: 'type', text: 'abc' }, u.c), /Done/)
    assert.equal(ok.inputs[0].type, 'type')
  } finally { u.cleanup() }
})

// ---- BC-3 carry-overs ----

test('m1: pressing or releasing the middle mouse button is a paste, so a password field refuses it; left and right do not', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    for (const action of ['mouse_down', 'mouse_up']) {
      assert.match(await withGuard('password', () => tool.run({ action, button: 'middle' }, s.c)), /request_handoff/, action)
      assert.match(await withGuard('unknown', () => tool.run({ action, button: 'middle' }, s.c)), /request_handoff/, action)
      assert.match(await withGuard('password', () => tool.run({ action, button: 'left' }, s.c)), /Done/, action)
    }
    assert.deepEqual(f.inputs.map((x) => x.type), ['mousedown', 'mouseup'])
  } finally { s.cleanup() }
})

test('m3: key_up Shift_L releases a key_down shift (and the other way round), so a later paste chord is judged right', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await withGuard('password', async () => {
      await tool.run({ action: 'key_down', text: 'shift' }, s.c)
      assert.match(await tool.run({ action: 'key', text: 'Insert' }, s.c), /request_handoff/) // shift is held: shift+Insert pastes
      await tool.run({ action: 'key_up', text: 'Shift_L' }, s.c)
      assert.match(await tool.run({ action: 'key', text: 'Insert' }, s.c), /Done/)
      await tool.run({ action: 'key_down', text: 'Shift_R' }, s.c)
      await tool.run({ action: 'key_up', text: 'shift' }, s.c)
      assert.match(await tool.run({ action: 'key', text: 'Insert' }, s.c), /Done/)
    })
  } finally { s.cleanup(); forgetInput(s.agent.id) }
})

test('a key_down stopped while the password check runs puts nothing down and is not remembered as held', async () => {
  const f = fake()
  const s = setup(f.sb)
  const ac = new AbortController()
  const orig = probes.passwordGuard
  try {
    probes.passwordGuard = async () => (ac.abort(), 'clear')
    await assert.rejects(tool.run({ action: 'key_down', text: 'v' }, { ...s.c, signal: ac.signal }))
    probes.passwordGuard = async () => 'password'
    await releaseHeldKeys(s.ctx, s.agent.id)
    assert.deepEqual(f.inputs, [])
  } finally { probes.passwordGuard = orig; s.cleanup() }
})

test('m2: held keys are released and forgotten at turn end and when the Bot is deleted; the window list is forgotten too', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await withGuard('password', async () => {
      await tool.run({ action: 'key_down', text: 'shift' }, s.c)
      assert.match(await tool.run({ action: 'key', text: 'Insert' }, s.c), /request_handoff/)
      await releaseHeldKeys(s.ctx, s.agent.id)
      assert.deepEqual(f.inputs.slice(-1), [{ type: 'keyup', key: 'shift' }])
      assert.match(await tool.run({ action: 'key', text: 'Insert' }, s.c), /Done/)
      await tool.run({ action: 'key_down', text: 'shift' }, s.c)
      assert.match(await tool.run({ action: 'key', text: 'Insert' }, s.c), /request_handoff/)
      forgetInput(s.agent.id) // deleted: nothing is released (the box is gone) but nothing stays held
      const n = f.inputs.length
      await releaseHeldKeys(s.ctx, s.agent.id)
      assert.equal(f.inputs.length, n)
      assert.match(await tool.run({ action: 'key', text: 'Insert' }, s.c), /Done/)
    })
    forgetWindows(s.agent.id)
    assert.equal(lastListed(s.agent.id), undefined)
  } finally { s.cleanup() }
})

test('m4: xdotool command words are not key names', () => {
  for (const key of ['exec', 'sleep', 'click', 'mousemove', 'key', 'type', 'search', 'EXEC']) assert.throws(() => xdotoolArgs({ type: 'keydown', key }), /key must be/, key)
  assert.throws(() => xdotoolArgs({ type: 'hold', key: 'sleep', seconds: 1 }), /key must be/)
  assert.deepEqual(xdotoolArgs({ type: 'keydown', key: 'Shift_L' }), ['keydown', 'Shift_L'])
})
