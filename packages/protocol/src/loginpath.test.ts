import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergePath, parseLoginPath, resolveLoginPath } from './loginpath.js'

test('parseLoginPath ignores rc-file noise around the markers', () => {
  const out = 'motd\nwelcome\n__BH_PATH__/opt/homebrew/bin:/usr/bin__BH_END__\ntrailing'
  assert.equal(parseLoginPath(out), '/opt/homebrew/bin:/usr/bin')
})

test('parseLoginPath returns undefined without markers or value', () => {
  assert.equal(parseLoginPath('nothing here'), undefined)
  assert.equal(parseLoginPath('__BH_PATH____BH_END__'), undefined)
})

test('mergePath puts login dirs first, keeps current, dedupes', () => {
  assert.equal(mergePath('/opt/homebrew/bin:/usr/bin', '/usr/bin:/bin', '/h'), '/opt/homebrew/bin:/usr/bin:/bin')
})

test('mergePath falls back to common dirs when the login PATH is missing', () => {
  const p = mergePath(undefined, '/usr/bin', '/home/u').split(':')
  assert.equal(p[0], '/usr/bin')
  assert.ok(p.includes('/home/u/.local/bin') && p.includes('/opt/homebrew/bin') && p.includes('/usr/local/bin'))
})

test('resolveLoginPath reads PATH from the shell and survives a broken one', () => {
  const env: NodeJS.ProcessEnv = { SHELL: '/bin/sh', PATH: '/usr/bin:/bin', HOME: '/tmp' }
  resolveLoginPath(env, () => '__BH_PATH__/opt/homebrew/bin__BH_END__')
  assert.equal(env.PATH, '/opt/homebrew/bin:/usr/bin:/bin')
  const e2: NodeJS.ProcessEnv = { SHELL: '/bin/sh', PATH: '/usr/bin', HOME: '/h' }
  resolveLoginPath(e2, () => { throw new Error('timeout') })
  assert.ok(e2.PATH!.startsWith('/usr/bin:') && e2.PATH!.includes('/opt/homebrew/bin'))
})
