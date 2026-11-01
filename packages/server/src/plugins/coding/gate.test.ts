import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guardQuickFile, QUICK_FILE_ERROR, quickFileTask } from './gate.js'
import { codeTools } from '../claude-code/tools.js'
import cursor from '../cursor/index.js'
import codex from '../codex/index.js'

const quick = ['Copy HW3 team spec from Downloads', 'copy ~/Downloads/HW3_team_spec.pdf into the HW3 repo docs folder', 'Move the screenshots from Desktop to ~/Pictures', 'unzip ~/Downloads/assets.zip into the project folder', 'Read the README in ~/Downloads/starter', 'rename report.pdf to report-final.pdf', 'find the latest invoice in Downloads', 'open ~/Downloads/notes.txt']
const real = ['fix the failing test in repo X', 'add a feature to the app that exports PDFs', 'Implement dark mode in the settings page', 'Copy the auth middleware pattern into the new endpoint and add tests', 'refactor the copy button component', 'open the app and figure out why it crashes', 'read the logs and find the error in the server']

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

test('claude_code_start, cursor_run and codex_run reject quick file tasks in prepare', async () => {
  const tools = [codeTools.find((t) => t.name === 'claude_code_start'), ...cursor.tools!.filter((t) => t.name === 'cursor_run'), ...codex.tools!.filter((t) => t.name === 'codex_run')]
  assert.equal(tools.length, 3)
  for (const t of tools) {
    assert.ok(t?.prepare, t?.name)
    const c = {} as never
    await assert.rejects(t.prepare!({ prompt: 'Copy HW3 team spec from Downloads' }, c), { message: QUICK_FILE_ERROR })
    const ok = { prompt: 'fix the failing test in repo X' }
    assert.equal(await t.prepare!(ok, c), ok)
  }
})
