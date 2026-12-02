import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { cleanTitle, nameSession, placeholderTitle } from './autotitle.js'
import { newRec, setup } from './fakesdk.js'
import { save } from './runner.js'
import { sessions } from './store.js'

test('the placeholder is the brief\'s first line cut at a word, never with an ellipsis', () => {
  assert.equal(placeholderTitle('Fix the login\nmore detail'), 'Fix the login')
  const long = placeholderTitle('Can we run an audit checking that every single action and surface and control for Claude code is represented')
  assert.ok(long.length <= 60)
  assert.doesNotMatch(long, /…|\.\.\.$/)
})

test('a model answer becomes a clean title', () => {
  assert.equal(cleanTitle('"Fix login redirect."'), 'Fix login redirect')
  assert.equal(cleanTitle('Title: **Add CSV export**\nmore'), 'Add CSV export')
  assert.equal(cleanTitle('Audit Claude Code parity…'), 'Audit Claude Code parity')
  assert.equal(cleanTitle('   '), '')
})

test('the low model names the session; a title changed meanwhile is kept', async () => {
  const claude = new FakeClaude([[{ type: 'text', text: 'Audit Claude Code parity' } as never], [{ type: 'text', text: 'Something else' } as never]])
  const { ctx, cleanup } = makeCtx(claude)
  try {
    setup(ctx, '/tmp')
    const agentId = ctx.agents.ensureMain().id
    const a = newRec(agentId, '/tmp', { title: 'Can we run an audit' }); save(ctx, a, true)
    await nameSession(ctx, a.id, 'Can we run an audit with fable checking parity', 'Can we run an audit')
    assert.equal(sessions(ctx).get(a.id)!.title, 'Audit Claude Code parity')
    assert.equal(claude.calls[0]!.model, ctx.settings.lowModel(ctx.agents.get(agentId)))
    const b = newRec(agentId, '/tmp', { title: 'Renamed by the owner' }); save(ctx, b, true)
    await nameSession(ctx, b.id, 'whatever', 'the old placeholder')
    assert.equal(sessions(ctx).get(b.id)!.title, 'Renamed by the owner')
  } finally { cleanup() }
})
