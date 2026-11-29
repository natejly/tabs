import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hookTools, missingToolNote } from './hooktools.js'

const have = (...p: string[]) => (x: string) => p.includes(x)

test('hookTools: macOS paths are the ones the hooks always used', () => {
  const r = hookTools(have('/usr/bin/tr', '/usr/bin/sed', '/usr/bin/head', '/bin/cat', '/usr/bin/curl'))
  assert.deepEqual('paths' in r && r.paths, { tr: '/usr/bin/tr', sed: '/usr/bin/sed', head: '/usr/bin/head', cat: '/bin/cat', curl: '/usr/bin/curl' })
})

test('hookTools: a minimal Ubuntu without curl names curl, and the note says how to get it', () => {
  const r = hookTools(have('/usr/bin/tr', '/usr/bin/sed', '/usr/bin/head', '/usr/bin/cat', '/bin/cat'))
  assert.deepEqual(r, { missing: ['curl'] })
  const note = missingToolNote(['curl'])
  assert.match(note, /`curl`, which isn't installed/)
  assert.match(note, /sudo apt-get install -y curl/)
  assert.match(note, /without the terminal view/)
})

test('hookTools: a tool found only at its other standard path is used; several missing are all named', () => {
  const r = hookTools(have('/bin/tr', '/bin/sed', '/bin/head', '/usr/bin/cat', '/usr/local/bin/curl'))
  assert.deepEqual('paths' in r && r.paths, { tr: '/bin/tr', sed: '/bin/sed', head: '/bin/head', cat: '/usr/bin/cat', curl: '/usr/local/bin/curl' })
  assert.deepEqual(hookTools(have()), { missing: ['tr', 'sed', 'head', 'cat', 'curl'] })
})
