import assert from 'node:assert/strict'
import test from 'node:test'
import { describeTool } from '../renderer/src/components/entries/ToolCard'

const d = (name: string, input: Record<string, unknown>) => describeTool({ kind: 'tool_call', toolUseId: 't', name, input, status: 'done', startedAt: 0 } as Parameters<typeof describeTool>[0])

test('host_shell: its own description is the label, the command the preview', () => {
  assert.deepEqual(d('host_shell', { command: 'ls', description: 'List files', device: 'x' }), { label: 'List files', preview: '$ ls', mono: true })
  assert.equal(d('host_shell', { command: 'ls' }).label, 'Ran')
})
test('no label carries where-text', () => {
  for (const n of ['box_shell', 'box_read_file', 'box_write_file', 'box_edit_file', 'box_list_directory', 'host_shell', 'host_read_file', 'host_write_file', 'host_edit_file', 'host_list_directory', 'host_session_start', 'host_session_send', 'host_session_read', 'host_session_stop']) {
    const { label } = d(n, { command: 'c', path: 'p', name: 'n' })
    assert.doesNotMatch(label, /computer|\(/i, n)
  }
  assert.equal(d('box_read_file', { path: '/a' }).label, 'Read')
  assert.equal(d('host_session_start', { name: 'dev', command: 'x' }).label, 'Terminal session')
})
