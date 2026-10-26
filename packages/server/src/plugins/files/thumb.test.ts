import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createThumbs, textSvg, type Out } from './thumb.js'

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'thumbt-'))
const svg = (n: string): Out => ({ bytes: Buffer.from(n), type: 'image/svg+xml' })

test('cache hit per version, new version regenerates', async () => {
  const dir = tmp()
  let n = 0
  const t = createThumbs({ dir, cap: 1e6, render: async () => svg(`r${++n}`) })
  const s = () => ({ name: 'a.md', text: 'x' })
  assert.equal((await t.get('f-1-1', s))!.bytes.toString(), 'r1')
  assert.equal((await t.get('f-1-1', s))!.bytes.toString(), 'r1')
  assert.equal(n, 1)
  assert.equal((await t.get('f-1-2', s))!.bytes.toString(), 'r2')
  fs.rmSync(dir, { recursive: true })
})

test('eviction drops the oldest over the cap', async () => {
  const dir = tmp()
  const t = createThumbs({ dir, cap: 25, render: async () => svg('0123456789') })
  for (const k of ['a', 'b', 'c']) { await t.get(k, () => ({ name: 'x.md', text: '' })); await new Promise((r) => setTimeout(r, 15)) }
  assert.deepEqual(fs.readdirSync(dir).sort(), ['b.svg', 'c.svg'])
  fs.rmSync(dir, { recursive: true })
})

test('at most 2 renders at once; one key shares a render', async () => {
  const dir = tmp()
  let cur = 0, max = 0, calls = 0
  const t = createThumbs({ dir, cap: 1e6, render: async () => { calls++; max = Math.max(max, ++cur); await new Promise((r) => setTimeout(r, 20)); cur--; return svg('x') } })
  await Promise.all([...'abcdef'].map((k) => t.get(k, () => ({ name: 'x.md', text: '' }))).concat(t.get('a', () => undefined)))
  assert.equal(max, 2)
  assert.equal(calls, 6)
  fs.rmSync(dir, { recursive: true })
})

test('a failed render is a miss, not a throw', async () => {
  const dir = tmp()
  const t = createThumbs({ dir, cap: 1e6, render: async () => { throw new Error('boom') } })
  assert.equal(await t.get('k', () => ({ name: 'x.pdf' })), undefined)
  fs.rmSync(dir, { recursive: true })
})

test('svg escapes text and caps the lines', () => {
  const s = textSvg('<b>&"t"', '<script>alert(1)</script>\n' + 'l\n'.repeat(40))
  assert.ok(!s.includes('<script>') && !s.includes('<b>'))
  assert.match(s, /&lt;script&gt;/)
  assert.equal((s.match(/<text /g) ?? []).length, 15)
})
