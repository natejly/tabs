// Opt-in live run on a real Bot computer (Apple's `container` CLI on a Mac, with the display image built):
//   BOATHOUSE_LIVE_SCREENAGENT=1 [BOATHOUSE_BOX_IMAGE=boathouse-box-display:4] node --import tsx --test src/plugins/screenagent/live.apple.test.ts
// The first case scripts the planner, so it spends nothing: it proves the loop sees the real screen and its input lands in the container.
// BOATHOUSE_LIVE_SCREENAGENT_MODEL=1 adds a case where the owner's signed-in Claude plans one simple typed task (it spends plan usage).
// Each case makes its own Bot and removes that Bot's container and volumes at the end.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ClaudeClient } from '../../claude.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { createCliClient } from '../claude-plan/client.js'
import { defaultBin } from '../claude-plan/status.js'
import { appleBackend, containerInstalled, wrapBackend } from '../computer/backend.js'
import { boxName, containerCli, createDockerBox } from '../computer/docker.js'
import { createDockerDisplay } from '../computer/docker-display.js'
import { getRun, listRuns, settled, stopRuns } from './runs.js'

const IMAGE = process.env.BOATHOUSE_BOX_IMAGE ?? 'boathouse-box-display:4'
const LIVE = process.env.BOATHOUSE_LIVE_SCREENAGENT === '1' && process.platform === 'darwin' && containerInstalled()
const MODEL = process.env.BOATHOUSE_LIVE_SCREENAGENT_MODEL === '1'
const skip = (on: boolean, why: string) => (on ? false : why)

/** A real Apple-container Bot computer with its screen, wired as the computer plugin wires it. */
function realBox() {
  const box = createDockerBox(IMAGE, { backend: appleBackend })
  const display = createDockerDisplay({ box, run: wrapBackend(appleBackend, containerCli), name: boxName, image: IMAGE, bin: appleBackend.bin })
  return Object.assign(box, { display, pipe: display.openPipe })
}

/** The Bot's own turn is scripted (it only has to call screenagent_run); `planner` answers the model calls that carry no tools. */
function rig(planner: ClaudeClient['stream']) {
  const turn = new FakeClaude([[toolUse('t1', 'screenagent_run', { task: 'as typed' })], [text('Finished.')]])
  const frames: string[] = []
  const client = { stream: (req, h) => {
    if (req.tools.length) return turn.stream(req, h)
    for (const b of (req.messages[0]!.content as { type: string; source?: { data: string } }[])) if (b.type === 'image' && b.source) frames.push(b.source.data)
    return planner(req, h)
  }, review: (r) => turn.review(r) } as ClaudeClient
  const box = realBox()
  const m = makeCtx(client, box)
  m.ctx.settings.put({ plugins: { screenagent: { enabled: true } } }, 'owner')
  const made = m.ctx.agents.create({ name: 'Screen agent live' })
  const bot = m.ctx.agents.update(made.id, { plugins: [...new Set([...m.ctx.plugins.idsFor(made), 'computer', 'screenagent'])], skipPermissions: true })!
  const list = async (): Promise<string> => (await containerCli(['list', '--all'])).stdout
  const end = async (): Promise<void> => {
    m.ctx.loop.interrupt(bot.id); stopRuns(m.ctx); await settled(m.ctx)
    await m.ctx.loop.idle(bot.id)
    await new Promise((r) => setTimeout(r, 500)) // end-of-turn hooks (the computer plugin lets go of keys) finish before the box goes
    await box.reset(bot.id).catch(() => undefined) // the container and its volumes
    assert.ok(!(await list()).includes(boxName(bot.id)), 'the Bot computer is gone')
    m.cleanup()
  }
  return { ...m, bot, box, frames, list, end }
}

test('live: a typed command drives a real Apple-container Bot computer (scripted planner); Stop and teardown leave nothing behind', { skip: skip(LIVE, 'set BOATHOUSE_LIVE_SCREENAGENT=1 on a Mac with Apple containers'), timeout: 600_000 }, async () => {
  const plan = new FakeClaude([[text('move 400 300\nwait 300\n')], [text('done "the pointer is at 400 300"')], [text('YES')]])
  const s = rig((req, h) => plan.stream(req, h))
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: '/screenagent move the pointer to 400 300' })
    await waitFor(() => listRuns(s.ctx).some((r) => r.status !== 'starting' && r.status !== 'running'), 420_000) // the first start boots the VM and the desktop
    await s.ctx.loop.idle(s.bot.id)
    const run = listRuns(s.ctx)[0]!
    assert.deepEqual([run.status, run.task, run.by], ['done', 'move the pointer to 400 300', 'owner'], JSON.stringify(run))
    // Perception: the planner was handed a real JPEG of the container's 1280x800 screen.
    assert.ok(s.frames.length >= 2 && s.frames.every((f) => f.startsWith('/9j/') && f.length > 2000), `frames: ${s.frames.map((f) => f.length).join()}`)
    // Action: the pointer inside the container is where the command put it.
    const where = (await s.box.exec(s.bot.id, 'DISPLAY=:1 xdotool getmouselocation --shell', { timeoutSec: 15 })).output
    assert.match(where, /X=400\s+Y=300/)
    assert.ok((await s.list()).includes(boxName(s.bot.id)), 'it ran in this Bot\'s own container')

    // Stop: a second run that holds a key and then stalls is stopped, and the key is let go inside the container.
    const stall: ClaudeClient['stream'] = async (req, h) => {
      h.start('text'); h.delta('text', 'hold shift\n')
      await new Promise<void>((_r, rej) => req.signal?.addEventListener('abort', () => rej(new Error('aborted')), { once: true }))
      return { content: [] } as never
    }
    const second = new FakeClaude([[toolUse('t2', 'screenagent_run', { task: 'hold' })], [text('Stopped.')]])
    const c = s.ctx.claude as ClaudeClient
    c.stream = (req, h) => (req.tools.length ? second.stream(req, h) : stall(req, h))
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm2', text: '/screenagent hold shift' })
    await waitFor(() => listRuns(s.ctx).some((r) => r.status === 'running' && r.steps.some((x) => x.label === 'Hold shift' && x.status === 'done')), 120_000)
    const live = listRuns(s.ctx).find((r) => r.status === 'running')!
    stopRuns(s.ctx)
    await s.ctx.loop.idle(s.bot.id)
    assert.equal(getRun(s.ctx, live.id)!.status, 'stopped')
  } finally { await s.end() }
})

test('live: the owner\'s Claude plans one simple typed task on a real Bot computer', { skip: skip(LIVE && MODEL, 'set BOATHOUSE_LIVE_SCREENAGENT=1 and BOATHOUSE_LIVE_SCREENAGENT_MODEL=1 (spends plan usage)'), timeout: 900_000 }, async () => {
  const raw = createCliClient({ enabled: () => true, prewarmOn: () => false, bin: () => defaultBin(), onAuth: () => {} })
  const s = rig((req, h) => raw.stream(req, h))
  try {
    if (process.env.BOATHOUSE_LIVE_SCREENAGENT_MODEL_ID) s.ctx.agents.update(s.bot.id, { model: process.env.BOATHOUSE_LIVE_SCREENAGENT_MODEL_ID })
    const task = 'Open example.com in the web browser.'
    await s.ctx.loop.sendPrompt({ agentId: s.bot.id, messageId: 'm1', text: `/screenagent ${task}` })
    // Progress on the console, so a slow or stuck step is visible while it runs (step labels only: typed text is shortened in them).
    const t0 = Date.now()
    let shown = ''
    // Nobody is at this test's screen, so it answers the Bot's approval cards as the owner would (Enter in the address bar counts as a possible send and asks even with Skip on).
    const approved: string[] = []
    const tick = setInterval(() => {
      for (const p of s.ctx.approvals.pending()) if (p.agentId === s.bot.id && s.ctx.approvals.resolve(p.approvalId, 'allow-once')) approved.push(p.summary)
      const r = listRuns(s.ctx)[0]
      const line = r ? `${r.status} turn ${r.turns}: ${r.steps.map((x) => `${x.label} [${x.status}]`).join(' | ')}` : 'no run yet'
      if (line !== shown) { shown = line; console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${line}`) }
    }, 500)
    try { await waitFor(() => listRuns(s.ctx).some((r) => r.status !== 'starting' && r.status !== 'running'), 780_000) } finally { clearInterval(tick) }
    await s.ctx.loop.idle(s.bot.id)
    const run = listRuns(s.ctx)[0]!
    console.log(`approved for the owner: ${approved.join(' | ') || 'nothing'}`)
    console.log(`planner model: ${s.ctx.settings.modelFor(s.ctx.agents.get(s.bot.id)!)}`)
    console.log(`live run: ${run.status} in ${run.turns} turns, ${run.actions} actions, ${Math.round(((run.endedAt ?? Date.now()) - run.startedAt) / 1000)} s; steps: ${run.steps.map((x) => `${x.label} [${x.status}]`).join(' | ')}`)
    const title = (await s.box.exec(s.bot.id, 'DISPLAY=:1 xdotool search --onlyvisible --name "Example Domain" getwindowname 2>/dev/null | head -1', { timeoutSec: 15 })).output
    assert.equal(run.status, 'done', JSON.stringify(run))
    assert.match(title, /Example Domain/)
  } finally { await s.end(); raw.stopAll() } // the plan client keeps its `claude` process for the next call: end it, or this test never exits
})
