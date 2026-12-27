import assert from 'node:assert/strict'
import { test } from 'node:test'
import { proactivityOf } from '../../agents.js'
import { scheduleCheckin } from '../../feel.js'
import type { Block } from '../../claude.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { ToolCtx } from '../../tools/types.js'
import proactive, { onRoutine, sweep, type Watch } from './index.js'

type C = ReturnType<typeof makeCtx>['ctx']
const watches = (ctx: C) => ctx.store<Watch>('watches')
/** The product default, "Act on its own": the suite's own default asks for a routine. */
const acts = (ctx: C) => ctx.settings.put({ autonomy: 'high', autonomyOverride: false }, 'owner')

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
    acts(ctx)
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
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: 'All set, merged.', messageId: 'm1', messageText: 'run the changelog regularly' })
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: 'All set, merged.', messageId: 'm2', messageText: 'fix the login bug' })
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: 'All set, merged.', messageId: 'm3', messageText: 'write a file again' }) // a redo is not a schedule
    proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text: 'All set, merged.', messageId: 'm4', messageText: 'do the same next time' })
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
    acts(ctx)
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

test('a dated promise is scheduled for that day, once, and not when the Bot already scheduled it', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    acts(ctx)
    const main = ctx.agents.ensureMain()
    const say = (text: string, tools?: string[]) => proactive.turnDone!(ctx, { agentId: main.id, source: 'user', text, messageId: 'm1', messageText: 'any news on the visa?', ...(tools ? { tools } : {}) })
    say("I'll check back tomorrow at 3pm.", ['routine_create'])
    assert.equal(ctx.scheduler.list(main.id).length, 0)
    say("I'll check back tomorrow at 3pm.")
    say("Yep, I'll remind you tomorrow at 3pm.") // restating it
    say("I'll check back in 5 days.") // a second promise is its own follow-up
    const made = ctx.scheduler.list(main.id)
    assert.equal(made.length, 2)
    const first = made.map((r) => (r.trigger.kind === 'once' ? r.trigger.at : 0)).sort((a, b) => a - b)[0]!
    assert.ok(first - Date.now() > 9 * 3_600_000)
    assert.match(made.map((r) => r.prompt).join('\n'), /check back tomorrow at 3pm/)
  } finally { cleanup() }
})

const PROMISE = "I'll check back tomorrow at 9am and read the harbor page out."
const say = (ctx: C, id: string, text: string) => proactive.turnDone!(ctx, { agentId: id, source: 'user', text, messageId: 'm1', messageText: 'any news on the harbor?' })
const cards = (ctx: C, id: string) => ctx.suggestions.list(id, 'open')

test('a promise is scheduled at once only where the Bot may create routines without asking', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const bot = (o: Parameters<typeof ctx.agents.create>[0]) => ctx.agents.create(o).id
    const tomorrow9 = new Intl.DateTimeFormat('en-GB', { timeZone: ctx.settings.timezone(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    for (const [level, direct] of [['high', true], ['balanced', false], ['careful', false], [undefined, false]] as const) { // undefined: the general level, Ask first
      const id = bot({ name: `At ${level}` })
      if (level) ctx.agents.update(id, { autonomy: level })
      say(ctx, id, PROMISE)
      assert.deepEqual([ctx.scheduler.list(id).length, cards(ctx, id).length], direct ? [1, 0] : [0, 1], `${level}`)
      if (direct) continue
      const p = cards(ctx, id)[0]!.payload
      assert.ok(p.kind === 'routine' && p.at! > Date.now())
      assert.equal(tomorrow9.format(p.at), '09:00')
      assert.match(p.prompt, /You told the owner: "I'll check back tomorrow at 9am/)
      assert.match(cards(ctx, id)[0]!.title, /\(once, .*9:00\sAM\)$/)
      assert.match(ctx.suggestions.pendingNotices(id).join(), /Not scheduled yet: /) // so it does not go on saying it is
    }
    // one surface held on a Bot that otherwise acts
    const held = bot({ name: 'Held', approvalModes: { automation_write: 'needs-approval' } })
    ctx.agents.update(held, { autonomy: 'high' })
    say(ctx, held, PROMISE)
    assert.deepEqual([ctx.scheduler.list(held).length, cards(ctx, held).length], [0, 1])
  } finally { cleanup() }
})

test('Ask first: one card per promise, and nothing is scheduled until the owner accepts it', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Asks' }).id
    say(ctx, id, PROMISE)
    say(ctx, id, PROMISE)
    assert.equal(cards(ctx, id).length, 1)
    assert.match(ctx.suggestions.takeNotices(id)[1]!, /^Not scheduled yet: .*already has a card.*9:00\sAM/)
    const card = cards(ctx, id)[0]!
    ctx.suggestions.dismiss(card.id)
    say(ctx, id, PROMISE)
    assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, 0], 'a no is not asked again')
    assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled: .*dismissed/)

    const other = ctx.agents.create({ name: 'Asks too' }).id
    say(ctx, other, PROMISE)
    const s = cards(ctx, other)[0]!, at = (s.payload as { at: number }).at
    await ctx.suggestions.accept(s.id)
    await waitFor(() => ctx.tx.page(other).some((e) => e.body.kind === 'approval' && e.body.status === 'pending')) // the same card routine_create raises
    assert.equal(ctx.scheduler.list(other).length, 0)
    const ask = ctx.tx.page(other).flatMap((e) => (e.body.kind === 'approval' ? [e.body] : []))[0]!
    assert.equal(ctx.approvals.resolve(ask.approvalId, 'allow-once'), true)
    await waitFor(() => ctx.scheduler.list(other).length === 1)
    assert.deepEqual(ctx.scheduler.list(other)[0]!.trigger, { kind: 'once', at })
    say(ctx, other, PROMISE)
    assert.deepEqual([ctx.suggestions.list(other).length, ctx.scheduler.list(other).length], [1, 1], 'already scheduled')
  } finally { cleanup() }
})

test('a card for one set time: refused once the time has passed, and then it does not use up the open limit', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const now = Date.now
  try {
    const agent = ctx.agents.create({ name: 'Late' })
    const t = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
    const mk = (name: string, at: number) => ctx.suggestions.create(t, turn, { kind: 'routine', name, prompt: `do ${name}`, cron: '', at }, 'why')
    assert.throws(() => mk('Past', Date.now() - 1), /must be in the future/)
    const a = mk('One', Date.now() + 60_000)
    mk('Two', Date.now() + 60_000)
    assert.throws(() => mk('Three', Date.now() + 60_000), /open suggestions/)
    Date.now = () => now() + 120_000
    await assert.rejects(ctx.suggestions.accept(a.id), /That time has passed/)
    assert.equal(ctx.suggestions.get(a.id)!.status, 'open')
    assert.equal(ctx.scheduler.list(agent.id).length, 0)
    mk('Three', Date.now() + 60_000)
  } finally { Date.now = now; cleanup() }
})

test('Ask first: a promise with no time keeps its card while it is good, and gets a new one once its time has passed', async () => {
  const now = Date.now
  for (const [reply, later] of [["I'll check back.", 24], ["I'll tell you once the build lands.", 24 * 7]] as const) { // later: hours until the Bot says it again
    const { ctx, cleanup } = makeCtx(new FakeClaude([[text(reply)], [text(reply)], [text(reply)]]))
    try {
      ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
      const id = ctx.agents.create({ name: 'Asks' }).id
      const ask = async (messageId: string) => { await ctx.loop.sendPrompt({ agentId: id, messageId, text: 'any news on the harbor?' }); await ctx.loop.idle(id) }
      await ask('m1')
      const first = cards(ctx, id)[0]!
      Date.now = () => now() + 10 * 60_000
      await ask('m2')
      assert.deepEqual(cards(ctx, id).map((s) => s.id), [first.id], `${reply}: its card is still good`)
      Date.now = () => now() + later * 3_600_000
      await ask('m3')
      const open = cards(ctx, id)
      assert.equal(open.length, 1, `${reply}: a new card, and the late one is out of the way`)
      assert.notEqual(open[0]!.id, first.id)
      assert.ok(open[0]!.payload.kind === 'routine' && open[0]!.payload.at! > Date.now(), reply)
      assert.equal(ctx.suggestions.get(first.id)!.status, 'dismissed')
      assert.equal(ctx.scheduler.list(id).length, 0)
      await ctx.suggestions.accept(open[0]!.id) // not "That time has passed"
    } finally { Date.now = now; cleanup() }
  }
})

test('Ask first: a promise still gets its card behind two ignored suggestions, and the Bot is told when none could be made', () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const agent = ctx.agents.create({ name: 'Asks' }), id = agent.id
    const t = { agent, tAgentId: id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }, turn = { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }
    const suggest = (name: string) => ctx.suggestions.create(t, turn, { kind: 'agent', name, instructions: 'x' }, 'why')
    const timed = () => cards(ctx, id).filter((s) => s.payload.kind === 'routine').map((s) => s.payload.kind === 'routine' && s.payload.name)
    suggest('One'); suggest('Two')
    say(ctx, id, "I'll remind you tomorrow at 9am to call the bank.")
    assert.deepEqual(timed(), ["Follow up: I'll remind you tomorrow at 9am to call the bank"])
    assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled yet: .*The owner has a card/)
    assert.throws(() => suggest('Three'), /already have 2 open/) // the limit for the rest is what it was

    say(ctx, id, "I'll remind you tomorrow at 10am to call the school.")
    say(ctx, id, "I'll remind you tomorrow at 11am to call the office.") // a third promise nobody has answered
    assert.equal(timed().length, 2)
    const told = ctx.suggestions.takeNotices(id)
    assert.match(told[1]!, /^Not scheduled: I'll remind you tomorrow at 11am to call the office\. No card was made/)
    assert.equal(ctx.scheduler.list(id).length, 0)

    ctx.suggestions.dismiss(cards(ctx, id).find((s) => s.payload.kind === 'routine')!.id)
    say(ctx, id, "I'll remind you tomorrow at 9am to call the bank.") // a no is not asked again, but the Bot may not go on promising it
    assert.equal(timed().length, 1)
    assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled: .*dismissed/)
  } finally { cleanup() }
})

type Turn = [owner: string, bot: string, tool?: (ctx: C, id: string) => Block]
/** The real chat loop: what the owner wrote, the tool the Bot ran (the owner says yes) and what it said, `mins` apart, from a Sunday noon so that every day name is ahead. */
async function chat(level: 'high' | 'careful' | 'balanced', turns: Turn[], check: (ctx: C, id: string, told: string[]) => void | Promise<void>, mins = 3, before?: (ctx: C, id: string) => void) {
  const now = Date.now, start = now(), day = new Date(start), noon = new Date(day.getFullYear(), day.getMonth(), day.getDate() - day.getDay() + 7, 12).getTime()
  const clock = (late: number) => { Date.now = () => noon + now() - start + late * 60_000 }
  clock(0)
  let id = ''
  const { ctx, cleanup } = makeCtx(new FakeClaude(turns.flatMap(([, bot, tool]) => [...(tool ? [() => [tool(ctx, id)]] : []), [text(bot)]])))
  const yes = setInterval(() => { for (const p of ctx.approvals.pending()) ctx.approvals.resolve(p.approvalId, 'allow-once') }, 10)
  try {
    ctx.settings.put({ autonomy: level, autonomyOverride: false }, 'owner')
    id = ctx.agents.create({ name: 'Bot' }).id
    before?.(ctx, id)
    let told: string[] = []
    for (const [i, [owner]] of turns.entries()) {
      ctx.suggestions.takeNotices(id) // only the last turn's count
      clock(i * mins)
      await ctx.loop.sendPrompt({ agentId: id, messageId: `m${i}`, text: owner })
      await ctx.loop.idle(id)
      told = ctx.suggestions.pendingNotices(id)
    }
    await check(ctx, id, told)
  } finally { clearInterval(yes); Date.now = now; cleanup() }
}
const DENTIST = 'Remind me tomorrow at 9am to call the dentist'

// Each of these was once taken for the reminder that was already set, so the owner read a promise that nothing would keep.
const LOST: [set: string, owner: string, bot: string][] = [
  [DENTIST, 'the afternoon is better', "Sure. I'll remind you tomorrow at 3 p.m. to call the dentist."],
  [DENTIST, 'and the rent', "Sure! I'll remind you tomorrow at 9am to call the dentist. I'll also remind you to pay the rent."],
  [DENTIST, 'and the bank', "Sure. I'll remind you tomorrow at 9am to call U.S. Bank."],
  [DENTIST, 'my passport closes tomorrow', "Good to know. I'll remind you tomorrow at 9am."],
  ['Remind me tomorrow at 9am to pay the rent', 'make it January 5', "Sure. I'll remind you on January 5 at 9am to pay the rent."],
  ['Remind me tomorrow at 9am to pay the March 3 invoice', 'the other one too', "Right. I'll remind you tomorrow at 9am to pay the March 5 invoice."],
  ['Remind me on Monday at 9am to water the plants', 'wednesday and friday too', "Sure. I'll remind you Monday, Wednesday and Friday at 9am to water the plants."],
  ['Remind me in 2 hours to take the bread out', 'the parking runs out then', "I'll remind you in 2 hours."],
]
test('Ask first and Auto: a promise is never taken for a reminder that is already set', async () => {
  for (const level of ['careful', 'balanced'] as const) for (const [set, owner, bot] of LOST) {
    await chat(level, [[set, 'Ok.'], [owner, bot]], (ctx, id, told) => {
      const why = `${level}: ${bot}`, made = cards(ctx, id)
      assert.equal(ctx.scheduler.list(id).length, 1, `${why}: only the owner's own is set`)
      assert.equal(made.length, 1, why)
      assert.ok(made[0]!.payload.kind === 'routine' && made[0]!.payload.prompt.includes(`"${bot}"`), `${why}: the card has all of it`)
      assert.match(told.join(), /^Not scheduled yet: /, why)
    })
  }
})

test('Ask first: a card for a time that is taken says what is already set, to the owner and the Bot', async () => {
  // A polite repeat gets a card too: whether it is one is the owner's to say.
  await chat('careful', [[DENTIST, 'Ok.'], ['thanks!', "You're welcome! I'll remind you tomorrow at 9am."]], (ctx, id, told) => {
    const name = ctx.scheduler.list(id)[0]!.name
    assert.ok(cards(ctx, id)[0]!.reason.includes(`Already set for this time: "${name}". Add this only if it is something else.`), cards(ctx, id)[0]!.reason)
    assert.ok(told.join().includes(`Already set for that time, and it stays: "${name}".`), told.join())
  })
  await chat('careful', [[DENTIST, 'Ok.'], ['and the rent', "I'll remind you on Friday at 9am to pay the rent."]], (ctx, id, told) => assert.doesNotMatch(cards(ctx, id)[0]!.reason + told.join(), /[Aa]lready set/))
})

test('the same promise for another time is a new follow-up: scheduled where the Bot acts on its own, a card where it asks', async () => {
  const DEPLOY: [string, string][] = [['how is the deploy?', "It is running now. I'll check back in 1 hour on the deploy."], ['it broke, look at the log', "A bad config stopped it, so I fixed that and started it again. I'll check back in 1 hour on the deploy."]]
  const MOVED: [string, string][] = [['the rent is due soon', "Tomorrow at 9am I'll remind you to pay the rent."], ['wednesday is better', "Sure. Wednesday at 9am I'll remind you to pay the rent."]]
  for (const turns of [DEPLOY, MOVED]) for (const level of ['high', 'careful', 'balanced'] as const) {
    await chat(level, turns, (ctx, id) => {
      const at = level === 'high' ? ctx.scheduler.list(id).map((r) => (r.trigger.kind === 'once' ? r.trigger.at : 0)) : cards(ctx, id).map((s) => (s.payload.kind === 'routine' ? s.payload.at! : 0))
      assert.equal(new Set(at).size, 2, `${level}: ${turns[1]![1]}`)
      assert.equal(ctx.scheduler.list(id).length, level === 'high' ? 2 : 0)
    }, 40)
  }
})

test('two promises that share a minute, or a long opening, are two cards, and both can be accepted', async () => {
  const OPENING = 'Done, I added that to your list for the coming week and the one after it as well, and '
  const both = [`${OPENING}I'll remind you tomorrow at 9am to send Ann the signed lease so that the landlord can file it before the office closes.`, `${OPENING}I'll remind you tomorrow at 9am to send Ann the signed lease so that the landlord can file it before the holidays.`]
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Asks' }).id
    for (const line of both) say(ctx, id, line)
    const made = cards(ctx, id)
    assert.equal(made.length, 2)
    for (const [i, s] of made.entries()) {
      assert.match(s.title, /Follow up: I'll remind you tomorrow at 9am to send Ann/) // not the opening
      await ctx.suggestions.accept(s.id)
      const ask = () => ctx.tx.page(id).flatMap((e) => (e.body.kind === 'approval' && e.body.status === 'pending' ? [e.body] : []))[0]
      await waitFor(() => !!ask())
      ctx.approvals.resolve(ask()!.approvalId, 'allow-once')
      await waitFor(() => ctx.scheduler.list(id).length === i + 1)
    }
    const all = ctx.suggestions.list(id).length
    for (const line of both) say(ctx, id, line)
    assert.deepEqual([ctx.suggestions.list(id).length, ctx.scheduler.list(id).length], [all, 2], 'said again word for word: both are set')
  } finally { cleanup() }
})

test('Ask first: the Bot hears when a card was accepted but nothing is set', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Asks' }).id
    say(ctx, id, PROMISE)
    await ctx.suggestions.accept(cards(ctx, id)[0]!.id)
    await waitFor(() => ctx.tx.page(id).some((e) => e.body.kind === 'approval' && e.body.status === 'pending'))
    const ask = ctx.tx.page(id).flatMap((e) => (e.body.kind === 'approval' ? [e.body] : []))[0]!
    ctx.approvals.resolve(ask.approvalId, 'deny')
    await waitFor(() => ctx.suggestions.pendingNotices(id).some((n) => /was not created/.test(n)))
    ctx.suggestions.takeNotices(id)
    say(ctx, id, PROMISE)
    assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, 0])
    assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled: .*The owner accepted a card for it, but nothing is set/)
  } finally { cleanup() }
})

/** `days` from now at that hour, on the owner's clock. */
const on = (days: number, hour: number) => { const n = new Date(Date.now()); return new Date(n.getFullYear(), n.getMonth(), n.getDate() + days, hour).getTime() }
const CALL = "I'll remind you tomorrow at 9am to call the dentist."
/** Ask first, one Bot, and the line it said with its card. */
async function asks(line: string, run: (ctx: C, id: string, card: ReturnType<typeof cards>[number]) => void | Promise<void>) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Asks' }).id
    say(ctx, id, line)
    await run(ctx, id, cards(ctx, id)[0]!)
  } finally { cleanup() }
}
/** Add routine, and yes to its approval. */
async function add(ctx: C, id: string, card: { id: string }) {
  const had = ctx.scheduler.list(id).length
  await ctx.suggestions.accept(card.id)
  await waitFor(() => ctx.approvals.pending().length > 0)
  ctx.approvals.resolve(ctx.approvals.pending()[0]!.approvalId, 'allow-once')
  await waitFor(() => ctx.scheduler.list(id).length > had && !!ctx.suggestions.get(card.id)!.result?.routineId)
  return ctx.scheduler.list(id).at(-1)!
}
const DENIES = /not scheduled|nothing is set|not say it is set/i

test('Ask first: a follow-up the owner changed is never called not set', async () => {
  // Edit first: the dialog makes the routine and dismisses the card.
  for (const how of ['more words', 'a reminder', 'every day'] as const) await asks(CALL, (ctx, id, card) => {
    const p = card.payload as { name: string; prompt: string; at: number }
    ctx.scheduler.create(id, {
      name: p.name, prompt: how === 'a reminder' ? 'Reminder' : `${p.prompt} The number is 555 0100.`, ...(how === 'a reminder' ? { reminder: 'Call the dentist, 555 0100.' } : {}),
      trigger: how === 'every day' ? { kind: 'cron', cron: '0 9 * * *' } : { kind: 'once', at: p.at },
    }, { principal: 'owner' })
    ctx.suggestions.dismiss(card.id)
    ctx.suggestions.takeNotices(id)
    say(ctx, id, CALL)
    const told = ctx.suggestions.takeNotices(id).join()
    assert.doesNotMatch(told, DENIES, how)
    assert.ok(told.includes(`Already set for that time, and it stays: "${p.name}".`), `${how}: ${told}`)
    assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, 1], how)
  })
  // Added, then edited: it is still the routine that card made.
  await asks(CALL, async (ctx, id, card) => {
    const r = await add(ctx, id, card)
    ctx.scheduler.update(r.id, { prompt: 'Tell me to call the dentist, 555 0100.' }, { principal: 'owner' })
    ctx.suggestions.takeNotices(id)
    say(ctx, id, CALL)
    assert.deepEqual([ctx.suggestions.takeNotices(id), cards(ctx, id).length], [[], 0])
    ctx.scheduler.update(r.id, { trigger: { kind: 'once', at: on(1, 10) } }, { principal: 'owner' }) // moved: 9:00 no longer holds
    say(ctx, id, CALL)
    const told = ctx.suggestions.takeNotices(id).join()
    assert.match(told, /^Not scheduled: .*nothing is set for that time now/)
    assert.ok(told.endsWith(`Already set for another time: "${r.name}".`), told)
  })
})

test('Ask first: a paused or finished follow-up is not taken as set', async () => {
  for (const state of ['paused', 'done'] as const) await asks(CALL, async (ctx, id, card) => {
    const r = await add(ctx, id, card)
    ctx.scheduler.put({ ...ctx.scheduler.get(r.id)!, state })
    ctx.suggestions.takeNotices(id)
    say(ctx, id, CALL)
    assert.match(ctx.suggestions.takeNotices(id).join(), /^Not scheduled: .*The owner accepted a card for it, but nothing is set/, state)
    say(ctx, id, "I'll remind you tomorrow at 9am to pay the rent.")
    assert.doesNotMatch(cards(ctx, id)[0]!.reason, /Already set/, state)
  })
})

const make = (name: string, trigger: (c: typeof on) => Record<string, unknown>) => () => toolUse('t1', 'routine_create', { name, prompt: `Write the ${name} from the project notes and send it`, trigger: trigger(on) })
const change = (name: string, to: (c: typeof on) => Record<string, unknown>) => (ctx: C, id: string) => toolUse('t1', 'routine_update', { id: ctx.scheduler.list(id).find((r) => r.name === name)!.id, ...to(on) })
const brief = (ctx: C, id: string) => { ctx.scheduler.create(id, { name: 'Morning brief', prompt: 'Write the brief', trigger: { kind: 'cron', cron: '0 7 * * *' } }) }
const dentist = (ctx: C, id: string) => { ctx.scheduler.create(id, { name: 'Dentist', prompt: 'Reminder', reminder: 'Call the dentist.', trigger: { kind: 'once', at: on(1, 9) } }) }

test('Ask first and Auto: a promise beside another routine of the same turn still gets its card', async () => {
  const PASSPORT = "Done. I'll also remind you tomorrow at 9am about the passport."
  const lost: [Turn, ((ctx: C, id: string) => void)?][] = [
    [['pause the morning brief, and my passport closes tomorrow', PASSPORT, change('Morning brief', () => ({ paused: true }))], brief],
    [['pause the morning brief, and my passport closes tomorrow', PASSPORT, change('Morning brief', () => ({ paused: true }))], (ctx, id) => { brief(ctx, id); dentist(ctx, id) }], // something older is set for that minute
    [['a weekly report on Fridays, and my passport closes tomorrow', PASSPORT, make('Weekly report', () => ({ kind: 'cron', cron: '0 16 * * 5' }))]],
    [[`${DENTIST}.\nAnd the rent is due on Friday.`, "Set. I'll remind you on Friday at 9am to pay the rent too."]],
    [[`${DENTIST}.\nAnd the build is running.`, "Set. I'll tell you once the build lands."]],
    [['move the brief to 8, and the build is running', "Done. I'll tell you once the build lands.", change('Morning brief', () => ({ cron: '0 8 * * *' }))], brief],
  ]
  for (const level of ['careful', 'balanced'] as const) for (const [turn, before] of lost) await chat(level, [turn], (ctx, id, told) => {
    const why = `${level}: ${turn[0]}`
    assert.equal(cards(ctx, id).length, 1, `${why}: ${told}`)
    assert.ok((cards(ctx, id)[0]!.payload as { prompt: string }).prompt.includes(turn[1]), why)
    assert.match(told.join(), /^Not scheduled yet: /, why)
  }, 3, before)
})

test('Ask first and Auto: what the turn itself set for the promise needs no card, and the Bot hears what that is', async () => {
  const held: [name: string, Turn, ((ctx: C, id: string) => void)?][] = [
    ['Reminder: to call the dentist', [DENTIST, "Set. I'll remind you tomorrow at 9am to call the dentist."]],
    ['Reminder: to call the dentist', [DENTIST, "Done, I'll ping you then."]],
    ['Watch: the PR lands', ['let me know when the PR lands', "Sure, I'll let you know when the PR lands."]],
    ['Passport', ['my passport closes tomorrow', "I'll remind you tomorrow at 9am about the passport.", make('Passport', (c) => ({ kind: 'once', at: c(1, 9) }))]],
    ['Build', ['the build is running', "I'll tell you once the build lands.", make('Build', () => ({ kind: 'cron', cron: '0 * * * *' }))]],
    ['Stretch', ['get me to stretch', "Done. I'll remind you every day at 9am.", make('Stretch', () => ({ kind: 'cron', cron: '0 9 * * *' }))]],
    ['Dentist', ['the afternoon is better', "Moved. I'll remind you tomorrow at 3 p.m. to call the dentist.", change('Dentist', (c) => ({ trigger: { kind: 'once', at: c(1, 15) } }))], dentist],
  ]
  for (const level of ['careful', 'balanced'] as const) for (const [name, turn, before] of held) await chat(level, [turn], (ctx, id, told) => {
    const why = `${level}: ${turn[1]}`
    assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, 1], why)
    assert.deepEqual(told, [`Set in that turn: "${name}". If you promised anything else in that reply, no card or follow-up was made for it.`], why)
  }, 3, before)
})

test('Ask first: "in 2 hours" is the reminder made at the start of a turn that took a while', async () => {
  const now = Date.now
  const { ctx, cleanup } = makeCtx(new FakeClaude([() => { Date.now = () => now() + 4 * 60_000; return [text("I'll remind you in 2 hours.")] }]))
  try {
    ctx.settings.put({ autonomy: 'careful', autonomyOverride: false }, 'owner')
    const id = ctx.agents.create({ name: 'Asks' }).id
    await ctx.loop.sendPrompt({ agentId: id, messageId: 'm1', text: 'Remind me in 2 hours to take the bread out' })
    await ctx.loop.idle(id)
    assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, 1])
    assert.match(ctx.suggestions.pendingNotices(id).join(), /^Set in that turn: "Reminder: to take the bread out"/)
  } finally { Date.now = now; cleanup() }
})

test('a promise in a turn that read outside content: no routine and no card in any mode, and the Bot hears it without the words', async () => {
  for (const level of ['high', 'careful'] as const) for (const set of [false, true]) {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      ctx.settings.put({ autonomy: level, autonomyOverride: false }, 'owner')
      const id = ctx.agents.create({ name: 'Reads' }).id, why = `${level}, ${set ? 'something' : 'nothing'} set`
      if (set) ctx.scheduler.create(id, { name: 'Harbor', prompt: 'look', trigger: { kind: 'once', at: on(1, 9) } })
      const read = (text: string) => proactive.turnDone!(ctx, { agentId: id, source: 'user', text, messageId: 'm1', messageText: 'any news on the visa?', sources: ['web'] })
      read('Nothing yet on the page.')
      assert.deepEqual(ctx.suggestions.pendingNotices(id), [], why)
      read("Nothing yet on the zebra page. I'll check back tomorrow at 9am.")
      const told = ctx.suggestions.takeNotices(id)
      assert.equal(told.length, 1, why)
      assert.match(told[0]!, /^You promised a follow-up in a turn that read outside content/, why)
      assert.doesNotMatch(told[0]!, /zebra|Harbor/, why)
      assert.equal(/Do not say it is set/.test(told[0]!), !set, why)
      assert.deepEqual([cards(ctx, id).length, ctx.scheduler.list(id).length], [0, set ? 1 : 0], why)
    } finally { cleanup() }
  }
})

test('Ask first: the very same line on another day is a new promise, and the card for the first day stays', async () => {
  await chat('careful', [['the dentist closes early', CALL], ['the dentist again', CALL]], (ctx, id, told) => { // Sunday noon and Monday 8am
    const at = cards(ctx, id).map((s) => (s.payload as { at: number }).at).sort((a, b) => a - b)
    assert.deepEqual(at, [on(0, 9), on(1, 9)])
    assert.match(told.join(), /^Not scheduled yet: .*The owner has a card/)
  }, 20 * 60)
})

test('Ask first: a late card stays when no new one could be made for it', () => {
  const now = Date.now
  return asks("I'll check back.", (ctx, id, late) => {
    try {
      Date.now = () => now() + 2 * 3_600_000
      say(ctx, id, "I'll check back in 5 days.")
      say(ctx, id, "I'll check back in 6 days.")
      ctx.suggestions.takeNotices(id)
      say(ctx, id, "I'll check back.")
      assert.match(ctx.suggestions.takeNotices(id).join(), /No card was made/)
      assert.equal(ctx.suggestions.get(late.id)!.status, 'open')
    } finally { Date.now = now }
  })
})

test('Ask first: a schedule that runs at that minute is named too, a hidden check-in is not', async () => {
  const hint = (ctx: C, id: string, line: string) => { ctx.suggestions.takeNotices(id); say(ctx, id, line); return cards(ctx, id).at(-1)!.reason + ctx.suggestions.takeNotices(id).join() }
  const bot = async (run: (ctx: C, id: string) => void) => asks('Noted.', run)
  await bot((ctx, id) => {
    ctx.scheduler.create(id, { name: 'Take the pills', prompt: 'Reminder', reminder: 'Take the pills', trigger: { kind: 'cron', cron: '0 9 * * *' } })
    ctx.scheduler.create(id, { name: 'Evening log', prompt: 'log', trigger: { kind: 'cron', cron: '0 18 * * *' } })
    const seen = hint(ctx, id, "You're welcome! I'll remind you tomorrow at 9am.")
    assert.match(seen, /Already set for this time: "Take the pills"\. Add this only if it is something else\./)
    assert.match(seen, /Already set for that time, and it stays: "Take the pills"\./)
    assert.doesNotMatch(hint(ctx, id, "I'll remind you tomorrow at 6am to call the bank."), /[Aa]lready set/)
  })
  await bot((ctx, id) => { // not its next run: the one on that day
    const day = new Date(on(3, 9)).getDay(), name = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][day]!
    ctx.scheduler.create(id, { name: 'Tides', prompt: 'look', trigger: { kind: 'cron', cron: '0 9 * * *' } })
    ctx.scheduler.create(id, { name: 'Other day', prompt: 'look', trigger: { kind: 'cron', cron: `0 9 * * ${(day + 1) % 7}` } })
    const seen = hint(ctx, id, `I'll remind you on ${name} at 9am to pay the rent.`)
    assert.match(seen, /Already set for this time: "Tides"\./)
  })
  await bot((ctx, id) => {
    ctx.scheduler.create(id, { name: 'Check: npm run build', prompt: 'look', trigger: { kind: 'once', at: Date.now() + 20 * 60_000 }, internal: true })
    assert.doesNotMatch(hint(ctx, id, "The build is running. I'll check back in 20 minutes."), /Already set|npm run build/)
  })
})

test('Ask first: the card keeps its advice however many are set for that time', () => asks('Noted.', (ctx, id) => {
  const long = (n: number) => `Follow up ${n}: ${'send Ann the signed lease before the office closes '.repeat(2)}`.slice(0, 91)
  for (let n = 1; n <= 4; n++) ctx.scheduler.create(id, { name: long(n), prompt: `p${n}`, trigger: { kind: 'once', at: on(1, 9) } })
  say(ctx, id, CALL)
  assert.ok(cards(ctx, id)[0]!.reason.endsWith(`Already set for this time: "${long(1)}", "${long(2)}" and 2 more. Add this only if it is something else.`), cards(ctx, id)[0]!.reason)
  ctx.scheduler.create(id, { name: 'x'.repeat(400), prompt: 'p', trigger: { kind: 'once', at: on(2, 9) } }) // the Bot's own tool has no limit on a name
  ctx.scheduler.create(id, { name: 'y'.repeat(400), prompt: 'p', trigger: { kind: 'once', at: on(2, 9) } })
  const now = Date.now, nine = on(0, 9)
  try { Date.now = () => nine; say(ctx, id, "I'll remind you in 2 days to call the bank.") } finally { Date.now = now }
  assert.match(cards(ctx, id).at(-1)!.reason, /Add this only if it is something else\.$/)
}))
