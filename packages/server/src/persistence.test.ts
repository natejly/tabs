import assert from 'node:assert/strict'
import { test } from 'node:test'
import { errorNudge, givesUp, untriedRoutes } from './feel.js'
import { FakeBox, FakeClaude, makeCtx, text, toolUse } from './testutil.js'

test('givesUp: give-up phrasing yes, approvals and normal answers no', () => {
  for (const t of ["I can't do that.", 'I cannot access it.', "I'm unable to open the file.", "I wasn't able to find it.", "I don't have access to that.", "You'll need to do this yourself."]) assert.equal(givesUp(t), true, t)
  for (const t of ["I can't wait to dig in.", "I can't do that without your approval.", 'Permission was denied, so I stopped.', 'The Mac declined it.', "I can't pick: A or B?", 'Here is the answer: 42.']) assert.equal(givesUp(t), false, t)
})

test('untriedRoutes: offered and not yet used groups only', () => {
  const r = untriedRoutes(['web_search', 'box_shell', 'host_run', 'memory_note'], new Set(['web_fetch']))
  assert.equal(r.length, 2)
  assert.match(r.join(), /box_\*/)
  assert.match(r.join(), /host_\*/)
  assert.deepEqual(untriedRoutes(['web_search'], new Set(['web_search'])), [])
  assert.deepEqual(untriedRoutes(['memory_note'], new Set()), [])
})

test('errorNudge: alternatives until the persistence limit, then stop and report', () => {
  const u = ['the web']
  assert.match(errorNudge('web_fetch', 'boom\nmore', 0, 'high', u), /Reason: boom more\. .*Try an alternative: the web/)
  assert.match(errorNudge('x', 'e', 3, 'high', u), /Try an alternative/)
  assert.match(errorNudge('x', 'e', 4, 'high', u), /Stop and tell the owner plainly which step failed.*not done/)
  assert.match(errorNudge('x', 'e', 0, 'high', u), /say which step failed and that it is not done/)
  assert.match(errorNudge('x', 'e', 1, 'low', u), /Stop and tell the owner/)
  assert.match(errorNudge('x', 'e', 0, 'low', u), /Try an alternative/)
  assert.match(errorNudge('x', 'e', 2, 'normal', u), /Stop and tell the owner/)
  assert.equal(errorNudge('x', 'e'.repeat(500), 0, 'high', []).includes('e'.repeat(201)), false)
})

const giveUps = (n: number) => Array.from({ length: n }, () => [text("I can't do that.")])
const run = async (persistence: 'low' | 'high', script: ConstructorParameters<typeof FakeClaude>[0], box?: FakeBox) => {
  const claude = new FakeClaude(script)
  const { ctx, cleanup } = makeCtx(claude, box)
  try {
    ctx.settings.put({ loop: { persistence } })
    const main = ctx.agents.ensureMain()
    await ctx.loop.sendPrompt({ agentId: main.id, messageId: 'm1', text: 'do it' })
    await ctx.loop.idle(main.id)
    return claude
  } finally { cleanup() }
}

test('give-up auto-continue: 2 extra rounds on high, 0 on low', async () => {
  const hi = await run('high', [...giveUps(2), [text('Still no.')]])
  assert.equal(hi.calls.length, 3)
  assert.match(JSON.stringify(hi.calls[2].messages), /Do not give up yet/)
  assert.equal((await run('low', [...giveUps(1)])).calls.length, 1)
  const capped = await run('high', giveUps(3))
  assert.equal(capped.calls.length, 3)
})

test('error nudge reaches the model in the failed tool_result', async () => {
  const box = new FakeBox()
  box.readFile = async () => { throw new Error('no such file') }
  const claude = await run('high', [[toolUse('t1', 'box_read_file', { path: '/x' })], [text('ok')]], box)
  const res = JSON.stringify(claude.calls[1].messages.at(-1))
  assert.match(res, /Tool failed: box_read_file/)
  assert.match(res, /Reason: no such file/)
  assert.match(res, /Try an alternative/)
})
