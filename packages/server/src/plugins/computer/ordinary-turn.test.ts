import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import computer from './index.js'
import { rememberElements } from './pagemap.js'
import { useSandbox, type DisplayAction, type Sandbox } from './sandbox.js'
import { probes, timing } from './tool.js'

const tool = computer.tools.find((t) => t.name === 'computer')!
timing.settleMs = 0
timing.sleep = async () => {}

/** Every point and every focus is a Pay button: `asked` is what the tool wanted to know, in order. */
const CASES: { input: Record<string, unknown>; asked: string[]; sensitive?: 'payment'; card: string; sent: DisplayAction[] }[] = [
  { input: { action: 'left_click', coordinate: [140, 110] }, asked: ['at 140,110'], sensitive: 'payment', card: 'Click (140, 110)', sent: [{ type: 'click', x: 140, y: 110 }] },
  { input: { action: 'press_element', element: 1 }, asked: ['at 140,110'], sensitive: 'payment', card: 'Press element [1] (140, 110)', sent: [{ type: 'click', x: 140, y: 110 }] },
  { input: { action: 'type_element', element: 1, text: 'two words' }, asked: ['at 140,110'], sensitive: 'payment', card: 'Type "two words" into element [1] (140, 110)', sent: [{ type: 'click', x: 140, y: 110 }, { type: 'type', text: 'two words' }] },
  { input: { action: 'focus_element', element: 1 }, asked: [], card: 'Focus element [1] (140, 110)', sent: [{ type: 'click', x: 140, y: 110 }] },
  { input: { action: 'left_click_drag', start_coordinate: [140, 110], coordinate: [300, 300] }, asked: ['at 300,300'], sensitive: 'payment', card: 'Drag (140, 110) to (300, 300)', sent: [{ type: 'drag', x: 140, y: 110, toX: 300, toY: 300 }] },
  { input: { action: 'mouse_down' }, asked: [], card: 'Press the left button', sent: [{ type: 'mousedown' }] },
  { input: { action: 'mouse_up' }, asked: [], card: 'Release the left button', sent: [{ type: 'mouseup' }] },
  { input: { action: 'type', text: 'two words' }, asked: [], card: 'Type "two words"', sent: [{ type: 'type', text: 'two words' }] },
  { input: { action: 'type', text: 'a\t ' }, asked: [], card: 'Type "a\t "', sent: [{ type: 'type', text: 'a\t ' }] },
  { input: { action: 'type', text: 'line\n' }, asked: ['focus enter'], sensitive: 'payment', card: 'Type "line\n"', sent: [{ type: 'type', text: 'line\n' }] },
  { input: { action: 'key', text: 'Return' }, asked: ['focus enter'], sensitive: 'payment', card: 'Press Return', sent: [{ type: 'key', keys: 'Return' }] },
  { input: { action: 'key', text: 'space' }, asked: ['focus space'], sensitive: 'payment', card: 'Press space', sent: [{ type: 'key', keys: 'space' }] },
  { input: { action: 'key', text: 'ISO_Enter' }, asked: [], card: 'Press ISO_Enter', sent: [{ type: 'key', keys: 'ISO_Enter' }] },
  { input: { action: 'key', text: 'Down' }, asked: [], card: 'Press Down', sent: [{ type: 'key', keys: 'Down' }] },
  { input: { action: 'key_down', text: 'space' }, asked: [], card: 'Hold down space', sent: [{ type: 'keydown', key: 'space' }] },
]

test('a turn in which no other tool plans the actions (the Labs screen agent is off, or did not run): what is judged, what the card says and what is sent', async () => {
  const inputs: DisplayAction[] = []
  const sb = {
    exec: async () => ({ output: 'X=140\nY=110\nSCREEN=0\n', exitCode: 0 }),
    display: {
      size: { width: 1280, height: 800 }, ensure: async () => 'ready', status: async () => 'ready',
      screenshot: async (_i: string, o?: { maxWidth?: number }) => ({ jpegBase64: 'QUJD', width: o?.maxWidth ?? 1280, height: 10 }),
      input: async (_i: string, a: DisplayAction) => void inputs.push(a), view: async () => ({ kind: 'url', url: 'x' }),
    },
  } as unknown as Sandbox
  const orig = { ...probes }
  const asked: string[] = []
  probes.targetKind = async (_c, _id, i) => { asked.push(`at ${String(i.coordinate)}`); return 'payment' }
  probes.focusKind = async (_c, _id, g) => { asked.push(`focus ${g}`); return 'payment' }
  probes.passwordGuard = async () => 'clear'
  const m = makeCtx(new FakeClaude([]))
  useSandbox(m.ctx, sb)
  const agent = m.ctx.agents.ensureMain()
  try {
    for (const { input, asked: want, sensitive, card, sent } of CASES) {
      asked.length = inputs.length = 0
      const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
      const c = { ctx: m.ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, signal: new AbortController().signal, toolUseId: 'u', toolEntryId: '', authorizedBy: 'approval', tail() {}, attach() {}, source: 'user', isChild: false, turn, widget: () => '' } as unknown as ToolCtx
      const name = JSON.stringify(input)
      rememberElements(agent.id, [{ n: 1, bbox: [100, 95, 80, 30], name: 'Pay now' }])
      const next = await tool.prepare!(input, c)
      assert.deepEqual(next, { ...input, ...('element' in input ? { coordinate: [140, 110] } : {}), ...(sensitive ? { _sensitive: sensitive } : {}) }, name)
      assert.deepEqual(asked, want, name)
      assert.equal(!!tool.destructive!(next), !!sensitive, name)
      const x = { ctx: m.ctx, agent }
      assert.deepEqual([tool.summary(next, x), tool.detail!(next, x), (await tool.present!(m.ctx, next, { agent })).fields], [card, card, [{ label: 'Action', value: card }]], name)
      assert.match(await tool.run(next, c), /^Done: /, name)
      assert.deepEqual(inputs, sent, name)
      assert.deepEqual(asked, want, `${name}: nothing more is asked while it runs`)
    }
  } finally { Object.assign(probes, orig); m.cleanup() }
})
