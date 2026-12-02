import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { newRec } from './fakesdk.js'
import { startCwd } from './control.js'
import { followWorktree } from './followwt.js'
import { editsAllowed } from './perms.js'
import { ownWorktree, shipAllowed } from './ship.js'
import { DEFAULT_CONFIG, saveConfig, type Rec } from './store.js'
import { plainClaude, briefFor, WORKTREE_HINT } from './runner.js'

const g = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'followwt-')))
const repo = path.join(tmp, 'repo')
fs.mkdirSync(repo)
g(repo, 'init', '-q', '-b', 'main')
fs.writeFileSync(path.join(repo, 'a.txt'), 'x')
g(repo, 'add', '.')
g(repo, 'commit', '-q', '-m', 'init')
const own = path.join(repo, '.claude', 'worktrees', 'task-x')
g(repo, 'worktree', 'add', '-q', '-b', 'worktree-task-x', own)
const foreign = path.join(tmp, 'elsewhere')
g(repo, 'worktree', 'add', '-q', '-b', 'theirs', foreign)

function setup(mode?: 'edits') {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', path: repo, label: 'r', base: 'main', ...(mode ? { permissionMode: mode } : {}) }] })
  const s: Rec = newRec(ctx.agents.ensureMain().id, repo, { branch: 'main', madeWt: '' })
  return { ctx, s, cleanup }
}

test('default workspace is the repo checkout, not a new worktree', () => {
  assert.equal(startCwd('/r', undefined, undefined), '/r')
  assert.equal(startCwd('/r', undefined, 'sdk-id'), '/r')
  assert.equal(startCwd('/r', 'new', undefined), undefined) // an explicit new still makes one
})

test('EnterWorktree moves cwd/branch/madeWt; ExitWorktree reverts', async () => {
  const { ctx, s, cleanup } = setup('edits')
  try {
    assert.equal(ownWorktree(s), false)
    assert.equal(await followWorktree(ctx, s, { worktreePath: own, worktreeBranch: 'worktree-task-x', message: 'ok' }), true)
    assert.equal(s.cwd, own)
    assert.equal(s.branch, 'worktree-task-x')
    assert.equal(s.madeWt, own)
    assert.equal(ownWorktree(s), true)
    assert.equal(s.editsAuto, true)
    assert.ok(s.ship?.base)
    assert.equal(await followWorktree(ctx, s, { action: 'keep', originalCwd: repo, worktreePath: own }), true)
    assert.equal(s.cwd, repo)
    assert.equal(s.branch, 'main')
    assert.equal(s.madeWt, '')
    assert.equal(ownWorktree(s), false)
    assert.equal(s.editsAuto, undefined)
  } finally { cleanup() }
})

test('a worktree outside <repo>/.claude/worktrees is followed but is not the session\'s own', async () => {
  const { ctx, s, cleanup } = setup()
  try {
    assert.equal(await followWorktree(ctx, s, { worktreePath: foreign, worktreeBranch: 'theirs' }), true)
    assert.equal(s.cwd, foreign)
    assert.equal(s.madeWt, '')
    assert.equal(ownWorktree(s), false)
    assert.equal(shipAllowed(s, 'Bash', { command: 'git push -u origin theirs' }), false)
  } finally { cleanup() }
})

test('a result naming a path that is not a worktree of the repo is ignored', async () => {
  const { ctx, s, cleanup } = setup()
  try {
    assert.equal(await followWorktree(ctx, s, { worktreePath: '/etc', worktreeBranch: 'x' }), false)
    assert.equal(await followWorktree(ctx, s, { message: 'no path' }), false)
    assert.equal(s.cwd, repo)
  } finally { cleanup() }
})

test('writes inside the session\'s own .claude/worktrees/x raise no sensitive-path card, but .claude inside it still does', async () => {
  const { ctx, s, cleanup } = setup('edits')
  try {
    await followWorktree(ctx, s, { worktreePath: own, worktreeBranch: 'worktree-task-x' })
    const r = { id: 'r1', path: repo, label: 'r', base: 'main', permissionMode: 'edits' as const }
    assert.equal(editsAllowed(s, r, 'Edit', { file_path: path.join(own, 'src', 'a.ts') }), true)
    assert.equal(editsAllowed(s, r, 'Write', { file_path: 'src/b.ts' }), true)
    assert.equal(editsAllowed(s, r, 'Edit', { file_path: path.join(own, '.claude', 'settings.json') }), false)
    assert.equal(editsAllowed(s, r, 'Edit', { file_path: path.join(repo, 'a.txt') }), false) // the checkout is not the worktree
  } finally { cleanup() }
})

test('the system prompt tells a checkout session to make its own worktree; a worktree session is not told', () => {
  const p = plainClaude(newRec('a', repo, { origin: 'user', madeWt: '' })).systemPrompt as { append?: string }
  assert.equal(p.append, WORKTREE_HINT)
  assert.match(WORKTREE_HINT, /EnterWorktree/)
  assert.equal((plainClaude(newRec('a', own, { origin: 'user', madeWt: own })).systemPrompt as { append?: string }).append, undefined)
  const bot = briefFor(newRec('a', repo, { source: 'agent', origin: 'agent', ship: { mode: 'branch' }, branch: 'main', madeWt: '' }))
  assert.match(bot?.hint ?? '', /EnterWorktree/)
  assert.equal(bot?.contract, undefined)
})
