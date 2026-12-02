import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { cronOf, followUp, nameOf } from './decide.js'

const OWNER = 'can we create a routine to audit every day at 8am?'
const DONE = 'All set, finished.'

test('the owner asking for a routine, or a turn that made one, gets no offer', () => {
  assert.equal(followUp(OWNER, DONE), null)
  assert.equal(followUp('audit the repo daily', DONE, ['routine_create']), null)
  assert.equal(followUp('audit the repo daily', DONE, ['routine_update']), null)
  assert.equal(followUp('remind me every day at 8am to stretch', DONE), null)
  assert.ok(followUp('audit the repo daily', DONE, ['read_file']))
})

test('a stated time and weekday land in the cron; 9:00 only when none was said', () => {
  assert.equal(cronOf('audit every day at 8am'), '0 8 * * *')
  assert.equal(cronOf('every Monday at 7:30pm'), '30 19 * * 1')
  assert.equal(cronOf('daily at 12am'), '0 0 * * *')
  assert.equal(cronOf('every weekday at 7'), '0 7 * * 1-5')
  assert.equal(cronOf('run the changelog daily'), '0 9 * * *')
  assert.equal(cronOf('run the changelog weekly'), '0 9 * * 1')
  assert.equal(followUp('write the changelog daily at 6:15 am', DONE)?.cron, '15 6 * * *')
})

test('the offer name is a short task, not the raw question', () => {
  assert.equal(nameOf(OWNER), 'Audit')
  assert.equal(nameOf('Could you please summarize the news every morning'), 'Summarize the news')
  assert.equal(nameOf('please set up a routine to check the inbox daily at 9am.'), 'Check the inbox')
  assert.equal(followUp('write the changelog daily', DONE)?.name, 'Write the changelog')
})

test('accepting a routine card settles to the real outcome, never a stale "waiting for approval"; a duplicate is refused', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const main = ctx.agents.ensureMain()
    const agent = ctx.agents.get(main.id)!
    ctx.agents.update(main.id, { approvalModes: { automation_write: 'always-allow' } })
    const mk = (name: string, prompt: string, cron: string) => ctx.suggestions.create(
      { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId },
      { quiet: false, tainted: false, sources: new Set(), source: 'user' },
      { kind: 'routine', name, prompt, cron }, 'why')
    const s = mk('Audit', 'audit the repo', '0 9 * * *')
    assert.equal(ctx.suggestions.get(s.id)!.status, 'open') // Skip/always-allow never accepts a card on its own
    await ctx.suggestions.accept(s.id)
    for (let i = 0; i < 50 && ctx.scheduler.list(main.id).length < 1; i++) await new Promise((r) => setTimeout(r, 20))
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(ctx.scheduler.list(main.id).length, 1)
    assert.equal((ctx.tx.get(s.entryId)!.body as { note?: string }).note, 'routine created')
    // same cron or same prompt: refuse, card stays open
    const dup = mk('Audit again', 'something else', '0 9 * * *')
    await assert.rejects(ctx.suggestions.accept(dup.id), /already have a routine/)
    assert.equal(ctx.suggestions.get(dup.id)!.status, 'open')
    assert.equal(ctx.scheduler.list(main.id).length, 1)
  } finally { cleanup() }
})
