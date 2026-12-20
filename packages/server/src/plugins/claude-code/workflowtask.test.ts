import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeCtx, FakeClaude } from '../../testutil.js'
import { newRec, setup } from './fakesdk.js'
import { taskOf } from './sdkmsgs.js'

test('a local_workflow task keeps its name and its agents keep their parent', () => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, root)
  const s = newRec(ctx.agents.ensureMain().id, root, { origin: 'user' })
  taskOf(ctx, s, { subtype: 'task_started', task_id: 'w1', task_type: 'local_workflow', workflow_name: 'spec', description: 'run' } as never)
  taskOf(ctx, s, { subtype: 'task_started', task_id: 'a1', task_type: 'local_agent', parent_task_id: 'w1', description: 'agent' } as never)
  assert.equal(s.tasks![0]!.workflow, 'spec')
  assert.equal(s.tasks![1]!.parentId, 'w1')
  cleanup()
})
