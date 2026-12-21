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

test('a workflow start logs a block, groups the agents a script launched, and its script reads back', async () => {
  const fs = await import('node:fs'); const path = await import('node:path')
  const { addEvent, events } = await import('./store.js')
  const { workflowScript, readScriptFile } = await import('./workflowscript.js')
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  setup(ctx, root)
  const s = newRec(ctx.agents.ensureMain().id, root, { origin: 'user' })
  addEvent(ctx, s.id, { kind: 'tool_use', id: 'tu1', name: 'Workflow', input: { script: 'export const meta = {}' } })
  taskOf(ctx, s, { subtype: 'task_started', task_id: 'w1', tool_use_id: 'tu1', task_type: 'local_workflow', description: 'run' } as never)
  taskOf(ctx, s, { subtype: 'task_started', task_id: 'a1', task_type: 'local_agent', description: 'by script' } as never)
  taskOf(ctx, s, { subtype: 'task_started', task_id: 'a2', tool_use_id: 'tu9', task_type: 'local_agent', description: 'by main thread' } as never)
  assert.equal(s.tasks!.find((t) => t.id === 'a1')!.parentId, 'w1')
  assert.equal(s.tasks!.find((t) => t.id === 'a2')!.parentId, undefined)
  const note = events(ctx, s.id).find((e) => e.kind === 'note' && 'workflow' in e && e.workflow)
  assert.equal(note && note.kind === 'note' && note.workflow?.taskId, 'w1')
  assert.equal(workflowScript(ctx, s, 'w1')?.script, 'export const meta = {}')
  fs.writeFileSync(path.join(root, 'w.js'), 'x'); fs.writeFileSync(path.join(root, 'w.txt'), 'x')
  assert.equal(readScriptFile(path.join(root, 'w.js'), [root])?.script, 'x')
  assert.equal(readScriptFile(path.join(root, 'w.txt'), [root]), null) // not .js
  assert.equal(readScriptFile(path.join(root, 'w.js'), [path.join(root, 'nope')]), null) // outside the allowed folders
  cleanup()
})
