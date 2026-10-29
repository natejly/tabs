import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SURFACE_TITLES, TOOL_SURFACES, approvalTitle, chatScopeHint, grantHint, stripInjected, toolLabel } from './index.js'

test('approvalTitle: every gated tool gets a specific title with the Bot name, no raw ids', () => {
  for (const [tool, surface] of Object.entries(TOOL_SURFACES)) {
    const t = approvalTitle({ title: SURFACE_TITLES[surface!], toolName: tool }, 'Wren')
    assert.ok(!t.includes(tool) && !t.includes('Boathouse'), t)
  }
  assert.equal(approvalTitle({ title: SURFACE_TITLES.box_shell, toolName: 'box_write_file' }, 'Wren'), "Write a file on Wren's computer")
  assert.equal(approvalTitle({ title: SURFACE_TITLES.box_shell, toolName: 'box_shell' }, 'Wren'), "Run a command on Wren's computer")
  assert.equal(approvalTitle({ title: SURFACE_TITLES.box_shell }, 'Wren'), "Run a command on Wren's computer") // old card without toolName
  assert.equal(approvalTitle({ title: `${SURFACE_TITLES.box_shell}?`, toolName: 'box_write_file' }, 'Wren'), "Write a file on Wren's computer?") // server adds the ?
  assert.equal(approvalTitle({ title: 'Archive 2 emails', toolName: 'box_shell' }, 'Wren'), 'Archive 2 emails') // a tool's own title wins
})

test('chatScopeHint / grantHint are words, not ids', () => {
  assert.equal(chatScopeHint({ toolName: 'box_write_file', chatScope: 'box_write_file' }), 'Remembers writing files for this chat only')
  assert.equal(chatScopeHint({ toolName: 'claude_code.Bash', chatScope: 'Claude Code Bash: git status*' }), 'Remembers `git status*` commands for this chat only')
  assert.ok(!grantHint({ toolName: 'host_write_file' }, 'Wren').includes('host_write_file'))
})

test('stripInjected removes msg ids and injected blocks, keeps the reply; drops an unclosed block', () => {
  assert.equal(stripInjected('<msg id="m1"/>Hi there'), 'Hi there')
  assert.equal(stripInjected('Done.<ambition>plan it</ambition> Bye'), 'Done. Bye')
  assert.equal(stripInjected('A <excerpts>Passages\n[1] x</excerpts>B'), 'A B')
  assert.equal(stripInjected('Ok\n<excerpts>Passages still stream'), 'Ok')
  assert.equal(stripInjected('  plain  '), '  plain  ')
})

test('stripInjected leaves tags in code and mid-line prose alone', () => {
  for (const t of ['wrap it in `<where>` tags', 'use <where> to say where', 'See:\n```\n<ambition>\nplan\n```\ndone', 'a `<excerpts>` b `</excerpts>` c']) assert.equal(stripInjected(t), t)
  assert.equal(stripInjected('x\n<where>room</where>\ny'), 'x\n\ny')
  assert.equal(stripInjected('a\n```\n<where>\n```\n<where>hidden'), 'a\n```\n<where>\n```')
})

test('toolLabel: human labels, unknown ids are worded', () => {
  assert.equal(toolLabel('box_write_file', { path: 'qa.txt' }), 'Wrote qa.txt')
  assert.equal(toolLabel('some_new_tool', {}), 'Some new tool')
})
