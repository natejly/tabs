import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Thumb } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ExecArgvOpts } from '../../slots.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { toolSurface } from '../../tools/types.js'
import { controlFor } from './control.js'
import { desktopToolFor } from './desktop.js'
import { forgetA11y } from './a11y.js'
import { useSandbox, type DisplayAction, type Sandbox } from './sandbox.js'
import { computerFor, forgetInput, MAX_ACTIONS_PER_TURN, probes, timing } from './tool.js'
import { windowToolFor } from './windows.js'

const tree = computerFor('tree', 1638)
timing.settleMs = 0
timing.sleep = async () => {}

const node = (id: string, role: string, name: string, o: Record<string, unknown> = {}) => ({ id, role, name, value: '', states: ['focusable'], rect: [10, 10 + Number(id.split('.')[1]) * 40, 80, 30], actions: ['click'], ...o })
const TREE = JSON.stringify({
  v: 1, truncated: false,
  windows: [{ id: '0/0', app: 'pcmanfm', title: 'Files', active: true, a11y: true, rect: [0, 0, 1280, 756], nodes: [
    node('0/0.1', 'push button', 'OK'),
    node('0/0.2', 'text', 'Name', { states: ['editable', 'focusable'], actions: [] }),
    node('0/0.3', 'password text', 'Password', { states: ['editable', 'password'], actions: [], value: 'hunter2' }),
    node('0/0.4', 'push button', 'Cancel'),
  ] }],
})
const EMPTY = JSON.stringify({ v: 1, windows: [], truncated: false })
type Reply = { output: string; exitCode: number | null }

function fake(o: { isolated?: boolean } = {}) {
  const inputs: DisplayAction[] = []
  const argvCalls: { argv: string[]; o?: ExecArgvOpts }[] = []
  const calls = { screenshot: 0, zoom: 0 }
  const sb = {
    exec: async () => ({ output: 'X=12\nY=34\nFiles\n', exitCode: 0 }),
    isolated: async () => o.isolated ?? true,
    execArgv: async (_i: string, argv: string[], opts?: ExecArgvOpts): Promise<Reply> => {
      argvCalls.push({ argv, o: opts })
      if (argv[1] === 'snapshot') return { output: opts?.as === 'screen' ? EMPTY : TREE, exitCode: 0 }
      return { output: '{"ok":true}', exitCode: 0 }
    },
    display: {
      size: { width: 1280, height: 800 }, ensure: async () => 'ready' as const, status: async () => 'ready' as const,
      screenshot: async (_i: string, x?: { maxWidth?: number }) => (calls.screenshot++, { jpegBase64: 'QUJD', width: x?.maxWidth ?? 1280, height: 10 }),
      zoom: async () => (calls.zoom++, { jpegBase64: 'QUJD', width: 10, height: 10 }),
      input: async (_i: string, a: DisplayAction) => void inputs.push(a), view: async () => ({ kind: 'url' as const, url: 'x' }),
    },
  } as unknown as Sandbox
  return { sb, inputs, argvCalls, calls, acts: () => argvCalls.filter((c) => c.argv[1] !== 'snapshot') }
}
function setup(sb: Sandbox) {
  const m = makeCtx(new FakeClaude([]))
  useSandbox(m.ctx, sb)
  const agent = m.ctx.agents.ensureMain()
  const attached: { n: number; thumb?: Thumb }[] = []
  const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
  const c = { ctx: m.ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, signal: new AbortController().signal, toolUseId: 'u', toolEntryId: '', authorizedBy: 'standing', tail() {}, attach: (i: unknown[], thumb?: Thumb) => void attached.push({ n: i.length, thumb }), source: 'user', isChild: false, turn, widget: () => '' } as unknown as ToolCtx
  return { ...m, agent, c, attached, turn, done: () => { forgetA11y(agent.id); forgetInput(agent.id); m.cleanup() } }
}

test('look: the screen comes back as text, and nothing is photographed or attached', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    const out = await tree.run({ action: 'look' }, s.c)
    assert.match(out, /Look #1\nWindow "Files" \(focused\):\n\[1\] push button "OK"/)
    assert.ok(!/screenshot attached/i.test(out), out)
    assert.deepEqual(f.calls, { screenshot: 0, zoom: 0 })
    assert.equal(s.attached.length, 0)
    assert.ok(!out.includes('hunter2'))
  } finally { s.done() }
})

test('acting: an element action returns Done, what changed and a fresh look; still no picture', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tree.run({ action: 'look' }, s.c)
    const out = await tree.run({ action: 'press_element', element: 1, label: 'OK', expect: 'a dialog closes' }, s.c)
    assert.match(out, /^Done: Press element \[1\]\./)
    assert.match(out, /Look #2/)
    assert.match(out, /screen text below/)
    assert.ok(!/screenshot/i.test(out), out)
    assert.deepEqual(f.acts().map((a) => a.argv.slice(0, 3)), [['box-a11y', 'act', '--verb=press']])
    assert.deepEqual(f.calls, { screenshot: 0, zoom: 0 })
    assert.equal(s.attached.length, 0)
    assert.equal(f.inputs.length, 0)
    const row = s.ctx.audit.list().find((e) => e.kind === 'computer_action')!
    assert.equal((row.data as { action: string }).action, 'press_element')
  } finally { s.done() }
})

test('a stale label is refused in tree mode too', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tree.run({ action: 'look' }, s.c)
    const out = await tree.run({ action: 'press_element', element: 1, label: 'Submit order' }, s.c)
    assert.match(out, /Element \[1\] is now "OK", not "Submit order"/)
    assert.equal(f.acts().length, 0)
  } finally { s.done() }
})

test('picture-only actions are refused in one sentence and do nothing', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    for (const a of ['left_click', 'zoom', 'screenshot', 'mouse_move', 'left_click_drag', 'cursor_position', 'key_down']) {
      const out = await tree.run({ action: a, coordinate: [5, 5], region: [0, 0, 50, 50] }, s.c)
      assert.match(out, /not available: you read the screen as text/, a)
      assert.ok(!out.includes('\n'))
    }
    assert.equal(f.inputs.length, 0)
    assert.equal(f.argvCalls.length, 0)
    assert.deepEqual(f.calls, { screenshot: 0, zoom: 0 })
  } finally { s.done() }
})

test('a coordinate the model sends is never acted on', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tree.run({ action: 'look' }, s.c)
    await tree.run({ action: 'press_element', element: 1, coordinate: [900, 700] }, s.c)
    await tree.run({ action: 'scroll', scroll_direction: 'down', coordinate: [900, 700], modifiers: ['ctrl'] }, s.c)
    assert.deepEqual(f.inputs, [{ type: 'scroll', x: 640, y: 400, dir: 'down', amount: 3 }]) // the middle of the screen
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes('900'))
    await tree.run({ action: 'scroll', element: 4, scroll_direction: 'up', scroll_amount: 2 }, s.c)
    assert.deepEqual(f.inputs[1], { type: 'scroll', x: 50, y: 185, dir: 'up', amount: 2 }) // the element's centre
  } finally { s.done() }
})

test('look with query= or window= narrows the text and says nothing it was not asked', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    const q = await tree.run({ action: 'look', query: 'cancel' }, s.c)
    assert.match(q, /\[1\] push button "Cancel"/)
    assert.ok(!q.includes('"OK"') && !q.includes('Name'))
    const w = await tree.run({ action: 'look', window: 'nothing like this' }, s.c)
    assert.ok(!w.includes('Files'))
    assert.match(w, /Nothing matches window "nothing like this"/)
    const n = await tree.run({ action: 'look', query: 'zzzznomatch' }, s.c)
    assert.match(n, /Nothing matches query "zzzznomatch".*look without query/)
    assert.ok(!/cannot be read|vision|unreadable/i.test(n) && !/cannot be read|vision/i.test(w))
    assert.deepEqual(f.calls, { screenshot: 0, zoom: 0 })
  } finally { s.done() }
})

test('a box with no accessibility helper says what a blind model can still do', async () => {
  const f = fake({ isolated: false })
  const s = setup(f.sb)
  try {
    const out = await tree.run({ action: 'look' }, s.c)
    assert.match(out, /model with vision/)
    assert.match(out, /box_shell/)
  } finally { s.done() }
})

test('done checks the evidence against the text of the screen', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    assert.match(await tree.run({ action: 'done', evidence: 'Cancel' }, s.c), /Confirmed/)
    assert.match(await tree.run({ action: 'done', evidence: 'Order shipped' }, s.c), /Not done/)
    assert.equal(s.attached.length, 0)
  } finally { s.done() }
})

test('safety is unchanged: password refusal, the action cap and the owner takeover', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await tree.run({ action: 'look' }, s.c)
    assert.match(await tree.run({ action: 'set_text', element: 3, text: 'hunter2' }, s.c), /password field/)
    assert.equal(f.acts().length, 0)
    const orig = probes.passwordGuard
    probes.passwordGuard = async () => 'password'
    try { assert.match(await tree.run({ action: 'type', text: 'x' }, s.c), /password field/) } finally { probes.passwordGuard = orig }
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes('hunter2'))
    assert.equal(toolSurface(tree, { action: 'look' }), undefined)
    assert.equal(toolSurface(tree, { action: 'press_element' }), 'computer')
    const t2 = { ...s.turn, quiet: false } as TurnState
    const c2 = { ...s.c, turn: t2 } as ToolCtx
    for (let n = 0; n < MAX_ACTIONS_PER_TURN; n++) await tree.run({ action: 'key', text: 'Return' }, c2)
    assert.match(await tree.run({ action: 'key', text: 'Return' }, c2), /Action limit reached/)
    // The owner has the screen: nothing is read and nothing is done.
    const before = f.argvCalls.length
    controlFor(s.ctx).start(s.agent.id)
    assert.match(await tree.run({ action: 'look' }, s.c), /owner is controlling/)
    assert.match(await tree.run({ action: 'press_element', element: 1 }, s.c), /owner is controlling/)
    assert.equal(f.argvCalls.length, before)
  } finally { s.done() }
})

test('the tree window and desktop tools mention no screenshot', () => {
  assert.ok(!/screenshot/i.test(windowToolFor('tree').description))
  assert.match(windowToolFor('full').description, /Take a screenshot after acting/)
  assert.ok(!('screenshot' in desktopToolFor('tree').properties))
  assert.ok('screenshot' in desktopToolFor('full').properties)
  assert.ok(!/screenshot/i.test(computerFor('tree', 1638).description.replace(/A screenshot, a picture or a pixel coordinate is not available to you; anything that says "take a screenshot" means look\./, '')))
})
