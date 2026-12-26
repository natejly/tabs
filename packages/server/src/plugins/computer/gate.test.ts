/** The owner's rule: no runtime, container or image download starts unless the owner said so. Counted on a fake Docker CLI. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ToolCtx, TurnState } from '../../tools/types.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { createApp } from '../../http.js'
import { createDockerBox, DEFAULT_BOX_IMAGE, type DockerFn } from './docker.js'
import { createDockerDisplay } from './docker-display.js'
import { boxName } from './docker.js'
import { createBoxBrowser } from './browser.js'
import { useSandbox } from './sandbox.js'
import { asksToStart, hooks, offAware, ownerAsked, startComputer } from './gate.js'
import { computerWidgets } from './widgets.js'
import { boxTools } from './tools.js'
import { computerTool } from './tool.js'
import { targetOf } from '../code/sandbox.js'
import computer from './index.js'

function fake(initial: 'absent' | 'stopped' | 'running' = 'absent') {
  const world = { state: initial as string }
  const calls: string[][] = []
  const docker: DockerFn = async (args) => {
    calls.push(args)
    const ok = (stdout = '', code = 0, stderr = '') => ({ stdout, stderr, combined: stdout + stderr, code })
    if (args[0] === 'inspect') return world.state === 'absent' ? ok('', 1, 'No such container') : ok(args[2]!.includes('Running') ? String(world.state === 'running') : 'img')
    if (args[0] === 'info') return ok(String(32 * 1024 ** 3))
    if (args[0] === 'image' || args[0] === 'volume') return ok('', 1) // no image yet: a start would have to download it
    if (args[0] === 'run' || args[0] === 'start') world.state = 'running'
    if (args[0] === 'stop') world.state = 'stopped'
    return ok()
  }
  const box = createDockerBox(DEFAULT_BOX_IMAGE, { docker })
  const sb = Object.assign(box, { display: createDockerDisplay({ box, run: docker, name: boxName }), pipe: async () => { throw new Error('no pipe in this test') } })
  /** Calls that create, start, download or build. */
  const starts = () => calls.filter((a) => ['run', 'start', 'pull', 'build', 'create'].includes(a[0]!) || (a[0] === 'volume' && a[1] === 'create'))
  return { sb, calls, starts, world }
}

function rig(initial?: 'absent' | 'stopped' | 'running') {
  const f = fake(initial)
  const m = makeCtx(new FakeClaude([]), f.sb)
  useSandbox(m.ctx, f.sb)
  let runtime = 0
  const real = hooks.setup
  hooks.setup = async () => { runtime++; return undefined }
  const bot = m.ctx.agents.create({ name: 'Ada', instructions: 'x', plugins: ['core', 'computer'] })
  const turn = (o: Partial<TurnState> = {}) => ({ quiet: false, tainted: false, sources: new Set<string>(), source: 'user', ...o }) as TurnState
  const toolCtx = (o: Partial<ToolCtx> = {}) => ({ ctx: m.ctx, t: { agent: bot, tAgentId: bot.id, tSessionId: bot.currentSessionId, mSessionId: bot.currentSessionId }, signal: new AbortController().signal, turn: turn(), source: 'user', isChild: false, tail: () => {}, attach: () => {}, ...o }) as unknown as ToolCtx
  const say = (text: string, extra: object = {}) => m.ctx.tx.add(bot.id, bot.currentSessionId, { kind: 'user_message', text, initiator: 'user', ...extra } as never)
  const cards = () => (m.ctx.db.prepare("SELECT data FROM entries WHERE kind='widget'").all() as { data: string }[]).map((r) => JSON.parse(r.data)).filter((e) => e.body.type === 'computer.start')
  return { ...f, ...m, bot, toolCtx, turn, say, cards, runtime: () => runtime, done: () => { hooks.setup = real; m.cleanup() } }
}

const tool = (name: string) => offAware([...boxTools, computerTool].find((t) => t.name === name)!)
const INPUTS: [string, Record<string, unknown>][] = [
  ['box_shell', { command: 'ls' }], ['box_shell', { command: 'sleep 9', background: true }], ['box_read_file', { path: 'a' }], ['box_write_file', { path: 'a', content: 'b' }],
  ['box_list_directory', { path: '.' }], ['box_view_image', { path: 'a.png' }], ['box_edit_file', { path: 'a', old: 'x', new: 'y' }], ['computer', { action: 'screenshot' }],
]

for (const initial of ['absent', 'stopped'] as const) test(`a ${initial} computer: no Bot tool, page, viewer, probe or restart creates, starts or downloads one`, async () => {
  const r = rig(initial)
  try {
    for (const [name, input] of INPUTS) await assert.rejects(tool(name).run(input, r.toolCtx({ attach: () => {} })), /computer is off/i, name)
    await assert.rejects(r.sb.spawn!('x', ['node'], { onStdout: () => {}, onStderr: () => {} }), /computer is off/i)
    await assert.rejects(r.sb.copyOut!(r.bot.id, '/home/box/a'), /computer is off/i)
    await assert.rejects(r.sb.display.ensure(r.bot.id), /computer is off/i)
    const browser = createBoxBrowser(r.sb)
    await assert.rejects(browser.ensure(r.bot.id), /computer is off/i)
    assert.equal(await browser.cdp(r.bot.id), null)
    assert.throws(() => targetOf(r.ctx, { ...r.bot, codeRunsOn: 'box' }, { off: true }), /computer is off/i)
    // Opening pages, launch-time adoption and a server restart only look.
    await r.sb.adoptRunning!()
    await r.sb.stats!(r.bot.id)
    await r.sb.display.status(r.bot.id)
    const app = createApp(r.ctx, 'tok')
    const get = (p: string) => app.request(p, { headers: { authorization: 'Bearer tok' } })
    for (const p of [`/api/agents/${r.bot.id}/box`, `/api/agents/${r.bot.id}/display`, '/api/computer/boxes']) await get(p)
    assert.deepEqual(r.starts(), [])
    assert.equal(r.runtime(), 0)
    assert.equal(r.cards().length, 1, 'one card however many calls wanted the computer')
  } finally { r.done() }
})

test('launch starts nothing', async () => {
  const r = rig()
  try {
    const stop = computer.start!(r.ctx) as () => unknown
    await new Promise((res) => setTimeout(res, 20))
    await stop()
    assert.deepEqual(r.starts(), [])
    assert.equal(r.runtime(), 0)
  } finally { r.done() }
})

test('the Start button on the card, and the Computer tab route, start it; a stopped one needs asking again', async () => {
  const r = rig()
  try {
    await assert.rejects(tool('box_shell').run({ command: 'ls' }, r.toolCtx()), /"Start the computer" card/)
    const [card] = r.cards()
    r.ctx.loop.sendPrompt = async () => ({ dispatched: true, mode: 'started' }) as never
    assert.equal(computerWidgets['computer.start']!.actions.start!.ownerOnly, true)
    await computerWidgets['computer.start']!.actions.start!.run!(r.ctx, card, {}, async () => '')
    for (let i = 0; i < 200 && r.world.state !== 'running'; i++) await new Promise((res) => setTimeout(res, 10))
    assert.equal(r.world.state, 'running')
    assert.equal(r.runtime(), 1)
    assert.match(await tool('box_read_file').run({ path: 'a' }, r.toolCtx()) as string, /.*/) // usable until it stops
    await r.sb.stop!(r.bot.id)
    const n = r.starts().length
    await assert.rejects(tool('box_shell').run({ command: 'ls' }, r.toolCtx()), /computer is off/i)
    assert.equal(r.starts().length, n)
    const app = createApp(r.ctx, 'tok')
    const res = await app.request(`/api/agents/${r.bot.id}/box/start`, { method: 'POST', headers: { authorization: 'Bearer tok' } })
    assert.equal(res.status, 200)
    assert.equal(r.world.state, 'running')
    assert.ok(r.starts().length > n)
  } finally { r.done() }
})

test('a computer already running is used, and never rebuilt, without asking', async () => {
  const r = rig('running')
  try {
    await r.sb.exec(r.bot.id, 'ls').catch(() => {})
    assert.deepEqual(r.starts(), [])
    assert.ok(!r.calls.some((a) => a[0] === 'rm' || a[0] === 'stop'))
  } finally { r.done() }
})

test('the owner asking in chat starts it once; a Bot, a routine or a pasted wall of text cannot', async () => {
  const r = rig()
  try {
    for (const t of ['start the VM', 'start vm', 'launch the vm', 'Please start your computer and run the tests', 'ok, turn on the computer', 'boot up the vm now', 'Turn your computer on']) assert.ok(asksToStart(t), t)
    for (const t of ["don't start the VM", 'do not start your computer', 'why did you start the computer?', 'start my computer science homework', 'can this work without starting the VM', 'run ls', `${'x'.repeat(400)} start the vm`]) assert.ok(!asksToStart(t), t)
    r.say('start the computer', { from: { botId: 'b', name: 'B' } })
    assert.equal(ownerAsked(r.toolCtx({ turn: r.turn({ messageId: 'm' }) })), false)
    r.say('start the computer', { scripted: true })
    assert.equal(ownerAsked(r.toolCtx({ turn: r.turn({ messageId: 'm' }) })), false)
    r.say('start the computer and list my files')
    assert.equal(ownerAsked(r.toolCtx({ source: 'routine', turn: r.turn({ messageId: 'm' }) })), false)
    assert.equal(ownerAsked(r.toolCtx({ isChild: true, turn: r.turn({ messageId: 'm' }) })), false)
    assert.deepEqual(r.starts(), [])
    const c = r.toolCtx({ turn: r.turn({ messageId: 'm' }) })
    assert.match(await tool('box_shell').run({ command: 'ls' }, c) as string, /exit code/)
    assert.equal(r.runtime(), 1)
    await r.sb.stop!(r.bot.id)
    await assert.rejects(tool('box_shell').run({ command: 'ls' }, c), /computer is off/i) // the same message does not grant a second start
    assert.equal(r.runtime(), 1)
  } finally { r.done() }
})

test('a runtime that would not start is said, and no box is made', async () => {
  const r = rig()
  try {
    hooks.setup = async () => 'Docker is installed but not running.'
    await assert.rejects(startComputer(r.ctx, r.bot.id, 'button'), /not running/)
    assert.deepEqual(r.starts(), [])
  } finally { r.done() }
})
