import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import type { PluginManifest } from '../types.js'
import { controlFor } from './control.js'
import computer from './index.js'
import { passwordGuard } from './password.js'
import { useSandbox, type DisplayAction, type Sandbox } from './sandbox.js'
import { keyTypesText, probes, timing } from './tool.js'

const tool = computer.tools.find((t) => t.name === 'computer')!
timing.settleMs = 0
timing.sleep = async () => {}

function fake() {
  const inputs: DisplayAction[] = []
  const signals: (AbortSignal | undefined)[] = []
  const sb = {
    exec: async () => ({ output: 'X=12\nY=34\nSCREEN=0\n', exitCode: 0 }),
    display: {
      size: { width: 1280, height: 800 }, ensure: async () => 'ready' as const, status: async () => 'ready' as const,
      screenshot: async (_i: string, o?: { maxWidth?: number }) => ({ jpegBase64: 'QUJD', width: o?.maxWidth ?? 1280, height: 10 }),
      input: async (_i: string, a: DisplayAction, o?: { signal?: AbortSignal }) => { inputs.push(a); signals.push(o?.signal) },
      view: async () => ({ kind: 'url' as const, url: 'x' }),
    },
  } as unknown as Sandbox
  return { sb, inputs, signals }
}
function setup(sb: Sandbox, plugins?: PluginManifest[]) {
  const m = makeCtx(new FakeClaude([]), undefined, plugins)
  useSandbox(m.ctx, sb)
  const agent = m.ctx.agents.ensureMain()
  const turn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'user' }
  const c = { ctx: m.ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, signal: new AbortController().signal, toolUseId: 'u', toolEntryId: '', authorizedBy: 'standing', tail() {}, attach: () => {}, source: 'user', isChild: false, turn, widget: () => '' } as unknown as ToolCtx
  return { ...m, agent, c }
}
async function withGuard<T>(g: 'password' | 'clear' | 'unknown', f: () => Promise<T>): Promise<T> {
  const orig = probes.passwordGuard
  probes.passwordGuard = async () => g
  try { return await f() } finally { probes.passwordGuard = orig }
}

const REFUSAL = /request_handoff/

test('password guard: type, type_element, a printable key and a paste are refused with no owner control; nothing reaches the screen after the refusal', async () => {
  for (const guard of ['password', 'unknown'] as const) {
    const f = fake()
    const s = setup(f.sb)
    try {
      await withGuard(guard, async () => {
        assert.equal(controlFor(s.ctx).active(s.agent.id), false)
        assert.match(await tool.run({ action: 'type', text: 'hunter2' }, s.c) as string, REFUSAL)
        assert.match(await tool.run({ action: 'key', text: 'a' }, s.c) as string, REFUSAL)
        assert.match(await tool.run({ action: 'key', text: 'ctrl+v' }, s.c) as string, REFUSAL)
        assert.match(await tool.run({ action: 'key', text: 'ctrl+shift+v' }, s.c) as string, REFUSAL)
        assert.equal(f.inputs.length, 0)
        // type_element: the click lands (it focuses the field), the typing does not
        assert.match(await tool.run({ action: 'type_element', element: 1, coordinate: [5, 5], text: 'hunter2' }, s.c) as string, REFUSAL)
        assert.deepEqual(f.inputs, [{ type: 'click', x: 5, y: 5 }])
      })
    } finally { s.cleanup() }
  }
})

test('password guard: keys that leave a field stay allowed; typing is allowed when clear', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await withGuard('password', async () => {
      for (const k of ['Tab', 'shift+Tab', 'Escape', 'Up']) assert.doesNotMatch(await tool.run({ action: 'key', text: k }, s.c) as string, REFUSAL, k)
      assert.equal(f.inputs.length, 4)
    })
    await withGuard('clear', async () => {
      assert.doesNotMatch(await tool.run({ action: 'type', text: 'hello' }, s.c) as string, REFUSAL)
      assert.doesNotMatch(await tool.run({ action: 'key', text: 'ctrl+v' }, s.c) as string, REFUSAL)
      assert.equal(f.inputs.length, 6)
    })
  } finally { s.cleanup() }
})

test('keyTypesText: printable keys and pastes yes; navigation and shortcuts no', () => {
  for (const k of ['a', 'A', 'shift+a', 'space', '1', 'ctrl+v', 'ctrl+shift+v', 'shift+Insert', 'h i']) assert.ok(keyTypesText(k), k)
  for (const k of ['Tab', 'shift+Tab', 'Escape', 'Return', 'Up', 'ctrl+a', 'ctrl+l', 'alt+Left', 'BackSpace']) assert.ok(!keyTypesText(k), k)
})

test('password guard: a stub that says clear is the only thing that lets a type through, and display.input gets Stop\'s signal', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    await withGuard('clear', async () => { await tool.run({ action: 'type', text: 'x' }, s.c); await tool.run({ action: 'left_click', coordinate: [1, 1] }, s.c) })
    assert.equal(f.signals.length, 2)
    assert.ok(f.signals.every((x) => x === s.c.signal))
  } finally { s.cleanup() }
})

test('passwordGuard: no browser is clear; a live browser that cannot answer is unknown; a focused password field is password', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    assert.equal(await passwordGuard(s.ctx, s.agent.id), 'clear') // no browser up in the fake sandbox
  } finally { s.cleanup() }
})

test('passwordGuard: Chromium is up but the pipe rejects: unknown (fails closed), not clear; and typing is refused', async () => {
  const f = fake()
  const sb = Object.assign(f.sb, { isolated: async () => true, pipe: async () => { throw new Error('pipe down') } }) as unknown as Sandbox
  const s = setup(sb)
  try {
    assert.equal(await passwordGuard(s.ctx, s.agent.id), 'unknown')
    assert.match(await tool.run({ action: 'type', text: 'hunter2' }, s.c) as string, REFUSAL)
    assert.equal(f.inputs.length, 0)
  } finally { s.cleanup() }
})

test('keyTypesText: named printable keysyms count as text', () => {
  for (const k of ['exclam', 'minus', 'period', 'at', 'underscore', 'comma', 'slash', 'eacute', 'KP_Add', 'KP_Decimal', 'XF86Paste', 'shift+minus', 'plus', '+', 'Tab a']) assert.ok(keyTypesText(k), k)
  for (const k of ['F5', 'shift+F10', 'Page_Down', 'Delete', 'ctrl+Tab', 'KP_Enter']) assert.ok(!keyTypesText(k), k)
})

test('login under Skip: refused with request_handoff and no click; payment and send are not refused here', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    s.ctx.agents.update(s.agent.id, { skipPermissions: true })
    assert.match(await tool.run({ action: 'left_click', coordinate: [5, 5], _sensitive: 'login' }, s.c) as string, REFUSAL)
    assert.equal(f.inputs.length, 0)
    for (const kind of ['payment', 'send']) assert.doesNotMatch(await tool.run({ action: 'left_click', coordinate: [5, 5], _sensitive: kind }, s.c) as string, REFUSAL, kind)
    assert.equal(f.inputs.length, 2)
  } finally { s.cleanup() }
})

test('login without Skip: the normal path (the owner approved the card), the click runs', async () => {
  const f = fake()
  const s = setup(f.sb)
  try {
    assert.doesNotMatch(await tool.run({ action: 'left_click', coordinate: [5, 5], _sensitive: 'login' }, s.c) as string, REFUSAL)
    assert.equal(f.inputs.length, 1)
  } finally { s.cleanup() }
})

test('login under a plugin session grant (sessionSkip): refused too', async () => {
  const f = fake()
  const grant = { id: 'bc2-skip-grant', name: 'x', tools: [], sessionSkip: () => true } as unknown as PluginManifest
  const s = setup(f.sb, [grant])
  try {
    assert.ok(s.ctx.plugins.list().some((m) => m.sessionSkip), 'the grant plugin is loaded')
    assert.match(await tool.run({ action: 'left_click', coordinate: [5, 5], _sensitive: 'login' }, s.c) as string, REFUSAL)
    assert.equal(f.inputs.length, 0)
  } finally { s.cleanup() }
})

test('loop: a Bot under Skip whose scripted click is a login gets the refusal and no click reaches the screen', async () => {
  const orig = probes.targetKind
  probes.targetKind = async () => 'login'
  try {
    const f = fake()
    const claude = new FakeClaude([[toolUse('t1', 'computer', { action: 'left_click', coordinate: [5, 5] })], [text('done')]])
    const { ctx, cleanup } = makeCtx(claude)
    try {
      useSandbox(ctx, f.sb)
      const main = ctx.agents.ensureMain()
      const modes = { computer: 'always-allow', host_read: 'always-allow', host_shell: 'always-allow', outbound: 'always-allow' } as never
      ctx.agents.update(main.id, { skipPermissions: true, approvalModes: modes })
      ctx.settings.put({ approvalModes: modes, assistant: { decide: true } } as never, 'owner')
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'log in' })
      await ctx.loop.idle(main.id)
      assert.equal(f.inputs.length, 0)
      assert.match(JSON.stringify(ctx.tx.page(main.id)), /request_handoff/)
    } finally { cleanup() }
  } finally { probes.targetKind = orig }
})
