import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { newRec, setup } from './fakesdk.js'
import type { McpResult } from '../claude-plan/mcphost.js'
import { callRename, checkTitle, MAX_TITLE, OWNER_KEEP_MS, renameTool } from './renametool.js'
import { save } from './runner.js'
import { sessions } from './store.js'

const text = (r: McpResult): string => r.content.map((c) => ('text' in c ? c.text : '')).join(' ')
const rig = (): { ctx: ReturnType<typeof makeCtx>['ctx']; cleanup: () => void; a: string; b: string } => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, '/tmp')
  const agentId = ctx.agents.ensureMain().id
  const a = newRec(agentId, '/tmp', { title: 'Old A' }), b = newRec(agentId, '/tmp', { title: 'Old B' })
  save(ctx, a, true); save(ctx, b, true)
  return { ctx, cleanup, a: a.id, b: b.id }
}

test('the title is trimmed, one line, 1 to 80 characters', () => {
  assert.deepEqual(checkTitle('  Add greeting helper \n'), { title: 'Add greeting helper' })
  for (const bad of ['', '   ', 'two\nlines', 'a\r\nb', 'x'.repeat(MAX_TITLE + 1), 5, undefined]) assert.ok('error' in checkTitle(bad), String(bad))
  assert.ok('title' in checkTitle('x'.repeat(MAX_TITLE)))
})

test('the tool takes only a title: no way to name another session', () => {
  const t = renameTool()
  assert.deepEqual(Object.keys((t.inputSchema as { properties: object }).properties), ['title'])
  assert.equal((t.inputSchema as { additionalProperties: boolean }).additionalProperties, false)
  assert.match(t.description ?? '', /don't rename on every turn/)
})

test('it renames only its own session, marks it agent-set, and audits', async () => {
  const { ctx, cleanup, a, b } = rig()
  try {
    const r = await callRename(ctx, a, { title: ' Add greeting helper ', sessionId: b, id: b })
    assert.ok(!r.isError, text(r))
    assert.equal(sessions(ctx).get(a)!.title, 'Add greeting helper')
    assert.equal(sessions(ctx).get(a)!.titleBy, 'agent')
    assert.equal(sessions(ctx).get(b)!.title, 'Old B')
    const bad = await callRename(ctx, a, { title: 'two\nlines' })
    assert.ok(bad.isError)
    assert.equal(sessions(ctx).get(a)!.title, 'Add greeting helper')
    assert.ok((await callRename(ctx, 'gone', { title: 'x' })).isError)
  } finally { cleanup() }
})

test('a title the owner set in the last 24 hours is refused; after that it can change', async () => {
  const { ctx, cleanup, a } = rig()
  try {
    const rec = sessions(ctx).get(a)!
    const t0 = Date.now()
    rec.title = 'Owner name'; rec.titleBy = 'owner'; rec.titleAt = t0; save(ctx, rec, true)
    const r = await callRename(ctx, a, { title: 'Agent name' }, t0 + 1000)
    assert.ok(r.isError); assert.match(text(r), /owner named this session "Owner name"/)
    assert.equal(sessions(ctx).get(a)!.title, 'Owner name')
    const later = await callRename(ctx, a, { title: 'Agent name' }, t0 + OWNER_KEEP_MS + 1)
    assert.ok(!later.isError, text(later))
    assert.equal(sessions(ctx).get(a)!.title, 'Agent name')
    assert.equal(sessions(ctx).get(a)!.titleBy, 'agent')
  } finally { cleanup() }
})
