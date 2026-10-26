import test from 'node:test'
import assert from 'node:assert/strict'
import { badDeps, rpathsOf } from './local-bins.mjs'

test('badDeps flags non-portable install names', () => {
  const out = 'f:\n\t/opt/homebrew/lib/libx.dylib (c)\n\t@rpath/a.dylib (c)\n\t/usr/lib/libc++.1.dylib (c)\n'
  assert.deepEqual(badDeps(out), ['/opt/homebrew/lib/libx.dylib'])
})
test('rpathsOf parses LC_RPATH', () => {
  assert.deepEqual(rpathsOf('Load command 9\n cmd LC_RPATH\n cmdsize 32\n path @loader_path (offset 12)\n'), ['@loader_path'])
})
