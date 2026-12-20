import assert from 'node:assert/strict'
import { test } from 'node:test'
import { compactComposer, contextStripShows, workspaceLabel } from './composerContext'

test('the footer folds below 620 px and never before it is measured', () => {
  assert.equal(compactComposer(619), true)
  assert.equal(compactComposer(620), false)
  assert.equal(compactComposer(null), false)
  assert.equal(compactComposer(0), false)
})
test('the context strip shows before the first message, or always when kept; never for a plain folder', () => {
  assert.equal(contextStripShows({ turns: 0 }, false), true)
  assert.equal(contextStripShows({ turns: 3 }, false), false)
  assert.equal(contextStripShows({ turns: 3 }, true), true)
  assert.equal(contextStripShows({ turns: 0, vcs: 'none' }, true), false)
})
test('workspace labels', () => {
  assert.equal(workspaceLabel({}, true), 'Worktree')
  assert.equal(workspaceLabel({}, false), 'Local checkout')
  assert.equal(workspaceLabel({ scratch: true }, false), 'Scratch folder')
})
