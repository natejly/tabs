import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toggleTask } from '../renderer/src/lib/taskToggle'

test('toggleTask flips the nth box, skips fenced code and keeps line endings', () => {
  const src = '- [ ] a\r\n```\n- [ ] not a task\n```\n1. [x] b\n- [ ] c'
  assert.equal(toggleTask(src, 0), '- [x] a\r\n```\n- [ ] not a task\n```\n1. [x] b\n- [ ] c')
  assert.equal(toggleTask(src, 1), '- [ ] a\r\n```\n- [ ] not a task\n```\n1. [ ] b\n- [ ] c')
  assert.equal(toggleTask(src, 2), '- [ ] a\r\n```\n- [ ] not a task\n```\n1. [x] b\n- [x] c')
  assert.equal(toggleTask(src, 3), null)
})
