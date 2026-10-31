import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.tsx?$/.test(f) ? [join(d, f)] : []))

test('the renderer never writes a token to localStorage or sessionStorage', () => {
  const src = fileURLToPath(new URL('../renderer/src', import.meta.url))
  const bad = walk(src).flatMap((f) => readFileSync(f, 'utf8').split('\n').map((l, i) => ({ f, i, l })))
    .filter(({ l }) => /(local|session)Storage\.setItem\(/.test(l) && /token/i.test(l))
  assert.deepEqual(bad.map((b) => `${b.f}:${b.i + 1}`), [])
})
