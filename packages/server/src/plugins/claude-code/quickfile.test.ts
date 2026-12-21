import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { guardQuickFile, QUICK_FILE_ERROR, quickFileTask } from './quickfile.js'
import { PRODUCT_PROMPT } from '../../prompt.js'
import { codeTools } from './tools.js'

const quick = ['Copy HW3 team spec from Downloads', 'copy ~/Downloads/HW3_team_spec.pdf into the HW3 repo docs folder', 'Move the screenshots from Desktop to ~/Pictures', 'unzip ~/Downloads/assets.zip into the project folder', 'Read the README in ~/Downloads/starter', 'rename report.pdf to report-final.pdf', 'find the latest invoice in Downloads', 'open ~/Downloads/notes.txt', 'mkdir ~/Documents/HW3', 'make a folder called HW3 in Documents', 'delete the old screenshots on my Desktop', 'remove ~/Downloads/HW3_team_spec (1).pdf']
const real = ['fix the failing test in repo X', 'add a feature to the app that exports PDFs', 'Implement dark mode in the settings page', 'Copy the auth middleware pattern into the new endpoint and add tests', 'refactor the copy button component', 'open the app and figure out why it crashes', 'read the logs and find the error in the server', 'remove the deprecated function and update the tests', 'delete dead code in the router and fix lint']

test('quickFileTask: file and shell chores are blocked, coding briefs are not', () => {
  for (const t of quick) assert.equal(quickFileTask(t), true, t)
  for (const t of real) assert.equal(quickFileTask(t), false, t)
  assert.equal(quickFileTask('copy ' + 'x'.repeat(400)), false)
})

test('guardQuickFile: throws for chores, passes coding briefs and resumes', () => {
  for (const t of quick) assert.throws(() => guardQuickFile({ prompt: t }), { message: QUICK_FILE_ERROR })
  assert.throws(() => guardQuickFile({ prompt: 'do it', title: 'Copy HW3 team spec from Downloads' }), { message: QUICK_FILE_ERROR })
  for (const t of real) assert.deepEqual(guardQuickFile({ prompt: t }), { prompt: t })
  assert.deepEqual(guardQuickFile({ prompt: quick[0], title: 'fix bug', resume: 'abc' }), { prompt: quick[0], title: 'fix bug', resume: 'abc' })
  assert.doesNotThrow(() => guardQuickFile({ prompt: quick[0], resume: 'abc' }))
})

test('the code tool sends "Copy HW3 team spec from Downloads" to shell, still start real coding', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const tools = [codeTools.find((t) => t.name === 'code')]
  assert.equal(tools.length, 1)
  for (const t of tools) {
    assert.ok(t?.prepare, t?.name)
    const c = { ctx, t: { agent: { id: 'a' } } } as never
    await assert.rejects(t.prepare!({ action: 'start', prompt: 'Copy HW3 team spec from Downloads' }, c), { message: QUICK_FILE_ERROR })
    await assert.rejects(t.prepare!({ action: 'start', prompt: 'Copy HW3 team spec from Downloads' }, c), (e: Error) => /host_shell/.test(e.message) && /box_shell/.test(e.message))
    const ok = { action: 'start', prompt: 'fix the failing test in repo X' }
    await assert.rejects(t.prepare!(ok, c), (e: Error) => !/quick file/.test(e.message)) // past the quick-file guard (this ctx has no repo, so the repo question comes next)
  }
  cleanup()
})

test('system prompt carries the direct file-ops rule', () => {
  assert.match(PRODUCT_PROMPT, /File operations \(copy, move, rename, read, list, find, unzip, mkdir/)
  assert.doesNotMatch(PRODUCT_PROMPT, /multi-file coding/) // the rule lives in the claude-code guide now (gate.test.ts)
})
