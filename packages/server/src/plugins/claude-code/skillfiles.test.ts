import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import '../../testutil.js'
import { codexSkillArgs, listEngineCommands, readMeta, skillBodyOf } from './commands.js'

test('frontmatter flags mark user-only and agent-only skills', () => {
  assert.equal(readMeta('---\nname: a\ndescription: d\ndisable-model-invocation: true\n---\nx').invoke, 'user')
  assert.equal(readMeta('---\nname: a\ndescription: d\nuser-invocable: false\n---\nx').invoke, 'agent')
  assert.equal(readMeta('---\nname: a\ndescription: d\n---\nx').invoke, undefined)
})

test('Codex skills come from .agents/.codex, the body drops the header, and hidden ones become -c args', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'p43-'))
  const dir = path.join(home, '.codex', 'skills', 'ship')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ship\ndescription: Ship it\n---\nDo the thing.\n')
  const o = { claudeDir: path.join(home, '.claude'), engine: 'codex' as const, homeDir: home }
  assert.deepEqual(listEngineCommands(o).map((c) => c.name), ['ship'])
  assert.equal(skillBodyOf(o, 'ship')?.body, 'Do the thing.')
  assert.equal(skillBodyOf(o, 'nope'), undefined)
  const prev = process.env.HOME; process.env.HOME = home
  try { assert.match(codexSkillArgs(['ship'], undefined)[1] ?? '', /skills\.config=\[\{path=".*SKILL\.md",enabled=false\}\]/) } finally { process.env.HOME = prev }
  assert.deepEqual(codexSkillArgs([], undefined), [])
})
