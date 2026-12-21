import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import type { ToolCtx } from '../../tools/types.js'
import './tools.js' // loads the tool table first, as the server does: prtools sits in an import cycle with it
import { confine, makePrTool } from './prtools.js'
import { prInRepo, prInRepoStrict } from './forge/index.js'
import type { Rec } from './store.js'

const ctx = {} as Ctx
const repo = (origin?: string): string => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bh-pr-')))
  execFileSync('git', ['init', '-q', d], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
  if (origin) execFileSync('git', ['-C', d, 'remote', 'add', 'origin', origin])
  return d
}
const sess = (cwd: string, more: Partial<Rec> = {}): Rec => ({ id: 's1', cwd, repoId: 'r1', ...more }) as unknown as Rec

test('sec-9-06: an address outside the project\'s own repository is refused, whatever its spelling', async () => {
  const d = repo('https://github.com/me/proj.git'), s = sess(d)
  await confine(ctx, s, 'https://github.com/me/proj/pull/12')
  await confine(ctx, s, 'https://github.com/Me/Proj/pull/12') // case does not matter on GitHub
  await confine(ctx, s, 'https://github.com/me/proj/pull/12/files')
  for (const bad of [
    'https://github.com/other/private/pull/1', 'https://github.com/me/proj-evil/pull/1', 'https://github.com/me/pull/1', 'https://github.com/me/proj/../other/pull/1',
    'https://github.com/me/proj/%2e%2e/other/pull/1', 'https://github.com/me/proj//pull/1', 'https://github.com@evil.test/me/proj/pull/1', 'https://evil.test/me/proj/pull/1',
    'https://www.github.com/me/proj/pull/1', 'https://github.com./me/proj/pull/1',
  ]) await assert.rejects(confine(ctx, s, bad), /not in this project/, bad)
})

test('sec-9-06: it fails closed: no origin, no folder and an origin that does not parse reach nothing', async () => {
  await assert.rejects(confine(ctx, sess(repo()), 'https://github.com/me/proj/pull/1'), /not in this project/)
  await assert.rejects(confine(ctx, sess(repo('/some/local/path')), 'https://github.com/me/proj/pull/1'), /not in this project/)
  assert.equal(await prInRepoStrict('https://github.com/me/proj/pull/1', undefined), false)
  assert.equal(await prInRepo('https://github.com/me/proj/pull/1', undefined), true) // the older, lenient check is unchanged for its own callers
})

test('sec-9-06: a number or branch is read against a session folder, and a multi-repository task may name any of its repositories', async () => {
  const a = repo('git@github.com:me/a.git'), b = repo('https://github.com/me/b')
  await confine(ctx, sess(a), '123')
  await confine(ctx, sess(a), 'someone:feature')
  await confine(ctx, sess(a, { taskRepos: [{ name: 'b', cwd: b }] as unknown as Rec['taskRepos'] }), 'https://github.com/me/b/pull/4')
  await assert.rejects(confine(ctx, sess(a), 'https://github.com/me/b/pull/4'), /not in this project/)
})

test('sec-9-06: the approval card names the pull request it will act on, also when the Bot left pr out', () => {
  const s = sess('/x', { linkedPrs: [{ url: 'https://github.com/me/proj/pull/9' }] } as Partial<Rec>)
  const tool = makePrTool(() => s, (v) => (typeof v === 'string' && v.trim() ? v.trim() : undefined))
  const x = { ctx, agent: { id: 'a1' } }
  assert.equal(tool.summary!({ action: 'merge' }, x as never), 'merge pull request https://github.com/me/proj/pull/9')
  assert.equal(tool.summary!({ action: 'merge', pr: 'https://github.com/me/proj/pull/3' }, x as never), 'merge pull request https://github.com/me/proj/pull/3')
  assert.equal(tool.summary!({ action: 'merge' }, undefined as never), 'merge pull request')
  const throws = makePrTool(() => { throw new Error('two sessions fit') }, () => undefined)
  assert.equal(throws.summary!({ action: 'merge' }, x as never), 'merge pull request') // the run says why; the card never breaks
  void (null as unknown as ToolCtx)
})
