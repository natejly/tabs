import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proactivityOf } from '../../agents.js'
import { scheduleCheckin } from '../../feel.js'
import { FakeClaude, makeCtx, text } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import proactive, { onRoutine, postMorning, sweep, type Watch } from './index.js'

const watches = (ctx: ReturnType<typeof makeCtx>['ctx']) => ctx.store<Watch>('watches')

test('a long job registers a watch and the watch deletes itself when the job finishes', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const stop = proactive.start!(ctx)
  try {
    const main = ctx.agents.ensureMain()
    const { task } = ctx.tasks.start(main.id, 'shell', 'sleep 30', undefined, { watchPid: false })
    const w = watches(ctx).get(`job:${task.id}`)
    assert.equal(w?.end, 'finishes, fails, or the log stalls')
    assert.equal(w?.intervalMs, 10 * 60_000)
    assert.equal(w?.kind, 'job')
    const inbox = ctx.inbox.list().length
    sweep(ctx, Date.now() + w!.intervalMs + 1)
    sweep(ctx, Date.now() + w!.intervalMs * 3)
    assert.equal(ctx.inbox.list().length, inbox)
    ctx.tasks.finish(task.id, 'done', 'ok', false)
    assert.equal(watches(ctx).get(`job:${task.id}`), undefined)
    const check = scheduleCheckin(ctx, main.id, 'other', 'compile')
    assert.equal(watches(ctx).get(`routine:${check}`), undefined)
  } finally { stop(); cleanup() }
})

test('a routine watch pauses when the routine pauses and deletes when it is done', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const r = ctx.scheduler.create(main.id, { name: 'Watch: deploy', prompt: 'check', trigger: { kind: 'cron', cron: '0 * * * *' }, until: true })
    onRoutine(ctx, r)
    const w = watches(ctx).get(`routine:${r.id}`)
    assert.equal(w?.kind, 'wait')
    assert.match(w?.end ?? '', /reports done/)
    ctx.scheduler.update(r.id, { paused: true })
    onRoutine(ctx, ctx.scheduler.get(r.id)!)
    assert.equal(watches(ctx).get(`routine:${r.id}`)?.status, 'paused')
    const cur = ctx.scheduler.get(r.id)!
    ctx.scheduler.put({ ...cur, state: 'done', paused: true })
    onRoutine(ctx, ctx.scheduler.get(r.id)!)
    assert.equal(watches(ctx).get(`routine:${r.id}`), undefined)
  } finally { cleanup() }
})

test('remind me creates one routine; a fuzzy remind creates one too (act, then tell); a promise becomes one follow-up', async () => {
  const claude = new FakeClaude([[text('Noted.')], [text('Ok.')]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'remind me to call the bank at 3pm' })
    await ctx.loop.idle(main.id)
    const made = ctx.scheduler.list(main.id)
    assert.equal(made.length, 1)
    assert.equal(made[0]!.trigger.kind, 'once')
    assert.match(made[0]!.reminder ?? '', /call the bank/)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm2', text: 'maybe remind me at 9am to stretch' })
    await ctx.loop.idle(main.id)
    assert.equal(ctx.scheduler.list(main.id).length, 1) // A10: a fuzzy remind is an offer; nothing is created behind the owner's back
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: "I'll check back when the PR lands", messageId: 'm3', messageText: 'ship the PR' })
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: "I'll check back when the PR lands", messageId: 'm4', messageText: 'ship the PR' })
    const follow = ctx.scheduler.list(main.id).filter((r) => r.name.startsWith('Follow up:'))
    assert.equal(follow.length, 1)
    assert.equal(follow[0]!.trigger.kind, 'once')
    assert.equal(watches(ctx).get(`routine:${follow[0]!.id}`)?.kind, 'wait')
  } finally { cleanup() }
})

test('a finished repeated ask offers one routine and waits; filler is not reported', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const agent = ctx.agents.get(main.id)!
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: 'All set, merged.', messageId: 'm1', messageText: 'run the changelog again next time' })
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: 'All set, merged.', messageId: 'm2', messageText: 'fix the login bug' })
    const open = ctx.suggestions.list(main.id, 'open')
    assert.equal(open.length, 1)
    assert.equal(open[0]!.kind, 'routine')
    assert.equal(ctx.scheduler.list(main.id).some((r) => r.name.includes('changelog')), false)
    const r = ctx.scheduler.create(main.id, { name: 'Hourly', prompt: 'look', trigger: { kind: 'cron', cron: '0 * * * *' } })
    const c = { ctx, t: { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, routine: { id: r.id, runId: 'run1' } } as ToolCtx
    const quiet = await ctx.triggers.report(c, { message: 'Still working.', notify: false, done: false })
    assert.match(quiet, /not sent/)
    assert.equal(ctx.tx.page(agent.id).filter((e) => e.body.kind === 'routine_report').length, 0)
    await ctx.triggers.report(c, { message: 'The build failed.', notify: false, done: false })
    assert.equal(ctx.tx.page(agent.id).filter((e) => e.body.kind === 'routine_report').length, 1)
  } finally { cleanup() }
})

test('morning digest lists overnight, waiting, and today, and a quiet morning posts nothing', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    ctx.settings.put({ timezone: 'UTC' })
    const hour = (d: Date) => `${String(d.getUTCHours()).padStart(2, '0')}:00`
    const pin = (d: Date) => ctx.agents.update(main.id, { proactivity: { ...proactivityOf(ctx.agents.get(main.id)!), digestTime: hour(d) } })
    const quiet = new Date()
    pin(quiet)
    assert.equal(postMorning(ctx, quiet), false)
    assert.equal(ctx.inbox.list().length, 0)
    const { task } = ctx.tasks.start(main.id, 'build', 'build the app')
    ctx.tasks.finish(task.id, 'done', 'ok', false)
    ctx.inbox.publish({ id: 'q1', pluginId: 'core', agentId: main.id, kind: 'question', title: 'Which branch?', summary: 'pick', actionable: true, href: `chat/${main.id}` })
    ctx.scheduler.create(main.id, { name: 'Standup', prompt: 'p', trigger: { kind: 'once', at: Date.now() + 60_000 } })
    const now = new Date()
    pin(now)
    kvSetDay(ctx)
    assert.equal(postMorning(ctx, now), true)
    const dig = ctx.inbox.list().find((i) => i.id.startsWith('proactive:digest:'))
    assert.equal(dig?.kind, 'info')
    assert.match(dig?.summary ?? '', /Overnight:.*build the app/)
    assert.match(dig?.summary ?? '', /Waiting on you:.*Which branch/)
    assert.match(dig?.summary ?? '', /Today:.*Standup/)
    assert.equal(postMorning(ctx, now), false)
    assert.equal(ctx.inbox.list().filter((i) => i.id.startsWith('proactive:digest:')).length, 1)
  } finally { cleanup() }
})

function kvSetDay(ctx: ReturnType<typeof makeCtx>['ctx']): void {
  ctx.db.prepare('DELETE FROM settings WHERE key=?').run('proactive:digest')
}

test('statements and time-less reminders create no routine; a dated reminder creates a one-shot (A10/A11)', async () => {
  const msgs = ['remind me to call mom', 'remind me in 10 minutes', 'maybe check my inbox every day sometimes', 'We deploy daily and the build keeps breaking', 'tell me when you are done']
  const { ctx, cleanup } = makeCtx(new FakeClaude(Array.from({ length: 8 }, () => [text('ok')])))
  try {
    const main = ctx.agents.ensureMain()
    for (const [i, m] of msgs.entries()) {
      await ctx.loop.sendPrompt({ agentId: main.id, messageId: `n${i}`, text: m, initiator: 'user' })
      await ctx.loop.idle(main.id)
    }
    assert.equal(ctx.scheduler.list(main.id).length, 0)
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'y', text: 'remind me tomorrow at 9am to stretch', initiator: 'user' })
    await ctx.loop.idle(main.id)
    const made = ctx.scheduler.list(main.id)
    assert.equal(made.length, 1)
    assert.equal(made[0]!.trigger.kind, 'once')
    const h = new Date((made[0]!.trigger as { at: number }).at).toLocaleTimeString('en-GB', { timeZone: ctx.settings.timezone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    assert.equal(h, '09:00')
  } finally { cleanup() }
})

// A8: a promise in a tainted turn must not become an unattended once-routine, and `what` is restricted to a safe charset.
test('a promise in a tainted turn creates no routine; the same reply untainted still does, with a sanitized what', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const reply = "I'll update you once the `deploy` $(evil) lands"
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: reply, messageId: 'm1', messageText: 'read my email', sources: ['gmail'] })
    assert.equal(ctx.scheduler.list(main.id).length, 0)
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: reply, messageId: 'm2', messageText: 'read my email' })
    const made = ctx.scheduler.list(main.id)
    assert.equal(made.length, 1)
    assert.doesNotMatch(made[0]!.name, /[`$()]/)
  } finally { cleanup() }
})
