import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { Entry } from '@boathouse/protocol'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { buildSnapshot } from '../../snapshot.js'
import { FakeClaude, makeCtx, mintTestDevice, text, toolUse, waitFor } from '../../testutil.js'
import { useSandbox, type DisplayAction, type Sandbox } from '../computer/sandbox.js'
import { controlFor } from '../computer/control.js'
import { timing } from '../computer/tool.js'
import { startOwnerRun } from './routes.js'
import { activeRun, listRuns, settled, type RunView } from './runs.js'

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
  const main = m.ctx.agents.ensureMain()
  const bot = m.ctx.agents.update(main.id, { plugins: [...m.ctx.plugins.idsFor(main).filter((p) => p !== 'screenagent'), ...(o.on === false ? [] : ['screenagent'])], skipPermissions: o.skip !== false })!
  const entries = (): Entry[] => m.ctx.tx.page(bot.id)
  const card = (): RunView | undefined => { const e = entries().find((x) => x.body.kind === 'widget' && x.body.type === 'screenagent.run'); return e?.body.kind === 'widget' ? e.body.data as RunView : undefined }
  const tools = () => entries().map((e) => e.body).filter((b) => b.kind === 'tool_call')
  return { ...m, claude, box, bot, entries, card, tools }
}

test('off by default: a new Bot does not get it, its tool is not offered, and the owner entry refuses', () => {
  const s = setup([], { on: false })
  try {
    s.ctx.plugins.extraDefaults = []; s.ctx.plugins.defaultRule = undefined // the product defaults
    assert.ok(!s.ctx.plugins.defaultIds().includes('screenagent'))
    assert.ok(s.ctx.plugins.defaultIds().includes('computer'))
    assert.ok(!buildSnapshot(s.ctx, s.bot, { all: true }).defs.some((d) => d.name === 'screenagent_run'))
    assert.throws(() => startOwnerRun(s.ctx, s.bot.id, 'open the browser'), /The screen agent is off for/)
    assert.equal(s.entries().length, 0)
  } finally { s.cleanup() }
})

test('owner run: the planner\'s lines reach the Bot computer through the computer tool, the card follows, tool cards keep their thumbnail', async () => {
  const s = setup([[text('click 100 200\ntype "hello"\n')], [text('done "typed hello"')], [text('YES')]])
  try {
    const { view, done } = startOwnerRun(s.ctx, s.bot.id, 'type hello into the box')
    assert.equal(view.status, 'running')
    assert.equal(activeRun(s.ctx, s.bot.id)?.id, view.id)
    assert.throws(() => startOwnerRun(s.ctx, s.bot.id, 'again'), /already working/)
    const r = await done
    assert.deepEqual([r.status, r.summary, r.verified], ['done', 'typed hello', true])
    assert.deepEqual(s.box.inputs, [{ type: 'click', x: 100, y: 200 }, { type: 'type', text: 'hello' }])
    // The planner call: the Bot's model through the kernel client, the screenshot as an image, no tools.
    const req = s.claude.calls[0]!
    assert.equal(req.model, s.ctx.settings.modelFor(s.bot))
    assert.deepEqual(req.tools, [])
    assert.equal(req.source, 'user')
    assert.deepEqual((req.messages[0]!.content as { type: string }[]).map((b) => b.type), ['image', 'text'])
    // The card in the Bot's chat: final state, steps, a plain fallback for clients with no renderer, and the generic card for the phone.
    const e = s.entries().find((x) => x.body.kind === 'widget' && x.body.type === 'screenagent.run')!
    assert.ok(e.body.kind === 'widget')
    assert.equal(e.body.state, 'done')
    assert.deepEqual((e.body.data as RunView).steps.map((x) => [x.label, x.status]), [['Click (100, 200)', 'done'], ['Type "hello"', 'done']])
    assert.match(e.body.fallback, /Done: typed hello/)
    assert.equal(e.body.card?.chip, 'Done')
    assert.deepEqual(e.body.card?.actions, [])
    // Each action is an ordinary computer tool card, collapsed like any other, with the still of what it saw.
    const cards = s.tools()
    assert.deepEqual(cards.map((b) => b.kind === 'tool_call' && [b.name, b.status]), [['computer', 'done'], ['computer', 'done'], ['computer', 'done']])
    assert.ok(cards.every((b) => b.kind === 'tool_call' && b.thumb?.width === 320))
    assert.ok(s.ctx.audit.list().some((a) => a.kind === 'screenagent_run') && s.ctx.audit.list().some((a) => a.kind === 'computer_action'))
    assert.ok(!JSON.stringify(s.ctx.audit.list()).includes('hello')) // typed text never reaches the audit log
    assert.equal(activeRun(s.ctx, s.bot.id), undefined)
  } finally { await settled(s.ctx); s.cleanup() }
})

test('owner run without Skip: every action asks; Deny ends the run and nothing is typed', async () => {
  const s = setup([[text('click 100 200\n')]], { skip: false })
  try {
    const { done } = startOwnerRun(s.ctx, s.bot.id, 'click the button', { verify: false })
    const pending = () => s.entries().map((e) => e.body).find((b) => b.kind === 'approval' && b.status === 'pending')
    await waitFor(() => !!pending())
    const ap = pending()!
    assert.ok(ap.kind === 'approval' && ap.surface === 'computer' && /Click \(100, 200\)/.test(ap.summary))
    assert.equal(s.box.inputs.length, 0)
    assert.equal(s.card()!.steps[0]!.status, 'running')
    s.ctx.approvals.resolve(ap.kind === 'approval' ? ap.approvalId : '', 'deny')
    const r = await done
    assert.equal(r.status, 'denied')
    assert.equal(s.box.inputs.length, 0)
    assert.equal(s.card()!.status, 'denied')
  } finally { await settled(s.ctx); s.cleanup() }
})

test('owner run without Skip: Approve lets that one action through', async () => {
  const s = setup([[text('click 7 8\n')], [text('done "ok"')]], { skip: false })
  try {
    const { done } = startOwnerRun(s.ctx, s.bot.id, 'click', { verify: false })
    const pending = () => s.entries().map((e) => e.body).find((b) => b.kind === 'approval' && b.status === 'pending')
    await waitFor(() => !!pending())
    const ap = pending()!
    s.ctx.approvals.resolve(ap.kind === 'approval' ? ap.approvalId : '', 'allow-once')
    assert.equal((await done).status, 'done')
    assert.deepEqual(s.box.inputs, [{ type: 'click', x: 7, y: 8 }])
  } finally { await settled(s.ctx); s.cleanup() }
})

test('the owner holding the screen: no screenshot is taken for the planner and the run says so', async () => {
  const s = setup([[text('click 1 1\n')]])
  try {
    controlFor(s.ctx).start(s.bot.id)
    const r = await startOwnerRun(s.ctx, s.bot.id, 'click').done
    assert.equal(r.status, 'blocked')
    assert.equal(s.claude.calls.length, 0)
    assert.equal(s.box.shots(), 0)
    assert.equal(s.box.inputs.length, 0)
  } finally { await settled(s.ctx); s.cleanup() }
})

test('the API: start, watch and stop with the tokens clients already hold; nothing without one', async () => {
  let hold!: () => void
  const parked = new Promise<void>((r) => (hold = r))
  const s = setup([])
  // The planner holds shift, then keeps "thinking" until it is stopped.
  s.claude.stream = async (req, h) => {
    s.claude.calls.push(req)
    h.start('text'); h.delta('text', 'hold shift\n')
    await new Promise<void>((res, rej) => { req.signal?.addEventListener('abort', () => rej(new Error('aborted')), { once: true }); void parked.then(res) })
    return { content: [] } as never
  }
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
    assert.equal(run.status, 'running')
    assert.equal((await call('POST', '/api/screenagent/runs', token, start)).status, 409)
    await waitFor(() => s.box.inputs.some((a) => a.type === 'keydown'))
    const seen = (await (await call('GET', `/api/screenagent/runs/${run.id}`, dev.deviceToken)).json()) as { run: RunView }
    assert.deepEqual(seen.run.steps.map((x) => x.label), ['Hold shift'])
    assert.equal(((await (await call('GET', `/api/screenagent/runs?agentId=${s.bot.id}`, token)).json()) as { runs: RunView[] }).runs.length, 1)
    assert.equal((await call('POST', `/api/screenagent/runs/${run.id}/stop`, dev.deviceToken)).status, 403)
    assert.equal((await call('POST', '/api/screenagent/runs/nope/stop', token)).status, 404)

    const stop = await call('POST', `/api/screenagent/runs/${run.id}/stop`, token)
    assert.deepEqual([(stop.status), ((await stop.json()) as { stopped: boolean }).stopped], [200, true])
    await settled(s.ctx)
    assert.equal(listRuns(s.ctx)[0]!.status, 'stopped')
    // Teardown: the key the run held is let go, and the card is closed.
    assert.deepEqual(s.box.inputs.map((a) => a.type), ['keydown', 'keyup'])
    assert.equal(s.card()!.status, 'stopped')
    assert.equal(((await (await call('POST', `/api/screenagent/runs/${run.id}/stop`, token)).json()) as { stopped: boolean }).stopped, false)
  } finally { hold(); server.close(); await settled(s.ctx); s.cleanup() }
})

test('Stop on the Bot, Stop all and the card\'s Stop button all end a run', async () => {
  for (const how of ['bot', 'all', 'card'] as const) {
    const s = setup([])
    s.claude.stream = async (req, h) => {
      h.start('text'); h.delta('text', 'click 1 1\n')
      await new Promise<void>((_res, rej) => req.signal?.addEventListener('abort', () => rej(new Error('aborted')), { once: true }))
      return { content: [] } as never
    }
    try {
      const { done } = startOwnerRun(s.ctx, s.bot.id, 'click', { verify: false })
      await waitFor(() => s.box.inputs.length === 1)
      if (how === 'bot') s.ctx.loop.interrupt(s.bot.id)
      else if (how === 'all') s.ctx.loop.interruptAll()
      else {
        const { runWidgetAction } = await import('../core/widgets.js')
        await runWidgetAction(s.ctx, s.entries().find((e) => e.body.kind === 'widget' && e.body.type === 'screenagent.run')!.entryId, 'stop', undefined, { kind: 'owner' })
      }
      assert.equal((await done).status, 'stopped', how)
      assert.equal(s.card()!.status, 'stopped', how)
    } finally { await settled(s.ctx); s.cleanup() }
  }
})

test('Bot tool: screenagent_run drives the Bot\'s own computer inside its turn and reports back', async () => {
  const s = setup([
    [toolUse('t1', 'screenagent_run', { task: 'click the big button' })],
    [text('click 640 400\n')], // planner, turn 1
    [text('done "clicked it"')], // planner, turn 2
    [text('YES')], // the done check
    [text('All done.')],
  ])
  try {
    assert.ok(buildSnapshot(s.ctx, s.bot, { all: true }).defs.some((d) => d.name === 'screenagent_run'))
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: 'click the big button on your screen' })
    await s.ctx.loop.idle(s.bot.id)
    assert.deepEqual(s.box.inputs, [{ type: 'click', x: 640, y: 400 }])
    const cards = s.tools()
    const run = cards.find((b) => b.kind === 'tool_call' && b.name === 'screenagent_run')!
    assert.ok(run.kind === 'tool_call' && run.status === 'done' && /^Done: clicked it\n\(2 turns, 1 action\)/.test(run.output ?? ''), JSON.stringify(run))
    assert.deepEqual(cards.filter((b) => b.kind === 'tool_call' && b.name === 'computer').map((b) => b.kind === 'tool_call' && b.status), ['done', 'done'])
    assert.equal(s.card()!.by, 'bot')
    assert.equal(s.card()!.status, 'done')
    // The Bot's model got the report as the tool result, and the turn counts as having read the screen.
    const result = JSON.stringify(s.claude.calls.at(-1)!.messages.at(-1))
    assert.match(result, /Done: clicked it/)
  } finally { await settled(s.ctx); s.cleanup() }
})

test('Bot tool without Skip: the click inside the run raises the Bot\'s usual approval card', async () => {
  const s = setup([[toolUse('t1', 'screenagent_run', { task: 'click' })], [text('click 5 5\n')], [text('I could not finish.')]], { skip: false })
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: 'go' })
    const pending = () => s.entries().map((e) => e.body).find((b) => b.kind === 'approval' && b.status === 'pending')
    await waitFor(() => !!pending())
    const ap = pending()!
    assert.ok(ap.kind === 'approval' && ap.surface === 'computer')
    assert.equal(s.box.inputs.length, 0)
    s.ctx.approvals.resolve(ap.kind === 'approval' ? ap.approvalId : '', 'deny')
    await s.ctx.loop.idle(s.bot.id)
    assert.equal(s.box.inputs.length, 0)
    assert.equal(s.card()!.status, 'denied')
  } finally { await settled(s.ctx); s.cleanup() }
})
