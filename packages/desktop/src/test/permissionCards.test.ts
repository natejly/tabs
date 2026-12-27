import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry, EntryBody } from '@boathouse/protocol'
import { describeTool } from '../renderer/src/components/entries/ToolCard'
import { summarizeTools } from '../renderer/src/lib/groupEntries'

type T = Extract<EntryBody, { kind: 'tool_call' }>
const call = (name: string, status: T['status'], input: unknown = { command: 'echo hi' }): T => ({ kind: 'tool_call', toolUseId: name, name, input, status, startedAt: 0 }) as T
const entry = (b: T): Entry => ({ entryId: b.toolUseId, body: b }) as Entry

test('a call that waits or was refused is never said to have run', () => {
  for (const s of ['pending_approval', 'denied', 'cancelled'] as const) {
    assert.equal(describeTool(call('box_shell', s)).label, 'Run')
    assert.equal(describeTool(call('host_shell', s)).label, 'Run')
    assert.equal(describeTool(call('gmail_send', s, {})).label, 'Gmail send')
    assert.equal(summarizeTools([entry(call('box_shell', s))]), 'Run')
    assert.equal(summarizeTools([entry(call('box_shell', 'done')), entry(call('host_shell', s))]), '2 commands')
  }
  assert.equal(describeTool(call('box_shell', 'done')).label, 'Ran')
  assert.equal(describeTool(call('gmail_send', 'done', {})).label, 'Sent an email')
  assert.equal(summarizeTools([entry(call('box_shell', 'done')), entry(call('box_shell', 'error'))]), 'Ran 2 commands')
})
