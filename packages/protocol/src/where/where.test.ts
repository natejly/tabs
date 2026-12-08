import assert from 'node:assert/strict'
import { test } from 'node:test'
import { taskWhere, toolWhere, toolWhereText, whereOverride } from './where.js'

test('whereOverride', () => {
  for (const s of ['run it on my Mac', 'Do this ON MY COMPUTER please', 'on my laptop', 'on my own mac.']) assert.equal(whereOverride(s), 'mac', s)
  for (const s of ['do it on your computer', 'on your box', 'on the bot\'s computer', 'on the bots box', 'ON YOUR OWN BOX']) assert.equal(whereOverride(s), 'box', s)
  for (const s of ['', 'open my mac settings', 'on my macaroni', 'on your own time', 'on my mac or on your box']) assert.equal(whereOverride(s), undefined, s)
})

test('toolWhere', () => {
  for (const n of ['host_shell', 'host_session_read', 'boathouse_browser']) assert.equal(toolWhere(n), 'mac', n)
  for (const n of ['box_shell', 'box_read_file', 'computer', 'browser']) assert.equal(toolWhere(n), 'box', n)
  for (const n of ['claude_code_start', 'memory_note', 'write_document', 'web_fetch', 'hostile', 'boxes']) assert.equal(toolWhere(n), undefined, n)
})

test('taskWhere', () => {
  assert.equal(taskWhere({ where: 'host', kind: 'shell' }), 'mac')
  assert.equal(taskWhere({ where: 'box', kind: 'shell' }), 'box')
  assert.equal(taskWhere({ kind: 'cli' }), undefined) // a coding session runs on the computer it picked
  assert.equal(taskWhere({ kind: 'subagent' }), undefined)
})

test('toolWhereText', () => {
  assert.equal(toolWhereText('host_shell', { command: 'ls', device: 'sliger-ubuntu' }), 'on sliger-ubuntu')
  assert.equal(toolWhereText('host_shell', { device: '  ' }), undefined) // a paired computer with no device named: no label
  assert.equal(toolWhereText('host_read_file', { path: '/x' }), undefined)
  assert.equal(toolWhereText('box_shell', { command: 'ls' }), "on Bot's computer")
  assert.equal(toolWhereText('box_shell'), "on Bot's computer")
  assert.equal(toolWhereText('memory_note', { device: 3 }), undefined)
})
