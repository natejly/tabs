import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { repoShipsRules } from './runner.js'
import { memoryFiles, readMemory, setupOf, writeMemory } from './setup.js'
import type { Rec } from './store.js'
import { projectScripts } from './worktreefiles.js'

// The setup view reads files a session can replace with anything. The server reads them itself, so one that never answers would stop the server.
function setup(t: TestContext) {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([]))
  t.after(cleanup)
  const cwd = path.join(fs.realpathSync(root), 'work'), at = (n: string) => path.join(cwd, n)
  fs.mkdirSync(at('.claude/agents'), { recursive: true })
  const env = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = path.join(root, 'owner'); fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR) // never the real one
  t.after(() => { if (env === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = env })
  return { ctx, at, s: { id: 'sess1', cwd, origin: 'user', tainted: false } as unknown as Rec }
}

test('the setup view reads the session\'s files, a linked one too', (t) => {
  const { ctx, at, s } = setup(t)
  fs.writeFileSync(at('AGENTS.md'), 'be kind'); fs.symlinkSync('AGENTS.md', at('CLAUDE.md')); fs.writeFileSync(at('CLAUDE.local.md'), 'é'.repeat(250_000))
  fs.writeFileSync(at('.claude/agents/helper.md'), '---\nname: Helper\ndescription: helps\n---\nbody')
  fs.writeFileSync(at('.claude/settings.json'), JSON.stringify({ permissions: { allow: ['Read'] } }))
  assert.equal(readMemory(ctx, s, at('CLAUDE.md')), 'be kind')
  assert.equal(readMemory(ctx, s, at('CLAUDE.local.md')), 'é'.repeat(200_000), 'cut at the limit')
  assert.equal(readMemory(ctx, s, at('.claude/CLAUDE.md')), '')
  const v = setupOf(ctx, s)
  assert.deepEqual(v.agents.map((a) => [a.name, a.description]), [['Helper', 'helps']]); assert.deepEqual(v.rules.map((r) => r.rule), ['Read'])
  writeMemory(ctx, s, at('.claude/CLAUDE.md'), 'a longer text'); writeMemory(ctx, s, at('.claude/CLAUDE.md'), 'short')
  assert.equal(fs.readFileSync(at('.claude/CLAUDE.md'), 'utf8'), 'short')
  assert.throws(() => writeMemory(ctx, s, at('CLAUDE.md'), 'x'), /not a plain file/); assert.equal(fs.readFileSync(at('AGENTS.md'), 'utf8'), 'be kind')
})

test('a pipe where a file belongs is not waited for', { skip: process.platform === 'win32' }, (t) => {
  const { ctx, at, s } = setup(t)
  const pipes = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', '.claude/settings.json', '.claude/settings.local.json', '.claude/agents/x.md', 'package.json']
  execFileSync('mkfifo', pipes.map(at))
  // A reader that does wait gets an answer after 3 seconds, so this test ends either way.
  const late = pipes.map((n) => spawn('sh', ['-c', 'sleep 3; while :; do echo "{}" > "$0"; done', at(n)], { stdio: 'ignore', detached: true }))
  t.after(() => { for (const p of late) try { process.kill(-p.pid!, 'SIGKILL') } catch { /* gone */ } })
  const start = Date.now()
  for (const m of memoryFiles(ctx, s)) assert.equal(readMemory(ctx, s, m.path), '')
  assert.deepEqual(setupOf(ctx, s).agents.map((a) => a.name), ['x'])
  assert.equal(repoShipsRules(s.cwd), false)
  assert.deepEqual(projectScripts({ root: s.cwd }).scripts, [])
  assert.throws(() => writeMemory(ctx, s, at('CLAUDE.md'), 'x'), /not a plain file/)
  assert.ok(Date.now() - start < 2500, `took ${Date.now() - start} ms`)
})
