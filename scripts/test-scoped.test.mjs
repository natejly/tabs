import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { flagsFromTestScript } from './test-scoped-flags.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const PKGS = ['packages/server', 'packages/protocol', 'packages/daemon', 'packages/desktop']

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

test('parser throws on scripts it cannot read', () => {
  assert.throws(() => flagsFromTestScript('node --test x.ts', 'p'), /p: .*not a tsx run/)
  assert.throws(() => flagsFromTestScript('tsx x.ts', 'p'), /no --test/)
  assert.throws(() => flagsFromTestScript('tsx --test x.ts && echo hi', 'p'), /quoting or chaining/)
  assert.throws(() => flagsFromTestScript('tsx --x "a b" --test x.ts', 'p'), /quoting or chaining/)
})
