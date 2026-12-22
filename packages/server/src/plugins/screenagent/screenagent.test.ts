import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { Entry } from '@boathouse/protocol'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { buildSnapshot } from '../../snapshot.js'
import { FakeClaude, holdFirstCall, makeCtx, mintTestDevice, text, toolUse, waitFor } from '../../testutil.js'
import { useSandbox, type DisplayAction, type Sandbox } from '../computer/sandbox.js'
import { controlFor } from '../computer/control.js'
import { timing } from '../computer/tool.js'
import { startOwnerRun } from './routes.js'
import { activeRun, getRun, listRuns, settled, stopRun, stopRuns, type RunView } from './runs.js'

timing.settleMs = 0
timing.sleep = async () => {}

/** A Bot computer with a screen and nothing behind it: records every input and screenshot. */
function fakeBox(over: Partial<NonNullable<Sandbox['display']>> = {}) {
  const inputs: DisplayAction[] = []
  let shots = 0
  const sb = {
    exec: async () => ({ output: '', exitCode: 0 }),
    state: async () => 'running' as const, label: () => 'fake',
    display: {
      size: { width: 1280, height: 800 }, ensure: async () => 'ready' as const, status: async () => 'ready' as const,
      screenshot: async (_i: string, o?: { maxWidth?: number }) => (shots++, { jpegBase64: 'QUJD', width: o?.maxWidth ?? 1280, height: o?.maxWidth === 320 ? 200 : 800 }),
      input: async (_i: string, a: DisplayAction) => void inputs.push(a), view: async () => ({ kind: 'url' as const, url: 'x' }), ...over,
    },
  } as unknown as Sandbox
  return { sb, inputs, shots: () => shots }
}

function setup(script: ConstructorParameters<typeof FakeClaude>[0], o: { skip?: boolean; on?: boolean; box?: ReturnType<typeof fakeBox> } = {}) {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude)
  const box = o.box ?? fakeBox()
  useSandbox(m.ctx, box.sb)
  if (o.on !== false) m.ctx.settings.put({ plugins: { screenagent: { enabled: true } } }, 'owner')
  const main = m.ctx.agents.ensureMain()
  const bot = m.ctx.agents.update(main.id, { plugins: [...new Set([...m.ctx.plugins.idsFor(main), 'screenagent'])], skipPermissions: o.skip !== false })!
  const entries = (): Entry[] => m.ctx.tx.page(bot.id)
  const card = (): RunView | undefined => { const e = entries().find((x) => x.body.kind === 'widget' && x.body.type === 'screenagent.run'); return e?.body.kind === 'widget' ? e.body.data as RunView : undefined }
  const tools = () => entries().map((e) => e.body).filter((b) => b.kind === 'tool_call')
  const pending = () => entries().map((e) => e.body).find((b) => b.kind === 'approval' && b.status === 'pending')
  /** The planner (the one model call with no tools) writes `lines`, then keeps "thinking" until it is stopped. The Bot's own turn follows the script. */
  const parkPlanner = (lines: string): void => {
    const orig = claude.stream.bind(claude)
    claude.stream = async (req, h) => {
      if (req.tools.length) return orig(req, h)
      h.start('text'); h.delta('text', lines)
      await new Promise<void>((_res, rej) => { if (req.signal?.aborted) rej(new Error('aborted')); req.signal?.addEventListener('abort', () => rej(new Error('aborted')), { once: true }) })
      return { content: [] } as never
    }
  }
  const done = async (): Promise<void> => { await m.ctx.loop.idle(bot.id); await settled(m.ctx) }
  /** A failed assertion must not leave a run waiting on a card nobody answers. */
  const end = async (): Promise<void> => { m.ctx.loop.interrupt(bot.id); stopRuns(m.ctx); await settled(m.ctx); m.cleanup() }
  return { ...m, claude, box, bot, entries, card, tools, pending, parkPlanner, done, end }
}
const RUN = (task = 'x') => [toolUse('t1', 'screenagent_run', { task })]

test('off by default: no tool, no prompt text, the API refuses, and /screenagent is just a message', async () => {
  const s = setup([[text('ok')]], { on: false })
  try {
    assert.equal(s.ctx.settings.pluginSetting('screenagent', 'enabled'), false)
    assert.ok(!buildSnapshot(s.ctx, s.bot, { all: true }).defs.some((d) => d.name === 'screenagent_run'))
    await assert.rejects(startOwnerRun(s.ctx, s.bot.id, 'open the browser'), /The screen agent is turned off/)
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: '/screenagent open the browser' })
    await s.done()
    assert.ok(!JSON.stringify(s.claude.calls[0]!.messages).includes('screen agent run'))
    assert.deepEqual(listRuns(s.ctx), [])
    assert.equal(s.box.inputs.length, 0)
  } finally { await s.end() }
})

test('owner command: /screenagent becomes a turn of the Bot that runs the task as typed; the card follows and each action is a computer tool card', async () => {
  const s = setup([RUN('something the model paraphrased'), [text('click 100 200\ntype "hello"\n')], [text('done "typed hello"')], [text('YES')], [text('It typed hello.')]])
  try {
    const run = await startOwnerRun(s.ctx, s.bot.id, 'type hello into the box')
    assert.deepEqual([run.status, run.by, run.task], ['starting', 'owner', 'type hello into the box'])
    assert.equal(activeRun(s.ctx, s.bot.id)?.id, run.id)
    await assert.rejects(startOwnerRun(s.ctx, s.bot.id, 'again'), /busy|already working/)
    await s.done()
    assert.deepEqual(s.box.inputs, [{ type: 'click', x: 100, y: 200 }, { type: 'type', text: 'hello' }])
    // The owner's message is in the chat as typed, and the Bot was told to start the run.
    assert.ok(s.entries().some((e) => e.body.kind === 'user_message' && e.body.text === '/screenagent type hello into the box'))
    assert.match(JSON.stringify(s.claude.calls[0]!.messages), /The owner started a screen agent run with this message\. Call screenagent_run now/)
    // The planner call: the Bot's model through the kernel client, the screenshot as an image, no tools, the owner's task (not the paraphrase).
    const req = s.claude.calls[1]!
    assert.equal(req.model, s.ctx.settings.modelFor(s.bot))
    assert.deepEqual(req.tools, [])
    assert.equal(req.source, 'user')
    const content = req.messages[0]!.content as { type: string; text?: string }[]
    assert.deepEqual(content.map((b) => b.type), ['image', 'text'])
    assert.match(content[1]!.text!, /^Task: type hello into the box\n/)
    // The run the API returned is the one that ran.
    const end = getRun(s.ctx, run.id)!
    assert.deepEqual([end.status, end.summary, end.turns, end.actions], ['done', 'typed hello', 2, 2])
    // The card in the Bot's chat: final state, steps, a plain fallback for clients with no renderer, and the generic card for the phone.
    const e = s.entries().find((x) => x.body.kind === 'widget' && x.body.type === 'screenagent.run')!
    assert.ok(e.body.kind === 'widget')
    assert.equal(e.body.state, 'done')
    assert.equal((e.body.data as RunView).id, run.id)
    assert.deepEqual((e.body.data as RunView).steps.map((x) => [x.label, x.status]), [['Click (100, 200)', 'done'], ['Type "hello"', 'done']])
    assert.match(e.body.fallback, /Done: typed hello/)
    assert.equal(e.body.card?.chip, 'Done')
    assert.deepEqual(e.body.card?.actions, [])
    // Each action is an ordinary computer tool card, collapsed like any other, with the still of what it saw.
    const cards = s.tools()
    assert.deepEqual(cards.filter((b) => b.kind === 'tool_call' && b.name === 'computer').map((b) => b.kind === 'tool_call' && b.status), ['done', 'done', 'done'])
    assert.ok(cards.filter((b) => b.kind === 'tool_call' && b.name === 'computer').every((b) => b.kind === 'tool_call' && b.thumb?.width === 320))
    const tool = cards.find((b) => b.kind === 'tool_call' && b.name === 'screenagent_run')!
    assert.ok(tool.kind === 'tool_call' && /^Done: typed hello\n\(2 turns, 2 actions\)/.test(tool.output ?? ''), JSON.stringify(tool))
    assert.match(JSON.stringify(s.claude.calls.at(-1)!.messages.at(-1)), /Done: typed hello/)
    assert.ok(s.ctx.audit.list().some((a) => a.kind === 'screenagent_run') && s.ctx.audit.list().some((a) => a.kind === 'computer_action'))
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes('"hello"')) // typed text never reaches the audit log
    assert.equal(activeRun(s.ctx, s.bot.id), undefined)
  } finally { await s.end() }
})

test('owner command: a Bot that answers without starting it leaves the run failed, not hanging', async () => {
  const s = setup([[text('I would rather not.')]])
  try {
    const run = await startOwnerRun(s.ctx, s.bot.id, 'click')
    await s.done()
    assert.deepEqual([getRun(s.ctx, run.id)!.status, getRun(s.ctx, run.id)!.summary], ['error', 'The Bot answered without starting the run.'])
    assert.equal(activeRun(s.ctx, s.bot.id), undefined)
  } finally { await s.end() }
})

test('owner command that cannot start: the Bot is told why, and no run is made', async () => {
  const s = setup([[text('You have the screen.')]])
  try {
    s.ctx.agents.update(s.bot.id, { plugins: s.ctx.plugins.idsFor(s.bot).filter((p) => p !== 'computer') })
    await assert.rejects(startOwnerRun(s.ctx, s.bot.id, 'click'), /has no computer/)
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: '/screenagent click' })
    await s.done()
    assert.match(JSON.stringify(s.claude.calls[0]!.messages), /cannot start: .* has no computer/)
    assert.deepEqual(listRuns(s.ctx), [])
  } finally { await s.end() }
})

test('without Skip: every action inside the run raises the Bot\'s usual approval card; Deny ends the run and nothing is clicked', async () => {
  const s = setup([RUN(), [text('click 100 200\n')], [text('It was denied.')]], { skip: false })
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: '/screenagent click the button' })
    await waitFor(() => !!s.pending())
    const ap = s.pending()!
    assert.ok(ap.kind === 'approval' && ap.surface === 'computer' && /Click \(100, 200\)/.test(ap.summary))
    assert.equal(s.box.inputs.length, 0)
    await waitFor(() => s.card()?.steps[0]?.status === 'running') // the card follows within a quarter second
    s.ctx.approvals.resolve(ap.kind === 'approval' ? ap.approvalId : '', 'deny')
    await s.done()
    assert.equal(s.box.inputs.length, 0)
    assert.equal(s.card()!.status, 'denied')
    assert.equal(s.claude.calls.length, 3) // no second planner turn after a No
  } finally { await s.end() }
})

test('without Skip: Approve lets that one action through', async () => {
  const s = setup([RUN(), [text('click 7 8\n')], [text('done "ok"')], [text('YES')], [text('Done.')]], { skip: false })
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: '/screenagent click' })
    await waitFor(() => !!s.pending())
    const ap = s.pending()!
    s.ctx.approvals.resolve(ap.kind === 'approval' ? ap.approvalId : '', 'allow-once')
    await s.done()
    assert.deepEqual(s.box.inputs, [{ type: 'click', x: 7, y: 8 }])
    assert.equal(s.card()!.status, 'done')
  } finally { await s.end() }
})

test('the owner holding the screen: no screenshot is taken for the planner and the run says so', async () => {
  const s = setup([RUN(), [text('You have the screen.')]])
  try {
    controlFor(s.ctx).start(s.bot.id)
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: '/screenagent click' })
    await s.done()
    assert.equal(s.card()!.status, 'blocked')
    assert.equal(s.claude.calls.length, 2) // the Bot's two steps; the planner was never asked
    assert.equal(s.box.shots(), 0)
    assert.equal(s.box.inputs.length, 0)
  } finally { await s.end() }
})

test('the API: start, watch and stop with the tokens clients already hold; nothing without one', async () => {
  const s = setup([RUN(), [text('Stopped.')]])
  s.parkPlanner('hold shift\n')
  const token = ensureToken(s.root)
  const server = serve({ fetch: createApp(s.ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const call = (method: string, path: string, auth?: string, body?: unknown) => fetch(base + path, { method, headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })
  try {
    const start = { agentId: s.bot.id, task: 'hold shift for me' }
    assert.equal((await call('POST', '/api/screenagent/runs', undefined, start)).status, 401)
    assert.equal((await call('GET', '/api/screenagent/runs')).status, 401)
    // A paired device without the owner grant can watch, not start or stop.
    const dev = mintTestDevice(s.ctx, 'd1', 'Tablet', 'ios')
    assert.equal((await call('POST', '/api/screenagent/runs', dev.deviceToken, start)).status, 403)
    assert.equal((await call('POST', '/api/screenagent/runs', token, { agentId: 'nope', task: 'x' })).status, 404)
    assert.equal((await call('POST', '/api/screenagent/runs', token, { agentId: s.bot.id, task: '' })).status, 400)

    const res = await call('POST', '/api/screenagent/runs', token, start)
    assert.equal(res.status, 200)
    const { run } = (await res.json()) as { run: RunView }
    assert.equal(run.status, 'starting')
    assert.equal((await call('POST', '/api/screenagent/runs', token, start)).status, 409)
    await waitFor(() => s.box.inputs.some((a) => a.type === 'keydown'))
    const seen = (await (await call('GET', `/api/screenagent/runs/${run.id}`, dev.deviceToken)).json()) as { run: RunView }
    assert.deepEqual([seen.run.status, seen.run.steps.map((x) => x.label)], ['running', ['Hold shift']])
    assert.equal(((await (await call('GET', `/api/screenagent/runs?agentId=${s.bot.id}`, token)).json()) as { runs: RunView[] }).runs.length, 1)
    assert.equal((await call('POST', `/api/screenagent/runs/${run.id}/stop`, dev.deviceToken)).status, 403)
    assert.equal((await call('POST', '/api/screenagent/runs/nope/stop', token)).status, 404)

    const stop = await call('POST', `/api/screenagent/runs/${run.id}/stop`, token)
    assert.deepEqual([(stop.status), ((await stop.json()) as { stopped: boolean }).stopped], [200, true])
    await s.done()
    assert.equal(listRuns(s.ctx)[0]!.status, 'stopped')
    // Teardown: the key the run held is let go, the card is closed, and the Bot's turn went on to say so.
    // (The computer plugin lets go of keys at the end of the turn as well; a second keyup is harmless.)
    const types = s.box.inputs.map((a) => a.type)
    assert.ok(types[0] === 'keydown' && types.length >= 2 && types.slice(1).every((t) => t === 'keyup'), types.join())
    assert.equal(s.card()!.status, 'stopped')
    assert.match(JSON.stringify(s.claude.calls.at(-1)!.messages.at(-1)), /Stopped: Stopped\./)
    assert.equal(((await (await call('POST', `/api/screenagent/runs/${run.id}/stop`, token)).json()) as { stopped: boolean }).stopped, false)
  } finally { server.close(); await s.end() }
})

test('Stop before the Bot picked it up withdraws the run and its turn', async () => {
  const s = setup([RUN(), [text('never')]])
  const gate = holdFirstCall(s.claude)
  try {
    const run = await startOwnerRun(s.ctx, s.bot.id, 'click')
    await waitFor(() => gate.started())
    assert.equal(getRun(s.ctx, run.id)!.status, 'starting')
    assert.equal(stopRun(s.ctx, run.id), true)
    gate.release()
    await s.done()
    assert.equal(getRun(s.ctx, run.id)!.status, 'stopped')
    assert.equal(s.box.inputs.length, 0)
    assert.equal(s.card(), undefined)
  } finally { gate.release(); await s.end() }
})

test('Stop on the Bot, Stop all and the card\'s Stop button all end a run and let go of the mouse', async () => {
  for (const how of ['bot', 'all', 'card'] as const) {
    const s = setup([RUN(), [text('Stopped.')]])
    s.parkPlanner('hold mouse left\n')
    try {
      await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: '/screenagent drag it' })
      await waitFor(() => s.box.inputs.length === 1)
      if (how === 'bot') s.ctx.loop.interrupt(s.bot.id)
      else if (how === 'all') s.ctx.loop.interruptAll()
      else {
        const { runWidgetAction } = await import('../core/widgets.js')
        await runWidgetAction(s.ctx, s.entries().find((e) => e.body.kind === 'widget' && e.body.type === 'screenagent.run')!.entryId, 'stop', undefined, { kind: 'owner' })
      }
      await s.done()
      assert.equal(s.card()!.status, 'stopped', how)
      assert.deepEqual(s.box.inputs.map((a) => a.type), ['mousedown', 'mouseup'], how)
      assert.equal(activeRun(s.ctx, s.bot.id), undefined, how)
    } finally { await s.end() }
  }
})

test('Bot tool: a Bot calls screenagent_run on its own, with its own task', async () => {
  const s = setup([RUN('click the big button'), [text('click 640 400\n')], [text('done "clicked it"')], [text('YES')], [text('All done.')]])
  try {
    assert.ok(buildSnapshot(s.ctx, s.bot, { all: true }).defs.some((d) => d.name === 'screenagent_run'))
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: 'click the big button on your screen' })
    await s.done()
    assert.deepEqual(s.box.inputs, [{ type: 'click', x: 640, y: 400 }])
    assert.deepEqual([s.card()!.by, s.card()!.status, s.card()!.task], ['bot', 'done', 'click the big button'])
    assert.ok(!JSON.stringify(s.claude.calls[0]!.messages).includes('The owner started a screen agent run'))
  } finally { await s.end() }
})
