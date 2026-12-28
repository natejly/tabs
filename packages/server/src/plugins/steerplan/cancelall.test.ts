import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@tabs/protocol'
import { loadCheckpoint, saveCheckpoint } from '../../checkpoint.js'
import { FakeClaude, makeCtx, text, toolUse } from '../../testutil.js'
import steerplan from './index.js'

type PlanEntry = Entry & { body: Extract<Entry['body'], { kind: 'plan' }> }
const todos = [{ id: 's1', content: 'one', status: 'completed' }, { id: 's2', content: 'two', status: 'in_progress' }, { id: 's3', content: 'three', status: 'pending' }]
const card = (m: ReturnType<typeof makeCtx>, id: string) => [...m.ctx.tx.page(id, undefined, 200, m.ctx.agents.get(id)!.currentSessionId)].find((e): e is PlanEntry => e.body.kind === 'plan')
const route = (m: ReturnType<typeof makeCtx>, id: string, t: string) => steerplan.turnRoute!(m.ctx, { agent: m.ctx.agents.get(id)!, req: { agentId: id, messageId: 'x', text: t } as never, initiator: 'user', busy: false })

test('"nvm stop all" cancels the open plan on the card and the checkpoint; other text leaves it alone', async () => {
  const m = makeCtx(new FakeClaude([[toolUse('p1', 'todo_write', { todos })], [text('working')]]))
  try {
    const id = m.ctx.agents.ensureMain().id
    await m.ctx.loop.sendPrompt({ agentId: id, messageId: 'u1', text: 'go', initiator: 'user' })
    await m.ctx.loop.idle(id)
    // the run's end clears the checkpoint, so seed the one a live run would hold
    saveCheckpoint(m.ctx.db, id, { sessionId: m.ctx.agents.get(id)!.currentSessionId, source: 'user', effects: [], todos: todos.map((x) => ({ ...x, dependsOn: [] })) as never })
    assert.equal(route(m, id, 'cancel all my meetings'), undefined)
    assert.deepEqual(card(m, id)!.body.todos.map((t) => t.status), ['completed', 'in_progress', 'pending'])
    const r = route(m, id, 'nvm stop all')!
    assert.match(r.preface!, /already cancelled/)
    assert.equal(r.tell, true)
    const c = card(m, id)!.body.todos
    assert.deepEqual(c.map((t) => t.status), ['completed', 'cancelled', 'cancelled'])
    assert.equal(c[1]!.reason, 'Cancelled by the owner')
    assert.equal(loadCheckpoint(m.ctx.db, id), undefined, 'all steps closed, so the checkpoint is dropped')
    assert.equal(route(m, id, 'nvm stop all'), undefined, 'nothing open any more')
  } finally { m.cleanup() }
})

test('"nvm stop all" with no plan does nothing', () => {
  const m = makeCtx(new FakeClaude([]))
  try {
    assert.equal(route(m, m.ctx.agents.ensureMain().id, 'nvm stop all'), undefined)
  } finally { m.cleanup() }
})
