import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx, text, toolUse } from './testutil.js' // first: loads the plugin graph in its normal order
import google from './plugins/google/index.js'
import routines from './plugins/routines/index.js'
import { undoCall } from './toolpipeline.js'
import type { ToolDef } from './tools/types.js'

const t = (n: string): ToolDef => google.tools.find((d) => d.name === n)!
const callEntry = (ctx: ReturnType<typeof makeCtx>['ctx'], agentId: string, name: string) => {
  const e = ctx.tx.page(agentId).find((x) => x.body.kind === 'tool_call' && x.body.name === name)!
  return e
}

async function createRoutine() {
  const claude = new FakeClaude([[toolUse('r1', 'routine_create', { name: 'Morning', cron: '0 9 * * *', prompt: 'hi' })], [text('Done.')]])
  const m = makeCtx(claude, undefined, [routines])
  m.ctx.settings.put({ approvalModes: { automation_write: 'always-allow' } }, 'owner')
  const main = m.ctx.agents.ensureMain()
  await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'remind me' })
  await m.ctx.loop.idle(main.id)
  return { ...m, main, claude }
}

test('automated routine_create records an undo; the model is told; undo deletes it once', async () => {
  const { ctx, main, cleanup } = await createRoutine()
  try {
    const e = callEntry(ctx, main.id, 'routine_create')
    const b = e.body as Extract<typeof e.body, { kind: 'tool_call' }>
    assert.equal(b.status, 'done')
    assert.ok(b.undo && b.undo.tool === 'routine_delete' && !b.undo.done && b.undo.expiresAt > Date.now())
    assert.equal(ctx.scheduler.list(main.id).length, 1)
    assert.ok(ctx.audit.list({ limit: 50 }).some((a) => a.kind === 'tool_undoable' && a.data.entryId === e.entryId))

    await undoCall(ctx, e.entryId)
    assert.equal(ctx.scheduler.list(main.id).length, 0)
    assert.equal((ctx.tx.get(e.entryId)!.body as { undo?: { done?: boolean } }).undo?.done, true)
    assert.ok(ctx.audit.list({ limit: 50 }).some((a) => a.kind === 'tool_undone'))
    await assert.rejects(undoCall(ctx, e.entryId), /Already undone/)
  } finally { cleanup() }
})

test('the model-facing result says undo is available', async () => {
  const { claude, cleanup } = await createRoutine()
  try {
    const last = JSON.stringify(claude.calls.at(-1)?.messages)
    assert.match(last, /Undo available for 30 min/)
  } finally { cleanup() }
})

test('an expired undo is refused and a card without undo is 404', async () => {
  const { ctx, main, cleanup } = await createRoutine()
  try {
    const e = callEntry(ctx, main.id, 'routine_create')
    const u = (e.body as { undo: object }).undo
    ctx.tx.update(e.entryId, { undo: { ...u, expiresAt: Date.now() - 1 } } as never)
    await assert.rejects(undoCall(ctx, e.entryId), /window has passed/)
    assert.equal(ctx.scheduler.list(main.id).length, 1)
    await assert.rejects(undoCall(ctx, 'm1'), /Nothing to undo/)
  } finally { cleanup() }
})

test('gmail_modify inverts labels; calendar_create with attendees and sends have none', () => {
  const c = { ctx: undefined as never, t: undefined as never }
  const r = t('gmail_modify').undo!({ ids: ['a', 'b'], add: ['STARRED'], remove: ['X'], archive: true, markRead: true }, '{}', c)!
  assert.deepEqual(r.input, { ids: ['a', 'b'], add: ['X', 'INBOX', 'UNREAD'], remove: ['STARRED'] })
  assert.equal(r.tool, 'gmail_modify')
  assert.equal(t('gmail_modify').undo!({ ids: ['a'] }, '{}', c), undefined)
  const cc = t('calendar_create').undo!
  const made = cc({ title: 'Lunch', start: 's', end: 'e', calendarId: 'work' }, '{"id":"ev1"}', c)!
  assert.deepEqual([made.tool, made.input], ['calendar_delete', { id: 'ev1', calendarId: 'work' }])
  assert.equal(cc({ title: 'x', attendees: ['a@b.c'] }, '{"id":"ev1"}', c), undefined)
  assert.equal(cc({ title: 'x' }, 'not json', c), undefined)
  assert.equal(t('gmail_send').undo, undefined)
})
