import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { CodeRepo } from '@boathouse/protocol'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { newRec } from './fakesdk.js'
import { claudeArgs } from './interactive.js'
import { editsAllowed } from './perms.js'
import { ask } from './prompts.js'
import { DEFAULT_CONFIG, repoOf, saveConfig, sessions, type Rec } from './store.js'

const R = (permissionMode?: CodeRepo['permissionMode']): CodeRepo => ({ id: 'r1', path: '/x', label: 'r', base: 'main', ...(permissionMode ? { permissionMode } : {}) })
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'edits-')))
const wt = path.join(tmp, 'repo', '.claude', 'worktrees', 'task-1')
const foreign = path.join(tmp, 'repo', '.claude', 'worktrees', 'someone-elses')
const outside = path.join(tmp, 'outside')
for (const d of [wt, foreign, outside]) fs.mkdirSync(d, { recursive: true })
fs.symlinkSync(outside, path.join(wt, 'link'))
const rec = (over: Partial<Rec> = {}): Rec => newRec('a', wt, { branch: 'task-1', ...over })
const edit = (r: Rec, p: string, tool = 'Edit', repo = R('edits')): boolean => editsAllowed(r, repo, tool, tool === 'NotebookEdit' ? { notebook_path: p } : { file_path: p })

// Exactly what is permitted without a card (mirrored in the comment on editsAllowed).
test('edits mode: the complete permitted list', () => {
  for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) {
    for (const p of ['src/a.ts', path.join(wt, 'src/new/dir/b.ts'), 'README.md', 'docs/scripts-notes.md', 'x.gitx.txt']) assert.equal(edit(rec(), p, tool), true, `${tool} ${p}`)
  }
})

test('edits mode: everything else stays carded', () => {
  const no = (why: string, ok: boolean): void => assert.equal(ok, false, why)
  for (const tool of ['Bash', 'WebFetch', 'WebSearch', 'Read', 'mcp__x__y', 'Agent']) no(tool, editsAllowed(rec(), R('edits'), tool, { file_path: 'a.ts', command: 'touch x', url: 'https://x' }))
  no('bash redirect', editsAllowed(rec(), R('edits'), 'Bash', { command: 'echo > x' }))
  no('mode ask', edit(rec(), 'a.ts', 'Edit', R('ask')))
  no('mode absent', edit(rec(), 'a.ts', 'Edit', R()))
  no('dotdot', edit(rec(), '../outside/a.ts'))
  no('absolute outside', edit(rec(), path.join(outside, 'a.ts')))
  no('symlink out', edit(rec(), 'link/a.ts'))
  no('no path', editsAllowed(rec(), R('edits'), 'Edit', {}))
  no('repo checkout (no worktree)', edit(newRec('a', path.join(tmp, 'repo'), { branch: 'main' }), 'a.ts'))
  no('foreign worktree', edit(newRec('a', foreign, { branch: 'task-1' }), 'a.ts'))
  no('no branch', edit(newRec('a', wt), 'a.ts'))
  no('tainted', edit(rec({ tainted: true }), 'a.ts'))
  for (const p of ['.git/config', '.git', '.github/workflows/ci.yml', '.gitmodules', '.gitattributes', '.gitignore', 'a/.gitignore', '.claude/settings.json', '.husky/pre-commit', '.vscode/tasks.json', '.idea/x.xml', '.env', '.env.local', 'a/.envrc', '.npmrc', '.yarnrc', '.yarnrc.yml', '.netrc', 'package.json', 'pkg/a/package.json', 'pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'Makefile', 'scripts/x.sh', 'a/b/scripts/x.sh', 'a/SCRIPTS/x.sh', path.join(wt, '.github/x.yml')])
    no(`sensitive ${p}`, edit(rec(), p))
})

test('claudeArgs / the CLI flag come from the global mode only, never the repo mode', () => {
  assert.equal(claudeArgs({ prompt: 'x', mode: 'ask' })[1], 'default')
  const runner = fs.readFileSync(new URL('./runner.ts', import.meta.url), 'utf8')
  assert.match(runner, /claudeArgs\(\{ prompt: text, mode: s\.startMode === 'ask' \? 'ask' : config\(ctx\)\.permissions\.mode,/) // global mode, which Supervised can only tighten
  assert.ok(runner.includes("permissionMode: 'default'")) // SDK options untouched
  assert.ok(!runner.includes('acceptEdits'))
  assert.ok(!fs.readFileSync(new URL('./interactive.ts', import.meta.url), 'utf8').includes('permissionMode'))
})

async function run(mode: CodeRepo['permissionMode'], over: Partial<Rec>, tool: string, input: Record<string, unknown>) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agentId = ctx.agents.ensureMain().id
    const r = newRec(agentId, wt, { state: 'running', live: true, branch: 'task-1', ...over })
    sessions(ctx).put(r)
    saveConfig(ctx, { ...DEFAULT_CONFIG, permissions: { mode: 'ask', allowedTools: [], skipPermissions: false, agentDecides: false }, repos: [{ ...R(mode), path: tmp }] })
    const ac = new AbortController()
    const p = ask(ctx, r, tool, input, ac.signal)
    const out = await Promise.race([p.then((v) => v.behavior), new Promise<string>((res) => setTimeout(() => res('carded'), 400))])
    const carded = out === 'carded'
    ac.abort()
    return { out, carded, audit: ctx.audit.list({ kinds: ['claude_code_decision'] }).map((e) => e.data as { decidedBy: string; reason: string }), repo: repoOf(ctx, 'r1') }
  } finally { cleanup() }
}

test('ask(): default repo keeps the approval card for an in-worktree edit', async () => {
  for (const m of [undefined, 'ask'] as const) assert.equal((await run(m, {}, 'Edit', { file_path: 'src/a.ts' })).carded, true)
})
test('ask(): edits mode allows an in-worktree edit, audited as a rule, no card', async () => {
  const r = await run('edits', {}, 'Write', { file_path: 'src/a.ts', content: 'x' })
  assert.equal(r.out, 'allow')
  assert.deepEqual(r.audit.map((a) => [a.decidedBy, a.reason]), [['rule', 'allowed: file edit in the task worktree (repo mode edits)']])
})
test('ask(): edits mode still cards Bash, sensitive paths, tainted sessions', async () => {
  assert.equal((await run('edits', {}, 'Bash', { command: 'touch x' })).carded, true)
  assert.equal((await run('edits', {}, 'Edit', { file_path: 'package.json' })).carded, true)
  assert.equal((await run('edits', { tainted: true }, 'Edit', { file_path: 'a.ts' })).carded, true)
})
test('repo records without permissionMode load as ask', async () => {
  assert.equal((await run(undefined, {}, 'Read', { file_path: 'a' })).repo?.permissionMode, 'ask')
})
