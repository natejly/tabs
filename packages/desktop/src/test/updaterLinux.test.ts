import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { newerBuild, readSource, updateCommand } from '../main/updaterLinux'
import { dialogFor } from '../main/updaterLogic'

const dir = mkdtempSync(path.join(tmpdir(), 'updater-linux-'))
test.after(() => rmSync(dir, { recursive: true, force: true }))

test('the check compares the installed commit with the build branch of the checkout it came from', async () => {
  const origin = path.join(dir, 'origin'), root = path.join(dir, "owner's copy"), app = path.join(dir, 'app')
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { encoding: 'utf8' }).trim()
  for (const d of [origin, app]) mkdirSync(d)
  git(origin, 'init', '-q', '-b', 'build')
  git(origin, 'commit', '-q', '--allow-empty', '-m', 'one')
  execFileSync('git', ['clone', '-q', origin, root])
  const installed = git(origin, 'rev-parse', 'HEAD')
  assert.equal(readSource(app), undefined)
  writeFileSync(path.join(app, 'source.json'), JSON.stringify({ root, commit: installed }))
  assert.equal(await newerBuild(readSource(app)!), undefined)
  git(origin, 'commit', '-q', '--allow-empty', '-m', 'two')
  assert.equal(await newerBuild(readSource(app)!), git(origin, 'rev-parse', 'HEAD').slice(0, 7))
  assert.equal(updateCommand(root), `cd '${dir}/owner'\\''s copy' && pnpm install-local`)
})

test('the dialog says how to get the build and offers no download', () => {
  const d = dialogFor({ phase: 'manual', manual: 'linux', version: '0.1.0', channel: 'stable', next: 'abc1234', how: 'pnpm install-local' })!
  assert.match(d.message, /newer build/)
  assert.match(d.detail!, /pnpm install-local/)
  assert.deepEqual(d.actions, ['none'])
})
