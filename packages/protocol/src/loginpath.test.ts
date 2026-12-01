import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isBarePath, mergePath, parseLoginPath, resolveLoginPath } from './loginpath.js'

const probe = (path: string) => `motd\n__BH_PATH__\nHOME=/h\nPATH=${path}\nSHELL=/usr/bin/fish\n__BH_END__\ntrailing`
const noRefresh = () => {}

test('parseLoginPath reads the PATH= line between markers, ignoring rc noise', () => {
  assert.equal(parseLoginPath(probe('/opt/homebrew/bin:/usr/bin')), '/opt/homebrew/bin:/usr/bin')
  // fish prints a colon-joined PATH in env output; a PATH= line outside the markers is ignored
  assert.equal(parseLoginPath('PATH=/evil\n' + probe('/a:/b')), '/a:/b')
})

test('parseLoginPath returns undefined without markers or PATH', () => {
  assert.equal(parseLoginPath('nothing here'), undefined)
  assert.equal(parseLoginPath('__BH_PATH__\nHOME=/h\n__BH_END__'), undefined)
})

test('isBarePath is true only for the launchd system dirs', () => {
  assert.ok(isBarePath('/usr/bin:/bin:/usr/sbin:/sbin'))
  assert.ok(isBarePath(undefined))
  assert.ok(!isBarePath('/opt/homebrew/bin:/usr/bin'))
})

test('mergePath puts login dirs first, keeps current, dedupes', () => {
  assert.equal(mergePath('/opt/homebrew/bin:/usr/bin', '/usr/bin:/bin', '/h'), '/opt/homebrew/bin:/usr/bin:/bin')
})

test('mergePath falls back to common dirs when the login PATH is missing', () => {
  const p = mergePath(undefined, '/usr/bin', '/home/u').split(':')
  assert.equal(p[0], '/usr/bin')
  assert.ok(p.includes('/home/u/.local/bin') && p.includes('/opt/homebrew/bin') && p.includes('/usr/local/bin'))
})

test('a complete PATH skips the probe', () => {
  const env: NodeJS.ProcessEnv = { PATH: '/opt/homebrew/bin:/usr/bin', HOME: '/h' }
  resolveLoginPath(env, { run: () => { throw new Error('probed') }, refresh: noRefresh })
  assert.equal(env.PATH, '/opt/homebrew/bin:/usr/bin')
})

test('a bare PATH probes the shell once and caches the result', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lp-'))
  const cacheFile = join(dir, 'login-path.json')
  const env: NodeJS.ProcessEnv = { SHELL: '/usr/bin/fish', PATH: '/usr/bin:/bin', HOME: '/tmp' }
  resolveLoginPath(env, { cacheFile, run: () => probe('/opt/homebrew/bin'), refresh: noRefresh })
  assert.equal(env.PATH, '/opt/homebrew/bin:/usr/bin:/bin')
  assert.equal(JSON.parse(readFileSync(cacheFile, 'utf8')).path, '/opt/homebrew/bin')
})

test('a cached login PATH is used without blocking, then refreshed in the background', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lp-'))
  const cacheFile = join(dir, 'login-path.json')
  writeFileSync(cacheFile, JSON.stringify({ path: '/cached/bin' }))
  const env: NodeJS.ProcessEnv = { SHELL: '/bin/sh', PATH: '/usr/bin:/bin', HOME: '/tmp' }
  let refreshed = false
  resolveLoginPath(env, { cacheFile, run: () => { throw new Error('blocked') }, refresh: () => { refreshed = true } })
  assert.equal(env.PATH, '/cached/bin:/usr/bin:/bin')
  assert.ok(refreshed)
})

test('a broken shell falls back to common dirs', () => {
  const env: NodeJS.ProcessEnv = { SHELL: '/bin/sh', PATH: '/usr/bin', HOME: '/h' }
  resolveLoginPath(env, { run: () => { throw new Error('timeout') }, refresh: noRefresh })
  assert.ok(env.PATH!.startsWith('/usr/bin:') && env.PATH!.includes('/opt/homebrew/bin'))
})
