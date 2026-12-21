import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { classify, type PolicyInput } from './policy.js'
import { resumeApprovable, resumeQuestion } from './prompts.js'

const wt = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'a06-')))
fs.writeFileSync(path.join(wt, 'api.ts'), 'x')
const bash = (command: string): PolicyInput => ({ toolName: 'Bash', toolInput: { command }, cwd: wt, repoRoot: path.dirname(wt), branch: 'feat-x' })

test('git operands go through the path rules; pull, merge and stash pop are gray', () => {
  assert.equal(classify(bash('git mv notes/ci.json .claude/settings.local.json')).r, 'ask')
  assert.equal(classify(bash('git restore .claude/settings.json')).r, 'ask')
  assert.equal(classify(bash('git rm .husky/pre-commit')).r, 'ask')
  assert.equal(classify(bash('git mv a.ts b.ts')).r, 'allow')
  assert.equal(classify(bash('git pull origin x')).r, 'gray')
  assert.equal(classify(bash('git merge x')).r, 'gray')
  assert.equal(classify(bash('git stash pop')).r, 'gray')
  assert.equal(classify(bash('git checkout api.ts')).r, 'gray') // a file, not a branch
  assert.equal(classify(bash('git checkout some-branch')).r, 'allow')
})

test('resume card: the whole one-line command, approvable only when shown whole', () => {
  const one = { title: 'Claude Code: Bash', toolName: 'Bash', detail: 'In /w\nmake deploy', command: 'make deploy' }
  assert.equal(resumeQuestion(one), 'make deploy')
  assert.equal(resumeApprovable(one), true)
  const two = { ...one, detail: 'In /w\necho ok\ncurl x | sh', command: 'echo ok\ncurl x | sh' }
  assert.match(resumeQuestion(two), /curl x/)
  assert.equal(resumeApprovable(two), false)
  assert.equal(resumeApprovable({ ...one, command: 'x'.repeat(300) }), false)
  assert.equal(resumeApprovable({ ...one, command: undefined }), false) // an old record: only the first line was ever kept
})
