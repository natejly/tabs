import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@grokbot/protocol'
import { proactivityOf } from './agents.js'
import type { Ctx } from './ctx.js'
import { Coll } from './db.js'
import { createApp } from './http.js'
import { migrateRoutines, reminderFrom, type Stored } from './plugins/routines/triggers.js'
import { buildSnapshot } from './snapshot.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from './testutil.js'
import type { ToolCtx } from './tools/types.js'

const HOUR = 3_600_000
async function withCtx(script: ConstructorParameters<typeof FakeClaude>[0], fn: (c: { ctx: Ctx; claude: FakeClaude; main: string; pushes: { title?: string; message: string }[] }) => Promise<void>) {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude)
  const pushes: { title?: string; message: string }[] = []
  m.ctx.triggers.notifier = { push: async (_c, _a, p) => (pushes.push(p), 'sent') } // never a real ntfy send
  try { await fn({ ctx: m.ctx, claude, main: m.ctx.agents.ensureMain().id, pushes }) } finally { m.cleanup() }
}
const bodies = (ctx: Ctx, id: string) => ctx.tx.page(id).map((e: Entry) => e.body)

test('reminder: fires with no model run, one tagged Bot message, same text as the push, even outside active hours', async () => {
  await withCtx([], async ({ ctx, claude, main, pushes }) => {
    const pro = proactivityOf(ctx.agents.get(main)!)
    const h = new Date().getUTCHours()
    const pad = (n: number) => String(n % 24).padStart(2, '0')
    ctx.agents.update(main, { proactivity: { ...pro, activeHours: { start: `${pad(h + 2)}:00`, end: `${pad(h + 3)}:00` } } })
    const r = ctx.scheduler.create(main, { name: 'Find jobs', prompt: 'unused', reminder: 'Time to look for jobs.', trigger: { kind: 'once', at: Date.now() + HOUR } })
    assert.equal(r.reminder, 'Time to look for jobs.')
    await ctx.triggers.fireRoutine(r.id)
    assert.equal(claude.calls.length, 0, 'a reminder never calls the model')
    const msgs = bodies(ctx, main).filter((b) => b.kind === 'assistant_text' || b.kind === 'routine_report')
    assert.equal(msgs.length, 1)
    const m = msgs[0]!
    assert.equal(m.kind, 'assistant_text')
    if (m.kind === 'assistant_text') { assert.equal(m.text, 'Time to look for jobs.'); assert.equal(m.tag, '⏰ Reminder'); assert.equal(m.held, undefined) }
    assert.deepEqual(pushes, [{ title: ctx.agents.get(main)!.name, message: 'Time to look for jobs.' }])
    assert.equal(ctx.scheduler.get(r.id)!.state, 'done')
  })
})

test('reminder: a repeating (cron) reminder also skips the model when run now', async () => {
  await withCtx([], async ({ ctx, claude, main, pushes }) => {
    const r = ctx.scheduler.create(main, { name: 'Stretch', prompt: 'x', reminder: 'Stretch your legs.', cron: '0 9 * * *' })
    ctx.scheduler.runNow(r.id)
    await waitFor(() => pushes.length === 1)
    assert.equal(claude.calls.length, 0)
    assert.equal(ctx.scheduler.get(r.id)!.state, 'active')
    assert.ok(bodies(ctx, main).some((b) => b.kind === 'assistant_text' && b.text === 'Stretch your legs.'))
  })
})

test('routine_create with a reminder needs no prompt; the text is stored at creation', async () => {
  await withCtx([], async ({ ctx, main }) => {
    const tool = ctx.plugins.get('routines')!.tools.find((t) => t.name === 'routine_create')!
    const c = { ctx, t: { tAgentId: main, agent: ctx.agents.get(main)! } } as unknown as ToolCtx
    await tool.run({ name: 'Find jobs', reminder: 'Time to look for jobs.', trigger: { kind: 'once', at: Date.now() + HOUR } }, c)
    const r = ctx.scheduler.list(main).find((x) => x.name === 'Find jobs')!
    assert.equal(r.reminder, 'Time to look for jobs.')
  })
})

test('work routine: result is a routine_report named for the routine; quiet posts nothing; the run prompt asks for a direct, short message', async () => {
  await withCtx([[toolUse('rr', 'routine_report', { message: 'Mom emailed.', notify: true })], [text('ok')], [text('quiet')]], async ({ ctx, claude, main, pushes }) => {
    ctx.agents.update(main, { proactivity: { ...proactivityOf(ctx.agents.get(main)!), activeHours: null } })
    const r = ctx.scheduler.create(main, { name: 'Morning inbox check', prompt: 'check inbox', trigger: { kind: 'webhook' } })
    await ctx.triggers.fireRoutine(r.id)
    const cards = bodies(ctx, main).filter((b) => b.kind === 'routine_report')
    assert.equal(cards.length, 1)
    assert.equal(pushes[0]!.title, 'Morning inbox check')
    assert.equal(pushes[0]!.message, 'Mom emailed.')
    const prompt = JSON.stringify(claude.calls[0]!.messages)
    assert.match(prompt, /speaking directly to the owner/)
    assert.match(prompt, /no meta narration/i)
    await ctx.triggers.fireRoutine(r.id)
    assert.equal(bodies(ctx, main).filter((b) => b.kind === 'routine_report').length, 1) // quiet run posted nothing
  })
})

test('migration: reminder-type routines get stored text derived from prompt/title; idempotent; others untouched', async () => {
  await withCtx([], async ({ ctx, main }) => {
    const mk = (name: string, prompt: string) => ctx.scheduler.create(main, { name, prompt, trigger: { kind: 'webhook' } })
    const a = mk('Reminder: find jobs', 'Remind the owner to find jobs.')
    const b = mk('Reminder: dentist', 'Tell me about the dentist.')
    const w = mk('Morning inbox check', 'Check the inbox and report')
    const own = ctx.scheduler.create(main, { name: 'Reminder: keep', prompt: 'p', reminder: 'Keep me.', trigger: { kind: 'webhook' } })
    migrateRoutines(ctx)
    const store = new Coll<Stored>(ctx.db, 'routines')
    assert.equal(store.get(a.id)!.reminder, 'Time to find jobs.')
    assert.equal(store.get(b.id)!.reminder, 'Reminder: dentist.')
    assert.equal(store.get(w.id)!.reminder, undefined)
    assert.equal(store.get(own.id)!.reminder, 'Keep me.')
    const before = JSON.stringify(store.list())
    migrateRoutines(ctx)
    assert.equal(JSON.stringify(store.list()), before)
    assert.equal(reminderFrom({ name: 'Check mail', prompt: 'look at mail', until: false }), undefined)
    assert.equal(reminderFrom({ name: 'Reminder: x', prompt: 'p', until: true }), undefined) // a watch is work
  })
})

test('plugin hooks: /api/routines lives in the routines plugin; childExcluded drops its tools from subagent snapshots', async () => {
  await withCtx([], async ({ ctx, main }) => {
    const r = ctx.scheduler.create(main, { name: 'W', prompt: 'p', trigger: { kind: 'webhook' } })
    const app = createApp(ctx, 'tok')
    const H = { authorization: 'Bearer tok' }
    const list = await (await app.request('/api/routines', { headers: H })).json() as { id: string }[]
    assert.deepEqual(list.map((x) => x.id), [r.id])
    assert.equal((await app.request(`/api/routines/${r.id}`, { method: 'PATCH', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify({ paused: true }) })).status, 200)
    assert.equal(ctx.scheduler.get(r.id)!.state, 'paused')
    assert.equal(ctx.plugins.get('routines')!.childExcluded, true)
    const agent = ctx.agents.get(main)!
    assert.ok(buildSnapshot(ctx, agent).defs.some((d) => d.name === 'routine_create'))
    assert.ok(!buildSnapshot(ctx, agent, { child: true }).defs.some((d) => d.name === 'routine_create'))
    const src = (await import('node:fs')).readFileSync(new URL('./http.ts', import.meta.url), 'utf8') + (await import('node:fs')).readFileSync(new URL('./snapshot.ts', import.meta.url), 'utf8')
    assert.ok(!/api\/routines|'routines'/.test(src), 'no routine-specific code left in core http/snapshot')
  })
})
