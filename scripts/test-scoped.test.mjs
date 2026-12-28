import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { flagsFromTestScript } from './test-scoped-flags.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const PKGS = ['packages/server', 'packages/protocol', 'packages/daemon', 'packages/desktop', 'packages/backup-watch']

const printed = () => {
  const r = spawnSync(process.execPath, [join(root, 'scripts/test-scoped.mjs'), '--print-flags'], { cwd: root, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.trim().split('\n').pop())
}

test('test-scoped uses exactly the flags of each package test script', () => {
  const out = printed()
  for (const p of PKGS) {
    const script = JSON.parse(readFileSync(join(root, p, 'package.json'), 'utf8')).scripts.test
    const tokens = script.split(/\s+/)
    const i = tokens.indexOf('--test')
    const expectedPre = tokens.slice(tokens.indexOf('tsx') + 1, i)
    const expectedPost = tokens.slice(i + 1).filter((t) => t.startsWith('-'))
    assert.deepEqual(out[p], { pre: expectedPre, post: expectedPost }, p)
  }
})

test('desktop keeps module mocks and its tsconfig, server keeps its timeout', () => {
  const out = printed()
  assert.ok(out['packages/desktop'].pre.includes('--experimental-test-module-mocks'))
  assert.ok(out['packages/desktop'].pre.join(' ').includes('--tsconfig tsconfig.web.json'))
  assert.ok(out['packages/server'].post.includes('--test-timeout=120000'))
})

test('parser keeps a flag with its value, drops globs, follows the script', () => {
  assert.deepEqual(flagsFromTestScript('tsx --tsconfig a.json --test src/*.test.ts'), { pre: ['--tsconfig', 'a.json'], post: [] })
  assert.deepEqual(flagsFromTestScript('tsx --test --test-timeout=5 src/*.test.ts'), { pre: [], post: ['--test-timeout=5'] })
  // drift guard: a newly added flag shows up
  assert.deepEqual(flagsFromTestScript('tsx --new-flag --test x.ts').pre, ['--new-flag'])
})

test('a changed server file also runs the tests that hold a rule for all of them', () => {
  const repo = mkdtempSync(join(tmpdir(), 'tabs-scoped-rules-'))
  try {
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT|SCOPED)_/.test(k))), SCOPED_BASE: 'HEAD' }
    const run = (cmd, ...a) => { const r = spawnSync(cmd, a, { cwd: repo, env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout }
    const planned = () => /^ {2}packages\/server: (.*)$/m.exec(run(process.execPath, join(root, 'scripts/test-scoped.mjs'), '--dry-run'))?.[1]
    const dir = join(repo, 'packages/server')
    mkdirSync(join(dir, 'src/plugins/x'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'tsx --test src/*.test.ts' } }))
    const rules = ['src/rawctx.test.ts', 'src/routeclass.test.ts', 'src/plugins/contract.test.ts']
    for (const f of rules) { assert.ok(existsSync(join(root, 'packages/server', f)), f); writeFileSync(join(dir, f), 'before\n') }
    for (const f of ['src/plugins/x/index.ts', 'src/a.test.ts']) writeFileSync(join(dir, f), 'before\n')
    run('git', 'init', '-q'); run('git', 'add', '.')
    run('git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'x')
    writeFileSync(join(dir, 'src/a.test.ts'), 'after\n')
    assert.equal(planned(), 'src/a.test.ts', 'a changed test alone does not')
    writeFileSync(join(dir, 'src/plugins/x/index.ts'), 'after\n')
    assert.equal(planned(), ['src/a.test.ts', ...rules].join(' '))
  } finally { rmSync(repo, { recursive: true, force: true }) }
})

test('any change to the backup watch runs its tests, also one that is not TypeScript', () => {
  const repo = mkdtempSync(join(tmpdir(), 'tabs-scoped-watch-'))
  try {
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT|SCOPED)_/.test(k))), SCOPED_BASE: 'HEAD' }
    const run = (cmd, ...a) => { const r = spawnSync(cmd, a, { cwd: repo, env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout }
    const planned = () => /^ {2}packages\/backup-watch: (.*)$/m.exec(run(process.execPath, join(root, 'scripts/test-scoped.mjs'), '--dry-run'))?.[1]
    const dir = join(repo, 'packages/backup-watch')
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'tsx --test src/*.test.ts' } }))
    for (const f of ['setup.mjs', 'src/rules.json', 'src/a.test.ts', 'src/b.test.ts']) writeFileSync(join(dir, f), 'before\n')
    run('git', 'init', '-q'); run('git', 'add', '.')
    run('git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'x')
    assert.equal(planned(), undefined)
    for (const f of ['setup.mjs', 'src/rules.json']) {
      writeFileSync(join(dir, f), 'after\n')
      assert.equal(planned(), 'src/a.test.ts src/b.test.ts', f)
      run('git', 'checkout', '-q', '--', '.')
    }
  } finally { rmSync(repo, { recursive: true, force: true }) }
})

test('parser throws on scripts it cannot read', () => {
  assert.throws(() => flagsFromTestScript('node --test x.ts', 'p'), /p: .*not a tsx run/)
  assert.throws(() => flagsFromTestScript('tsx x.ts', 'p'), /no --test/)
  assert.throws(() => flagsFromTestScript('tsx --test x.ts && echo hi', 'p'), /quoting or chaining/)
  assert.throws(() => flagsFromTestScript('tsx --x "a b" --test x.ts', 'p'), /quoting or chaining/)
})

test('any change to the hosted server setup, a workflow or what a release is made of runs its test, also a removed file', () => {
  const repo = mkdtempSync(join(tmpdir(), 'tabs-scoped-'))
  try {
    // Without the GIT_* of a hook that runs this: they would name the real repository.
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT|SCOPED)_/.test(k))), SCOPED_BASE: 'HEAD' }
    const git = (...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr) }
    const scripts = () => { const r = spawnSync(process.execPath, [join(root, 'scripts/test-scoped.mjs'), '--dry-run'], { cwd: repo, env, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return /^ {2}scripts: (.*)$/m.exec(r.stdout)?.[1] }
    mkdirSync(join(repo, 'packaging/hosted/units'), { recursive: true }); mkdirSync(join(repo, '.github/workflows'), { recursive: true }); mkdirSync(join(repo, 'scripts')); mkdirSync(join(repo, 'packages/desktop'), { recursive: true })
    for (const f of ['packaging/hosted/guard.nft', 'packaging/hosted/units/tabs-server.service', 'packaging/other', 'scripts/hosted-setup.test.mjs', '.github/workflows/a.yml', 'scripts/workflows.test.mjs', 'scripts/release-check.test.mjs', 'packages/desktop/package.json']) writeFileSync(join(repo, f), 'before\n')
    git('init', '-q'); git('add', '.'); git('commit', '-qm', 'x')
    assert.equal(scripts(), undefined)
    writeFileSync(join(repo, 'packaging/other'), 'after\n')
    assert.equal(scripts(), undefined)
    writeFileSync(join(repo, 'packaging/hosted/guard.nft'), 'after\n')
    assert.equal(scripts(), 'scripts/hosted-setup.test.mjs')
    git('checkout', '-q', '--', '.'); rmSync(join(repo, 'packaging/hosted/units/tabs-server.service'))
    assert.equal(scripts(), 'scripts/hosted-setup.test.mjs')
    git('checkout', '-q', '--', '.'); writeFileSync(join(repo, '.github/workflows/a.yml'), 'after\n')
    assert.equal(scripts(), 'scripts/workflows.test.mjs')
    rmSync(join(repo, '.github/workflows/a.yml'))
    assert.equal(scripts(), 'scripts/workflows.test.mjs')
    git('checkout', '-q', '--', '.'); writeFileSync(join(repo, 'packages/desktop/package.json'), 'after\n')
    assert.equal(scripts(), 'scripts/release-check.test.mjs')
  } finally { rmSync(repo, { recursive: true, force: true }) }
})
