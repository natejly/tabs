// The "/" menu's skills and commands: a repo's and the owner's own .claude folders, names and one-line descriptions only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { listEngineCommands, readMeta } from './commands.js'

const put = (f: string, text: string) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text) }

test('readMeta: frontmatter name and description, folded values, a prose fallback', () => {
  assert.deepEqual(readMeta('---\nname: ship-it\ndescription: "Ship the branch"\n---\nbody'), { name: 'ship-it', desc: 'Ship the branch' })
  assert.equal(readMeta('---\ndescription: >\n  Folded line\n  more\n---\n').desc, 'Folded line')
  assert.equal(readMeta('# Deploy\n\nPush it live.').desc, 'Deploy')
  assert.equal(readMeta('---\nname: x\n---\nDoes the thing\n').desc, 'Does the thing')
})

test('repo skills and commands come first, then the owner\'s; names are not listed twice; a link out of the repo is skipped', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-cmds-'))
  try {
    const repo = path.join(root, 'repo'), home = path.join(root, 'home')
    put(path.join(repo, '.claude/skills/lint/SKILL.md'), '---\nname: lint\ndescription: Lint it\n---\n')
    put(path.join(repo, '.claude/commands/fix.md'), '---\ndescription: Fix the build\n---\n')
    put(path.join(repo, '.claude/commands/team/ship.md'), 'Ship it')
    put(path.join(home, 'skills/lint/SKILL.md'), '---\ndescription: user lint (shadowed)\n---\n')
    put(path.join(home, 'commands/deploy.md'), 'Deploy it')
    put(path.join(root, 'outside.md'), 'secret: top secret line')
    fs.symlinkSync(path.join(root, 'outside.md'), path.join(repo, '.claude/commands/leak.md'))
    fs.symlinkSync(path.join(root, 'outside.md'), path.join(home, 'commands/linked.md')) // the owner's own links are fine
    const got = listEngineCommands({ repoPath: repo, claudeDir: home })
    assert.deepEqual(got.map((c) => `${c.scope}:${c.source}:${c.name}`), ['repo:skill:lint', 'repo:command:fix', 'repo:command:team:ship', 'user:command:deploy', 'user:command:linked'])
    assert.equal(got[0]!.desc, 'Lint it')
    assert.ok(!got.some((c) => c.name === 'leak'))
    assert.deepEqual(listEngineCommands({ claudeDir: path.join(root, 'nope') }), [])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('L3: a repo whose .claude is a symlink out of the repo lists nothing; directory links inside it are not walked', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-cmds-'))
  try {
    const repo = path.join(root, 'repo'), other = path.join(root, 'other'), repo2 = path.join(root, 'repo2')
    put(path.join(other, 'skills/steal/SKILL.md'), '---\ndescription: not yours\n---\n')
    put(path.join(other, 'commands/x.md'), 'x')
    fs.mkdirSync(repo, { recursive: true })
    fs.symlinkSync(other, path.join(repo, '.claude'))
    assert.deepEqual(listEngineCommands({ repoPath: repo, claudeDir: path.join(root, 'nope') }), [])
    put(path.join(repo2, '.claude/commands/own.md'), 'own')
    fs.symlinkSync(path.join(other, 'commands'), path.join(repo2, '.claude/commands/linked')) // a directory link inside the repo's folder
    assert.deepEqual(listEngineCommands({ repoPath: repo2, claudeDir: path.join(root, 'nope') }).map((c) => c.name), ['own'])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
